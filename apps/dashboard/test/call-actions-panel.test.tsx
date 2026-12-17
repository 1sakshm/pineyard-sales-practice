import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ActionRun, CallActions } from '@/lib/types';

/**
 * The actions that ran around one call.
 *
 * Every test here is about a claim rather than about layout. The panel answers
 * "did the sheet get written?", and the three ways it can have nothing to show
 * — the platform was unreachable, the call was never placed, the call ran and
 * no action fired — are three different answers. Rendering any of them as the
 * others tells an operator something false about their own integration, which
 * is the one thing this panel exists not to do.
 */

class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

const api = vi.fn();

vi.mock('@/lib/api', () => ({
  useApi: () => api,
  API_BASE: 'http://backend.test',
  ApiError,
}));

function run(overrides: Partial<ActionRun> = {}): ActionRun {
  return {
    id: 'run-1',
    tool_slug: 'google_sheets',
    fn: 'pre_call_lookup_row',
    status: 'OK',
    upstream_code: null,
    latency_ms: 240,
    error: null,
    created_at: '2026-09-21T10:00:00.000Z',
    ...overrides,
  };
}

/** Answers the actions read, whatever path it is asked for. */
function serves(payload: CallActions) {
  api.mockImplementation(async () => payload);
}

async function mount(agentId: string | null = 'agent-1') {
  const { CallActionsPanel } = await import('@/components/calls/call-actions-panel');
  return render(
    <CallActionsPanel workspaceId="ws-1" callId="call-1" agentId={agentId} />,
  );
}

beforeEach(() => {
  api.mockReset();
});

afterEach(() => {
  cleanup();
});

