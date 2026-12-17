import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import type { LifecycleHook } from '@/lib/types';

/**
 * Ownership on the Variables & actions tab.
 *
 * The tab used to be a read-only mirror of Pineyard-staff configuration, so it
 * showed every action as a summary and none of its input. Now a workspace
 * configures its own actions, and the backend says which rows those are:
 * `owned: true` carries the action's `input`, its source ids and its
 * conditions; `owned: false` is a staff-bound row that keeps today's summary
 * shape and every write to which 404s.
 *
 * The claim worth pinning is that the two are told apart on sight. A row the
 * reader cannot change that looks exactly like one they can is a promise the
 * next click breaks.
 */

vi.mock('@clerk/nextjs', () => ({ useAuth: () => ({ getToken: async () => 'token' }) }));
// Tool-sourced writes are ADMIN-only on the backend; these tests read as an
// admin unless one sets `workspaceRole.current` to MEMBER.
const workspaceRole = { current: 'ADMIN' as 'ADMIN' | 'MEMBER' };
vi.mock('@/components/workspace-provider', () => ({
  useWorkspace: () => ({ activeWorkspace: { id: 'ws-1', role: workspaceRole.current } }),
}));

/**
 * Path-aware rather than a queue: the tab reads several endpoints and their
 * order is an implementation detail. A FIFO of responses makes every later
 * test fail the moment a read is added, and — worse — can answer the hooks
 * read with the connections payload and still look green.
 */
const routes = new Map<string, unknown | Error>();
const apiMock = vi.fn(async (path: string) => {
  // **Matched as a SUFFIX of the path, with the query stripped.**
  // `/lifecycle-hooks` is a prefix of both `/lifecycle-hooks/hook-1` and
  // `/lifecycle-hooks/hook-1/preview`, so any "contains" rule answers every
  // write and every preview with the LIST — and a test asserting a failure
  // then passes against a success, which is the worst shape a harness can
  // have. Neither does "longest wins" help: `/lifecycle-hooks` is longer than
  // `/preview`.
  const route = path.split('?')[0]!;
  const match = [...routes.entries()].find(([fragment]) => route.endsWith(fragment));

  const response = match?.[1];
  if (response instanceof Error) throw response;
  return response ?? [];
});

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return { ...actual, useApi: () => apiMock, useUpload: () => apiMock };
});

const { VariablesTab } = await import('@/components/agents/tab-variables');

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

function hook(overrides: Partial<LifecycleHook> = {}): LifecycleHook {
  return {
    id: 'hook-1',
    stage: 'pre_call',
    position: 0,
    name: 'Leads sheet',
    source: 'google_sheets · lookup_row',
    expose_as: 'lead',
    supplies: ['lead', 'business_name'],
    required: false,
    timeout_ms: 3000,
    enabled: true,
    ...overrides,
  };
}

function ownedSheetHook(overrides: Partial<LifecycleHook> = {}): LifecycleHook {
  return hook({
    owned: true,
    tool_slug: 'google_sheets',
    tool_fn: 'lookup_row',
    input: {
      spreadsheet_id: 'sheet-abc',
      sheet_name: 'Leads',
      match_column: 'Phone',
      match_value: '{{callee_phone}}',
      columns: [{ header: 'Business', variable: 'business_name' }],
    },
    ...overrides,
  });
}

beforeEach(() => {
  routes.clear();
  apiMock.mockClear();
});

afterEach(() => cleanup());

