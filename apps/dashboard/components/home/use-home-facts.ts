'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useApi } from '@/lib/api';
import { userMessage } from '@/lib/errors';
import type { Agent, Campaign, CallsPage } from '@/lib/types';

/**
 * One number on the overview strip, in each of the three states the strip
 * draws: still loading ("…"), failed ("—"), or a count. `atLeast` marks a
 * count the endpoint could not finish — the calls listing has no total and
 * answers a page, so a full page with more behind it is a floor, not a fact,
 * and the strip says so with a trailing "+".
 */
export type FactValue = 'loading' | 'error' | { value: number; atLeast: boolean };

export interface HomeFacts {
  agents: FactValue;
  activeCampaigns: FactValue;
  callsThisWeek: FactValue;
}

export interface HomeFactsState {
  facts: HomeFacts;
  /** The first failure's message, or null when every count arrived. */
  error: string | null;
  reload: () => void;
}

const LOADING: HomeFacts = { agents: 'loading', activeCampaigns: 'loading', callsThisWeek: 'loading' };

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/** The most one call-history page may hold (`MAX_LIMIT` in the backend's callQuery). */
const CALLS_PAGE_LIMIT = 100;

const count = (value: number, atLeast = false): FactValue => ({ value, atLeast });

/**
 * The three counts on the overview strip, from the same list endpoints the
 * agents, campaigns and calls pages read. Nothing is added server-side:
 * agents is the length of the agents list, active campaigns is the
 * server-filtered `?status=RUNNING` list, and calls this week is the first
 * call-history page bounded by `from` seven days ago.
 *
 * Each count fails on its own. A carrier outage on the calls listing should
 * cost the calls number, not the agents and campaigns numbers beside it.
 */
export function useHomeFacts(workspaceId: string | undefined): HomeFactsState {
  const api = useApi();
  const [facts, setFacts] = useState<HomeFacts>(LOADING);
  const [error, setError] = useState<string | null>(null);

  // Switching workspaces does not navigate, so this hook is never remounted
  // by it; a slow response for the workspace just left must not paint under
  // the new one. Same guard the list pages carry.
  const current = useRef(workspaceId);
  current.current = workspaceId;

  const load = useCallback(async () => {
    if (!workspaceId) return;
    const requested = workspaceId;
    const live = () => current.current === requested;

    setFacts(LOADING);
    setError(null);

    const settle = (key: keyof HomeFacts, value: FactValue) => {
      if (live()) setFacts((prev) => ({ ...prev, [key]: value }));
    };
    const fail = (key: keyof HomeFacts, fallback: string) => (err: unknown) => {
      if (!live()) return;
      settle(key, 'error');
      setError((prev) => prev ?? userMessage(err, fallback));
    };

    const from = new Date(Date.now() - WEEK_MS).toISOString();
    const calls = new URLSearchParams({ page: '1', limit: String(CALLS_PAGE_LIMIT), from });

    await Promise.all([
      api<Agent[]>(`/api/workspaces/${requested}/agents`)
        .then((data) => settle('agents', count(data.length)))
        .catch(fail('agents', 'Could not load agents.')),
      api<{ campaigns: Campaign[] }>(`/api/workspaces/${requested}/campaigns?status=RUNNING&include=none`)
        .then((data) => settle('activeCampaigns', count(data.campaigns.length)))
        .catch(fail('activeCampaigns', 'Could not load campaigns.')),
      api<CallsPage>(`/api/workspaces/${requested}/calls?${calls.toString()}`)
        .then((data) =>
          settle('callsThisWeek', count(data.items.length, data.hasMore || data.truncated)),
        )
        .catch(fail('callsThisWeek', 'Call history could not be loaded.')),
    ]);
  }, [api, workspaceId]);

  useEffect(() => {
    void load();
  }, [load]);

  const reload = useCallback(() => {
    void load();
  }, [load]);

  return { facts, error, reload };
}
