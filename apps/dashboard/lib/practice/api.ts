'use client';

import { useMemo } from 'react';
import { useParams } from 'next/navigation';
import { useApi } from '@/lib/api';
import { queryString } from '@/lib/evals/api';
import { isUsableId, pathSegment } from '@/lib/safe-path';
import type {
  AddAgentsInput,
  AddAgentsResult,
  AgentBasic,
  AgentReport,
  AgentWithTotals,
  Agreement,
  Assignment,
  AssignmentDetail,
  AssignmentInput,
  AssignmentStatusFilter,
  BackfillResult,
  BackfillStatus,
  BestExamples,
  CallDetail,
  CallList,
  CallNeighbors,
  CallNote,
  CallsQuery,
  CallStatusView,
  Difficulty,
  ExportKind,
  FromLibraryInput,
  GapRow,
  Leaderboard,
  LibraryPersona,
  MeInput,
  NudgePanel,
  NudgeResult,
  Overview,
  OverrideInput,
  Persona,
  PersonaBasic,
  PersonaInput,
  PersonaPerformance,
  PracticeAgent,
  PracticeContext,
  PracticeSettingsView,
  RecordingToken,
  ReportQuery,
  ReviewList,
  ReviewReason,
  ScorecardChange,
  ScorecardTemplate,
  ScoreStatus,
  SettingsInput,
  TestCallSession,
} from './types';

/**
 * Every Sales Practice request; the prefix lives here alone.
 *
 * The workspace comes from the URL (`/sales-practice/[workspaceId]/…`), never
 * from the active workspace: a sales lead usually holds no workspace role at
 * all, so `useWorkspace().activeWorkspace` is null for them.
 */
export function practiceBase(workspaceId: string): string {
  return `/api/workspaces/${encodeURIComponent(workspaceId)}/practice`;
}

/** The Sales Practice pages' own path for a workspace. */
export function practicePath(workspaceId: string, sub = ''): string {
  return `/sales-practice/${encodeURIComponent(workspaceId)}${sub ? `/${sub.replace(/^\/+/, '')}` : ''}`;
}

export { isUsableId };

/** An id as one path segment; an id that would step out of it (`..`) is refused. */
const id = pathSegment;

/**
 * A dynamic segment as the id it names, or null when it is missing, cannot be
 * decoded (a malformed escape makes decodeURIComponent throw, which would
 * take the page down) or is not a usable id.
 */
export function readIdParam(raw: string | string[] | undefined): string | null {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (!value) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(value);
  } catch {
    return null;
  }
  return isUsableId(decoded) ? decoded : null;
}

/** The workspace id in the URL, or null outside `/sales-practice/[workspaceId]` or when it is not a usable id. */
export function usePracticeWorkspaceId(): string | null {
  const params = useParams<{ workspaceId?: string | string[] }>();
  return readIdParam(params?.workspaceId);
}
const q = (query: ReportQuery = {}) => queryString({ ...query });

