'use client';

import { Suspense } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  ClipboardCheck,
  Gauge,
  Handshake,
  PhoneCall,
  ShieldAlert,
  ThumbsUp,
} from 'lucide-react';
import { MetricTile } from '@/components/analytics/metric-tile';
import { ChartCard } from '@/components/analytics/chart-card';
import { buttonClass } from '@/components/ui/primitives';
import { EvalFilterBar, useEvalFilters } from '@/components/evals/eval-filters';
import { useScorecards, useWorkspaceAgents } from '@/components/evals/use-references';
import { useLoad } from '@/components/evals/use-load';
import { EmptyState, LoadError, Skeleton } from '@/components/evals/states';
import { ScoreTrend } from '@/components/evals/score-trend';
import { FailingCriteria } from '@/components/evals/failing-criteria';
import { ResultPill, ScoreBadge } from '@/components/evals/score';
import { useEvalsApi } from '@/lib/evals/api';
import { callTime, percent, scoreText } from '@/lib/evals/format';
import { rangeSummary } from '@/lib/analytics-range';
import type { Summary } from '@/lib/evals/types';

/**
 * How this workspace's calls scored, over a window.
 *
 * Read-only. Every figure is a share of the calls that were scored in range,
 * and a figure with nothing under it renders as an em dash with the reason,
 * never as a zero: a 0% pass rate is an alarming result, not an empty week.
 */

function OverviewSkeleton() {
  return (
    <div role="status" aria-label="Loading the overview">
      <div className="mb-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        {Array.from({ length: 5 }, (_, i) => (
          <div key={i} className="rounded-[var(--radius-lg)] border border-[var(--border)] px-4 py-3.5">
            <Skeleton className="h-3 w-24" />
            <Skeleton className="mt-3 h-7 w-16" />
            <Skeleton className="mt-2 h-2.5 w-32" />
          </div>
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <Skeleton className="h-[260px] rounded-[var(--radius-lg)]" />
        <Skeleton className="h-[260px] rounded-[var(--radius-lg)]" />
      </div>
    </div>
  );
}

function Kpis({ summary }: { summary: Summary }) {
  const none = summary.total_evaluated === 0;
  return (
    <div className="mb-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
      <MetricTile
        label="Calls scored"
        icon={PhoneCall}
        accent="var(--chart-1)"
        value={summary.total_evaluated.toLocaleString()}
        note={`${summary.reviewed_count.toLocaleString()} reviewed by your team`}
      />
      <MetricTile
        label="Average score"
        icon={Gauge}
        accent="var(--chart-7)"
        value={none ? null : scoreText(summary.avg_score)}
        note={none ? 'No calls scored in this range' : 'Out of 100, across every scored call'}
      />
      <MetricTile
        label="Pass rate"
        icon={ThumbsUp}
        accent="var(--chart-6)"
        value={none ? null : percent(summary.pass_rate)}
        note={
          none
            ? 'No calls to measure'
            : `${Math.round((summary.pass_rate ?? 0) * summary.total_evaluated).toLocaleString()} of ${summary.total_evaluated.toLocaleString()} calls passed`
        }
      />
      <MetricTile
        label="Must-pass failures"
        icon={ShieldAlert}
        accent="var(--chart-8)"
        value={summary.fatal_count.toLocaleString()}
        note="Calls scored 0 because a must-pass question failed"
      />
      <MetricTile
        label="AI–human agreement"
        icon={Handshake}
        accent="var(--chart-3)"
        value={percent(summary.ai_human_agreement)}
        note={
          summary.ai_human_agreement === null
            ? 'Appears once your team reviews a call'
            : 'Answers your reviewers kept unchanged'
        }
      />
    </div>
  );
}

