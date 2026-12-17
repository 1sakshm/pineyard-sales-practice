'use client';

import { Suspense } from 'react';
import Link from 'next/link';
import { ClipboardCheck, SearchX } from 'lucide-react';
import { GridCell, GridList, GridRow, RowLink, type GridColumn } from '@/components/agents/grid-list';
import { Pager } from '@/components/ui/pager';
import { buttonClass } from '@/components/ui/primitives';
import { EvalFilterBar, useEvalFilters } from '@/components/evals/eval-filters';
import { useScorecards, useWorkspaceAgents } from '@/components/evals/use-references';
import { useLoad } from '@/components/evals/use-load';
import { EmptyState, LoadError, SkeletonRows } from '@/components/evals/states';
import { ResultPill, ReviewedMark, ScoreBadge } from '@/components/evals/score';
import { useEvalsApi } from '@/lib/evals/api';
import { callTime } from '@/lib/evals/format';
import { duration } from '@/lib/format';
import type { EvaluationList } from '@/lib/evals/types';

/**
 * Every scored call, filterable, newest first. The audit queue.
 *
 * Filters and the page live in the URL (`agent`, `scorecard`, `result`,
 * `days` or `from`/`to`, `page`), so a filtered queue is a link a QA lead can
 * send. A filter change replaces and returns to page 1; turning a page pushes.
 */

const PAGE_SIZE = 25;

const COLUMNS: GridColumn[] = [
  { key: 'call', label: 'Call' },
  { key: 'scorecard', label: 'Scorecard' },
  { key: 'score', label: 'Score' },
  { key: 'result', label: 'Result' },
  { key: 'failed', label: 'Failed questions' },
  { key: 'reviewed', label: 'Review' },
  { key: 'duration', label: 'Length', align: 'end' },
];

const TEMPLATE = 'minmax(170px,1.3fr) minmax(120px,0.9fr) 56px 140px minmax(180px,1.6fr) 104px 56px';

function FailedList({ questions }: { questions: string[] }) {
  if (questions.length === 0) return <span className="text-[var(--text-faint)]">None</span>;
  return (
    <span title={questions.join('\n')} className="block truncate text-[12.5px] text-[var(--text-muted)]">
      {questions[0]}
      {questions.length > 1 ? (
        <span className="ml-1.5 rounded-full bg-[var(--surface-hover)] px-1.5 py-px text-[11px] text-[var(--text-muted)]">
          +{questions.length - 1}
        </span>
      ) : null}
    </span>
  );
}

