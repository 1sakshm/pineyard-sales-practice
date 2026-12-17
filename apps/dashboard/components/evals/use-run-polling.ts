'use client';

import { useEffect, useRef } from 'react';

/**
 * Re-reads a test run on a fixed beat while it is running.
 *
 * The beat is an interval owned by `running` alone, not a timeout re-armed by
 * each answer: a failed quiet refresh keeps the same data, and a poll that
 * only re-armed on new data would stop for good after one dropped request,
 * leaving a run frozen on "Running" until the page is reloaded. A tick that
 * lands while the previous read is still out is skipped, so a slow backend
 * never has requests stacking up behind each other. The interval is cleared
 * as soon as the run stops running, and on unmount.
 */
export function useRunPolling(running: boolean, refresh: () => Promise<unknown>, intervalMs = 2_000) {
  const latestRefresh = useRef(refresh);
  latestRefresh.current = refresh;

  useEffect(() => {
    if (!running) return;
    let inFlight = false;
    let stopped = false;
    const timer = window.setInterval(() => {
      if (inFlight || stopped) return;
      inFlight = true;
      latestRefresh
        .current()
        .catch(() => {
          // The caller's refresh keeps what is on screen; the next tick retries.
        })
        .finally(() => {
          inFlight = false;
        });
    }, intervalMs);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [running, intervalMs]);
}
