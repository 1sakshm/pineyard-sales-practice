/**
 * A shared, briefly reused result for a readout too expensive to compute once
 * per page view.
 *
 * Built for the campaigns list's lead buckets. That readout re-reads the
 * extraction of every reached call in every sorting campaign, and once a
 * workspace dials a few thousand reached calls a day it takes tens of seconds.
 * Run per request, every person on the page and every refresh started another
 * one, each still running after the browser had given up on it.
 *
 * What this promises is about the database, not about speed:
 *
 * - **One computation per key and version in flight.** Callers that arrive
 *   while it runs wait for that one rather than starting their own.
 * - **A fresh result is reused** until `freshMs` old.
 * - **A stale result is served at once** while ONE refresh runs behind it, until
 *   it is `maxStaleMs` old; past that, callers wait for a new one. The answer
 *   says `refreshing` when that happened, so a page can ask again shortly
 *   rather than show the old figure until it is reloaded.
 * - **A different `version` is a different question.** The caller folds
 *   whatever changes the answer's meaning (which key a campaign sorts by, which
 *   campaigns sort at all) into it, and a cached answer to another version is
 *   never served, stale or not. A late answer to an older version does not
 *   replace a newer one: whatever started last wins.
 * - **A failure is remembered for `failureMs`** and handed to callers in that
 *   window. A statement that times out would otherwise be started again by the
 *   next viewer the moment it failed, and a page somebody keeps open would hold
 *   the database in it continuously. A failed background refresh leaves the
 *   stale value in place.
 *
 * In-process on purpose. The backend runs as one web process, and a second one
 * would only mean one computation per process — still bounded, still nothing
 * like one per page view. Redis would add a dependency to a path whose whole
 * job is to take load off a dependency.
 */

export interface Readout<T> {
  value: T;
  /** Epoch ms when `value` was computed, so a reader can say how old it is. */
  computedAt: number;
  /** A stale `value` was served and a newer one is being computed. */
  refreshing: boolean;
}

export interface ReadoutCacheOptions {
  freshMs: number;
  maxStaleMs: number;
  /** How long a failure is handed back before the next caller may try again. */
  failureMs?: number;
  /** Bound on remembered keys; the least recently stored goes first. */
  maxEntries?: number;
  now?: () => number;
  /** A background refresh has no caller to throw to; this is where it is reported. */
  onBackgroundError?: (error: unknown) => void;
}

export interface ReadoutCache<T> {
  get(key: string, version: string, compute: () => Promise<T>): Promise<Readout<T>>;
}

interface Entry<T> {
  version: string;
  value: T;
  computedAt: number;
  /** Which computation produced it, in start order: the later start wins. A
   *  counter rather than a clock, so two started in one millisecond still order. */
  order: number;
}

interface Failure {
  version: string;
  error: unknown;
  at: number;
  order: number;
}

export function createReadoutCache<T>(options: ReadoutCacheOptions): ReadoutCache<T> {
  const {
    freshMs,
    maxStaleMs,
    failureMs = 30_000,
    maxEntries = 500,
    now = Date.now,
    onBackgroundError,
  } = options;
  const entries = new Map<string, Entry<T>>();
  const failures = new Map<string, Failure>();
  const inFlight = new Map<string, Promise<Entry<T>>>();
  let started = 0;

  const flightKey = (key: string, version: string) => `${key}\u0000${version}`;

  function store(key: string, entry: Entry<T>): void {
    const existing = entries.get(key);
    if (existing && existing.order > entry.order) return;

    // Re-inserting moves the key to the end, so iteration order is storage order.
    entries.delete(key);
    entries.set(key, entry);
    failures.delete(key);
    while (entries.size > maxEntries) {
      const oldest = entries.keys().next().value as string;
      entries.delete(oldest);
    }
  }

  function run(key: string, version: string, compute: () => Promise<T>): Promise<Entry<T>> {
    const id = flightKey(key, version);
    const running = inFlight.get(id);
    if (running) return running;

    const order = ++started;
    // Started at once, so callers that arrive in the same tick join it. A
    // compute that throws before returning a promise is turned into a rejected
    // one, so it fails like any other: through `finally`, which runs only after
    // the run below is registered and so can always take it out again.
    let computing: Promise<T>;
    try {
      computing = compute();
    } catch (error) {
      computing = Promise.reject(error);
    }

    const pending = computing
      .then(
        (value) => {
          const entry = { version, value, computedAt: now(), order };
          store(key, entry);
          return entry;
        },
        (error: unknown) => {
          const latest = failures.get(key);
          if (!latest || latest.order < order) failures.set(key, { version, error, at: now(), order });
          throw error;
        },
      )
      .finally(() => inFlight.delete(id));

    inFlight.set(id, pending);
    return pending;
  }

  const readout = (entry: Entry<T>, refreshing: boolean): Readout<T> => ({
    value: entry.value,
    computedAt: entry.computedAt,
    refreshing,
  });

  return {
    async get(key, version, compute) {
      const entry = entries.get(key);
      const failure = failures.get(key);
      const failedRecently =
        failure !== undefined && failure.version === version && now() - failure.at < failureMs;

      if (entry && entry.version === version) {
        const age = now() - entry.computedAt;
        if (age < freshMs) return readout(entry, false);

        if (age < maxStaleMs) {
          if (failedRecently) return readout(entry, false);
          run(key, version, compute).catch((error: unknown) => onBackgroundError?.(error));
          return readout(entry, true);
        }
      }

      if (failedRecently && !inFlight.has(flightKey(key, version))) throw failure.error;

      return readout(await run(key, version, compute), false);
    },
  };
}
