'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useLoad } from '@/components/evals/use-load';
import { usePracticeApi } from '@/lib/practice/api';
import type { AgentBasic, PersonaBasic } from '@/lib/practice/types';

/**
 * The workspace's personas for filters and pickers: `?fields=basic` (B16), so
 * a picker never runs a stats report. An older backend ignores the parameter
 * and answers the full list, which is a superset of this shape.
 */
export function usePersonaList() {
  const api = usePracticeApi();
  return useLoad<PersonaBasic[]>(api.workspaceId ? `practice-personas-basic|${api.workspaceId}` : null, () =>
    api.personasBasic(),
  );
}

/**
 * The team for the rep filter: `?fields=basic`, removed reps excluded (B16).
 * It used to run a full agents report — up to 50k sessions — on every report
 * page just to fill a dropdown.
 */
export function useAgentList() {
  const api = usePracticeApi();
  return useLoad<AgentBasic[]>(api.workspaceId ? `practice-agents-basic|${api.workspaceId}` : null, () =>
    api.agentsBasic(),
  );
}

/**
 * A report read that keeps the last answer on screen while the next one loads.
 *
 * `useLoad` blanks to a skeleton on every key change, which on a report means
 * every filter click throws the figures away and redraws them a second later —
 * the reader loses their place and cannot compare before with after. Here a
 * new key keeps the previous data visible with `stale: true` (callers dim it
 * and set `aria-busy`); only the very first load shows a skeleton.
 *
 * The rules `useLoad` keeps still hold: only the newest request paints, and a
 * failure for the key on screen replaces the data with the error rather than
 * leaving old figures beside "could not load". The one difference is that the
 * data shown while stale is explicitly flagged as belonging to the previous
 * question.
 */
export function useReportLoad<T>(key: string | null, fetcher: () => Promise<T>) {
  const [state, setState] = useState<{ key: string | null; data: T | null; error: unknown; loading: boolean }>({
    key: null,
    data: null,
    error: null,
    loading: key !== null,
  });
  const latestFetcher = useRef(fetcher);
  latestFetcher.current = fetcher;
  const currentKey = useRef(key);
  currentKey.current = key;
  const seq = useRef(0);
  // The workspace part of the key: data from another workspace is never kept.
  const scope = key?.split('|').slice(0, 2).join('|') ?? null;
  const scopeRef = useRef(scope);

  const run = useCallback(async (quiet = false) => {
    const requested = currentKey.current;
    if (requested === null) return;
    const mine = ++seq.current;
    setState((prev) => (quiet && prev.key === requested ? prev : { ...prev, error: null, loading: true }));
    try {
      const data = await latestFetcher.current();
      if (mine !== seq.current || currentKey.current !== requested) return;
      setState({ key: requested, data, error: null, loading: false });
    } catch (error) {
      if (mine !== seq.current || currentKey.current !== requested) return;
      setState((prev) =>
        quiet && prev.key === requested && prev.data !== null
          ? { ...prev, loading: false }
          : { key: requested, data: null, error, loading: false },
      );
    }
  }, []);

  useEffect(() => {
    if (scopeRef.current !== scope) {
      scopeRef.current = scope;
      setState({ key: null, data: null, error: null, loading: key !== null });
    }
    if (key === null) return;
    void run();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, run]);

  const sameScope = state.key !== null && scope !== null && state.key.split('|').slice(0, 2).join('|') === scope;
  const current = state.key === key;
  const data = current || sameScope ? state.data : null;
  return {
    data,
    error: current ? state.error : null,
    loading: key !== null && (!current || state.loading),
    /** Data on screen answers a previous question; the new one is loading. */
    stale: data !== null && (!current || state.loading),
    reload: () => run(false),
    refresh: () => run(true),
  };
}
