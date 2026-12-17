/**
 * A counting semaphore for the heavy read routes.
 *
 * Why in memory and not in the database: the whole point is that the queue
 * forms here. A connection pool is also a queue, but a request waiting there
 * holds the event loop's attention and, past the pool timeout, becomes a 500
 * with every other waiter. A request waiting here holds nothing, and past
 * `queueMs` becomes a 503 BUSY with `Retry-After` (the dashboard shows the
 * message; it does not retry on its own yet).
 *
 * In-process, so with N instances the ceiling is N × `maxInFlight` — the same
 * caveat `rateLimit.ts` carries. That is fine here: what it protects is this
 * process's heap and this process's reports pool, and both are per instance.
 */
export class GateTimeout extends Error {
  override readonly name = 'GateTimeout';
}

export interface Gate {
  /** Resolves with a release function once a slot is free; rejects with GateTimeout. */
  acquire(): Promise<() => void>;
  inFlight(): number;
  queued(): number;
}

export function createGate(options: { maxInFlight: number; queueMs: number }): Gate {
  let inFlight = 0;
  const waiters: Array<{ grant: () => void; timer: NodeJS.Timeout }> = [];

  function release(): void {
    inFlight -= 1;
    const next = waiters.shift();
    if (next) {
      clearTimeout(next.timer);
      next.grant();
    }
  }

  // Idempotent, because a response can both `finish` and `close` and each
  // releases: counting a slot back twice would let the gate admit one more
  // request than it was sized for, for ever.
  function slot(): () => void {
    inFlight += 1;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      release();
    };
  }

  return {
    acquire() {
      if (inFlight < options.maxInFlight) return Promise.resolve(slot());
      return new Promise((resolve, reject) => {
        const entry = {
          grant: () => resolve(slot()),
          timer: setTimeout(() => {
            const at = waiters.indexOf(entry);
            if (at >= 0) waiters.splice(at, 1);
            reject(new GateTimeout('No slot freed in time.'));
          }, options.queueMs),
        };
        waiters.push(entry);
      });
    },
    inFlight: () => inFlight,
    queued: () => waiters.length,
  };
}