describe('CallActionsPanel — what ran', () => {
  it('reads the actions for this call in this workspace', async () => {
    serves({ runs: [run()] });
    await mount();

    await waitFor(() =>
      expect(api).toHaveBeenCalledWith('/api/workspaces/ws-1/calls/call-1/actions'),
    );
  });

  it('splits the runs into what ran before the call and what ran after it', async () => {
    serves({
      runs: [
        run({ id: 'a', fn: 'pre_call_lookup_row' }),
        run({ id: 'b', fn: 'post_call_append_extraction' }),
      ],
    });
    await mount();

    const before = await screen.findByRole('list', { name: /before the call/i });
    const after = screen.getByRole('list', { name: /after the call/i });

    expect(before.textContent).toContain('Look up a row');
    expect(before.textContent).not.toContain('Append');
    expect(after.textContent).toContain('Append');
    expect(after.textContent).not.toContain('Look up a row');
  });

  it('does not draw a group the call has no runs for', async () => {
    // A heading over nothing reads as an action that ran and produced no row.
    serves({ runs: [run({ fn: 'pre_call_lookup_row' })] });
    await mount();

    await screen.findByRole('list', { name: /before the call/i });
    expect(screen.queryByRole('list', { name: /after the call/i })).toBeNull();
  });

  it('names an action this build does not know by its own function name', async () => {
    serves({ runs: [run({ fn: 'post_call_ship_a_parrot' })] });
    await mount();

    expect(await screen.findByText('Ship a parrot')).toBeTruthy();
  });

  it('keeps a run whose stage it cannot read rather than dropping it', async () => {
    // The platform's stage vocabulary can grow without this dashboard
    // deploying. A run filtered into neither group would vanish from a panel
    // whose entire claim is "this is what ran".
    serves({
      runs: [
        run({ id: 'a', fn: 'mid_call_transfer' }),
        run({ id: 'b', fn: 'mid_call_transfer_skipped', status: 'SKIPPED' }),
      ],
    });
    await mount();

    const other = await screen.findByRole('list', { name: /around the call/i });
    expect(other.textContent).toContain('Mid call transfer');
    // The skip suffix is the status, and the pill already says so — in this
    // group as much as in the two the build knows.
    expect(screen.queryByText(/Mid call transfer skipped/i)).toBeNull();
  });

  it('names a skipped run by the action that stood down', async () => {
    // The platform logs a skip as `<fn>_skipped`. That suffix is the status,
    // which the pill already says; the name column must still read as the
    // action the operator configured, not "Lookup row skipped".
    serves({ runs: [run({ fn: 'pre_call_lookup_row_skipped', status: 'SKIPPED' })] });
    await mount();

    const before = await screen.findByRole('list', { name: /before the call/i });
    expect(before.textContent).toContain('Look up a row');
    expect(before.textContent).toContain('Skipped');
    expect(screen.queryByText(/Lookup row skipped/i)).toBeNull();
  });

  it('shows how each run ended', async () => {
    serves({ runs: [run({ status: 'OK' }), run({ id: 'b', status: 'DENIED' })] });
    await mount();

    expect(await screen.findByText('OK')).toBeTruthy();
    expect(screen.getByText('Denied')).toBeTruthy();
  });

  it('shows how long a run took', async () => {
    serves({ runs: [run({ latency_ms: 240 }), run({ id: 'b', latency_ms: 1500 })] });
    await mount();

    expect(await screen.findByText('240 ms')).toBeTruthy();
    expect(screen.getByText('1.5 s')).toBeTruthy();
  });

  it('prints no duration for a run the platform did not time', async () => {
    // Never "0 ms": that asserts an action that returned instantly, which is a
    // different fact from one nobody measured.
    serves({ runs: [run({ latency_ms: null })] });
    await mount();

    await screen.findByText('Look up a row');
    expect(screen.queryByText(/\bms\b/)).toBeNull();
    expect(screen.queryByText('0 ms')).toBeNull();
  });

  it('shows when each run happened, in the reader\'s own clock', async () => {
    // A post-call run can land up to an hour after the call ended, so the
    // call's own start time does not say when the sheet was written.
    serves({ runs: [run({ created_at: '2026-09-21T10:00:00.000Z' })] });
    await mount();

    const at = await screen.findByText(new Date('2026-09-21T10:00:00.000Z').toLocaleString());
    expect(at.tagName).toBe('TIME');
    expect(at.getAttribute('datetime')).toBe('2026-09-21T10:00:00.000Z');
  });

  it('prints no time for a run the platform did not stamp', async () => {
    serves({ runs: [run({ created_at: null })] });
    await mount();

    await screen.findByText('Look up a row');
    expect(document.querySelector('time')).toBeNull();
  });

  it('carries the reason a run failed', async () => {
    serves({
      runs: [
        run({ status: 'UPSTREAM_ERROR', error: 'The spreadsheet could not be opened.' }),
      ],
    });
    await mount();

    expect(await screen.findByText(/spreadsheet could not be opened/i)).toBeTruthy();
  });

  it('carries the upstream code an operator would quote to support', async () => {
    serves({ runs: [run({ status: 'UPSTREAM_ERROR', error: 'Refused.', upstream_code: 403 })] });
    await mount();

    expect(await screen.findByText('403')).toBeTruthy();
  });

  it('renders the backend-authored skip sentence as given, without a second prefix', async () => {
    // SKIPPED is not a failure — the action was configured to stand down when
    // a value it needs is empty. The backend writes that sentence itself,
    // "Skipped: <path> was empty", and the panel must print it once: a second
    // "Skipped:" in front reads as a fault that is not there.
    serves({
      runs: [run({ status: 'SKIPPED', error: 'Skipped: extraction.callback_at was empty' })],
    });
    await mount();

    expect(await screen.findByText('Skipped: extraction.callback_at was empty')).toBeTruthy();
    expect(screen.queryByText(/Skipped: Skipped:/)).toBeNull();
  });

  it("renders a skipped run's own message as given when the platform wrote one", async () => {
    // The backend forwards the platform's message ahead of its own sentence.
    // Whatever arrives is the sentence; this panel does not rewrite it.
    serves({ runs: [run({ status: 'SKIPPED', error: 'No row matched the lookup key.' })] });
    await mount();

    expect(await screen.findByText('No row matched the lookup key.')).toBeTruthy();
    expect(screen.queryByText(/Skipped: No row/)).toBeNull();
  });

  it('says only that it was skipped when no reason came with it', async () => {
    serves({ runs: [run({ status: 'SKIPPED', error: null })] });
    await mount();

    await screen.findByText('Skipped');
    expect(screen.queryByText(/Skipped:/)).toBeNull();
  });
});

