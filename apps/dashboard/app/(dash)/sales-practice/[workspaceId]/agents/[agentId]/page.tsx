'use client';

import { Suspense, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ArrowLeft, CheckCircle2, ClipboardList, Clock, Coins, Gauge, MessageSquarePlus, PhoneCall, Send, Star, TrendingUp, Trophy } from 'lucide-react';
import { EmptyRow } from '@/components/agents/grid-list';
import { Panel, PanelHeader } from '@/components/agents/panel';
import { Pill } from '@/components/evals/score';
import { Button } from '@/components/ui/primitives';
import { toast } from '@/components/ui/toast';
import { AssignDialog, type AssignPrefill } from '@/components/practice-admin/assign-dialog';
import { PracticeCallsTable } from '@/components/practice-admin/calls-table';
import { CriteriaHistory } from '@/components/practice-admin/criteria-history';
import { ExportButton } from '@/components/practice-admin/export-button';
import { FilterBar, usePracticeFilters, withFilters } from '@/components/practice-admin/filters';
import { AgentStatusPill, DifficultyBadge, TrendMark } from '@/components/practice-admin/marks';
import { PersonaStatsTable, PracticeTile, ShareBar, TileGrid, TilesSkeleton } from '@/components/practice-admin/report-bits';
import { ScoreTrend } from '@/components/practice-admin/score-trend';
import { ScorecardChangesBanner } from '@/components/practice-admin/scorecard-changes';
import { PracticeLoadError, practiceMessage } from '@/components/practice-admin/states';
import { usePersonaList, useReportLoad } from '@/components/practice-admin/use-practice';
import { improvementText, missedParam, vsTeamNote } from '@/lib/practice/calls';
import { practicePath, readIdParam, usePracticeApi } from '@/lib/practice/api';
import { formatCredits, formatDate, formatMinutes, formatPercent, formatRelative, formatScore, repName } from '@/lib/practice/format';
import { titleOf, useDocumentTitle } from '@/lib/use-document-title';
import type { AgentReport, Assignment } from '@/lib/practice/types';

/**
 * One rep's report (PRD C5): calls, practice time, average and pass rate
 * against the team's, best score, the improvement on the same persona (the
 * PRD metric), last active, the score over time and per persona, each
 * scorecard point's history, the points they miss most, their open
 * assignments and their calls.
 *
 * Header actions: assign practice, a coaching note on the latest call, resend
 * the invite (invited reps only), and export this rep's calls.
 */

const TREND_HELP = 'Average of the last 5 scored calls against the 5 before. Needs 6 scored calls.';

function AssignmentRow({ assignment, callsHref }: { assignment: Assignment; callsHref: string }) {
  const targets = [
    assignment.targetCalls ? `${assignment.targetCalls} ${assignment.targetCalls === 1 ? 'call' : 'calls'}` : null,
    assignment.targetPasses ? `${assignment.targetPasses} ${assignment.targetPasses === 1 ? 'pass' : 'passes'}` : null,
    assignment.targetScore !== null && assignment.targetScore !== undefined ? `score ${assignment.targetScore}+` : null,
  ].filter(Boolean);
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 text-[13px]">
      <span className="font-medium">{assignment.personaName}</span>
      <DifficultyBadge difficulty={assignment.difficulty} />
      {targets.length ? <span className="text-[var(--text-muted)]">{targets.join(' · ')}</span> : null}
      {assignment.criterionQuestion ? (
        <span className="text-[var(--text-muted)]">· focus: {assignment.criterionQuestion}</span>
      ) : null}
      <span className="ml-auto flex items-center gap-2">
        {assignment.overdue ? <Pill tone="negative">Overdue</Pill> : null}
        {assignment.dueAt ? (
          <span className="text-[12px] text-[var(--text-muted)]">Due {formatDate(assignment.dueAt, { withTime: false })}</span>
        ) : (
          <span className="text-[12px] text-[var(--text-faint)]">No due date</span>
        )}
        <Link href={callsHref} className="text-[12px] font-medium hover:underline">
          Calls<span className="sr-only"> for this assignment</span>
        </Link>
      </span>
    </li>
  );
}

