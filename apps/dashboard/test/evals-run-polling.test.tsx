import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { useLoad } from '@/components/evals/use-load';
import { useRunPolling } from '@/components/evals/use-run-polling';

type RunLike = { status: 'running' | 'completed' };

/** The page's pairing: a run read through useLoad, followed while running. */
function useFollowedRun(fetcher: () => Promise<RunLike>) {
  const run = useLoad<RunLike>('run|ws|r1', fetcher);
  useRunPolling(run.data?.status === 'running', run.refresh, 2_000);
  return run;
}

async function tick(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

describe('following a test run', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('keeps polling after a failed poll, and stops once the run completes', async () => {
    const answers: Array<RunLike | Error> = [
      { status: 'running' }, // the first load
      new Error('dropped'), // a failed quiet refresh keeps the same data
      { status: 'running' },
      { status: 'completed' },
    ];
    const fetcher = vi.fn(async () => {
      const next = answers.shift() ?? { status: 'completed' };
      if (next instanceof Error) throw next;
      return next;
    });

    const { result } = renderHook(() => useFollowedRun(fetcher));
    await tick(0);
    expect(result.current.data?.status).toBe('running');
    expect(fetcher).toHaveBeenCalledTimes(1);

    await tick(2_000); // fails
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(result.current.data?.status).toBe('running');

    await tick(2_000); // still polling despite the failure
    expect(fetcher).toHaveBeenCalledTimes(3);

    await tick(2_000); // completes
    expect(fetcher).toHaveBeenCalledTimes(4);
    expect(result.current.data?.status).toBe('completed');

    await tick(10_000);
    expect(fetcher).toHaveBeenCalledTimes(4);
  });

  it('skips a tick while the previous read is still out', async () => {
    let release: (() => void) | null = null;
    const refresh = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    renderHook(() => useRunPolling(true, refresh, 2_000));

    await tick(2_000);
    expect(refresh).toHaveBeenCalledTimes(1);
    await tick(6_000);
    expect(refresh).toHaveBeenCalledTimes(1);

    await act(async () => {
      release?.();
    });
    await tick(2_000);
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it('clears the interval on unmount', async () => {
    const refresh = vi.fn(async () => {});
    const { unmount } = renderHook(() => useRunPolling(true, refresh, 2_000));
    unmount();
    await tick(10_000);
    expect(refresh).not.toHaveBeenCalled();
  });
});
