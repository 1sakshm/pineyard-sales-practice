'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * One read, keyed by everything it depends on.
 *
 * `key` is the whole question: workspace, ids and filters. A response paints
 * only while its key is still the one on screen, and `data` is only returned
 * under the key that produced it, so a slow answer to the previous question
 * never sits under the controls of the new one (switching workspaces does not
 * navigate, so these components are not unmounted). A `null` key means "not
 * ready to ask", and nothing is shown.
 *
 * A failure clears the data rather than leaving the last answer under an
 * error: stale figures beside "could not load" read as the answer.
 */
export function useLoad<T>(key: string | null, fetcher: () => Promise<T>) {
  const [state, setState] = useState<{
    key: string | null;
    data: T | null;
    error: unknown;
    loading: boolean;
  }>({ key: null, data: null, error: null, loading: key !== null });

  const latestFetcher = useRef(fetcher);
  latestFetcher.current = fetcher;
  const currentKey = useRef(key);
  currentKey.current = key;
  const seq = useRef(0);

  const run = useCallback(
    async (quiet = false) => {
      const requested = currentKey.current;
      if (requested === null) return;
      const mine = ++seq.current;
      setState((prev) =>
        quiet && prev.key === requested
          ? prev
          : { key: requested, data: prev.key === requested ? prev.data : null, error: null, loading: true },
      );
      try {
        const data = await latestFetcher.current();
        if (mine !== seq.current || currentKey.current !== requested) return;
        setState({ key: requested, data, error: null, loading: false });
      } catch (error) {
        if (mine !== seq.current || currentKey.current !== requested) return;
        // A quiet refresh that fails keeps what is on screen; a load does not.
        setState((prev) =>
          quiet && prev.key === requested && prev.data !== null
            ? { ...prev, loading: false }
            : { key: requested, data: null, error, loading: false },
        );
      }
    },
    [],
  );

  useEffect(() => {
    if (key === null) return;
    void run();
  }, [key, run]);

  const current = state.key === key;

  return {
    data: current ? state.data : null,
    error: current ? state.error : null,
    loading: key !== null && (!current || state.loading),
    reload: () => run(false),
    refresh: () => run(true),
    /** Replace the data in place after a write that returned the new value. */
    set: (data: T) => setState({ key, data, error: null, loading: false }),
  };
}