function AgentBody() {
  const api = usePracticeApi();
  const workspaceId = api.workspaceId ?? '';
  const params = useParams<{ agentId?: string | string[] }>();
  const agentId = readIdParam(params?.agentId) ?? '';
  const { filters, update } = usePracticeFilters();
  const personas = usePersonaList();
  const report = useReportLoad<AgentReport>(
    api.workspaceId && agentId ? `practice-agent|${api.workspaceId}|${agentId}|${filters.key}` : null,
    () => api.agent(agentId, filters.query),
  );
  const data = report.data;
  const [assign, setAssign] = useState<AssignPrefill | null>(null);
  const [resending, setResending] = useState(false);
  const [retrying, setRetrying] = useState<Set<string>>(new Set());
  useDocumentTitle(data ? titleOf(repName(data.agent), 'Reps', 'Sales Practice') : null, 2);

  const back = (
    <Link
      href={withFilters(practicePath(workspaceId, 'agents'), filters)}
      className="inline-flex items-center gap-1.5 text-[12.5px] text-[var(--text-muted)] hover:text-[var(--text)]"
    >
      <ArrowLeft size={14} aria-hidden />
      Reps
    </Link>
  );

  const callHref = (callId: string) => practicePath(workspaceId, `calls/${encodeURIComponent(callId)}`);
  const missedHref = (personaId: string | null, key: string) =>
    withFilters(practicePath(workspaceId, 'calls'), filters, undefined, {
      agent: agentId,
      ...(personaId ? { missed: missedParam(personaId, key), persona: personaId } : {}),
    });
  const personaName = (id: string) =>
    personas.data?.find((p) => p.id === id)?.name ?? data?.personas.find((p) => p.personaId === id)?.personaName ?? null;

  const resend = async () => {
    if (!data) return;
    setResending(true);
    try {
      await api.resendInvite(data.agent.id);
      toast.success('Invite sent again', `${repName(data.agent)} gets a fresh link to the practice app.`);
      void report.refresh();
    } catch (err) {
      toast.danger('Could not resend the invite', practiceMessage(err, 'Try again in a moment.'));
    } finally {
      setResending(false);
    }
  };

  const retry = async (id: string) => {
    setRetrying((s) => new Set(s).add(id));
    try {
      await api.rescore(id);
      toast.success('Scoring again', 'The call updates here once scored.');
      void report.refresh();
    } catch (err) {
      toast.danger('Could not retry scoring', practiceMessage(err, 'Try again in a moment.'));
    } finally {
      setRetrying((s) => {
        const next = new Set(s);
        next.delete(id);
        return next;
      });
    }
  };

  const latestCall = data?.calls.find((c) => c.scoreStatus === 'SCORED') ?? data?.calls[0] ?? null;
  const canResend = data && data.agent.status === 'INVITED' && !data.agent.erasedAt;
  const active = data && data.agent.status !== 'REMOVED';
  const weakest = data?.weakest.filter((w) => w.passShare === null || w.passShare < 100) ?? [];
  const byPersona = (data?.trendByPersona ?? []).filter((p) => p.points.length > 0);

  return (
    <div className="flex flex-col gap-4">
      {back}
      {data ? (
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-[17px] font-semibold">{repName(data.agent)}</h2>
              <AgentStatusPill status={data.agent.status} />
            </div>
            <p className="mt-0.5 text-[12.5px] text-[var(--text-muted)]">
              {data.agent.name ? `${data.agent.email} · ` : ''}
              {data.agent.leadEmail ? `Lead: ${data.agent.leadEmail}` : null}
            </p>
          </div>
          <div className="flex flex-wrap items-start gap-2">
            {active ? (
              <Button onClick={() => setAssign({})}>
                <ClipboardList size={14} aria-hidden />
                Assign practice
              </Button>
            ) : null}
            {latestCall ? (
              <Link
                href={`${callHref(latestCall.id)}#notes`}
                className="inline-flex h-9 items-center gap-2 rounded-[var(--radius)] border border-[var(--border-control)] bg-[var(--surface)] px-3 text-[13.5px] font-medium hover:bg-[var(--surface-hover)]"
              >
                <MessageSquarePlus size={14} aria-hidden />
                Note on latest call
              </Link>
            ) : null}
            {canResend ? (
              <Button onClick={() => void resend()} loading={resending}>
                {resending ? null : <Send size={14} aria-hidden />}
                Resend invite
              </Button>
            ) : null}
            <ExportButton
              kind="agent"
              query={{ ...filters.query, agentId }}
              label="Export calls"
              count={data.calls.length < 200 ? data.calls.length : null}
            />
          </div>
        </div>
      ) : null}

      <FilterBar filters={filters} update={update} personas={personas.data} showAgent={false} />

      {report.error ? (
        <PracticeLoadError error={report.error} what="this rep's report" onRetry={report.reload} />
      ) : !data ? (
        <TilesSkeleton count={8} label="Loading the rep's report" />
      ) : (
        <div className={`flex flex-col gap-5 ${report.stale ? 'opacity-60 transition-opacity' : ''}`} aria-busy={report.stale || undefined}>
          <ScorecardChangesBanner changes={data.scorecardChanges} versions="all" />
          {data.truncated ? (
            <p role="note" className="rounded-[var(--radius-lg)] border border-[var(--border)] px-4 py-2.5 text-[13px] text-[var(--text-muted)]">
              This rep has more calls in this range than one report covers, so the figures, the trend and the call list show
              the most recent calls only. Narrow the date range to see the rest.
            </p>
          ) : null}

          <TileGrid count={8}>
            <PracticeTile
              label="Calls"
              icon={PhoneCall}
              accent="var(--chart-1)"
              value={data.totals.testCalls.toLocaleString()}
              note={`${data.totals.scoredCalls} scored`}
            />
            <PracticeTile label="Practice time" icon={Clock} accent="var(--chart-2)" value={formatMinutes(data.totals.practiceSecs)} />
            <PracticeTile
              label="Average score"
              icon={Gauge}
              accent="var(--chart-3)"
              value={data.totals.averageScore === null ? null : formatScore(data.totals.averageScore)}
              note={
                data.totals.averageScore === null
                  ? 'No scored calls in this range'
                  : vsTeamNote(data.totals.averageScore, data.vsTeam?.averageScore)
              }
            />
            <PracticeTile
              label="Pass rate"
              icon={Trophy}
              accent="var(--chart-5)"
              value={data.totals.passRate === null ? null : formatPercent(data.totals.passRate)}
              note={data.totals.passRate === null ? null : vsTeamNote(data.totals.passRate, data.vsTeam?.passRate, 'pp')}
            />
            <PracticeTile label="Best score" icon={Star} accent="var(--chart-4)" value={data.totals.bestScore === null ? null : formatScore(data.totals.bestScore)} />
            <PracticeTile
              label="Improvement"
              icon={TrendingUp}
              accent="var(--chart-2)"
              value={improvementText(data.improvement)}
              note={
                data.improvement === null || data.improvement === undefined
                  ? 'Needs 6 scored calls on one persona'
                  : 'Calls 4–6 vs 1–3 on the same persona'
              }
            />
            <PracticeTile
              label="Last active"
              value={
                data.totals.lastActiveAt || data.agent.lastActiveAt
                  ? formatRelative(data.totals.lastActiveAt ?? data.agent.lastActiveAt)
                  : 'Never'
              }
            />
            <PracticeTile label="Credits used" icon={Coins} accent="var(--chart-3)" value={data.totals.credits ? formatCredits(data.totals.credits) : null} />
          </TileGrid>

          <Panel>
            <PanelHeader
              title="Score over time"
              meta={
                <span className="inline-flex items-center gap-1.5" title={TREND_HELP}>
                  Trend <TrendMark trend={data.totals.trend} />
                  <span className="sr-only">{TREND_HELP}</span>
                  {data.totals.trend === null && data.totals.scoredCalls < 6 ? (
                    <span className="text-[12px] text-[var(--text-faint)]">needs 6 scored calls</span>
                  ) : null}
                </span>
              }
            />
            <ScoreTrend points={data.trend} hrefFor={callHref} label={`${repName(data.agent)}'s scores over time`} />
          </Panel>

          {byPersona.length > 0 ? (
            <Panel>
              <PanelHeader title="By persona over time" meta="Improvement: calls 4–6 vs 1–3" />
              <ul className="grid gap-px bg-[var(--border)] sm:grid-cols-2 xl:grid-cols-3">
                {byPersona.map((series) => (
                  <li key={series.personaId} className="bg-[var(--bg)]">
                    <div className="flex flex-wrap items-center gap-2 px-3 pt-2.5 text-[13px]">
                      <span className="font-medium">{series.personaName}</span>
                      <DifficultyBadge difficulty={series.difficulty} />
                      <span className="ml-auto text-[12px] text-[var(--text-muted)] tabular-nums">
                        {series.improvement === null || series.improvement === undefined
                          ? series.points.length < 6
                            ? `${series.points.length} of 6 calls`
                            : '—'
                          : improvementText(series.improvement)}
                      </span>
                    </div>
                    <ScoreTrend compact points={series.points} hrefFor={callHref} label={`Scores on ${series.personaName}`} />
                  </li>
                ))}
              </ul>
            </Panel>
          ) : null}

          <div className="grid gap-5 lg:grid-cols-2">
            <Panel>
              <PanelHeader title="Most-missed points" meta="Lowest pass share, 3 or more answers" />
              {data.weakest.length === 0 ? (
                <EmptyRow>Not enough scored answers yet to say.</EmptyRow>
              ) : weakest.length === 0 ? (
                <p role="status" className="flex items-center justify-center gap-2 px-4 py-8 text-[13px] text-[var(--text-muted)]">
                  <CheckCircle2 size={15} aria-hidden className="text-[var(--success)]" />
                  Nothing missed — every point was passed whenever it applied.
                </p>
              ) : (
                <ul className="divide-y divide-[var(--border)]">
                  {weakest.map((gap) => (
                    <li
                      key={`${gap.personaId ?? ''}:${gap.key}`}
                      className="flex flex-col gap-2 px-4 py-2.5 text-[13px] sm:flex-row sm:items-center sm:gap-4"
                    >
                      <span className="min-w-0 flex-1">
                        {gap.question}
                        {gap.personaName ? <span className="text-[12px] text-[var(--text-muted)]"> · {gap.personaName}</span> : null}
                        <span className="mt-0.5 flex flex-wrap gap-x-3 text-[12px]">
                          <Link href={missedHref(gap.personaId, gap.key)} className="text-[var(--text-muted)] hover:text-[var(--text)] hover:underline">
                            Missed calls<span className="sr-only"> for “{gap.question}”</span>
                          </Link>
                          {active && gap.personaId ? (
                            <button
                              type="button"
                              onClick={() =>
                                setAssign({
                                  personaId: gap.personaId ?? undefined,
                                  criterionKey: gap.key,
                                  criterionQuestion: gap.question,
                                  note: `Practise this point: ${gap.question}`.slice(0, 500),
                                })
                              }
                              className="font-medium text-[var(--text-muted)] hover:text-[var(--text)] hover:underline"
                            >
                              Assign practice<span className="sr-only"> on “{gap.question}”</span>
                            </button>
                          ) : null}
                        </span>
                      </span>
                      <span className="w-full shrink-0 sm:w-[180px]">
                        <ShareBar value={gap.passShare} label="Passed on" />
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
            <Panel>
              <PanelHeader title="Assignments" meta={data.assignments?.length ? `${data.assignments.length} open` : undefined} />
              {(data.assignments ?? []).length === 0 ? (
                <EmptyRow>No open assignments.</EmptyRow>
              ) : (
                <ul className="divide-y divide-[var(--border)]">
                  {data.assignments.map((assignment) => (
                    <AssignmentRow
                      key={assignment.id}
                      assignment={assignment}
                      callsHref={`${practicePath(workspaceId, 'calls')}?agent=${encodeURIComponent(agentId)}&assignment=${encodeURIComponent(assignment.id)}`}
                    />
                  ))}
                </ul>
              )}
            </Panel>
          </div>

          <Panel>
            <PanelHeader title="Point by point" meta="Each dot is a call, oldest first" />
            <CriteriaHistory
              rows={data.criteriaHistory ?? []}
              personaName={personaName}
              callHref={callHref}
              missedHref={(row) => missedHref(row.personaId, row.key)}
            />
          </Panel>

          <Panel>
            <PanelHeader title="By persona" />
            {data.personas.length === 0 ? (
              <EmptyRow>No practice calls in this range.</EmptyRow>
            ) : (
              <PersonaStatsTable rows={data.personas} label="Results by persona" workspaceId={workspaceId} />
            )}
          </Panel>

          <Panel>
            <PanelHeader title="Calls" meta={data.calls.length >= 200 ? 'Latest 200' : `${data.calls.length}`} />
            {data.calls.length === 0 ? (
              <EmptyRow>No practice calls in this range.</EmptyRow>
            ) : (
              <PracticeCallsTable
                rows={data.calls}
                label="This rep's calls"
                workspaceId={workspaceId}
                hideAgent
                linkSearch={`?agent=${encodeURIComponent(agentId)}`}
                onRetry={(id) => void retry(id)}
                retryingIds={retrying}
              />
            )}
          </Panel>
        </div>
      )}

      {assign && data ? (
        <AssignDialog
          agentIds={[data.agent.id]}
          agentLabel={repName(data.agent)}
          prefill={assign}
          onClose={() => setAssign(null)}
          onAssigned={() => void report.refresh()}
        />
      ) : null}
    </div>
  );
}

export default function PracticeAgentPage() {
  return (
    <Suspense fallback={<TilesSkeleton count={8} label="Loading the rep's report" />}>
      <AgentBody />
    </Suspense>
  );
}