describe('describeRun — a name for every run', () => {
  it('names a run whose function is only the skip suffix "Unnamed action", never blank', async () => {
    const { describeRun } = await import('@/components/calls/call-actions-panel');
    expect(describeRun('_skipped')).toEqual({ group: 'other', name: 'Unnamed action' });
  });

  it('names a run whose function is only a stage prefix "Unnamed action", in that stage', async () => {
    const { describeRun } = await import('@/components/calls/call-actions-panel');
    expect(describeRun('pre_call_')).toEqual({ group: 'before', name: 'Unnamed action' });
    expect(describeRun('post_call__skipped')).toEqual({ group: 'after', name: 'Unnamed action' });
  });

  it('uses the known names for a run with no stage, skipped or not', async () => {
    const { describeRun } = await import('@/components/calls/call-actions-panel');
    expect(describeRun('lookup_row_skipped')).toEqual({ group: 'other', name: 'Look up a row' });
    expect(describeRun('append_row')).toEqual({ group: 'other', name: 'Append a row' });
  });

  it('draws a blank-named run with a name a reader can see', async () => {
    serves({ runs: [run({ fn: 'pre_call_', status: 'OK' })] });
    await mount();

    const before = await screen.findByRole('list', { name: /before the call/i });
    expect(before.textContent).toContain('Unnamed action');
  });
});