export function usePracticeApi() {
  const api = useApi();
  const workspaceId = usePracticeWorkspaceId();

  return useMemo(() => {
    const base = workspaceId ? practiceBase(workspaceId) : '';
    return {
      workspaceId,
      context: () => api<PracticeContext>(`${base}/context`),

      personas: (query?: ReportQuery) => api<Persona[]>(`${base}/personas${q(query)}`),
      personaLibrary: () => api<LibraryPersona[]>(`${base}/persona-library`),
      persona: (personaId: string) => api<Persona>(`${base}/personas/${id(personaId)}`),
      createPersona: (body: PersonaInput) =>
        api<Persona>(`${base}/personas`, { method: 'POST', body, timeoutMs: 60_000 }),
      copyFromLibrary: (body: { key: string; voiceId: string; name?: string }) =>
        api<Persona>(`${base}/personas/from-library`, { method: 'POST', body, timeoutMs: 60_000 }),
      updatePersona: (personaId: string, body: Partial<PersonaInput>) =>
        api<Persona>(`${base}/personas/${id(personaId)}`, { method: 'PATCH', body, timeoutMs: 60_000 }),
      setPublished: (personaId: string, published: boolean) =>
        api<Persona>(`${base}/personas/${id(personaId)}/${published ? 'publish' : 'unpublish'}`, {
          method: 'POST',
          timeoutMs: 45_000,
        }),
      duplicatePersona: (personaId: string, difficulty?: Difficulty) =>
        api<Persona>(`${base}/personas/${id(personaId)}/duplicate`, {
          method: 'POST',
          body: difficulty ? { difficulty } : {},
          timeoutMs: 60_000,
        }),
      deletePersona: (personaId: string) => api<void>(`${base}/personas/${id(personaId)}`, { method: 'DELETE' }),

      // --- v2 personas (docs/plans/2026-11-24-sales-practice-v2.md §5.2) ---
      personasBasic: () => api<PersonaBasic[]>(`${base}/personas?fields=basic`),
      copyFromLibraryWith: (body: FromLibraryInput) =>
        api<Persona>(`${base}/personas/from-library`, { method: 'POST', body, timeoutMs: 60_000 }),
      scorecardTemplates: () => api<ScorecardTemplate[]>(`${base}/scorecard-templates`),
      personaPerformance: (personaId: string, query?: ReportQuery) =>
        api<PersonaPerformance>(`${base}/personas/${id(personaId)}/performance${q(query)}`),
      startTestCall: (personaId: string) =>
        api<TestCallSession>(`${base}/personas/${id(personaId)}/test-call`, { method: 'POST', timeoutMs: 30_000 }),
      endTestCall: (callId: string, reason: 'REP' | 'TIME_CAP' | 'ERROR' | 'CONNECT_FAILED') =>
        api<void>(`${base}/test-calls/${id(callId)}/end`, { method: 'POST', body: { reason } }),
      personaTestCalls: (personaId: string) => api<CallList['items']>(`${base}/personas/${id(personaId)}/test-calls`),
      bestExamples: (personaId: string) => api<BestExamples[]>(`${base}/personas/${id(personaId)}/best-examples`),

      // --- settings and me (§5.1) ---
      updateSettings: (body: SettingsInput) => api<PracticeSettingsView>(`${base}/settings`, { method: 'PATCH', body }),
      updateMe: (body: MeInput) =>
        api<PracticeContext['me']>(`${base}/me`, { method: 'PATCH', body }),

      // --- team (§5.3) ---
      agents: (query?: ReportQuery & { includeRemoved?: boolean }) =>
        api<AgentWithTotals[]>(`${base}/agents${queryString({ ...query })}`),
      agentsBasic: (includeRemoved = false) =>
        api<AgentBasic[]>(`${base}/agents${queryString({ fields: 'basic', includeRemoved: includeRemoved || undefined })}`),
      agent: (agentId: string, query?: ReportQuery) => api<AgentReport>(`${base}/agents/${id(agentId)}${q(query)}`),
      addAgents: (emails: string[], leadId?: string) =>
        api<AddAgentsResult>(`${base}/agents`, {
          method: 'POST',
          body: leadId ? { emails, leadId } : { emails },
          timeoutMs: 60_000,
        }),
      addAgentEntries: (body: AddAgentsInput) =>
        api<AddAgentsResult>(`${base}/agents`, { method: 'POST', body, timeoutMs: 60_000 }),
      resendInvite: (agentId: string) =>
        api<{ inviteStatus: AgentWithTotals['inviteStatus'] }>(`${base}/agents/${id(agentId)}/resend`, { method: 'POST' }),
      restoreAgent: (agentId: string) =>
        api<PracticeAgent>(`${base}/agents/${id(agentId)}/restore`, { method: 'POST' }),
      renameAgent: (agentId: string, name: string | null) =>
        api<PracticeAgent>(`${base}/agents/${id(agentId)}`, { method: 'PATCH', body: { name } }),
      removeAgent: (agentId: string) => api<PracticeAgent>(`${base}/agents/${id(agentId)}/remove`, { method: 'POST' }),
      eraseAgent: (agentId: string) =>
        api<{ erased: true; sessions: number }>(`${base}/agents/${id(agentId)}/erase`, { method: 'POST' }),
      moveAgents: (agentIds: string[], leadId: string) =>
        api<{ moved: number }>(`${base}/agents/move`, { method: 'POST', body: { agentIds, leadId } }),

      // --- nudges (§5.8) ---
      nudges: (query?: ReportQuery) => api<NudgePanel>(`${base}/nudges${q(query)}`),
      nudgeAgents: (agentIds?: string[]) =>
        api<NudgeResult>(`${base}/agents/nudge`, { method: 'POST', body: agentIds ? { agentIds } : {} }),

      // --- reports (§5.4) ---
      overview: (query?: ReportQuery) => api<Overview>(`${base}/overview${q(query)}`),
      leaderboard: (query?: ReportQuery) => api<Leaderboard>(`${base}/leaderboard${q(query)}`),
      gaps: (query?: ReportQuery & { groupBy?: 'persona' | 'question' }) =>
        api<GapRow[]>(`${base}/gaps${queryString({ ...query })}`),
      scorecardChanges: (query?: ReportQuery) => api<ScorecardChange[]>(`${base}/scorecard-changes${q(query)}`),
      agreement: (query?: ReportQuery) => api<Agreement>(`${base}/agreement${q(query)}`),

      // --- calls (§5.5) ---
      calls: (query: CallsQuery & { scoreStatus?: ScoreStatus } = {}) =>
        api<CallList>(`${base}/calls${queryString({ ...query })}`),
      call: (callId: string) => api<CallDetail>(`${base}/calls/${id(callId)}`),
      callNeighbors: (callId: string, query: CallsQuery = {}) =>
        api<CallNeighbors>(`${base}/calls/${id(callId)}/neighbors${queryString({ ...query })}`),
      rescore: (callId: string) => api<CallDetail>(`${base}/calls/${id(callId)}/rescore`, { method: 'POST' }),
      rescoreMany: (callIds?: string[]) =>
        api<{ queued: number; skipped: number }>(`${base}/calls/rescore`, {
          method: 'POST',
          body: callIds ? { callIds } : {},
          timeoutMs: 60_000,
        }),
      backfillStatus: () => api<BackfillStatus>(`${base}/rescore-backfill`),
      runBackfill: (upgradePersonas = false) =>
        api<BackfillResult>(`${base}/rescore-backfill`, { method: 'POST', body: { upgradePersonas }, timeoutMs: 120_000 }),
      exportUrl: (kind: ExportKind, query?: CallsQuery & { groupBy?: 'persona' | 'question' }) =>
        `${base}/export${queryString({ kind, ...query })}`,

      // --- overrides, notes, review (§5.6) ---
      overrideCriterion: (callId: string, key: string, body: OverrideInput) =>
        api<CallDetail>(`${base}/calls/${id(callId)}/criteria/${id(key)}`, { method: 'PATCH', body }),
      revertOverride: (callId: string, key: string) =>
        api<CallDetail>(`${base}/calls/${id(callId)}/criteria/${id(key)}/override`, { method: 'DELETE' }),
      markReviewed: (callId: string, reviewed: boolean) =>
        api<CallDetail>(`${base}/calls/${id(callId)}/review`, { method: 'POST', body: { reviewed } }),
      callNotes: (callId: string) => api<CallNote[]>(`${base}/calls/${id(callId)}/notes`),
      addCallNote: (callId: string, body: string) =>
        api<CallNote>(`${base}/calls/${id(callId)}/notes`, { method: 'POST', body: { body } }),
      editCallNote: (callId: string, noteId: string, body: string) =>
        api<CallNote>(`${base}/calls/${id(callId)}/notes/${id(noteId)}`, { method: 'PATCH', body: { body } }),
      deleteCallNote: (callId: string, noteId: string) =>
        api<void>(`${base}/calls/${id(callId)}/notes/${id(noteId)}`, { method: 'DELETE' }),
      reviewQueue: (query: { page?: number; limit?: number; reason?: ReviewReason } = {}) =>
        api<ReviewList>(`${base}/review-queue${queryString({ ...query })}`),

      // --- recording (§5.9) ---
      recordingToken: (callId: string) => api<RecordingToken>(`${base}/calls/${id(callId)}/recording-token`),

      // --- assignments (§5.7) ---
      assignments: (query: { status?: AssignmentStatusFilter; agentId?: string; personaId?: string } = {}) =>
        api<Assignment[]>(`${base}/assignments${queryString({ ...query })}`),
      assignment: (assignmentId: string) => api<AssignmentDetail>(`${base}/assignments/${id(assignmentId)}`),
      createAssignment: (body: AssignmentInput) => api<Assignment>(`${base}/assignments`, { method: 'POST', body }),
      /** Only these five are editable; the backend strips anything else (criterionKey included). */
      updateAssignment: (
        assignmentId: string,
        body: Partial<Pick<AssignmentInput, 'dueAt' | 'note' | 'targetCalls' | 'targetPasses' | 'targetScore'>>,
      ) =>
        api<Assignment>(`${base}/assignments/${id(assignmentId)}`, { method: 'PATCH', body }),
      cancelAssignment: (assignmentId: string) =>
        api<void>(`${base}/assignments/${id(assignmentId)}`, { method: 'DELETE' }),

      // --- dash-shell additions below ---

      // --- dash-personas additions below ---

      // --- dash-calls additions below ---
      /** The call view's cheap poll (S23): status columns only, its own rate budget. */
      callStatus: (callId: string) => api<CallStatusView>(`${base}/calls/${id(callId)}/status`),
    };
  }, [api, workspaceId]);
}

export type PracticeApi = ReturnType<typeof usePracticeApi>;
