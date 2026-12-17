'use client';

import { useEffect, useRef, useState } from 'react';
import { nextPollDelay } from '@/lib/practice/calls';

/**
 * Re-reads one practice call while it is still settling (S23).
 *
 * Not `useRunPolling`'s fixed beat: a call stays PENDING for its whole live
 * time and then up to the 30-minute score window, and every lead of a
 * workspace shares one read budget, so a dozen tabs on a 3 s beat locked the
 * whole team out. Here the beat backs off (`nextPollDelay`), stays slow while
 * the call is still live, **pauses while the tab is hidden** (and reads once on
 * return), and stops for good after the score window — `gaveUp` lets the page
 * say so and offer a manual refresh instead of asking for ever.
 *
 * One timeout at a time, re-armed after each read settles, so a slow backend
 * never has requests stacking up. A failed read keeps what is on screen and
 * the next step still comes.
 */
export function useCallPolling(
  active: boolean,
  refresh: () => Promise<unknown>,
  { live = false }: { live?: boolean } = {},
): { gaveUp: boolean; restart: () => void } {
  const latestRefresh = useRef(refresh);
  latestRefresh.current = refresh;
  const latestLive = useRef(live);
  latestLive.current = live;
  const [gaveUp, setGaveUp] = useState(false);
  const [round, setRound] = useState(0);

  useEffect(() => {
    if (!active) return;
    setGaveUp(false);
    const startedAt = Date.now();
    let attempt = 0;
    let timer: number | null = null;
    let stopped = false;
    let inFlight = false;

    const hidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';

    const schedule = () => {
      if (stopped) return;
      const delay = nextPollDelay(attempt, { live: latestLive.current, elapsedMs: Date.now() - startedAt });
      if (delay === null) {
        setGaveUp(true);
        return;
      }
      timer = window.setTimeout(tick, delay);
    };

    const tick = () => {
      timer = null;
      if (stopped) return;
      // Hidden: no read now; the visibility listener resumes the beat.
      if (hidden()) return;
      inFlight = true;
      latestRefresh
        .current()
        .catch(() => {
          // The quiet refresh keeps what is on screen; the next step retries.
        })
        .finally(() => {
          inFlight = false;
          attempt += 1;
          schedule();
        });
    };

    const onVisibility = () => {
      if (stopped || hidden() || inFlight || timer !== null) return;
      // Back on the tab: read now rather than wait out a long step.
      tick();
    };

    document.addEventListener('visibilitychange', onVisibility);
    schedule();
    return () => {
      stopped = true;
      if (timer !== null) window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [active, round]);

  return {
    gaveUp: active && gaveUp,
    restart: () => {
      setGaveUp(false);
      setRound((n) => n + 1);
    },
  };
}
