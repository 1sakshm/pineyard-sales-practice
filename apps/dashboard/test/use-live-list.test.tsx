import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';

vi.mock('@clerk/nextjs', () => ({ useAuth: () => ({ getToken: async () => 'token' }) }));

/** Paths listed here reject; paths listed in `parking` are held open until
 *  this file answers them; everything else answers with an empty list. */
const failing = new Set<string>();
const parking = new Set<string>();
const parked = new Map<string, Array<(value: unknown) => void>>();
let calls: string[] = [];

/** One identity for the whole file: `useLiveList` re-issues its read whenever
 *  the api function changes, so a fresh closure per render would refetch on
 *  every state update and no request could be held open across one. */
const harnessApi = async (path: string) => {
  calls.push(path);
  if (failing.has(path)) throw new Error('unreachable');
  if (parking.has(path)) {
    return new Promise((resolve) => {
      const queue = parked.get(path) ?? [];
      queue.push(resolve);
      parked.set(path, queue);
    });
  }
  return [];
};

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return { ...actual, useApi: () => harnessApi };
});

const { useLiveList } = await import('@/components/agents/use-live-list');

/** Answers the oldest request still parked on `path`. */
async function answer(path: string, value: unknown) {
  const next = parked.get(path)?.shift();
  if (!next) throw new Error(`nothing is waiting on ${path}`);
  await act(async () => {
    next(value);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

beforeEach(() => {
  failing.clear();
  parking.clear();
  parked.clear();
  calls = [];
});

afterEach(() => cleanup());

describe('a live list with no path yet', () => {
  it('settles to not-loading instead of spinning forever', async () => {
    // The one shape that could render a permanent "Loading …" with no error
    // and no retry: a conditional path that is still null. Nothing to load is
    // a settled state, not a pending one.
    const { result } = renderHook(() => useLiveList<string>(null, 'fallback'));

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.error).toBeNull();
    expect(result.current.rows).toBeNull();
  });
});

describe('a live list whose path goes away after a failure', () => {
  it('clears the error rather than offering a retry that cannot fire', async () => {
    failing.add('/p');

    const { result, rerender } = renderHook(
      ({ path }: { path: string | null }) => useLiveList<string>(path, 'fallback'),
      { initialProps: { path: '/p' as string | null } },
    );

    await waitFor(() => expect(result.current.error).toBe('fallback'));

    rerender({ path: null });

    await waitFor(() => expect(result.current.loading).toBe(false));
    // A path that no longer exists is not a failure to report. Leaving the
    // error set renders TabError with a "Try again" whose retry is the new
    // early return — a button that issues no request, ever.
    expect(result.current.error).toBeNull();
    expect(result.current.rows).toBeNull();
  });
});

describe('a live list whose reader has moved to another path', () => {
  it('discards a reload issued for the path it has left', async () => {
    // The cross-path half of the guard, which the same-path tests cannot
    // reach: a caller holding the *previous* path's `reload`. The Tools tab
    // does exactly this — `await tools.reload()` after a PUT, with `tools`
    // from the render the click happened in — so switching agent mid-write
    // leaves a read for the agent that has been left as the newest one
    // issued. The ticket cannot order it, because it is genuinely newest;
    // only the path check can refuse it.
    parking.add('/p1');
    parking.add('/p2');

    const { result, rerender } = renderHook(
      ({ path }: { path: string }) => useLiveList<string>(path, 'fallback'),
      { initialProps: { path: '/p1' } },
    );
    await settle();
    await answer('/p1', ['p1 rows']);
    expect(result.current.rows).toEqual(['p1 rows']);

    const stale = result.current.reload;

    rerender({ path: '/p2' });
    await settle();
    await answer('/p2', ['p2 rows']);
    expect(result.current.rows).toEqual(['p2 rows']);

    await act(async () => {
      void stale();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    // It really did fire — the point is that its answer is thrown away, not
    // that the request was never made.
    expect(calls.filter((path) => path === '/p1')).toHaveLength(2);

    await answer('/p1', ['stale p1 rows']);

    expect(result.current.rows).toEqual(['p2 rows']);
  });
});
