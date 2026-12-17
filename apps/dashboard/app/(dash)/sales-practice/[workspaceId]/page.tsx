'use client';

import { Suspense, useState } from 'react';
import Link from 'next/link';
import { ClipboardList, Clock, Coins, Gauge, Handshake, PhoneCall, TrendingUp, Trophy, Users } from 'lucide-react';
import { AssignDialog } from '@/components/practice-admin/assign-dialog';
import { missedParam } from '@/lib/practice/calls';
import { Panel, PanelHeader } from '@/components/agents/panel';
import { EmptyRow } from '@/components/agents/grid-list';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Button } from '@/components/ui/primitives';
import { toast } from '@/components/ui/toast';
import { FilterBar, usePracticeFilters, withFilters, type PracticeFilters } from '@/components/practice-admin/filters';
import { NudgesPanel, nudgeOutcome } from '@/components/practice-admin/nudges-panel';
import { usePracticeContext, useReloadPracticeContext } from '@/components/practice-admin/practice-context';
import { PracticeLoadError, practiceMessage } from '@/components/practice-admin/states';
import { SetupChecklist } from '@/components/practice-admin/setup-checklist';
import { usePracticeAppUrl } from '@/components/practice-admin/copy-app-link';
import { useAgentList, usePersonaList, useReportLoad } from '@/components/practice-admin/use-practice';
import { PersonaStatsTable, PracticeTile, ShareBar, TileGrid, TilesSkeleton, changeNote } from '@/components/practice-admin/report-bits';
import { practicePath, usePracticeApi } from '@/lib/practice/api';
import { formatCredits, formatPercent, formatScore, repName } from '@/lib/practice/format';
import type { Overview, RankedAgent } from '@/lib/practice/types';

/**
 * The Sales Practice overview (PRD C3): calls, active reps, average score and
 * pass rate for the period, each against the previous period of the same
 * length; credits, the same-persona improvement metric and AI agreement; the
 * top 3 and bottom 3 reps; who needs a nudge; and what the team keeps
 * missing. A workspace that is not set up yet gets the setup checklist first.
 *
 * A filter change keeps the figures on screen, dimmed, until the new ones
 * arrive — blanking to a skeleton on every click lost the reader's place.
 */

const TILE_COUNT = 8;

function AgentList({
  rows,
  empty,
  label,
  workspaceId,
  filters,
  onAssign,
}: {
  rows: RankedAgent[];
  empty: string;
  label: string;
  workspaceId: string;
  filters: PracticeFilters;
  /** dash-calls: "Assign practice" per row (the bottom 3). */
  onAssign?: (row: RankedAgent) => void;
}) {
  if (rows.length === 0) return <EmptyRow>{empty}</EmptyRow>;
  return (
    <>
      <div
        aria-hidden
        className="flex items-center gap-3 border-b border-[var(--border)] px-4 py-1.5 text-[11px] font-medium uppercase tracking-[0.06em] text-[var(--text-faint)]"
      >
        <span className="w-8 shrink-0">#</span>
        <span className="flex-1">Rep</span>
        <span className="w-10 text-right">Avg</span>
        <span className="w-14 text-right">Pass</span>
      </div>
      <ol aria-label={label} className="divide-y divide-[var(--border)]">
        {rows.map((row) => (
          <li key={row.agent.id} className="flex items-center gap-3 px-4 py-2.5 text-[13px]">
            <span className="w-8 shrink-0 text-[var(--text-faint)] tabular-nums">{row.rank ? `#${row.rank}` : '—'}</span>
            <Link
              href={withFilters(practicePath(workspaceId, `agents/${encodeURIComponent(row.agent.id)}`), filters)}
              className="min-w-0 flex-1 truncate font-medium hover:underline"
              title={row.agent.email}
            >
              {repName(row.agent)}
            </Link>
            <span className="w-10 text-right tabular-nums">
              {formatScore(row.totals.averageScore)}
              <span className="sr-only"> average score</span>
            </span>
            <span className="w-14 text-right text-[var(--text-muted)] tabular-nums">
              {formatPercent(row.totals.passRate)} <span className="sr-only">pass rate</span>
            </span>
            {onAssign ? (
              <button
                type="button"
                onClick={() => onAssign(row)}
                title="Assign practice"
                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[var(--radius)] text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
              >
                <ClipboardList size={14} aria-hidden />
                <span className="sr-only">Assign practice to {repName(row.agent)}</span>
              </button>
            ) : null}
          </li>
        ))}
      </ol>
    </>
  );
}

