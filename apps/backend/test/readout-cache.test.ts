import { describe, expect, it } from 'vitest';
import { createReadoutCache } from '../src/lib/readoutCache.js';

/**
 * The cache in front of a readout too expensive to run once per page view.
 *
 * What it promises is about the DATABASE, not about speed: however many people
 * open the page, and however often they refresh, one computation per key is in
 * flight at a time, and a result is reused until it is old enough to redo.
 */

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** A computation the test finishes by hand, counting how often it was started. */
function controlled<T>() {
  const runs: ReturnType<typeof deferred<T>>[] = [];
  const compute = () => {
    const run = deferred<T>();
    runs.push(run);
    return run.promise;
  };
  return { compute, runs };
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

function clock(start = 1_000_000) {
  let now = start;
  return { now: () => now, advance: (ms: number) => (now += ms) };
}

describe('createReadoutCache', () => {
  it('runs one computation for callers that arrive while it is in flight', async () => {
    const time = clock();
    const cache = createReadoutCache<string>({ freshMs: 60_000, maxStaleMs: 600_000, now: time.now });
    const { compute, runs } = controlled<string>();

    const first = cache.get('ws1', 'v1', compute);
    const second = cache.get('ws1', 'v1', compute);
    expect(runs).toHaveLength(1);

    runs[0]!.resolve('result');
    expect(await first).toMatchObject({ value: 'result' });
    expect(await second).toMatchObject({ value: 'result' });
  });

  it('serves a fresh result without computing again', async () => {
    const time = clock();
    const cache = createReadoutCache<string>({ freshMs: 60_000, maxStaleMs: 600_000, now: time.now });
    const { compute, runs } = controlled<string>();

    const first = cache.get('ws1', 'v1', compute);
    runs[0]!.resolve('result');
    await first;

    time.advance(59_000);
    expect(await cache.get('ws1', 'v1', compute)).toMatchObject({ value: 'result' });
    expect(runs).toHaveLength(1);
  });

  it('reports when the value it serves was computed', async () => {
    const time = clock(5_000);
    const cache = createReadoutCache<string>({ freshMs: 60_000, maxStaleMs: 600_000, now: time.now });
    const { compute, runs } = controlled<string>();

    const first = cache.get('ws1', 'v1', compute);
    time.advance(2_000);
    runs[0]!.resolve('result');

    expect(await first).toEqual({ value: 'result', computedAt: 7_000, refreshing: false });
  });

  it('serves a stale result at once and refreshes it once in the background', async () => {
    const time = clock();
    const cache = createReadoutCache<string>({ freshMs: 60_000, maxStaleMs: 600_000, now: time.now });
    const { compute, runs } = controlled<string>();

    const first = cache.get('ws1', 'v1', compute);
    runs[0]!.resolve('old');
    await first;

    time.advance(61_000);
    expect(await cache.get('ws1', 'v1', compute)).toMatchObject({ value: 'old' });
    expect(await cache.get('ws1', 'v1', compute)).toMatchObject({ value: 'old' });
    expect(runs).toHaveLength(2);

    runs[1]!.resolve('new');
    await flush();
    expect(await cache.get('ws1', 'v1', compute)).toMatchObject({ value: 'new' });
    expect(runs).toHaveLength(2);
  });

  it('waits for a new computation once a result is too old to show', async () => {
    const time = clock();
    const cache = createReadoutCache<string>({ freshMs: 60_000, maxStaleMs: 600_000, now: time.now });
    const { compute, runs } = controlled<string>();

    const first = cache.get('ws1', 'v1', compute);
    runs[0]!.resolve('ancient');
    await first;

    time.advance(600_001);
    const next = cache.get('ws1', 'v1', compute);
    expect(runs).toHaveLength(2);
    runs[1]!.resolve('current');
    expect(await next).toMatchObject({ value: 'current' });
  });

  it('never serves a result computed for a different version of the question', async () => {
    const time = clock();
    const cache = createReadoutCache<string>({ freshMs: 60_000, maxStaleMs: 600_000, now: time.now });
    const { compute, runs } = controlled<string>();

    const first = cache.get('ws1', 'v1', compute);
    runs[0]!.resolve('sorted by stage');
    await first;

    const next = cache.get('ws1', 'v2', compute);
    expect(runs).toHaveLength(2);
    runs[1]!.resolve('sorted by budget');
    expect(await next).toMatchObject({ value: 'sorted by budget' });
  });

  it('keeps keys apart', async () => {
    const time = clock();
    const cache = createReadoutCache<string>({ freshMs: 60_000, maxStaleMs: 600_000, now: time.now });
    const { compute, runs } = controlled<string>();

    const a = cache.get('ws1', 'v1', compute);
    const b = cache.get('ws2', 'v1', compute);
    expect(runs).toHaveLength(2);
    runs[0]!.resolve('one');
    runs[1]!.resolve('two');
    expect(await a).toMatchObject({ value: 'one' });
    expect(await b).toMatchObject({ value: 'two' });
  });

  it('rejects every waiter when the computation fails, and tries again once the failure is old', async () => {
    const time = clock();
    const cache = createReadoutCache<string>({
      freshMs: 60_000,
      maxStaleMs: 600_000,
      failureMs: 30_000,
      now: time.now,
    });
    const { compute, runs } = controlled<string>();

    const first = cache.get('ws1', 'v1', compute);
    const second = cache.get('ws1', 'v1', compute);
    runs[0]!.reject(new Error('database went away'));
    await expect(first).rejects.toThrow('database went away');
    await expect(second).rejects.toThrow('database went away');

    time.advance(30_001);
    const retry = cache.get('ws1', 'v1', compute);
    expect(runs).toHaveLength(2);
    runs[1]!.resolve('recovered');
    expect(await retry).toMatchObject({ value: 'recovered' });
  });

  /**
   * A statement that times out would otherwise be started again by the next
   * viewer the moment it failed, and a page somebody keeps open would hold the
   * database in that statement continuously.
   */
  it('hands a recent failure back rather than computing again at once', async () => {
    const time = clock();
    const cache = createReadoutCache<string>({
      freshMs: 60_000,
      maxStaleMs: 600_000,
      failureMs: 30_000,
      now: time.now,
    });
    const { compute, runs } = controlled<string>();

    const first = cache.get('ws1', 'v1', compute);
    runs[0]!.reject(new Error('statement timeout'));
    await expect(first).rejects.toThrow('statement timeout');

    time.advance(29_000);
    await expect(cache.get('ws1', 'v1', compute)).rejects.toThrow('statement timeout');
    expect(runs).toHaveLength(1);
  });

  it('does not hold a failure against a different version', async () => {
    const time = clock();
    const cache = createReadoutCache<string>({
      freshMs: 60_000,
      maxStaleMs: 600_000,
      failureMs: 30_000,
      now: time.now,
    });
    const { compute, runs } = controlled<string>();

    const first = cache.get('ws1', 'v1', compute);
    runs[0]!.reject(new Error('statement timeout'));
    await expect(first).rejects.toThrow();

    const next = cache.get('ws1', 'v2', compute);
    expect(runs).toHaveLength(2);
    runs[1]!.resolve('fine');
    expect(await next).toMatchObject({ value: 'fine' });
  });

  it('does not remember a computation that threw before it returned a promise', async () => {
    const time = clock();
    const cache = createReadoutCache<string>({ freshMs: 60_000, maxStaleMs: 600_000, now: time.now });
    let calls = 0;
    const throwsAtOnce = () => {
      calls += 1;
      if (calls === 1) throw new Error('synchronous');
      return Promise.resolve('second time');
    };

    await expect(cache.get('ws1', 'v1', throwsAtOnce)).rejects.toThrow('synchronous');
    time.advance(60_000);
    expect(await cache.get('ws1', 'v1', throwsAtOnce)).toMatchObject({ value: 'second time' });
  });

  it('does not let a late result for an older version replace a newer one', async () => {
    const time = clock();
    const cache = createReadoutCache<string>({ freshMs: 60_000, maxStaleMs: 600_000, now: time.now });
    const { compute, runs } = controlled<string>();

    const older = cache.get('ws1', 'v1', compute);
    const newer = cache.get('ws1', 'v2', compute);
    runs[1]!.resolve('v2 answer');
    await newer;
    runs[0]!.resolve('v1 answer');
    await older;

    expect(await cache.get('ws1', 'v2', compute)).toMatchObject({ value: 'v2 answer' });
    expect(runs).toHaveLength(2);
  });

  it('says whether the value it serves is being refreshed', async () => {
    const time = clock();
    const cache = createReadoutCache<string>({ freshMs: 60_000, maxStaleMs: 600_000, now: time.now });
    const { compute, runs } = controlled<string>();

    const first = cache.get('ws1', 'v1', compute);
    runs[0]!.resolve('old');
    expect(await first).toMatchObject({ refreshing: false });
    expect(await cache.get('ws1', 'v1', compute)).toMatchObject({ refreshing: false });

    time.advance(61_000);
    expect(await cache.get('ws1', 'v1', compute)).toMatchObject({ value: 'old', refreshing: true });
  });

  it('keeps serving the stale result when a background refresh fails', async () => {
    const time = clock();
    const errors: unknown[] = [];
    const cache = createReadoutCache<string>({
      freshMs: 60_000,
      maxStaleMs: 600_000,
      failureMs: 0,
      now: time.now,
      onBackgroundError: (error) => errors.push(error),
    });
    const { compute, runs } = controlled<string>();

    const first = cache.get('ws1', 'v1', compute);
    runs[0]!.resolve('old');
    await first;

    time.advance(61_000);
    expect(await cache.get('ws1', 'v1', compute)).toMatchObject({ value: 'old' });
    runs[1]!.reject(new Error('timeout'));
    await flush();

    expect(errors).toHaveLength(1);
    expect(await cache.get('ws1', 'v1', compute)).toMatchObject({ value: 'old' });
    // The failed refresh is not remembered as in flight: the call above started another.
    expect(runs).toHaveLength(3);
  });

  it('forgets the least recently stored key beyond its capacity', async () => {
    const time = clock();
    const cache = createReadoutCache<string>({
      freshMs: 60_000,
      maxStaleMs: 600_000,
      now: time.now,
      maxEntries: 2,
    });
    const { compute, runs } = controlled<string>();

    for (const key of ['a', 'b', 'c']) {
      const pending = cache.get(key, 'v1', compute);
      runs.at(-1)!.resolve(key);
      await pending;
    }

    void cache.get('a', 'v1', compute);
    expect(runs).toHaveLength(4);
    void cache.get('c', 'v1', compute);
    expect(runs).toHaveLength(4);
  });
});