function AgentTable({ rows, linkQuery }: { rows: Summary['by_agent']; linkQuery: string }) {
  if (rows.length === 0) {
    return <p className="py-6 text-center text-[13px] text-[var(--text-muted)]">No agents had calls scored.</p>;
  }
  return (
    <div className="-mx-4 overflow-x-auto px-4">
      <table className="w-full min-w-[420px] text-[13px]">
        <thead>
          <tr className="border-b border-[var(--border)] text-left text-[11.5px] font-medium tracking-[0.06em] text-[var(--text-faint)] uppercase">
            <th scope="col" className="py-2 pr-3 font-medium">Agent</th>
            <th scope="col" className="py-2 pr-3 text-right font-medium">Calls</th>
            <th scope="col" className="py-2 pr-3 text-right font-medium">Avg score</th>
            <th scope="col" className="py-2 text-right font-medium">Pass rate</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.agent_id ?? 'none'} className="border-b border-[var(--border)] last:border-b-0">
              <th scope="row" className="max-w-[220px] truncate py-2.5 pr-3 text-left font-normal">
                {row.agent_id ? (
                  <Link
                    href={`/evals/calls?agent=${encodeURIComponent(row.agent_id)}${linkQuery}`}
                    className="hover:text-[var(--accent)]"
                  >
                    {row.agent_name ?? 'Unnamed agent'}
                  </Link>
                ) : (
                  <span className="text-[var(--text-muted)]">No agent</span>
                )}
              </th>
              <td className="py-2.5 pr-3 text-right tabular-nums">{row.evaluated.toLocaleString()}</td>
              <td className="py-2.5 pr-3 text-right tabular-nums">{scoreText(row.avg_score) ?? '—'}</td>
              <td className="py-2.5 text-right tabular-nums">{percent(row.pass_rate) ?? '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function WorstCalls({ rows }: { rows: Summary['worst_calls'] }) {
  if (rows.length === 0) {
    return <p className="py-6 text-center text-[13px] text-[var(--text-muted)]">No scored calls in this range.</p>;
  }
  return (
    <ul className="-my-1 divide-y divide-[var(--border)]">
      {rows.slice(0, 5).map((row) => (
        <li key={row.session_id} className="relative py-2.5">
          <div className="flex items-start gap-3">
            <ScoreBadge row={row} className="mt-0.5" />
            <div className="min-w-0 flex-1">
              <Link
                href={`/evals/calls/${encodeURIComponent(row.session_id)}`}
                className="block truncate text-[13px] font-medium after:absolute after:inset-0 hover:text-[var(--accent)]"
              >
                {row.agent_name ?? 'Call'} · {callTime(row.started_at ?? row.created_at) ?? 'Unknown time'}
              </Link>
              <p className="mt-0.5 line-clamp-2 text-[12px] text-[var(--text-muted)]">
                {row.failed_criteria.length
                  ? `Failed: ${row.failed_criteria.slice(0, 2).join(' · ')}${row.failed_criteria.length > 2 ? ` · +${row.failed_criteria.length - 2} more` : ''}`
                  : 'No failed questions'}
              </p>
            </div>
            <span className="hidden shrink-0 sm:block">
              <ResultPill row={row} />
            </span>
          </div>
        </li>
      ))}
    </ul>
  );
}

function OverviewInner() {
  const evals = useEvalsApi();
  const { filters, update } = useEvalFilters();
  const agents = useWorkspaceAgents();
  const scorecards = useScorecards();

  const query = {
    agent_id: filters.agentId || undefined,
    scorecard_id: filters.scorecardId || undefined,
    from: filters.from,
    to: filters.to,
  };
  const key = evals.workspaceId ? `summary|${evals.workspaceId}|${JSON.stringify(query)}` : null;
  const summary = useLoad<Summary>(key, () => evals.summary(query));

  const narrowed = Boolean(filters.agentId || filters.scorecardId);
  const passScore = filters.scorecardId
    ? (scorecards.data?.find((card) => card.id === filters.scorecardId)?.pass_score ?? null)
    : scorecards.data?.length === 1
      ? scorecards.data[0].pass_score
      : null;

  // Carries the window into the calls links, so "this agent's calls" opens on
  // the same days the reader is looking at.
  const linkQuery = (() => {
    const search = new URLSearchParams();
    if (filters.window.kind === 'custom') {
      search.set('from', filters.window.from);
      search.set('to', filters.window.to);
    } else if (filters.window.days !== 7) search.set('days', String(filters.window.days));
    if (filters.scorecardId) search.set('scorecard', filters.scorecardId);
    const text = search.toString();
    return text ? `&${text}` : '';
  })();

  // No scorecard at all is a fact about the workspace, and the one thing to
  // do about it is make one. Checked before the summary, which would only say
  // "nothing scored" without saying why.
  if (scorecards.data && scorecards.data.length === 0 && !narrowed) {
    return (
      <EmptyState
        icon={ClipboardCheck}
        title="Set up a scorecard to start scoring calls"
        action={
          <Link href="/evals/scorecards/new" className={buttonClass('primary')}>
            Create a scorecard
          </Link>
        }
      >
        A scorecard is the list of questions every call is audited against: did the agent greet the
        customer, handle the objection, agree a next step. Attach it to an agent and its calls are scored
        with the proof behind each answer.
      </EmptyState>
    );
  }

  return (
    <>
      <EvalFilterBar filters={filters} update={update} agents={agents.data} scorecards={scorecards.data} />

      {summary.error ? (
        <LoadError error={summary.error} what="the overview" onRetry={summary.reload} />
      ) : summary.loading || !summary.data ? (
        <OverviewSkeleton />
      ) : summary.data.total_evaluated === 0 ? (
        <EmptyState
          icon={PhoneCall}
          title="No calls scored in this range"
          action={
            narrowed ? (
              <button
                type="button"
                className={buttonClass('secondary')}
                onClick={() =>
                  update((search) => {
                    search.delete('agent');
                    search.delete('scorecard');
                  })
                }
              >
                Clear filters
              </button>
            ) : (
              <Link href="/evals/scorecards" className={buttonClass('secondary')}>
                Check which agents have a scorecard
              </Link>
            )
          }
        >
          Nothing was scored {rangeSummary(filters.range).replace(/^./, (c) => c.toLowerCase())}
          {narrowed ? ' for these filters' : ''}. Calls are scored once they end, for agents that have a
          scorecard attached.
        </EmptyState>
      ) : (
        <>
          <Kpis summary={summary.data} />

          <div className="mb-4 grid gap-4 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
            <ChartCard
              title="Score trend"
              subtitle="Average score per day, and the share of calls that passed"
            >
              <ScoreTrend summary={summary.data} passScore={passScore} />
            </ChartCard>
            <ChartCard title="Where calls fail" subtitle="Questions most often answered against the call">
              <FailingCriteria rows={summary.data.by_criterion} />
            </ChartCard>
          </div>

          <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
            <ChartCard title="By agent" subtitle="How each agent's calls scored">
              <AgentTable rows={summary.data.by_agent} linkQuery={linkQuery} />
            </ChartCard>
            <ChartCard title="Lowest-scoring calls" subtitle="Start your review here">
              <WorstCalls rows={summary.data.worst_calls} />
              <Link
                href={`/evals/calls?result=failed${linkQuery}${filters.agentId ? `&agent=${encodeURIComponent(filters.agentId)}` : ''}`}
                className="mt-3 inline-flex items-center gap-1 text-[12.5px] text-[var(--accent)] hover:underline"
              >
                All failed calls
                <ArrowRight size={13} aria-hidden />
              </Link>
            </ChartCard>
          </div>
        </>
      )}
    </>
  );
}

export default function EvalsOverviewPage() {
  return (
    <Suspense fallback={<OverviewSkeleton />}>
      <OverviewInner />
    </Suspense>
  );
}
