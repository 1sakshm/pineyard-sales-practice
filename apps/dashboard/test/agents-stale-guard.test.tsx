import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';

/**
 * The stale-response guard, which is the one claim on this surface that manual
 * QA cannot reach: you have to switch workspaces inside the window where a
 * request for the previous one is still in flight.
 *
 * It has been implemented incompletely once already — the effect was guarded
 * and the retry button was not — so the retry path is tested explicitly rather
 * than assumed to share the effect's protection.
 */

/** Lets every queued microtask run inside React's act scope, so a resolution
 *  the test triggers is flushed before it asserts on the DOM. */
async function settle() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

/** A request whose resolution the test controls. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

const activeWorkspace = { current: { id: 'ws-1', name: 'Workspace One' } };
const apiCalls: string[] = [];
const responses: Array<{ promise: Promise<unknown> }> = [];

vi.mock('@clerk/nextjs', () => ({
  useAuth: () => ({ getToken: async () => 'token' }),
}));

// The page routes to a newly created agent; nothing here creates one, but the
// hook still has to exist or React throws before the component renders.
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));

vi.mock('@/components/workspace-provider', () => ({
  useWorkspace: () => ({ activeWorkspace: activeWorkspace.current }),
}));

/** One stable identity, as the real `useApi` returns via useCallback. A fresh
 *  function per render would invalidate `load` and refire the effect forever,
 *  which would be a property of the mock rather than of the component. */
const stableApi = async (path: string) => {
  apiCalls.push(path);
  const next = responses.shift();
  if (!next) throw new Error(`unexpected call: ${path}`);
  return next.promise;
};

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return { ...actual, useApi: () => stableApi };
});

const { default: AgentsPage } = await import('@/app/(dash)/agents/page');

function agent(name: string) {
  return {
    id: `a-${name}`,
    name,
    agent_type: null,
    status: 'active',
    voice: null,
    language: null,
    document_count: null,
    last_synced_at: null,
  };
}

afterEach(() => {
  cleanup();
  apiCalls.length = 0;
  responses.length = 0;
  activeWorkspace.current = { id: 'ws-1', name: 'Workspace One' };
});

describe('agents list stale-response guard', () => {
  it('ignores a list response that resolves after the workspace changed', async () => {
    const first = deferred<unknown>();
    responses.push(first);

    const { rerender } = render(<AgentsPage />);
    await waitFor(() => expect(apiCalls).toHaveLength(1));

    // The reader switches workspaces while workspace one's list is in flight.
    activeWorkspace.current = { id: 'ws-2', name: 'Workspace Two' };
    const second = deferred<unknown>();
    responses.push(second);
    await act(async () => {
      rerender(<AgentsPage />);
    });
    await waitFor(() => expect(apiCalls).toHaveLength(2));

    // Workspace two answers first, then workspace one's slow response lands.
    second.resolve([agent('Belongs To Two')]);
    await settle();
    expect(screen.queryByText('Belongs To Two')).not.toBeNull();

    first.resolve([agent('Belongs To One')]);
    await settle();

    expect(screen.queryByText('Belongs To One')).toBeNull();
    expect(screen.queryByText('Belongs To Two')).not.toBeNull();
  });

  it('ignores a retried list response that resolves after the workspace changed', async () => {
    const failed = deferred<unknown>();
    responses.push(failed);

    const { rerender } = render(<AgentsPage />);
    await waitFor(() => expect(apiCalls).toHaveLength(1));
    failed.resolve(Promise.reject(new Error('network')));
    await settle();

    const retry = await screen.findByRole('button', { name: /try again/i });

    // The retry is fired, and *then* the workspace changes. This path used to
    // default its guard to `() => true`, so the response painted regardless.
    const retried = deferred<unknown>();
    responses.push(retried);
    await act(async () => {
      retry.click();
    });
    await waitFor(() => expect(apiCalls).toHaveLength(2));

    activeWorkspace.current = { id: 'ws-2', name: 'Workspace Two' };
    const forTwo = deferred<unknown>();
    responses.push(forTwo);
    await act(async () => {
      rerender(<AgentsPage />);
    });
    await waitFor(() => expect(apiCalls).toHaveLength(3));

    forTwo.resolve([agent('Belongs To Two')]);
    await settle();
    expect(screen.queryByText('Belongs To Two')).not.toBeNull();

    retried.resolve([agent('Belongs To One')]);
    await settle();

    expect(screen.queryByText('Belongs To One')).toBeNull();
  });
});

/**
 * Creating an agent is a route, not a dialog. Asserted here because the change
 * is a *removal* — the modal it replaces would otherwise simply stop being
 * reachable, with nothing failing to say so.
 */
describe('the create control', () => {
  it('is a link to the create page, not a button that opens a dialog', async () => {
    responses.push({ promise: Promise.resolve([]) });

    await act(async () => {
      render(<AgentsPage />);
    });
    await settle();

    const create = screen.getByRole('link', { name: /new agent/i });

    expect(create.getAttribute('href')).toBe('/agents/new');
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

/**
 * Sync reads every agent back from the voice platform, which takes seconds
 * for a workspace of any size. The button spins; the sentence says why the
 * list has not changed yet.
 */
describe('while it syncs', () => {
  it('says what is happening until the refresh answers', async () => {
    responses.push({ promise: Promise.resolve([agent('Reception')]) });
    await act(async () => {
      render(<AgentsPage />);
    });
    await settle();

    const sync = deferred<unknown>();
    responses.push(sync);
    await act(async () => {
      screen.getByRole('button', { name: /refresh agent configuration/i }).click();
    });

    expect(screen.getByRole('status').textContent).toMatch(/refreshing.*voice platform/i);

    responses.push({ promise: Promise.resolve([agent('Reception')]) });
    sync.resolve({ synced: 1, failed: 0, skipped: false });
    await settle();

    expect(screen.queryByRole('status')).toBeNull();
  });
});
