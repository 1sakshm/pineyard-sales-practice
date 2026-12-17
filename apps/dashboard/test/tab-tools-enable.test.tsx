import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { AgentTool, Connection } from '@/lib/types';

/**
 * Switching a tool ON names the connection it binds to.
 *
 * The backend refuses an enable without `connection_id` (a default would be
 * chosen from the partner account, i.e. possibly another workspace's Google
 * account). Tool rows never carry their connection id, and the picker only
 * renders when there is more than one choice — so with one connection, the
 * common case, the switch sent `{ enabled: true }` alone and every enable was
 * refused with "connection_id is required to enable a tool".
 */

vi.mock('@clerk/nextjs', () => ({ useAuth: () => ({ getToken: async () => 'token' }) }));
// Tool-sourced writes are ADMIN-only on the backend; these tests read as an
// admin unless one sets `workspaceRole.current` to MEMBER.
const workspaceRole = { current: 'ADMIN' as 'ADMIN' | 'MEMBER' };
vi.mock('@/components/workspace-provider', () => ({
  useWorkspace: () => ({ activeWorkspace: { id: 'ws-1', role: workspaceRole.current } }),
}));

type Call = { path: string; init?: { method?: string; body?: unknown } };
const calls: Call[] = [];
let toolRows: AgentTool[] = [];
let connectionRows: Connection[] = [];

const recordingApi = async (path: string, init?: Call['init']) => {
  calls.push({ path, init });
  if (path.endsWith('/available-connections')) return connectionRows;
  if (path.endsWith('/tools')) return toolRows;
  return { enabled: true };
};

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return { ...actual, useApi: () => recordingApi, useUpload: () => recordingApi };
});

const { ToolsTab } = await import('@/components/agents/tab-tools');

const sheets = (over: Partial<AgentTool> = {}): AgentTool => ({
  toolSlug: 'google_sheets',
  toolName: 'Google Sheets',
  enabled: false,
  connectionStatus: 'ACTIVE',
  providerEmail: 'me@ws.test',
  owned: true,
  ...over,
});

const connection = (id: string, providerEmail: string, toolSlug = 'google_sheets'): Connection => ({
  id,
  toolSlug,
  toolName: 'Google Sheets',
  status: 'ACTIVE',
  providerEmail,
});

const writes = () => calls.filter((c) => c.init?.method === 'PUT');

async function mount() {
  render(<ToolsTab workspaceId="ws-1" agentId="a-1" />);
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function toggle(name: RegExp) {
  await act(async () => {
    fireEvent.click(screen.getByRole('switch', { name }));
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

beforeEach(() => {
  calls.length = 0;
  toolRows = [];
  connectionRows = [];
});
afterEach(() => cleanup());

describe('switching a tool on', () => {
  it('names the only connection there is', async () => {
    toolRows = [sheets()];
    connectionRows = [connection('conn-1', 'me@ws.test')];
    await mount();

    await toggle(/enable google sheets/i);

    expect(writes()).toEqual([
      {
        path: '/api/workspaces/ws-1/agents/a-1/tools/google_sheets',
        init: { method: 'PUT', body: { enabled: true, connection_id: 'conn-1' } },
      },
    ]);
  });

  it('names the connection whose account the row shows, when there are several', async () => {
    toolRows = [sheets({ providerEmail: 'second@ws.test' })];
    connectionRows = [connection('conn-1', 'first@ws.test'), connection('conn-2', 'second@ws.test')];
    await mount();

    await toggle(/enable google sheets/i);

    expect(writes().map((c) => c.init?.body)).toEqual([{ enabled: true, connection_id: 'conn-2' }]);
  });

  it('ignores connections for other tools when choosing', async () => {
    toolRows = [sheets({ providerEmail: null })];
    connectionRows = [connection('cal-1', 'me@ws.test', 'google_calendar'), connection('conn-1', 'me@ws.test')];
    await mount();

    await toggle(/enable google sheets/i);

    expect(writes().map((c) => c.init?.body)).toEqual([{ enabled: true, connection_id: 'conn-1' }]);
  });

  it('asks for a choice instead of writing, when the row cannot say which of several', async () => {
    toolRows = [sheets({ providerEmail: null })];
    connectionRows = [connection('conn-1', 'first@ws.test'), connection('conn-2', 'second@ws.test')];
    await mount();

    await toggle(/enable google sheets/i);

    expect(writes()).toEqual([]);
    expect(screen.getByRole('alert').textContent).toMatch(/choose a connection/i);
  });

  it('switches off without naming a connection', async () => {
    toolRows = [sheets({ enabled: true })];
    connectionRows = [connection('conn-1', 'me@ws.test')];
    await mount();

    await toggle(/enable google sheets/i);

    expect(writes().map((c) => c.init?.body)).toEqual([{ enabled: false }]);
  });
});

describe('a workspace member', () => {
  // Binding, rebinding or unbinding a connection steers a Google account an
  // admin connected, and the backend 403s it. Built-ins stay a member's.
  afterEach(() => {
    workspaceRole.current = 'ADMIN';
  });

  const builtIn = (over: Partial<AgentTool> = {}): AgentTool => ({
    toolSlug: 'end_call',
    toolName: 'End call',
    enabled: false,
    connectionStatus: null,
    providerEmail: null,
    owned: true,
    ...over,
  });

  it('sees a connected tool locked, as words, with the reason', async () => {
    workspaceRole.current = 'MEMBER';
    toolRows = [sheets({ enabled: true })];
    connectionRows = [connection('conn-1', 'me@ws.test')];
    await mount();

    expect(screen.queryByRole('switch', { name: /enable google sheets/i })).toBeNull();
    expect(screen.getByText('Admins only')).toBeTruthy();
    expect(screen.getByText('On')).toBeTruthy();
    expect(
      screen.getByText(
        /only workspace admins can connect, change or switch tools that use a connected google account/i,
      ),
    ).toBeTruthy();
  });

  it('is offered no connection picker, even with several connections', async () => {
    workspaceRole.current = 'MEMBER';
    toolRows = [sheets()];
    connectionRows = [connection('conn-1', 'me@ws.test'), connection('conn-2', 'other@ws.test')];
    await mount();

    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.getByText('me@ws.test')).toBeTruthy();
    expect(writes()).toEqual([]);
  });

  it('can still switch a built-in with no connection', async () => {
    workspaceRole.current = 'MEMBER';
    toolRows = [builtIn({ enabled: true })];
    await mount();

    expect(screen.queryByText(/only workspace admins/i)).toBeNull();
    await toggle(/enable end call/i);

    expect(writes().map((c) => c.init?.body)).toEqual([{ enabled: false }]);
  });

  it('changes nothing for an admin', async () => {
    toolRows = [sheets()];
    connectionRows = [connection('conn-1', 'me@ws.test'), connection('conn-2', 'other@ws.test')];
    await mount();

    expect(screen.getByRole('switch', { name: /enable google sheets/i })).toBeTruthy();
    expect(screen.getByRole('combobox')).toBeTruthy();
    expect(screen.queryByText(/admins only/i)).toBeNull();
    expect(screen.queryByText(/only workspace admins/i)).toBeNull();
  });
});