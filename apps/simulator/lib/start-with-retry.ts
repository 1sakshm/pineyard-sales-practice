import { ApiError, isApiError } from './api-error';

/** How long a throttled start keeps retrying before giving up (PRD: 2 minutes). */
export const THROTTLE_RETRY_WINDOW_MS = 120_000;
/** Never retry sooner than this, whatever `retryAfterSecs` says. */
export const MIN_RETRY_SECS = 3;

/** Our own code for "retried for two minutes and still throttled". Never from the server. */
export const START_BUSY = 'PRACTICE_START_BUSY';

export interface RetryOptions {
  /** Called before each quiet wait, so the screen can say "Connecting…". */
  onThrottled?: () => void;
  /** True once nobody wants the call any more (left the page): stop before opening one. */
  isCancelled?: () => boolean;
  /** The agent pressed Cancel: stop waiting at once rather than after the current wait. */
  signal?: AbortSignal;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  now?: () => number;
  windowMs?: number;
}

/** Our own code for a start the agent cancelled (or a page that went away). */
export const START_CANCELLED = 'CANCELLED';

const cancelled = () => new ApiError(START_CANCELLED, 'Cancelled.', 0);

/** A wait that ends early, resolved, when the signal aborts; the loop then sees the abort. */
const defaultSleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      resolve();
    }
    signal?.addEventListener('abort', done, { once: true });
  });

export function retryDelayMs(err: ApiError): number {
  const raw = (err.details as { retryAfterSecs?: unknown } | undefined)?.retryAfterSecs;
  const secs = typeof raw === 'number' && Number.isFinite(raw) ? raw : MIN_RETRY_SECS;
  return Math.max(MIN_RETRY_SECS, secs) * 1000;
}

/**
 * Starts a practice call, retrying quietly while the platform throttles starts
 * (`PRACTICE_START_THROTTLED`). Every other refusal is thrown as it came. After
 * the window it throws `START_BUSY` ("Busy, try again").
 */
export async function startWithRetry<T>(start: () => Promise<T>, opts: RetryOptions = {}): Promise<T> {
  const sleep = opts.sleep ?? defaultSleep;
  const now = opts.now ?? Date.now;
  const windowMs = opts.windowMs ?? THROTTLE_RETRY_WINDOW_MS;
  const began = now();
  const isCancelled = () => opts.signal?.aborted === true || opts.isCancelled?.() === true;

  for (;;) {
    if (isCancelled()) throw cancelled();
    try {
      return await start();
    } catch (err) {
      if (!isApiError(err, 'PRACTICE_START_THROTTLED')) throw err;
      const wait = retryDelayMs(err);
      if (now() + wait - began > windowMs) {
        throw new ApiError(START_BUSY, 'Busy, try again.', 429);
      }
      opts.onThrottled?.();
      await sleep(wait, opts.signal);
      if (isCancelled()) throw cancelled();
    }
  }
}