describe('an action the workspace owns', () => {
  it('shows what it is configured to do, not just that it exists', async () => {
    routes.set('/lifecycle-hooks', [ownedSheetHook()]);

    render(<VariablesTab workspaceId="ws-1" agentId="a-1" variables={[]} extractionKeys={[]} />);
    await settle();

    // The sheet and tab it reads — the two facts that say WHICH sheet, and
    // which the summary shape could never carry. Matched exactly, so the
    // action's own name ("Leads sheet") cannot stand in for the tab's.
    expect(screen.getByText('Leads')).toBeTruthy();
    expect(screen.getByText('sheet-abc')).toBeTruthy();
  });

  it('is not labelled as somebody else’s configuration', async () => {
    routes.set('/lifecycle-hooks', [ownedSheetHook()]);

    render(<VariablesTab workspaceId="ws-1" agentId="a-1" variables={[]} extractionKeys={[]} />);
    await settle();

    expect(screen.queryByText(/Configured by Pineyard/i)).toBeNull();
  });

  it('names the values it waits for before it will run', async () => {
    routes.set('/lifecycle-hooks', [
      hook({
        id: 'h-post',
        stage: 'post_call',
        name: 'Book the callback',
        source: 'google_calendar · create_event',
        owned: true,
        tool_slug: 'google_calendar',
        tool_fn: 'create_event',
        supplies: [],
        input: { summary: 'Callback', start: '{{extraction.callback_at}}' },
        skip_unless: ['extraction.callback_at'],
      }),
    ]);

    render(<VariablesTab workspaceId="ws-1" agentId="a-1" variables={[]} extractionKeys={[]} />);
    await settle();

    // A conditional action that is silent about its condition reads, on the
    // four calls in five where it skips, as an action that is broken.
    // Exactly the chip, not the `{{…}}` inside the rendered template beside
    // it: the condition is the claim, and the template merely mentions it.
    expect(screen.getByText('extraction.callback_at')).toBeTruthy();
    expect(screen.getByText(/only when/i)).toBeTruthy();
  });
});

describe('an action the Pineyard team configured', () => {
  it('says so, and keeps today’s summary shape', async () => {
    routes.set('/lifecycle-hooks', [hook({ owned: false })]);

    render(<VariablesTab workspaceId="ws-1" agentId="a-1" variables={[]} extractionKeys={[]} />);
    await settle();

    const actions = screen.getByRole('list', { name: 'Pre-call actions' });
    expect(within(actions).getByText(/Configured by Pineyard/i)).toBeTruthy();
    // Still on the list: the agent really does run it, and hiding it is the
    // failure this tab was built to fix.
    expect(within(actions).getByText('Leads sheet')).toBeTruthy();
  });

  it('offers nothing to change about it', async () => {
    routes.set('/lifecycle-hooks', [hook({ owned: false })]);

    render(<VariablesTab workspaceId="ws-1" agentId="a-1" variables={[]} extractionKeys={[]} />);
    await settle();

    const row = screen.getByRole('list', { name: 'Pre-call actions' });
    expect(within(row).queryByRole('button', { name: /leads sheet/i })).toBeNull();
  });
});

describe('a backend that has not shipped ownership yet', () => {
  it('treats an absent flag as not owned rather than as owned', async () => {
    // This app deploys ahead of the backend. `owned` absent is a payload from
    // before the field existed, where every row was staff configuration —
    // reading it as owned would offer edits that 404.
    routes.set('/lifecycle-hooks', [hook()]);

    render(<VariablesTab workspaceId="ws-1" agentId="a-1" variables={[]} extractionKeys={[]} />);
    await settle();

    expect(screen.getByText(/Configured by Pineyard/i)).toBeTruthy();
  });
});

describe('the inbound side', () => {
  it('reads the face’s own actions rather than the base agent’s', async () => {
    routes.set('/lifecycle-hooks', [hook({ owned: true })]);

    render(
      <VariablesTab
        workspaceId="ws-1"
        agentId="a-1"
        variables={[]}
        extractionKeys={[]}
        side="inbound"
      />,
    );
    await settle();

    const paths = apiMock.mock.calls.map(([path]) => String(path));
    expect(paths.some((path) => path.includes('side=inbound'))).toBe(true);
  });

  it('asks for the base agent’s actions when no side is named', async () => {
    routes.set('/lifecycle-hooks', [hook({ owned: true })]);

    render(<VariablesTab workspaceId="ws-1" agentId="a-1" variables={[]} extractionKeys={[]} />);
    await settle();

    const paths = apiMock.mock.calls.map(([path]) => String(path));
    expect(paths.some((path) => path.includes('side='))).toBe(false);
  });
});
