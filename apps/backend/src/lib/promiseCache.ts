/**
 * A short-lived, bounded, in-process cache of reads in flight or done.
 *
 * The promise is what is cached, so two requests arriving together share one
 * read rather than racing to make two. Three properties make it safe to keep
 * in a long-lived process:
 *
 * - **It forgets.** An entry is dropped at its expiry by an unref'd timer, so
 *   a key read once and never again does not hold its value until restart,
 *   and every expired entry is swept whenever a new one is written.
 * - **It has a ceiling.** At `maxEntries` the oldest entry goes first.
 * - **A failure removes only itself.** A failed read is dropped at once, but
 *   only while it is still the entry under its key: a slow read that fails
 *   after a newer one replaced it must not evict the newer one.
 *
 * In-process, like every cache and limiter here: with N instances each keeps
 * its own copy.
 */
export interface PromiseCache<T> {
  /** The cached value for `key`, or `load()`'s, which is cached for next time. */
  get(key: string, load: () => Promise<T>): Promise<T>;
  /** Test seam: forget everything. */
  clear(): void;
  /** Live entry count — exposed so the bound is observable. */
  size(): number;
}

interface Entry<T> {
  at: number;
  value: Promise<T>;
  timer: ReturnType<typeof setTimeout>;
}

export function createPromiseCache<T>(options: {
  ttlMs: number;
  maxEntries: number;
  /** Injectable clock. Defaults to the real one. */
  now?: () => number;
}): PromiseCache<T> {
  const { ttlMs, maxEntries } = options;
  const now = options.now ?? Date.now;
  const entries = new Map<string, Entry<T>>();

  function drop(key: string, entry: Entry<T>): void {
    if (entries.get(key) !== entry) return;
    entries.delete(key);
    clearTimeout(entry.timer);
  }

  return {
    get(key, load) {
      const at = now();
      const hit = entries.get(key);
      if (hit && at - hit.at < ttlMs) return hit.value;

      for (const [k, e] of entries) if (at - e.at >= ttlMs) drop(k, e);
      while (entries.size >= maxEntries) {
        const [k, e] = entries.entries().next().value!;
        drop(k, e);
      }

      let value: Promise<T>;
      try {
        value = load();
      } catch (error) {
        value = Promise.reject(error);
      }

      const timer = setTimeout(() => drop(key, entry), ttlMs);
      timer.unref?.();
      const entry: Entry<T> = { at, value, timer };
      entries.set(key, entry);
      value.catch(() => drop(key, entry));

      return value;
    },
    clear() {
      for (const e of entries.values()) clearTimeout(e.timer);
      entries.clear();
    },
    size: () => entries.size,
  };
}
