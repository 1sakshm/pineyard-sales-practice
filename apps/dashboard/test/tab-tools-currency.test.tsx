import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { ApiError } from '@/lib/api';
import type { AgentTool, Connection } from '@/lib/types';

/**
 * The Tools tab's *second* request: its currency, and its three states.
 *
 * The tools list is guarded by `useLiveList`. The connection picker is fetched
 * separately, by this tab, and nothing else guards it — so this file exists to
 * hold that half to the same rule: a response may only paint if it is still
 * the response the reader is waiting for.
 *
 * The shared FIFO queue in `tab-states.test.tsx` ties a response to the order
 * effects were declared in and cannot express two requests in flight at once,
 * nor hold one open while the other has answered — the shape every bug in
 * this file takes. Hence a path-keyed harness: every request parks until this
 * file hands it an answer.
 */

type Parked = { resolve: (value: unknown) => void; reject: (error: unknown) => void };

const parked = new Map<string, Parked[]>();

vi.mock('@clerk/nextjs', () => ({ useAuth: () => ({ getToken: async () => 'token' }) }));
// Tool-sourced writes are ADMIN-only on the backend; these tests read as an
// admin unless one sets `workspaceRole.current` to MEMBER.
const workspaceRole = { current: 'ADMIN' as 'ADMIN' | 'MEMBER' };
vi.mock('@/components/workspace-provider', () => ({
  useWorkspace: () => ({ activeWorkspace: { id: 'ws-1', role: workspaceRole.current } }),
}));

const parkingApi = (path: string) =>
  new Promise((resolve, reject) => {
    const queue = parked.get(path) ?? [];
    queue.push({ resolve, reject });
    parked.set(path, queue);
  });

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return { ...actual, useApi: () => parkingApi, useUpload: () => parkingApi };
});

const { ToolsTab } = await import('@/components/agents/tab-tools');

const toolsPath = (agentId: string) => `/api/workspaces/ws-1/agents/${agentId}/tools`;
const connectionsPath = (agentId: string) =>
  `/api/workspaces/ws-1/agents/${agentId}/available-connections`;

/** `which` indexes the requests still in flight for a path, oldest first — the
 *  point of several of these tests is answering them out of that order. */
function take(path: string, which: number): Parked {
  const queue = parked.get(path);
  const next = queue?.[which];
  if (!next) throw new Error(`no request ${which} is waiting on ${path}`);
  queue.splice(which, 1);
  return next;
}

