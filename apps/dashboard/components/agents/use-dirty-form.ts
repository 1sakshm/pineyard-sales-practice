'use client';

import { useCallback, useMemo, useRef, useState } from 'react';

/**
 * A form that knows what actually changed.
 *
 * **Dirtiness is computed against the loaded value, not tracked with a flag.**
 * That is the whole point. A flag says "something was typed" and stays true
 * after a change is typed and then deleted, which arms Save with nothing to
 * save and teaches people to ignore it. Comparing to the baseline answers the
 * question the reader is actually asking: is what I see different from what is
 * stored?
 *
 * `patch()` returns only the changed keys, because the backend applies a
 * partial update. Sending the whole form would turn every save into a full
 * overwrite, and two people editing different fields into a lost update.
 */

/** An interface has no index signature, so `Record<string, unknown>` rejects
 *  one. Keys are read through `Object.keys`, which is all this hook needs. */
type Values = object;

export interface DirtyForm<T extends Values> {
  values: T;
  set: <K extends keyof T>(key: K, value: T[K]) => void;
  /** True when `values` differs from the baseline in any key. */
  dirty: boolean;
  /** Only the keys that differ. */
  patch: () => Partial<T>;
  /** Adopts `next` as both the values and the new baseline. Called after a
   *  save with the server's own response, so the screen and the server cannot
   *  disagree silently. */
  reset: (next: T) => void;
  /** The edit counter, read before issuing a save. */
  version: () => number;
  /**
   * Re-baselines to `next`, but keeps any field the reader changed after
   * `since` was taken.
   *
   * A plain `reset` here would be a silent data loss: a save on this surface
   * is two upstream round trips, so the window is seconds, and the fields stay
   * editable throughout. Typing during that window and having the response
   * overwrite it — while the header reports "Saved" and `dirty` goes false, so
   * even the unsaved-work guard stays quiet — destroys work with no error and
   * no undo. The keys the reader touched since are theirs; everything else
   * takes the server's value.
   */
  settle: (next: T, since: number) => void;
}

/**
 * Value equality for the shapes these forms hold: scalars, nulls, and short
 * string arrays (spoken languages). Compared by content — a fresh array with
 * the same entries is not a change, and identity comparison would report one.
 */
function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;

  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((entry, index) => Object.is(entry, b[index]));
  }

  return false;
}

export function useDirtyForm<T extends Values>(initial: T): DirtyForm<T> {
  const [values, setValues] = useState<T>(initial);

  // A ref, not state: the baseline is what `values` is measured against, and
  // storing it in state would make every reset two renders where one will do.
  const baseline = useRef<T>(initial);

  // Monotonic edit counter, and the counter value at which each key was last
  // edited. Together they answer the only question `settle` needs to ask: was
  // this field touched after the save went out?
  const versionRef = useRef(0);
  const touchedRef = useRef(new Map<keyof T, number>());

  const set = useCallback(<K extends keyof T>(key: K, value: T[K]) => {
    versionRef.current += 1;
    touchedRef.current.set(key, versionRef.current);
    setValues((current) => ({ ...current, [key]: value }));
  }, []);

  const version = useCallback(() => versionRef.current, []);

  const changedKeys = useMemo(
    () => (Object.keys(values) as (keyof T)[]).filter((key) => !same(values[key], baseline.current[key])),
    [values],
  );

  const patch = useCallback(
    () => Object.fromEntries(changedKeys.map((key) => [key, values[key]])) as Partial<T>,
    [changedKeys, values],
  );

  const reset = useCallback((next: T) => {
    baseline.current = next;
    touchedRef.current.clear();
    setValues(next);
  }, []);

  const settle = useCallback((next: T, since: number) => {
    baseline.current = next;

    setValues((current) => {
      const kept = [...touchedRef.current.entries()].filter(([, at]) => at > since);
      if (kept.length === 0) {
        touchedRef.current.clear();
        return next;
      }

      // Only the still-unsaved keys stay on the clock; everything else is now
      // exactly what the server holds.
      touchedRef.current = new Map(kept);

      const merged = { ...next };
      for (const [key] of kept) merged[key] = current[key];
      return merged;
    });
  }, []);

  return { values, set, dirty: changedKeys.length > 0, patch, reset, version, settle };
}
