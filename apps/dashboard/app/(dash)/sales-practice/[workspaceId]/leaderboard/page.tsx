'use client';

import { Suspense, useState } from 'react';
import Link from 'next/link';
import { Trophy } from 'lucide-react';
import { EmptyRow, GridCell, GridList, GridRow, RowLink, type GridColumn } from '@/components/agents/grid-list';
import { Panel, PanelHeader } from '@/components/agents/panel';
import { EmptyState, SkeletonRows } from '@/components/evals/states';
import { Pill } from '@/components/evals/score';
import { Button, Input } from '@/components/ui/primitives';
import { ExportButton } from '@/components/practice-admin/export-button';
import { FilterBar, usePracticeFilters, withFilters } from '@/components/practice-admin/filters';
import { TrendMark } from '@/components/practice-admin/marks';
import { readVersions, ScorecardChangesBanner, VersionSelect } from '@/components/practice-admin/scorecard-changes';
import { PracticeLoadError } from '@/components/practice-admin/states';
import { useAgentList, usePersonaList, useReportLoad } from '@/components/practice-admin/use-practice';
import { practicePath, usePracticeApi } from '@/lib/practice/api';
import { DIFFICULTIES, DIFFICULTY_LABEL, formatPercent, formatScore, repName } from '@/lib/practice/format';
import { mixDiffers } from '@/lib/practice/team';
import type { Difficulty, Leaderboard } from '@/lib/practice/types';

/**
 * Agents ranked by average score (PRD C4; ties by pass rate, then more scored
 * calls — the server's order). The first and last ranked rows are labelled in
 * words ("Top performer", "Needs most help"), never by colour alone. Agents
 * with fewer than `minCalls` scored calls are listed below as "not enough
 * calls". The name search narrows what is shown and never changes a rank.
 *
 * Each row shows its Mix — scored calls at Easy, Medium and Hard — and when
 * the ranked reps practised mostly at different difficulties a banner says
 * the ranks are not like for like and offers one difficulty to compare on.
 */

const COLUMNS: GridColumn[] = [
  { key: 'rank', label: 'Rank' },
  { key: 'agent', label: 'Agent' },
  { key: 'avg', label: 'Avg score', align: 'end' },
  { key: 'pass', label: 'Pass rate', align: 'end' },
  { key: 'calls', label: 'Calls', align: 'end' },
  { key: 'mix', label: 'Mix (E · M · H)', align: 'end' },
  { key: 'trend', label: 'Trend', align: 'end' },
];
const TEMPLATE = '64px minmax(240px,2fr) 90px 90px 80px 130px 90px';

function MixCell({ mix }: { mix?: Record<Difficulty, number> }) {
  if (!mix) return <span className="text-[var(--text-faint)]">—</span>;
  return (
    <span className="inline-flex items-center gap-1.5 tabular-nums">
      {DIFFICULTIES.map((difficulty) => (
        <span key={difficulty} className="inline-flex items-center gap-0.5" title={`${mix[difficulty] ?? 0} ${DIFFICULTY_LABEL[difficulty]}`}>
          <span aria-hidden className="text-[11px] text-[var(--text-faint)]">
            {DIFFICULTY_LABEL[difficulty].charAt(0)}
          </span>
          <span aria-hidden>{mix[difficulty] ?? 0}</span>
        </span>
      ))}
      <span className="sr-only">
        {DIFFICULTIES.map((d) => `${mix[d] ?? 0} ${DIFFICULTY_LABEL[d]}`).join(', ')} scored calls
      </span>
    </span>
  );
}