function CallsInner() {
  const evals = useEvalsApi();
  const { filters, update, goToPage } = useEvalFilters();
  const agents = useWorkspaceAgents();
  const scorecards = useScorecards();

  const query = {
    agent_id: filters.agentId || undefined,
    scorecard_id: filters.scorecardId || undefined,
    passed: filters.result === 'all' ? undefined : filters.result === 'passed',
    from: filters.from,
    to: filters.to,
    limit: PAGE_SIZE,
    offset: (filters.page - 1) * PAGE_SIZE,
  };
  const key = evals.workspaceId ? `evaluations|${evals.workspaceId}|${JSON.stringify(query)}` : null;
  const list = useLoad<EvaluationList>(key, () => evals.listEvaluations(query));

  const narrowed = Boolean(filters.agentId || filters.scorecardId || filters.result !== 'all');
  const items = list.data?.items ?? [];
  const total = list.data?.total ?? 0;
  // A list the backend could not page past ends here, whatever the total says.
  const truncated = list.data?.truncated === true;
  const hasMore = !truncated && query.offset + items.length < total;
  const truncatedNote = truncated ? (
    <p className="text-[12.5px] text-[var(--text-muted)]">
      Showing the most recent calls. Filter by agent to see older ones.
    </p>
  ) : null;

  return (
    <>
      <EvalFilterBar
        filters={filters}
        update={update}
        agents={agents.data}
        scorecards={scorecards.data}
        showResult
      />

      {list.error ? (
        <LoadError error={list.error} what="scored calls" onRetry={list.reload} />
      ) : list.loading || !list.data ? (
        <SkeletonRows rows={8} label="Loading scored calls" />
      ) : items.length === 0 && filters.page > 1 ? (
        <EmptyState title="No calls on this page" action={
          <button type="button" className={buttonClass('secondary')} onClick={() => goToPage(1)}>
            Back to page 1
          </button>
        }>
          {truncated ? 'Showing the most recent calls. Filter by agent to see older ones.' : null}
        </EmptyState>
      ) : items.length === 0 ? (
        narrowed ? (
          <EmptyState
            icon={SearchX}
            title="No scored calls match these filters"
            action={
              <button
                type="button"
                className={buttonClass('secondary')}
                onClick={() =>
                  update((search) => {
                    search.delete('agent');
                    search.delete('scorecard');
                    search.delete('result');
                  })
                }
              >
                Clear filters
              </button>
            }
          >
            Try another agent or scorecard, or a wider date range.
          </EmptyState>
        ) : (
          <EmptyState
            icon={ClipboardCheck}
            title="No calls scored in this range"
            action={
              <Link href="/evals/scorecards" className={buttonClass('secondary')}>
                Manage scorecards
              </Link>
            }
          >
            Calls appear here once they end, for agents with a scorecard attached. Widen the date
            range to see earlier calls.
          </EmptyState>
        )
      ) : (
        <>
          <p className="mb-2 text-[12.5px] text-[var(--text-muted)]">
            {total.toLocaleString()} {total === 1 ? 'call' : 'calls'} scored
            {narrowed ? ' matching these filters' : ''}
          </p>
          <div className="overflow-x-auto">
            <div className="min-w-[900px]">
              <GridList columns={COLUMNS} template={TEMPLATE} label="Scored calls">
                {items.map((row) => (
                  <GridRow key={row.session_id} template={TEMPLATE} interactive>
                    <GridCell>
                      <RowLink href={`/evals/calls/${encodeURIComponent(row.session_id)}`}>
                        <span className="font-medium">{row.agent_name ?? 'Unknown agent'}</span>
                      </RowLink>
                      <span className="block truncate text-[11.5px] text-[var(--text-faint)]">
                        {callTime(row.started_at ?? row.created_at) ?? 'Time not recorded'}
                      </span>
                    </GridCell>
                    <GridCell className="text-[var(--text-muted)]">{row.scorecard_name ?? '—'}</GridCell>
                    <GridCell>
                      <ScoreBadge row={row} />
                    </GridCell>
                    <GridCell>
                      <ResultPill row={row} />
                    </GridCell>
                    <GridCell>
                      <FailedList questions={row.failed_criteria} />
                    </GridCell>
                    <GridCell>
                      <ReviewedMark reviewed={row.reviewed} />
                    </GridCell>
                    <GridCell align="end" className="tabular-nums text-[var(--text-muted)]">
                      {duration(row.duration_seconds) ?? '—'}
                    </GridCell>
                  </GridRow>
                ))}
              </GridList>
            </div>
          </div>
          {truncatedNote ? <div className="mt-4">{truncatedNote}</div> : null}
          {filters.page > 1 || hasMore ? (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
              <p className="text-[12.5px] text-[var(--text-faint)]">
                Showing {query.offset + 1}–{query.offset + items.length} of {total.toLocaleString()}
              </p>
              <Pager page={filters.page} hasMore={hasMore} onPage={goToPage} label="Scored call pages" />
            </div>
          ) : null}
        </>
      )}
    </>
  );
}

export default function EvalsCallsPage() {
  return (
    <Suspense fallback={<SkeletonRows rows={8} label="Loading scored calls" />}>
      <CallsInner />
    </Suspense>
  );
}
