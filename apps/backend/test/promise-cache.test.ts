import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPromiseCache } from '../src/lib/promiseCache.js';

/**
 * The in-process read cache the Leads page and the Calls log share. What
 * these cases pin is that it forgets: an entry expires, the map has a ceiling,
 * and a failed read removes only the entry that failed.
 */
describe('createPromiseCache', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  function clock(start = 1_000_000) {
    let t = start;
    return { now: () => t, advance: (ms: number) => (t += ms) };
  }

  it('shares one read between callers inside the window', async () => {
    const c = clock();
    const cache = createPromiseCache<number>({ ttlMs: 30_000, maxEntries: 10, now: c.now });
    const load = vi.fn(async () => 1);

    await Promise.all([cache.get('a', load), cache.get('a', load)]);
    c.advance(29_999);
    await cache.get('a', load);

    expect(load).toHaveBeenCalledTimes(1);
  });

  it('reads again once the entry has expired', async () => {
    const c = clock();
    const cache = createPromiseCache<number>({ ttlMs: 30_000, maxEntries: 10, now: c.now });
    const load = vi.fn(async () => 1);

    await cache.get('a', load);
    c.advance(30_000);
    await cache.get('a', load);

    expect(load).toHaveBeenCalledTimes(2);
  });

  it('drops every expired entry, not only the one asked for', async () => {
    const c = clock();
    const cache = createPromiseCache<string>({ ttlMs: 30_000, maxEntries: 10, now: c.now });

    for (const k of ['a', 'b', 'c']) await cache.get(k, async () => k);
    c.advance(30_000);
    await cache.get('d', async () => 'd');

    expect(cache.size()).toBe(1);
  });

  it('forgets an entry at its expiry even when nothing else is asked', async () => {
    // A process that served a workspace once and then went quiet must not
    // hold its snapshot until the next request, or the next restart.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const cache = createPromiseCache<string>({ ttlMs: 30_000, maxEntries: 10 });

    await cache.get('a', async () => 'a');
    expect(cache.size()).toBe(1);

    vi.advanceTimersByTime(30_000);
    expect(cache.size()).toBe(0);
  });

  it('never holds more than its ceiling, dropping the oldest first', async () => {
    const c = clock();
    const cache = createPromiseCache<string>({ ttlMs: 30_000, maxEntries: 3, now: c.now });
    const loads: string[] = [];
    const load = (k: string) => async () => {
      loads.push(k);
      return k;
    };

    for (const k of ['a', 'b', 'c', 'd']) {
      c.advance(1);
      await cache.get(k, load(k));
    }

    expect(cache.size()).toBe(3);
    await cache.get('b', load('b'));
    await cache.get('a', load('a'));
    expect(loads).toEqual(['a', 'b', 'c', 'd', 'a']);
  });

  it('drops a failed read, so the next caller reads again', async () => {
    const c = clock();
    const cache = createPromiseCache<number>({ ttlMs: 30_000, maxEntries: 10, now: c.now });

    await expect(cache.get('a', async () => Promise.reject(new Error('down')))).rejects.toThrow('down');
    expect(await cache.get('a', async () => 2)).toBe(2);
  });

  it('never lets a stale read’s failure delete the newer entry that replaced it', async () => {
    const c = clock();
    const cache = createPromiseCache<number>({ ttlMs: 30_000, maxEntries: 10, now: c.now });
    let fail!: (e: Error) => void;
    const stale = cache.get('a', () => new Promise<number>((_, reject) => (fail = reject)));

    // The first read is still in flight when its entry expires and a second
    // caller replaces it. Only then does the first read fail.
    c.advance(30_000);
    const fresh = vi.fn(async () => 2);
    await cache.get('a', fresh);
    fail(new Error('late'));
    await expect(stale).rejects.toThrow('late');

    await cache.get('a', fresh);
    expect(fresh).toHaveBeenCalledTimes(1);
  });

  it('treats a loader that throws synchronously like one that rejects', async () => {
    const cache = createPromiseCache<number>({ ttlMs: 30_000, maxEntries: 10 });

    await expect(
      cache.get('a', () => {
        throw new Error('sync');
      }),
    ).rejects.toThrow('sync');
    expect(cache.size()).toBe(0);
  });
});