async function answer(path: string, value: unknown, which = 0) {
  const next = take(path, which);
  await act(async () => {
    next.resolve(value);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function fail(path: string, error: unknown, which = 0) {
  const next = take(path, which);
  await act(async () => {
    next.reject(error);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

const sheets = (over: Partial<AgentTool> = {}): AgentTool => ({
  toolSlug: 'google_sheets',
  toolName: 'Google Sheets',
  enabled: true,
  connectionStatus: 'ACTIVE',
  providerEmail: null,
  owned: true,
  ...over,
});

const connection = (id: string, providerEmail: string): Connection => ({
  id,
  toolSlug: 'google_sheets',
  toolName: 'Google Sheets',
  status: 'ACTIVE',
  providerEmail,
});

beforeEach(() => parked.clear());
afterEach(() => cleanup());

describe('the connection picker, when the reader has moved on', () => {
  it('does not paint a previous agent’s connections under the current one', async () => {
    const view = render(<ToolsTab workspaceId="ws-1" agentId="a-1" />);
    await settle();

    await answer(toolsPath('a-1'), [sheets()]);
    // a-1's connections stay in flight — the slow request this test is about.

    view.rerender(<ToolsTab workspaceId="ws-1" agentId="a-2" />);
    await settle();
    await answer(toolsPath('a-2'), [sheets()]);
    await answer(connectionsPath('a-2'), []);

    // a-1's response finally lands, on a page that is now showing a-2.
    await answer(connectionsPath('a-1'), [
      connection('conn-old-1', 'stale-a@old.test'),
      connection('conn-old-2', 'stale-b@old.test'),
    ]);

    expect(screen.queryByRole('combobox')).toBeNull();
    expect(document.body.textContent).not.toContain('stale-a@old.test');
  });
});

describe('the connection picker, when a retry overtakes the first read', () => {
  it('keeps the picker the successful retry produced when the original fails', async () => {
    render(<ToolsTab workspaceId="ws-1" agentId="a-1" />);
    await settle();

    // The list fails fast while connections are still in flight, so the tab
    // renders its error state and offers the retry that refetches both.
    await fail(toolsPath('a-1'), new ApiError('UPSTREAM_ERROR', 'internal detail', 502));
    await act(async () => {
      screen.getByRole('button', { name: /try again/i }).click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    // The failed tools read is done, so the retry's is the only one in flight.
    // Connections is the one with two: the original, still parked, and the
    // retry's — and the retry, the newer, answers first.
    await answer(toolsPath('a-1'), [sheets()]);
    await answer(
      connectionsPath('a-1'),
      [connection('conn-1', 'owner-a@pineyard.test'), connection('conn-2', 'owner-b@pineyard.test')],
      1,
    );
    expect(screen.queryByRole('combobox')).not.toBeNull();

    // Now the original, pre-retry request times out.
    await fail(connectionsPath('a-1'), new ApiError('TIMEOUT', 'internal detail', 504));

    expect(screen.queryByRole('combobox')).not.toBeNull();
    expect(document.body.textContent).not.toContain('Connections could not be loaded');
  });
});

describe('two rows for one tool slug', () => {
  it('spins only the row that was toggled, and keys them apart', async () => {
    const keyWarnings: string[] = [];
    const consoleError = console.error;
    console.error = (...args: unknown[]) => {
      keyWarnings.push(String(args[0] ?? ''));
      consoleError(...args);
    };

    try {
      render(<ToolsTab workspaceId="ws-1" agentId="a-1" />);
      await settle();

      // Upstream serves one row per connection, so a workspace with two
      // mapped Sheets connections — one of them bound — gets two rows under
      // one slug. The PUT is slug-scoped, but the spinner is not.
      await answer(toolsPath('a-1'), [
        sheets({ enabled: true, providerEmail: 'bound@ws.test' }),
        sheets({ enabled: false, providerEmail: 'spare@ws.test' }),
      ]);
      // Both accounts' connections, as the workspace really holds them: an
      // enable names the one it binds to, and with none there is no write.
      await answer(connectionsPath('a-1'), [
        connection('conn-bound', 'bound@ws.test'),
        connection('conn-spare', 'spare@ws.test'),
      ]);

      const switches = screen.getAllByRole('switch');
      expect(switches).toHaveLength(2);

      await act(async () => {
        switches[1].click();
        await new Promise((resolve) => setTimeout(resolve, 0));
      });

      expect(switches[1].getAttribute('aria-busy')).toBe('true');
      expect(switches[0].getAttribute('aria-busy')).toBeNull();
      expect(keyWarnings.filter((line) => line.includes('same key'))).toEqual([]);
    } finally {
      console.error = consoleError;
    }
  });
});

describe('the connection cell while the picker is still loading', () => {
  it('does not answer "Not set" before the connections have been read', async () => {
    render(<ToolsTab workspaceId="ws-1" agentId="a-1" />);
    await settle();

    // The list answers first — they are independent requests and it usually
    // does. The connections are still in flight, so whether this tool has a
    // choice of connection is not yet known.
    await answer(toolsPath('a-1'), [sheets({ providerEmail: null })]);

    // "Not set" is a settled claim: this tool has no connection. Rendering it
    // here states as fact something still being fetched, and a moment later a
    // picker with two options replaces it.
    expect(screen.queryByText('Not set')).toBeNull();
    expect(screen.getByText(/loading/i)).toBeTruthy();

    await answer(connectionsPath('a-1'), [
      connection('conn-1', 'owner-a@pineyard.test'),
      connection('conn-2', 'owner-b@pineyard.test'),
    ]);

    expect(screen.queryByText(/loading/i)).toBeNull();
    expect(screen.queryByRole('combobox')).not.toBeNull();
  });

  it('says Not set once the read is done and there is genuinely no connection', async () => {
    render(<ToolsTab workspaceId="ws-1" agentId="a-1" />);
    await settle();

    await answer(toolsPath('a-1'), [sheets({ providerEmail: null })]);
    await answer(connectionsPath('a-1'), []);

    expect(screen.getByText('Not set')).toBeTruthy();
  });
});

describe('a tools row from a backend that predates `owned`', () => {
  it('keeps the switch rather than calling it Pineyard-managed', async () => {
    // Deploy order: this app can ship before the backend that adds `owned`.
    // The field is then absent, and the safe direction is to give the member
    // the control — withholding it on a tool they *can* change is the worse
    // of the two mistakes.
    render(<ToolsTab workspaceId="ws-1" agentId="a-1" />);
    await settle();

    const legacy = { ...sheets(), providerEmail: 'me@ws.test' } as Record<string, unknown>;
    delete legacy.owned;

    await answer(toolsPath('a-1'), [legacy]);
    await answer(connectionsPath('a-1'), []);

    expect(screen.queryByRole('switch')).not.toBeNull();
    expect(screen.queryByText('Managed by the Pineyard team')).toBeNull();
  });
});

describe('two connection pickers under one slug', () => {
  it('names each by its own connection, not by the tool they share', async () => {
    render(<ToolsTab workspaceId="ws-1" agentId="a-1" />);
    await settle();

    // Two mapped Sheets connections: both rows have a choice to offer, so both
    // render a picker. Named by the tool alone they are two controls called
    // "Connection for Google Sheets", and a reader who changes one cannot tell
    // which row they just rebound — `onChange` writes `connection_id`.
    await answer(toolsPath('a-1'), [
      sheets({ enabled: true, providerEmail: 'bound@ws.test' }),
      sheets({ enabled: false, providerEmail: 'spare@ws.test' }),
    ]);
    await answer(connectionsPath('a-1'), [
      connection('conn-1', 'bound@ws.test'),
      connection('conn-2', 'spare@ws.test'),
    ]);

    const names = screen
      .getAllByRole('combobox')
      .map((node) => node.getAttribute('aria-label'));

    expect(names).toHaveLength(2);
    expect(new Set(names).size).toBe(2);
    expect(names[0]).toContain('bound@ws.test');
    expect(names[1]).toContain('spare@ws.test');
  });
});

describe('two rows a workspace cannot tell apart', () => {
  it('renders both, and keys them apart anyway', async () => {
    // Unowned rows have their `providerEmail` withheld, so two Pineyard-managed
    // Sheets bindings are identical on the wire. Keyed on row identity alone
    // they would collide; the row still has to render.
    const keyWarnings: string[] = [];
    const consoleError = console.error;
    console.error = (...args: unknown[]) => {
      keyWarnings.push(String(args[0] ?? ''));
      consoleError(...args);
    };

    try {
      render(<ToolsTab workspaceId="ws-1" agentId="a-1" />);
      await settle();

      await answer(toolsPath('a-1'), [
        sheets({ enabled: true, providerEmail: null, owned: false }),
        sheets({ enabled: true, providerEmail: null, owned: false }),
      ]);
      await answer(connectionsPath('a-1'), []);

      expect(screen.getAllByText('Managed by the Pineyard team')).toHaveLength(2);
      expect(keyWarnings.filter((line) => line.includes('same key'))).toEqual([]);
    } finally {
      console.error = consoleError;
    }
  });
});
