import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { ApiError } from '@/lib/api';
import type { ActionRun, LifecycleHook } from '@/lib/types';

/**
 * Recent runs, and the inbound side.
 *
 * The runs list is the only thing on this tab that says whether any of the
 * configuration actually WORKS. Everything above it describes intent; this
 * describes what happened, so every one of its absences has to be told apart
 * from every other.
 */

vi.mock('@clerk/nextjs', () => ({ useAuth: () => ({ getToken: async () => 'token' }) }));
// Tool-sourced writes are ADMIN-only on the backend; these tests read as an
// admin unless one sets `workspaceRole.current` to MEMBER.
const workspaceRole = { current: 'ADMIN' as 'ADMIN' | 'MEMBER' };
vi.mock('@/components/workspace-provider', () => ({
  useWorkspace: () => ({ activeWorkspace: { id: 'ws-1', role: workspaceRole.current } }),
}));

vi.mock('@/components/agents/actions/template-field', () => ({
  TemplateField: ({ id, label }: { id: string; label: string }) => (
    <input id={id} aria-label={label} readOnly />
  ),
}));

const routes = new Map<string, unknown | Error>();
const apiMock = vi.fn(async (path: string, init?: { method?: string; body?: unknown }) => {
  void init;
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

/** The envelope the backend answers with: the rows sit under `runs`, beside
 *  a cursor and the window they came from. A bare array is NOT the contract. */
function runs(rows: ActionRun[]) {
  return {
    runs: rows,
    next_cursor: null,
    window: { from: '2026-09-21T00:00:00.000Z', to: '2026-09-22T00:00:00.000Z' },
  };
}

function run(overrides: Partial<ActionRun> = {}): ActionRun {
  return {
    id: 'run-1',
    tool_slug: 'google_sheets',
    fn: 'pre_call_lookup_row',
    status: 'OK',
    upstream_code: null,
    latency_ms: 240,
    error: null,
    created_at: new Date().toISOString(),
    ...overrides,
  };
}

function hook(overrides: Partial<LifecycleHook> = {}): LifecycleHook {
  return {
    id: 'hook-1',
    stage: 'pre_call',
    position: 0,
    name: 'Leads sheet',
    source: 'google_sheets · lookup_row',
    expose_as: 'lead',
    supplies: [],
    required: false,
    timeout_ms: null,
    enabled: true,
    owned: true,
    tool_slug: 'google_sheets',
    tool_fn: 'lookup_row',
    input: {},
    ...overrides,
  };
}

async function mount(side?: 'inbound') {
  render(
    <VariablesTab
      workspaceId="ws-1"
      agentId="a-1"
      variables={[]}
      extractionKeys={[]}
      side={side}
    />,
  );
  await settle();
}

beforeEach(() => {
  routes.clear();
  apiMock.mockClear();
  routes.set('/lifecycle-hooks', [hook()]);
});

afterEach(() => cleanup());

describe('recent runs', () => {
  it('shows what ran, how it went and how long it took', async () => {
    routes.set('/action-runs', runs([run()]));
    await mount();

    const list = screen.getByRole('list', { name: /recent runs/i });
    expect(within(list).getByText(/lookup_row/)).toBeTruthy();
    expect(within(list).getByText('OK')).toBeTruthy();
    expect(within(list).getByText(/240\s*ms/)).toBeTruthy();
  });

  it('carries the reason a run failed, which is the whole point of the list', async () => {
    routes.set(
      '/action-runs',
      runs([run({ status: 'UPSTREAM_ERROR', error: 'The sheet was not found', latency_ms: null })]),
    );
    await mount();

    expect(screen.getByText('The sheet was not found')).toBeTruthy();
  });

  it('calls a skipped run skipped, and does not colour it as a failure', async () => {
    routes.set('/action-runs', runs([run({ status: 'SKIPPED' })]));
    await mount();

    // A skip is the conditions working. Rendered beside a failure it would
    // have somebody debugging an action that is behaving exactly as asked.
    const pill = screen.getByText('Skipped');
    expect(pill.className).not.toContain('danger');
  });

  it('says the window is empty rather than that nothing has ever run', async () => {
    routes.set('/action-runs', runs([]));
    await mount();

    // "No runs" would be a claim about the agent's whole life, made from a
    // day of it — and the platform only keeps thirty days either way. Matched
    // on the sentence, since the panel's own subtitle names the window too.
    expect(screen.getByText(/Nothing ran in the last 24 hours/i)).toBeTruthy();
    expect(screen.getByText(/30 days/i)).toBeTruthy();
  });

  it('renders a bare array as nothing ran, rather than reading it as the rows', async () => {
    // The old shape. The backend answers an envelope, and a build that read
    // the response itself as the list would iterate the envelope's keys —
    // or, handed this, paint rows the contract never promised. Neither is
    // what the component expects: this must be the empty window, not a
    // throw and not a list.
    routes.set('/action-runs', [run()]);
    await mount();

    expect(screen.queryByRole('list', { name: /recent runs/i })).toBeNull();
    expect(screen.getByText(/Nothing ran in the last 24 hours/i)).toBeTruthy();
  });

  it('reports a failed read as a failure, not as an empty window', async () => {
    routes.set('/action-runs', new ApiError('UPSTREAM_ERROR', 'busy', 502));
    await mount();

    expect(screen.getByRole('alert')).toBeTruthy();
    expect(screen.queryByText(/Nothing ran in the last 24 hours/i)).toBeNull();
  });

  it('does not take the actions down with it when it fails', async () => {
    routes.set('/action-runs', new ApiError('UPSTREAM_ERROR', 'busy', 502));
    await mount();

    // Two reads, two failures, two consequences. A history that could not be
    // read says nothing about whether the configuration above it is correct.
    expect(screen.getByRole('list', { name: 'Pre-call actions' })).toBeTruthy();
  });
});

describe('the inbound face, before the platform release', () => {
  it('says the actions are not editable yet, rather than showing broken controls', async () => {
    routes.set(
      '/lifecycle-hooks',
      new ApiError('INBOUND_ACTIONS_UNAVAILABLE', 'Not available', 501),
    );
    await mount('inbound');

    expect(screen.getByText(/become editable after the next platform update/i)).toBeTruthy();
  });

  it('offers nothing to add while it is unavailable', async () => {
    routes.set(
      '/lifecycle-hooks',
      new ApiError('INBOUND_ACTIONS_UNAVAILABLE', 'Not available', 501),
    );
    await mount('inbound');

    expect(screen.queryByRole('button', { name: /add a pre-call action/i })).toBeNull();
  });

  it('is a stated gap, not the tab’s ordinary failure state', async () => {
    routes.set(
      '/lifecycle-hooks',
      new ApiError('INBOUND_ACTIONS_UNAVAILABLE', 'Not available', 501),
    );
    await mount('inbound');

    // "Try again" on a feature that has not shipped is a button that can
    // never work, and it reads as an outage rather than as a release date.
    expect(screen.queryByRole('button', { name: /try again/i })).toBeNull();
  });

  it('still reports an ordinary failure as one', async () => {
    routes.set('/lifecycle-hooks', new ApiError('UPSTREAM_ERROR', 'busy', 502));
    await mount('inbound');

    expect(screen.getByRole('button', { name: /try again/i })).toBeTruthy();
    expect(screen.queryByText(/next platform update/i)).toBeNull();
  });
});

describe('a write whose inbound copy did not follow', () => {
  it('says the save landed and the copy did not, rather than reporting success', async () => {
    routes.set('/lifecycle-hooks/hook-1', {
      inboundActionsSynced: false,
      inboundActionsError: 'the face is not reachable',
    });
    await mount();

    fireEvent.click(screen.getByRole('button', { name: /more actions/i }));
    fireEvent.click(screen.getByRole('menuitem', { name: /^pause$/i }));
    await settle();

    // Reported as neither a success nor a failure, because it is neither: the
    // agent's own actions changed and its inbound face's did not, and only
    // one of those is what the reader asked for.
    expect(screen.getByRole('alert').textContent).toMatch(/inbound copy was not updated/i);
    expect(screen.getByRole('alert').textContent).toContain('the face is not reachable');
  });

  it('does not double the full stop when the reason already ends in one', async () => {
    // The 501's own message ends in a period; the notice adds its own.
    routes.set('/lifecycle-hooks/hook-1', {
      inboundActionsSynced: false,
      inboundActionsError: 'The inbound actions release is not out.',
    });
    await mount();

    fireEvent.click(screen.getByRole('button', { name: /more actions/i }));
    fireEvent.click(screen.getByRole('menuitem', { name: /^pause$/i }));
    await settle();

    const text = screen.getByRole('alert').textContent ?? '';
    expect(text).toContain('release is not out. The next');
    expect(text).not.toMatch(/\.\./);
  });

  it('says nothing when the copy did follow', async () => {
    routes.set('/lifecycle-hooks/hook-1', { inboundActionsSynced: true });
    await mount();

    fireEvent.click(screen.getByRole('button', { name: /more actions/i }));
    fireEvent.click(screen.getByRole('menuitem', { name: /^pause$/i }));
    await settle();

    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says nothing on a backend that does not mirror at all', async () => {
    // An agent with no face, or a backend that predates the mirror. An absent
    // flag is not a failed sync, and reporting one would put a warning on
    // every save in the product.
    routes.set('/lifecycle-hooks/hook-1', {});
    await mount();

    fireEvent.click(screen.getByRole('button', { name: /more actions/i }));
    fireEvent.click(screen.getByRole('menuitem', { name: /^pause$/i }));
    await settle();

    expect(screen.queryByRole('alert')).toBeNull();
  });
});