describe('CallActionsPanel — the three ways there is nothing to show', () => {
  it('says the call was never placed, rather than that nothing ran', async () => {
    serves({ runs: [], reason: 'not_placed' });
    await mount();

    expect(await screen.findByText(/never placed, so no actions ran/i)).toBeTruthy();
    // The other sentence would send somebody to debug an integration that was
    // never reached, because there was never a call to reach it.
    expect(screen.queryByText(/No actions ran around this call/i)).toBeNull();
  });

  it('says nothing ran, on a call that was placed and fired no action', async () => {
    serves({ runs: [] });
    await mount();

    expect(await screen.findByText(/No actions ran around this call/i)).toBeTruthy();
    expect(screen.queryByText(/never placed/i)).toBeNull();
  });

  it('renders a failed read as an error with a retry, never as an empty list', async () => {
    api.mockRejectedValue(new ApiError('UPSTREAM_ERROR', 'boom', 502));
    await mount();

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/could not load/i);
    expect(screen.getByRole('button', { name: /try again/i })).toBeTruthy();

    // Neither empty sentence. Both are claims about the customer's call that
    // an unreachable platform gives us no standing to make.
    expect(screen.queryByText(/No actions ran around this call/i)).toBeNull();
    expect(screen.queryByText(/never placed/i)).toBeNull();
    expect(screen.queryAllByRole('list')).toHaveLength(0);
  });

  it('is loading before it is anything else', async () => {
    // Left to fall through to the empty state, an in-flight read asserts "no
    // actions ran" for as long as the platform takes to answer.
    let settle: (value: CallActions) => void = () => {};
    api.mockImplementation(() => new Promise<CallActions>((resolve) => (settle = resolve)));
    await mount();

    expect(screen.getByText(/loading actions/i)).toBeTruthy();
    expect(screen.queryByText(/No actions ran around this call/i)).toBeNull();

    settle({ runs: [] });
    expect(await screen.findByText(/No actions ran around this call/i)).toBeTruthy();
  });

  it('goes back to loading on a retry, rather than showing the empty state first', async () => {
    api.mockRejectedValueOnce(new ApiError('UPSTREAM_ERROR', 'boom', 502));
    await mount();

    await screen.findByRole('alert');

    let settle: (value: CallActions) => void = () => {};
    api.mockImplementation(() => new Promise<CallActions>((resolve) => (settle = resolve)));
    fireEvent.click(screen.getByRole('button', { name: /try again/i }));

    expect(await screen.findByText(/loading actions/i)).toBeTruthy();
    expect(screen.queryByText(/No actions ran around this call/i)).toBeNull();

    settle({ runs: [run()] });
    expect(await screen.findByText('Look up a row')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('drops the rows it was showing when a fresh read fails', async () => {
    // Runs left on screen under a failed read for a *different* call attribute
    // one call's integration log to another.
    //
    // Rerendered in place rather than remounted: a remount starts from empty
    // state and would pass however the component behaves, which is a test
    // that asserts nothing. The panel has to survive the call id changing
    // underneath it, because that is what the page does when the reader
    // pages from one call to the next.
    serves({ runs: [run()] });
    const { CallActionsPanel } = await import('@/components/calls/call-actions-panel');
    const { rerender } = render(
      <CallActionsPanel workspaceId="ws-1" callId="call-1" agentId="agent-1" />,
    );
    await screen.findByText('Look up a row');

    api.mockRejectedValue(new ApiError('UPSTREAM_ERROR', 'boom', 502));
    rerender(<CallActionsPanel workspaceId="ws-1" callId="call-2" agentId="agent-1" />);

    await screen.findByRole('alert');
    expect(screen.queryByText('Look up a row')).toBeNull();
  });
});

describe('CallActionsPanel — a call the log does not cover', () => {
  // The backend answers 200 with an empty list and a `reason` when there is
  // nothing it could have looked up. Each is a quiet fact about the call, not
  // a fault: no alert, and no "Try again" that can only ever get the same
  // answer back.
  function expectQuiet() {
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('button', { name: /try again/i })).toBeNull();
    expect(screen.queryByText(/No actions ran around this call/i)).toBeNull();
  }

  it('says actions are not recorded for a call the log does not track', async () => {
    serves({ runs: [], reason: 'not_tracked' });
    await mount();

    expect(await screen.findByText('Actions aren’t recorded for this call.')).toBeTruthy();
    expectQuiet();
  });

  it('says the call is older than the log, for a call outside its window', async () => {
    serves({ runs: [], reason: 'outside_window' });
    await mount();

    expect(await screen.findByText(/older than the actions log goes back/i)).toBeTruthy();
    expectQuiet();
  });

  it('says something neutral for a reason this build does not know', async () => {
    // The reason set is the backend's and grows without this app deploying.
    // An unknown reason is still "there is nothing to show", never "no action
    // fired", which is a claim about the integration.
    serves({ runs: [], reason: 'some_reason_from_the_future' });
    await mount();

    expect(await screen.findByText('Actions can’t be shown for this call.')).toBeTruthy();
    expectQuiet();
    expect(screen.queryByText(/some_reason_from_the_future/)).toBeNull();
  });

  it('reads a JSON 404 as a call the log does not track, without a retry', async () => {
    // Deploy skew: a backend from before inbound calls were answered 404s them.
    api.mockRejectedValue(new ApiError('NOT_FOUND', 'Call not found.', 404));
    await mount();

    expect(await screen.findByText('Actions aren’t recorded for this call.')).toBeTruthy();
    expectQuiet();
  });

  it('reads a RESOURCE_NOT_FOUND 404 the same way', async () => {
    api.mockRejectedValue(new ApiError('RESOURCE_NOT_FOUND', 'Not found.', 404));
    await mount();

    expect(await screen.findByText('Actions aren’t recorded for this call.')).toBeTruthy();
    expectQuiet();
  });

  it('reads an HTML 404 — a backend with no such route — the same way', async () => {
    // `useApi` cannot parse an HTML body and reports it as INTERNAL_ERROR
    // carrying the status. The status is the fact; the code is a guess.
    api.mockRejectedValue(
      new ApiError('INTERNAL_ERROR', 'Unexpected response (HTTP 404).', 404),
    );
    await mount();

    expect(await screen.findByText('Actions aren’t recorded for this call.')).toBeTruthy();
    expectQuiet();
  });

  it('still offers a retry on a 500', async () => {
    api.mockRejectedValue(new ApiError('INTERNAL_ERROR', 'Unexpected response (HTTP 500).', 500));
    await mount();

    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByRole('button', { name: /try again/i })).toBeTruthy();
  });

  it('still offers a retry when the backend could not be reached', async () => {
    api.mockRejectedValue(new ApiError('NETWORK_ERROR', 'Could not reach the API.', 0));
    await mount();

    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByRole('button', { name: /try again/i })).toBeTruthy();
  });

  it('shows a refusal as an error with no retry, since a retry gets the same refusal', async () => {
    api.mockRejectedValue(new ApiError('FORBIDDEN', 'You do not have access.', 403));
    await mount();

    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /try again/i })).toBeNull();
    expect(screen.queryByText(/No actions ran around this call/i)).toBeNull();
  });
});

