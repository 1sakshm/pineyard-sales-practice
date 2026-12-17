'use client';

import { useMemo } from 'react';
import { useApi } from '@/lib/api';
import { pathSegment } from '@/lib/safe-path';
import { useWorkspace } from '@/components/workspace-provider';
import type {
  EvaluationDetail,
  EvaluationList,
  EvaluationQuery,
  Override,
  Report,
  ReportInput,
  ReportPreview,
  Run,
  Scorecard,
  ScorecardInput,
  ScenarioDraft,
  SendResult,
  Suite,
  Summary,
} from './types';

/**
 * Every Evals request, in one place.
 *
 * Workspace-scoped like every other read in this app: the backend resolves the
 * workspace's agents and proxies the platform's evals routes, so the path is
 * `/api/workspaces/:id/evals/...`. The prefix lives in `evalsBase` alone, so a
 * change to where the routes are mounted is a one-line change.
 */
export function evalsBase(workspaceId: string): string {
  return `/api/workspaces/${encodeURIComponent(workspaceId)}/evals`;
}

/** A query string from the set fields only, so an unset filter is not sent as "undefined". */
export function queryString(params: Record<string, string | number | boolean | null | undefined>) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue;
    search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : '';
}

/** An id as one path segment; `?run=..` and the like are refused rather than resolved. */
const id = pathSegment;

/**
 * The client, bound to the active workspace.
 *
 * `workspaceId` is returned with it so a caller can key its currency guard on
 * the same value the requests were made under.
 */
export function useEvalsApi() {
  const api = useApi();
  const { activeWorkspace } = useWorkspace();
  const workspaceId = activeWorkspace?.id ?? null;

  return useMemo(() => {
    const base = workspaceId ? evalsBase(workspaceId) : '';

    return {
      workspaceId,

      /* Scorecards */
      listScorecards: () => api<Scorecard[]>(`${base}/scorecards`),
      getScorecard: (scorecardId: string) => api<Scorecard>(`${base}/scorecards/${id(scorecardId)}`),
      createScorecard: (body: ScorecardInput) =>
        api<Scorecard>(`${base}/scorecards`, { method: 'POST', body }),
      updateScorecard: (scorecardId: string, body: Partial<ScorecardInput>) =>
        api<Scorecard>(`${base}/scorecards/${id(scorecardId)}`, { method: 'PUT', body }),
      deleteScorecard: (scorecardId: string) =>
        api<{ deleted: true }>(`${base}/scorecards/${id(scorecardId)}`, { method: 'DELETE' }),

      /* Evaluations */
      listEvaluations: (query: EvaluationQuery, signal?: AbortSignal) =>
        api<EvaluationList>(
          `${base}/evaluations${queryString({ ...query })}`,
          { signal },
        ),
      summary: (
        query: Pick<EvaluationQuery, 'agent_id' | 'scorecard_id' | 'from' | 'to'>,
        signal?: AbortSignal,
      ) => api<Summary>(`${base}/evaluations/summary${queryString({ ...query })}`, { signal }),
      getEvaluation: (sessionId: string) =>
        api<EvaluationDetail>(`${base}/evaluations/${id(sessionId)}`),
      overrideEvaluation: (sessionId: string, overrides: Override[]) =>
        api<EvaluationDetail>(`${base}/evaluations/${id(sessionId)}`, {
          method: 'PATCH',
          body: { overrides },
        }),
      rerunEvaluation: (sessionId: string) =>
        api<EvaluationDetail>(`${base}/evaluations/${id(sessionId)}/rerun`, { method: 'POST' }),

      /* Test callers */
      listSuites: (agentId: string) =>
        api<Suite[]>(`${base}/test-suites${queryString({ agent_id: agentId })}`),
      getSuite: (suiteId: string) => api<Suite>(`${base}/test-suites/${id(suiteId)}`),
      createSuite: (body: { agent_id: string; name: string; scenarios: ScenarioDraft[] }) =>
        api<Suite>(`${base}/test-suites`, { method: 'POST', body }),
      updateSuite: (suiteId: string, body: { name?: string; scenarios?: ScenarioDraft[] }) =>
        api<Suite>(`${base}/test-suites/${id(suiteId)}`, { method: 'PUT', body }),
      deleteSuite: (suiteId: string) =>
        api<{ deleted: true }>(`${base}/test-suites/${id(suiteId)}`, { method: 'DELETE' }),
      startRun: (suiteId: string) =>
        api<Run>(`${base}/test-suites/${id(suiteId)}/runs`, { method: 'POST' }),
      listRuns: (suiteId: string) => api<Run[]>(`${base}/test-suites/${id(suiteId)}/runs`),
      getRun: (runId: string) => api<Run>(`${base}/test-runs/${id(runId)}`),

      /* Reports */
      listReports: () => api<Report[]>(`${base}/reports`),
      createReport: (body: ReportInput) => api<Report>(`${base}/reports`, { method: 'POST', body }),
      updateReport: (reportId: string, body: Partial<ReportInput>) =>
        api<Report>(`${base}/reports/${id(reportId)}`, { method: 'PUT', body }),
      deleteReport: (reportId: string) =>
        api<{ deleted: true }>(`${base}/reports/${id(reportId)}`, { method: 'DELETE' }),
      sendReportNow: (reportId: string) =>
        api<SendResult>(`${base}/reports/${id(reportId)}/send-now`, { method: 'POST' }),
      previewReport: (reportId: string) =>
        api<ReportPreview>(`${base}/reports/${id(reportId)}/preview`),
    };
  }, [api, workspaceId]);
}

export type EvalsApi = ReturnType<typeof useEvalsApi>;

/**
 * Whether the reader may change Evals configuration.
 *
 * Scorecards, suites, reports, a reviewer's change to an answer and Send now
 * are ADMIN on the backend. Reading, running a suite and asking for a re-score
 * are any member's. Hidden for a MEMBER rather than disabled, the rule the
 * agents and phone-numbers surfaces set; the backend is the enforcement point.
 */
export function useCanManageEvals(): boolean {
  const { activeWorkspace } = useWorkspace();
  return activeWorkspace?.role === 'ADMIN';
}
