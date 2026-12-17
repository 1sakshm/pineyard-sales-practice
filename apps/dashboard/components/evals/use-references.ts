'use client';

import { useApi } from '@/lib/api';
import { useEvalsApi } from '@/lib/evals/api';
import type { Agent } from '@/lib/types';
import type { Scorecard } from '@/lib/evals/types';
import { useLoad } from './use-load';

/**
 * The workspace's agents and scorecards, for filters, pickers and names.
 *
 * Read once per workspace. A failure here never blanks a page: a filter with
 * no options still lets the page show everything, so callers render an
 * empty list and say the options could not be loaded.
 */
export function useWorkspaceAgents() {
  const api = useApi();
  const { workspaceId } = useEvalsApi();
  return useLoad<Agent[]>(workspaceId ? `agents|${workspaceId}` : null, () =>
    api<Agent[]>(`/api/workspaces/${workspaceId}/agents`),
  );
}

export function useScorecards() {
  const evals = useEvalsApi();
  return useLoad<Scorecard[]>(evals.workspaceId ? `scorecards|${evals.workspaceId}` : null, () =>
    evals.listScorecards(),
  );
}