function LeaderboardBody() {
  const api = usePracticeApi();
  const workspaceId = api.workspaceId ?? '';
  const { filters, update } = usePracticeFilters();
  const personas = usePersonaList();
  const agents = useAgentList();
  const [search, setSearch] = useState('');
  const versions = readVersions(filters.params, 'all');
  const query = { ...filters.query, ...(versions === 'latest' ? { versions } : {}) };
  const board = useReportLoad<Leaderboard>(
    api.workspaceId ? `practice-leaderboard|${api.workspaceId}|${filters.key}|${versions}` : null,
    () => api.leaderboard(query),
  );
  const data = board.data;
  const needle = search.trim().toLowerCase();
  const matches = (agent: { email: string; name?: string | null }) =>
    !needle || agent.email.toLowerCase().includes(needle) || (agent.name ?? '').toLowerCase().includes(needle);
  const agentHref = (id: string) => withFilters(practicePath(workspaceId, `agents/${encodeURIComponent(id)}`), filters);

  const lastRank = data?.ranked.length ?? 0;
  const ranked = data ? data.ranked.map((row, index) => ({ row, rank: row.rank ?? index + 1 })) : [];
  const shownRanked = ranked.filter(({ row }) => matches(row.agent));
  const shownUnranked = data ? data.unranked.filter((row) => matches(row.agent)) : [];

  return (
    <>
      <FilterBar filters={filters} update={update} personas={personas.data} agents={agents.data} showAgent={false}>
        <label className="flex flex-col gap-1 text-[12px] font-medium text-[var(--text-muted)]">
          Find a rep
          <Input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Name or email"
            className="w-[200px]"
          />
        </label>
        <VersionSelect value={versions} fallback="all" onChange={(v) => update({ versions: v })} />
        <div className="ml-auto">
          <ExportButton
            kind="leaderboard"
            query={query}
            label="Export CSV"
            count={data ? data.ranked.length + data.unranked.length : null}
          />
        </div>
      </FilterBar>

      <ScorecardChangesBanner
        changes={data?.scorecardChanges}
        versions={versions}
        onShowLatest={() => update({ versions: 'latest' })}
      />

      {board.error ? (
        <PracticeLoadError error={board.error} what="the leaderboard" onRetry={board.reload} />
      ) : !data ? (
        <SkeletonRows rows={6} label="Loading the leaderboard" />
      ) : data.ranked.length === 0 && data.unranked.length === 0 ? (
        <EmptyState icon={Trophy} title="No reps on the team yet">
          Reps appear here once they are added and have practice calls.
        </EmptyState>
      ) : (
        <div className={`flex flex-col gap-5 transition-opacity ${board.stale ? 'opacity-60' : ''}`} aria-busy={board.stale || undefined}>
          {!filters.difficulty && mixDiffers(data.ranked) ? (
            <div
              role="status"
              className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[var(--radius-lg)] border border-[var(--warning)]/35 bg-[var(--warning)]/[0.06] px-3.5 py-2.5 text-[13px]"
            >
              <p className="min-w-0 flex-1">
                Reps practised at different difficulties, so these ranks are not like for like — an average on Easy
                personas beats the same skill on Hard ones. Compare on one difficulty:
              </p>
              <span className="flex gap-1.5">
                {DIFFICULTIES.map((difficulty) => (
                  <Button key={difficulty} variant="secondary" className="h-8" onClick={() => update({ difficulty })}>
                    {DIFFICULTY_LABEL[difficulty]}
                  </Button>
                ))}
              </span>
            </div>
          ) : null}
          {data.ranked.length === 0 ? (
            <EmptyRow>Nobody has {data.minCalls} scored calls in this range yet, so nobody is ranked.</EmptyRow>
          ) : shownRanked.length === 0 ? (
            <EmptyRow>No ranked rep matches “{search.trim()}”.</EmptyRow>
          ) : (
            <>
            {/* Below sm each ranked rep is a card: the grid needs 860px and a phone would scroll sideways. */}
            <ol className="flex flex-col gap-2 sm:hidden" aria-label="Leaderboard">
              {shownRanked.map(({ row, rank }) => (
                <li key={row.agent.id} className="rounded-[var(--radius-lg)] border border-[var(--border)] px-3.5 py-3 text-[13px]">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold tabular-nums">#{rank}</span>
                    <Link href={agentHref(row.agent.id)} className="min-w-0 flex-1 truncate font-medium hover:underline" title={row.agent.email}>
                      {repName(row.agent)}
                    </Link>
                    {rank === 1 ? <Pill tone="positive">Top performer</Pill> : null}
                    {rank === lastRank && lastRank > 1 ? <Pill tone="caution">Needs most help</Pill> : null}
                  </div>
                  <dl className="mt-2 grid grid-cols-3 gap-2 text-[12px]">
                    <div>
                      <dt className="text-[var(--text-faint)]">Avg</dt>
                      <dd className="tabular-nums">{formatScore(row.totals.averageScore)}</dd>
                    </div>
                    <div>
                      <dt className="text-[var(--text-faint)]">Pass rate</dt>
                      <dd className="tabular-nums">{formatPercent(row.totals.passRate)}</dd>
                    </div>
                    <div>
                      <dt className="text-[var(--text-faint)]">Calls</dt>
                      <dd className="tabular-nums">{row.totals.testCalls.toLocaleString()}</dd>
                    </div>
                  </dl>
                  <div className="mt-1.5 flex items-center justify-between gap-2 text-[12px]">
                    <MixCell mix={row.mix} />
                    <TrendMark trend={row.totals.trend} />
                  </div>
                </li>
              ))}
            </ol>
            <div className="hidden overflow-x-auto sm:block">
              <div className="min-w-[860px]">
                <GridList columns={COLUMNS} template={TEMPLATE} label="Leaderboard">
                  {shownRanked.map(({ row, rank }) => {
                    const isTop = rank === 1;
                    const isLast = rank === lastRank && lastRank > 1;
                    return (
                      <GridRow key={row.agent.id} template={TEMPLATE} interactive>
                        <GridCell className="font-semibold tabular-nums">#{rank}</GridCell>
                        <GridCell className="flex items-center gap-2">
                          <RowLink href={agentHref(row.agent.id)}>
                            <span className="font-medium" title={row.agent.email}>
                              {repName(row.agent)}
                            </span>
                          </RowLink>
                          {isTop ? <Pill tone="positive">Top performer</Pill> : null}
                          {isLast ? <Pill tone="caution">Needs most help</Pill> : null}
                        </GridCell>
                        <GridCell align="end" className="tabular-nums">
                          {formatScore(row.totals.averageScore)}
                        </GridCell>
                        <GridCell align="end" className="tabular-nums">
                          {formatPercent(row.totals.passRate)}
                        </GridCell>
                        <GridCell align="end" className="tabular-nums">
                          {row.totals.testCalls.toLocaleString()}
                        </GridCell>
                        <GridCell align="end">
                          <MixCell mix={row.mix} />
                        </GridCell>
                        <GridCell align="end">
                          <TrendMark trend={row.totals.trend} />
                        </GridCell>
                      </GridRow>
                    );
                  })}
                </GridList>
              </div>
            </div>
            </>
          )}

          {shownUnranked.length > 0 ? (
            <Panel>
              <PanelHeader title={`Not enough calls (fewer than ${data.minCalls} scored)`} />
              <ul className="divide-y divide-[var(--border)]">
                {shownUnranked.map((row) => (
                  <li key={row.agent.id} className="flex items-center gap-3 px-4 py-2.5 text-[13px]">
                    <Link href={agentHref(row.agent.id)} className="min-w-0 flex-1 truncate font-medium hover:underline" title={row.agent.email}>
                      {repName(row.agent)}
                    </Link>
                    <span className="text-[var(--text-muted)] tabular-nums">
                      Not enough calls · {row.totals.scoredCalls} scored
                    </span>
                  </li>
                ))}
              </ul>
            </Panel>
          ) : null}
        </div>
      )}
    </>
  );
}

export default function LeaderboardPage() {
  return (
    <Suspense fallback={<SkeletonRows rows={6} label="Loading the leaderboard" />}>
      <LeaderboardBody />
    </Suspense>
  );
}