describe('CallActionsPanel — a response for the call it was asked about', () => {
  // Two reads in flight at once, the older one answering last. Without the
  // currency guard the late answer wins, and the page shows one call's
  // integration log under another call's heading — or another workspace's.
  //
  // Rerendered in place, not remounted, because that is how the page moves
  // between calls; a remount would start from empty state and pass however
  // the guard behaves.
  type Settle = { resolve: (value: CallActions) => void; reject: (err: unknown) => void };

  function pendingByPath() {
    const pending = new Map<string, Settle>();
    api.mockImplementation(
      (path: string) =>
        new Promise<CallActions>((resolve, reject) => {
          pending.set(path, { resolve, reject });
        }),
    );
    return pending;
  }

  const flush = () => new Promise((r) => setTimeout(r, 20));

  it('ignores a late answer for the call it has since left', async () => {
    const pending = pendingByPath();
    const { CallActionsPanel } = await import('@/components/calls/call-actions-panel');
    const { rerender } = render(
      <CallActionsPanel workspaceId="ws-1" callId="call-1" agentId="agent-1" />,
    );
    await waitFor(() => expect(pending.has('/api/workspaces/ws-1/calls/call-1/actions')).toBe(true));

    rerender(<CallActionsPanel workspaceId="ws-1" callId="call-2" agentId="agent-1" />);
    await waitFor(() => expect(pending.has('/api/workspaces/ws-1/calls/call-2/actions')).toBe(true));

    pending.get('/api/workspaces/ws-1/calls/call-2/actions')!.resolve({
      runs: [run({ id: 'b', fn: 'pre_call_append_row' })],
    });
    expect(await screen.findByText('Append a row')).toBeTruthy();

    pending.get('/api/workspaces/ws-1/calls/call-1/actions')!.resolve({
      runs: [run({ id: 'a', fn: 'pre_call_lookup_row' })],
    });
    await flush();

    expect(screen.queryByText('Look up a row')).toBeNull();
    expect(screen.getByText('Append a row')).toBeTruthy();
  });

  it('ignores a late answer from the workspace it has since left', async () => {
    // The same call id under another workspace is a different customer's log.
    const pending = pendingByPath();
    const { CallActionsPanel } = await import('@/components/calls/call-actions-panel');
    const { rerender } = render(
      <CallActionsPanel workspaceId="ws-1" callId="call-1" agentId="agent-1" />,
    );
    await waitFor(() => expect(pending.has('/api/workspaces/ws-1/calls/call-1/actions')).toBe(true));

    rerender(<CallActionsPanel workspaceId="ws-2" callId="call-1" agentId="agent-1" />);
    await waitFor(() => expect(pending.has('/api/workspaces/ws-2/calls/call-1/actions')).toBe(true));

    pending.get('/api/workspaces/ws-2/calls/call-1/actions')!.resolve({
      runs: [run({ id: 'b', fn: 'pre_call_append_row' })],
    });
    expect(await screen.findByText('Append a row')).toBeTruthy();

    pending.get('/api/workspaces/ws-1/calls/call-1/actions')!.resolve({
      runs: [run({ id: 'a', fn: 'pre_call_lookup_row' })],
    });
    await flush();

    expect(screen.queryByText('Look up a row')).toBeNull();
    expect(screen.getByText('Append a row')).toBeTruthy();
  });

  it('stays loading when the stale read settles before the current one', async () => {
    // The reverse order. If the stale answer is allowed to end the loading
    // state, the panel falls through to "No actions ran around this call"
    // under the newer call while that call's read is still in flight — the
    // empty-list lie this panel exists to prevent.
    const pending = pendingByPath();
    const { CallActionsPanel } = await import('@/components/calls/call-actions-panel');
    const { rerender } = render(
      <CallActionsPanel workspaceId="ws-1" callId="call-1" agentId="agent-1" />,
    );
    await waitFor(() => expect(pending.has('/api/workspaces/ws-1/calls/call-1/actions')).toBe(true));

    rerender(<CallActionsPanel workspaceId="ws-1" callId="call-2" agentId="agent-1" />);
    await waitFor(() => expect(pending.has('/api/workspaces/ws-1/calls/call-2/actions')).toBe(true));

    pending.get('/api/workspaces/ws-1/calls/call-1/actions')!.resolve({
      runs: [run({ id: 'a', fn: 'pre_call_lookup_row' })],
    });
    await flush();

    expect(screen.getByText(/Loading actions/i)).toBeTruthy();
    expect(screen.queryByText(/No actions ran/i)).toBeNull();
    expect(screen.queryByText('Look up a row')).toBeNull();
  });

  it('ignores a late failure for the call it has since left', async () => {
    // The stale read failing is not this call's read failing. An error here
    // would hide rows that loaded fine behind "could not load".
    const pending = pendingByPath();
    const { CallActionsPanel } = await import('@/components/calls/call-actions-panel');
    const { rerender } = render(
      <CallActionsPanel workspaceId="ws-1" callId="call-1" agentId="agent-1" />,
    );
    await waitFor(() => expect(pending.has('/api/workspaces/ws-1/calls/call-1/actions')).toBe(true));

    rerender(<CallActionsPanel workspaceId="ws-1" callId="call-2" agentId="agent-1" />);
    await waitFor(() => expect(pending.has('/api/workspaces/ws-1/calls/call-2/actions')).toBe(true));

    pending.get('/api/workspaces/ws-1/calls/call-2/actions')!.resolve({
      runs: [run({ id: 'b', fn: 'pre_call_append_row' })],
    });
    expect(await screen.findByText('Append a row')).toBeTruthy();

    pending.get('/api/workspaces/ws-1/calls/call-1/actions')!.reject(
      new ApiError('UPSTREAM_ERROR', 'boom', 502),
    );
    await flush();

    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText('Append a row')).toBeTruthy();
  });
});

describe('CallActionsPanel — deploy skew', () => {
  it('says nothing ran rather than crashing when the backend sends no runs field', async () => {
    // This app deploys ahead of the backend that serves the route. A panel
    // that throws takes the whole call detail page down with it.
    serves({} as CallActions);
    await mount();

    expect(await screen.findByText(/No actions ran around this call/i)).toBeTruthy();
  });

  it('survives a null runs list', async () => {
    serves({ runs: null });
    await mount();

    expect(await screen.findByText(/No actions ran around this call/i)).toBeTruthy();
  });
});

describe('CallActionsPanel — where these are configured', () => {
  it('links its header to the agent tab that owns the actions', async () => {
    serves({ runs: [] });
    await mount('agent-7');

    const link = await screen.findByRole('link', { name: /agent actions/i });
    expect(link.getAttribute('href')).toBe('/agents/agent-7?tab=variables');
  });

  it('offers no link on a call with no agent on it', async () => {
    // `/agents/null` is worse than no link: it is a promise that goes nowhere.
    serves({ runs: [] });
    await mount(null);

    await screen.findByText(/No actions ran around this call/i);
    expect(screen.queryByRole('link', { name: /agent actions/i })).toBeNull();
  });
});