function LimitsFooter({ workspaceId }: { workspaceId: string }) {
  const context = usePracticeContext();
  if (!context) return null;
  const { dailyLimit, callCapSecs } = context.settings;
  const minutes = Math.round(callCapSecs / 60);
  return (
    <p className="text-[12px] text-[var(--text-faint)]">
      Up to {dailyLimit} calls a day per rep (set by Pineyard) · calls end after {minutes} minutes ·{' '}
      <Link href={practicePath(workspaceId, 'settings')} className="hover:text-[var(--text)] hover:underline">
        Settings
      </Link>
    </p>
  );
}

/** Calls waiting for review, overdue assignments, old-rule scores: each a link to where it is dealt with. */
function Notices({ data, workspaceId, onBackfilled }: { data: Overview; workspaceId: string; onBackfilled: () => void }) {
  const api = usePracticeApi();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const review = data.reviewQueue ?? 0;
  const overdue = data.assignments?.overdue ?? 0;
  const pending = data.rulesBackfill?.pending ?? 0;
  const changes = data.scorecardChanges ?? [];
  if (review === 0 && overdue === 0 && pending === 0 && changes.length === 0) return null;

  const backfill = async () => {
    setBusy(true);
    setError(null);
    try {
      const result = await api.runBackfill(true);
      toast.success(
        'Calls re-scored',
        result.remaining > 0
          ? `${result.rescored} re-scored, ${result.remaining} still to go — run it again to finish.`
          : `${result.rescored} re-scored under the current rule.`,
      );
      setConfirming(false);
      onBackfilled();
    } catch (err) {
      setError(practiceMessage(err, 'The calls could not be re-scored. Try again.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <ul className="flex flex-col gap-1.5 text-[13px]">
      {review > 0 ? (
        <li>
          <Link href={practicePath(workspaceId, 'review')} className="font-medium text-[var(--accent)] hover:underline">
            {review === 1 ? '1 call needs your review' : `${review} calls need your review`}
          </Link>
          <span className="text-[var(--text-muted)]"> — scores the AI was unsure of, or that a rep flagged.</span>
        </li>
      ) : null}
      {overdue > 0 ? (
        <li>
          <Link
            href={`${practicePath(workspaceId, 'assignments')}?status=overdue`}
            className="font-medium text-[var(--accent)] hover:underline"
          >
            {overdue === 1 ? '1 assignment is overdue' : `${overdue} assignments are overdue`}
          </Link>
        </li>
      ) : null}
      {changes.length > 0 ? (
        <li className="text-[var(--text-muted)]">
          Scorecards changed in this range ({changes.map((c) => `${c.personaName} v${c.fromVersion}→v${c.toVersion}`).join(', ')}).
          Scores before and after a change are not like for like.
        </li>
      ) : null}
      {pending > 0 ? (
        <li className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="text-[var(--text-muted)]">
            {pending.toLocaleString()} {pending === 1 ? 'call was' : 'calls were'} scored under the old rule, which let
            points a rep never covered count as not applicable.
          </span>
          <Button variant="secondary" className="h-7 px-2 text-[12.5px]" onClick={() => setConfirming(true)}>
            Re-score them
          </Button>
        </li>
      ) : null}
      {confirming ? (
        <ConfirmDialog
          title="Re-score calls under the current rule?"
          confirmLabel="Re-score"
          busy={busy}
          error={error}
          busyNotice="Re-scoring from what each call already captured. This can take a minute."
          onConfirm={() => void backfill()}
          onCancel={() => setConfirming(false)}
        >
          <p className="text-[13px]">
            Each call is scored again from what it already captured, with points the rep never covered counted as
            missed. Some scores will drop. Your overrides are kept. Nobody is called again and no credits are spent.
          </p>
        </ConfirmDialog>
      ) : null}
    </ul>
  );
}

function OverviewBody() {
  const api = usePracticeApi();
  const workspaceId = api.workspaceId ?? '';
  const context = usePracticeContext();
  const reloadContext = useReloadPracticeContext();
  const appUrl = usePracticeAppUrl();
  const { filters, update } = usePracticeFilters();
  const personas = usePersonaList();
  const agents = useAgentList();
  const overview = useReportLoad<Overview>(api.workspaceId ? `practice-overview|${api.workspaceId}|${filters.key}` : null, () =>
    api.overview(filters.query),
  );
  const [resending, setResending] = useState(false);
  const [assignTo, setAssignTo] = useState<RankedAgent | null>(null);
  const data = overview.data;
  const days = filters.days;

  const resendAll = async () => {
    const invited = (agents.data ?? []).filter((a) => a.status === 'INVITED').map((a) => a.id);
    if (invited.length === 0) return;
    setResending(true);
    try {
      const outcome = nudgeOutcome(await api.nudgeAgents(invited));
      if (outcome.ok) toast.success(outcome.title, outcome.description);
      else toast.danger(outcome.title, outcome.description);
    } catch (err) {
      toast.danger('Invites not resent', practiceMessage(err, 'Try again.'));
    } finally {
      setResending(false);
    }
  };

  const agreement = data?.agreement;
  const improvement = data?.improvement;
  const credits = data?.totals.creditsSpent ?? null;

  return (
    <>
      <FilterBar filters={filters} update={update} personas={personas.data} agents={agents.data} />

      {context ? (
        <div className="mb-5">
          <SetupChecklist context={context} workspaceId={workspaceId} appUrl={appUrl} />
        </div>
      ) : null}

      <p role="status" aria-live="polite" className="sr-only">
        {overview.stale ? 'Updating the overview…' : data ? `Overview for ${filters.rangeLabel}: ${data.totals.calls} calls.` : ''}
      </p>

      {overview.error ? (
        <PracticeLoadError error={overview.error} what="the overview" onRetry={overview.reload} />
      ) : !data ? (
        <TilesSkeleton count={TILE_COUNT} label="Loading the overview" />
      ) : (
        <div
          className={`flex flex-col gap-5 transition-opacity ${overview.stale ? 'opacity-60' : ''}`}
          aria-busy={overview.stale || undefined}
        >
          <div className="flex flex-col gap-2">
            <p className="text-[13px] text-[var(--text-muted)]">
              {data.team.agents.toLocaleString()} {data.team.agents === 1 ? 'rep' : 'reps'} on the team
              {data.team.neverSignedIn > 0 ? (
                <>
                  {' · '}
                  <Link
                    href={`${practicePath(workspaceId, 'agents')}?status=INVITED`}
                    className="font-medium text-[var(--text)] hover:underline"
                  >
                    {data.team.neverSignedIn.toLocaleString()} never signed in
                  </Link>{' '}
                  <Button
                    variant="ghost"
                    className="h-7 px-2 text-[12.5px]"
                    loading={resending}
                    disabled={!agents.data}
                    onClick={() => void resendAll()}
                  >
                    Resend all invites
                  </Button>
                </>
              ) : (
                ' · everyone has signed in'
              )}
            </p>
            <Notices data={data} workspaceId={workspaceId} onBackfilled={() => {
              overview.reload();
              reloadContext();
            }} />
          </div>

          <TileGrid count={TILE_COUNT}>
            <PracticeTile
              label="Practice calls"
              icon={PhoneCall}
              accent="var(--chart-1)"
              value={data.totals.calls.toLocaleString()}
              change={{ value: data.change.calls, unit: 'count', days }}
              note={data.change.calls === null || data.change.calls === undefined ? changeNote(null, days, 'count') : `vs previous ${days} days`}
              href={withFilters(practicePath(workspaceId, 'calls'), filters)}
            />
            <PracticeTile
              label="Active reps"
              icon={Users}
              accent="var(--chart-2)"
              value={data.totals.activeAgents.toLocaleString()}
              change={{ value: data.change.activeAgents, unit: 'count', days }}
              note={`of ${data.team.agents.toLocaleString()} on the team`}
            />
            <PracticeTile
              label="Average score"
              icon={Gauge}
              accent="var(--chart-3)"
              value={data.totals.averageScore === null ? null : formatScore(data.totals.averageScore)}
              change={{ value: data.change.averageScore, unit: 'points', days }}
              note={data.totals.averageScore === null ? 'No scored calls in this range' : 'out of 100'}
            />
            <PracticeTile
              label="Pass rate"
              icon={Trophy}
              accent="var(--chart-4)"
              value={data.totals.passRate === null ? null : formatPercent(data.totals.passRate)}
              change={{ value: data.change.passRate, unit: 'pp', days }}
              note={data.totals.passRate === null ? 'No scored calls in this range' : `of ${data.totals.scoredCalls.toLocaleString()} scored calls`}
            />
            <PracticeTile
              label="Practice minutes"
              icon={Clock}
              accent="var(--chart-5)"
              value={data.totals.practiceMinutes.toLocaleString()}
              note={`${data.totals.scoredCalls.toLocaleString()} scored ${data.totals.scoredCalls === 1 ? 'call' : 'calls'}`}
            />
            <PracticeTile
              label="Credits spent"
              icon={Coins}
              accent="var(--chart-6)"
              value={credits === null || credits === undefined ? null : formatCredits(credits)}
              note={credits === null || credits === undefined ? 'Not available' : 'on practice calls in this range'}
            />
            <PracticeTile
              label="Improvement on same persona"
              icon={TrendingUp}
              accent="var(--chart-7)"
              value={
                improvement?.samePersona === null || improvement?.samePersona === undefined
                  ? null
                  : `${improvement.samePersona > 0 ? '+' : improvement.samePersona < 0 ? '−' : ''}${Math.abs(Math.round(improvement.samePersona * 10) / 10)} pts`
              }
              note={
                improvement?.samePersona === null || improvement?.samePersona === undefined
                  ? 'Needs a rep with 6 scored calls on one persona'
                  : `Calls 4–6 vs 1–3 · ${improvement.agents} ${improvement.agents === 1 ? 'rep' : 'reps'}`
              }
            />
            <PracticeTile
              label="AI agreement"
              icon={Handshake}
              accent="var(--chart-8)"
              value={agreement?.criteriaAgreementPct === null || agreement?.criteriaAgreementPct === undefined ? null : formatPercent(agreement.criteriaAgreementPct)}
              note={
                !agreement || agreement.criteriaAgreementPct === null
                  ? 'Review calls to measure how often you agree with the AI'
                  : `Target ${agreement.target}% · ${agreement.reviewedCalls} reviewed ${agreement.reviewedCalls === 1 ? 'call' : 'calls'}`
              }
              href={practicePath(workspaceId, 'review')}
            />
          </TileGrid>

          <div className="grid gap-5 lg:grid-cols-2">
            <Panel>
              <PanelHeader title="Top 3 reps" meta="By average score" />
              <AgentList
                rows={data.top}
                label="Top reps"
                empty="Nobody has 3 scored calls in this range yet."
                workspaceId={workspaceId}
                filters={filters}
              />
            </Panel>
            <Panel>
              <PanelHeader title="Bottom 3 reps" meta="Who needs the most help" />
              <AgentList
                rows={data.bottom}
                label="Bottom reps"
                empty="Fewer than 4 reps are ranked, so there is no separate bottom 3."
                workspaceId={workspaceId}
                filters={filters}
                onAssign={(row) => setAssignTo(row)}
              />
            </Panel>
          </div>

          <NudgesPanel query={filters.query} queryKey={filters.key} />

          <Panel>
            <PanelHeader title="Biggest gaps" meta="Scorecard points passed least often" />
            {data.biggestGaps.length === 0 ? (
              <EmptyRow>No scored calls in this range yet.</EmptyRow>
            ) : (
              <ul className="divide-y divide-[var(--border)]">
                {data.biggestGaps.map((gap) => (
                  <li
                    key={`${gap.personaId ?? ''}:${gap.key}:${gap.question}`}
                    className="flex flex-col gap-1.5 px-4 py-2.5 text-[13px] sm:flex-row sm:items-center sm:gap-4"
                  >
                    <span className="min-w-0 flex-1">
                      <Link
                        href={withFilters(
                          practicePath(workspaceId, 'gaps'),
                          filters,
                          undefined,
                          gap.personaId ? { persona: gap.personaId } : {},
                        )}
                        className="hover:underline"
                      >
                        {gap.question}
                      </Link>
                      {gap.personaName || (gap.personaId && gap.passShare !== 100) ? (
                        <span className="block text-[12px] text-[var(--text-faint)]">
                          {gap.personaName}
                          {gap.personaId && gap.passShare !== 100 ? (
                            <>
                              {gap.personaName ? ' · ' : ''}
                              <Link
                                href={withFilters(practicePath(workspaceId, 'calls'), filters, undefined, {
                                  persona: gap.personaId,
                                  missed: missedParam(gap.personaId, gap.key),
                                })}
                                className="hover:text-[var(--text)] hover:underline"
                              >
                                missed calls<span className="sr-only"> for “{gap.question}”</span>
                              </Link>
                            </>
                          ) : null}
                        </span>
                      ) : null}
                      {gap.personaId && gap.topMissers?.length ? (
                        <span className="block text-[12px] text-[var(--text-muted)]">
                          Missed most by{' '}
                          {gap.topMissers.slice(0, 2).map((m, i) => (
                            <span key={m.agentId}>
                              {i > 0 ? ', ' : ''}
                              <Link
                                href={withFilters(practicePath(workspaceId, 'calls'), filters, undefined, {
                                  agent: m.agentId,
                                  persona: gap.personaId as string,
                                  missed: missedParam(gap.personaId as string, gap.key),
                                })}
                                className="font-medium hover:text-[var(--text)] hover:underline"
                              >
                                {repName({ email: m.email, name: m.agentName })}
                                <span className="sr-only">
                                  {' '}
                                  — missed {m.missed} of {m.applied}, see those calls
                                </span>
                              </Link>
                            </span>
                          ))}
                        </span>
                      ) : null}
                    </span>
                    <span className="w-full shrink-0 sm:w-[200px]">
                      <ShareBar value={gap.passShare} label="Passed on" />
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <div className="border-t border-[var(--border)] px-4 py-2 text-[12.5px]">
              <Link href={withFilters(practicePath(workspaceId, 'gaps'), filters)} className="hover:underline">
                All gaps
              </Link>
            </div>
          </Panel>

          {data.delivery && data.delivery.calls > 0 ? (
            <Panel>
              <PanelHeader title="How the team talks" meta={`Average over ${data.delivery.calls} calls · not part of the score`} />
              <dl className="grid grid-cols-2 gap-px bg-[var(--border)] sm:grid-cols-4">
                {[
                  ['Rep talk share', data.delivery.talkRatio === null ? '—' : `${Math.round(data.delivery.talkRatio)}%`],
                  ['Longest monologue', data.delivery.longestMonologueSecs === null ? '—' : `${Math.round(data.delivery.longestMonologueSecs)}s`],
                  ['Questions asked', data.delivery.questionCount === null ? '—' : `${Math.round(data.delivery.questionCount * 10) / 10}`],
                  ['Fillers per minute', data.delivery.fillerPerMin === null ? '—' : `${Math.round(data.delivery.fillerPerMin * 10) / 10}`],
                ].map(([label, value]) => (
                  <div key={label} className="bg-[var(--bg)] px-4 py-3">
                    <dt className="text-[12px] text-[var(--text-muted)]">{label}</dt>
                    <dd className="mt-0.5 text-[17px] font-semibold tabular-nums">{value}</dd>
                  </div>
                ))}
              </dl>
            </Panel>
          ) : null}

          <Panel>
            <PanelHeader title="By persona" />
            {data.personas.length === 0 ? (
              <EmptyRow>No practice calls in this range.</EmptyRow>
            ) : (
              <PersonaStatsTable rows={data.personas} label="Results by persona" workspaceId={workspaceId} />
            )}
          </Panel>

          <LimitsFooter workspaceId={workspaceId} />
        </div>
      )}

      {assignTo ? (
        <AssignDialog
          agentIds={[assignTo.agent.id]}
          agentLabel={repName(assignTo.agent)}
          prefill={{}}
          onClose={() => setAssignTo(null)}
          onAssigned={() => overview.reload()}
        />
      ) : null}
    </>
  );
}

export default function SalesPracticeOverviewPage() {
  return (
    <Suspense fallback={<TilesSkeleton count={TILE_COUNT} label="Loading the overview" />}>
      <OverviewBody />
    </Suspense>
  );
}
