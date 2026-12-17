'use client';

import Link from 'next/link';
import { BarChart3, TriangleAlert } from 'lucide-react';
import { Panel, PanelBody, PanelHeader } from '@/components/agents/panel';
import { EmptyState, SkeletonRows } from '@/components/evals/states';
import { useLoad } from '@/components/evals/use-load';
import { practicePath, usePracticeApi } from '@/lib/practice/api';
import { formatDate, formatPercent, formatScore } from '@/lib/practice/format';
import type { PersonaPerformance as Performance } from '@/lib/practice/types';
import { FilterBar, usePracticeFilters } from './filters';
import { ShareBar } from './report-bits';
import { PracticeLoadError } from './states';

/**
 * How one persona is doing (bigger bet "Persona performance view"): calls,
 * pass rate and average over the chosen window, the score distribution, how
 * often each point is passed, and each scorecard version side by side. A pass
 * rate under 25% or over 90% across ten or more scored calls is flagged — a
 * persona nobody passes teaches nothing, and one everybody passes tests
 * nothing. Lead test calls are not counted (the server excludes them).
 */

const FLAG_COPY: Record<NonNullable<Performance['flag']>, { title: string; body: string }> = {
  TOO_HARD: {
    title: 'Very few agents pass this persona',
    body: 'Fewer than 1 in 4 scored calls pass. Check the pass score and the must-pass points, or offer an easier version first.',
  },
  TOO_EASY: {
    title: 'Almost every agent passes this persona',
    body: 'More than 9 in 10 scored calls pass. Raise the pass score, add a harder point, or duplicate it as a harder version.',
  },
};

export function PersonaPerformance({ personaId, workspaceId }: { personaId: string; workspaceId: string }) {
  const api = usePracticeApi();
  const { filters, update } = usePracticeFilters();
  const perf = useLoad<Performance>(
    api.workspaceId ? `practice-persona-performance|${api.workspaceId}|${personaId}|${filters.key}` : null,
    () => api.personaPerformance(personaId, { from: filters.query.from, to: filters.query.to, leadId: filters.query.leadId }),
  );

  const body = (() => {
    if (perf.error) return <PracticeLoadError error={perf.error} what="this persona's performance" onRetry={perf.reload} />;
    if (perf.loading || !perf.data) return <SkeletonRows rows={4} label="Loading performance" />;
    const data = perf.data;
    if (data.totals.calls === 0) {
      return (
        <EmptyState icon={BarChart3} title="No calls in this window">
          Once agents practise on this persona, how they do shows here. Test calls are not counted.
        </EmptyState>
      );
    }
    const maxBucket = Math.max(1, ...data.distribution.map((b) => b.count));
    return (
      <div className="flex flex-col gap-5">
        {data.flag ? (
          <div
            role="note"
            className="flex items-start gap-2 rounded-[var(--radius)] border border-[var(--warning)] px-3 py-2 text-[13px]"
          >
            <TriangleAlert size={16} className="mt-0.5 shrink-0 text-[var(--warning)]" aria-hidden />
            <span>
              <span className="block font-medium">{FLAG_COPY[data.flag].title}</span>
              <span className="block text-[var(--text-muted)]">{FLAG_COPY[data.flag].body}</span>
            </span>
          </div>
        ) : null}

        <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--border)] sm:grid-cols-4">
          {[
            ['Calls', data.totals.calls.toLocaleString()],
            ['Scored', data.totals.scoredCalls.toLocaleString()],
            ['Average score', formatScore(data.totals.averageScore)],
            ['Pass rate', formatPercent(data.totals.passRate)],
          ].map(([label, value]) => (
            <div key={label} className="bg-[var(--bg)] px-4 py-3">
              <dt className="text-[12px] text-[var(--text-muted)]">{label}</dt>
              <dd className="mt-0.5 text-[20px] font-semibold tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>

        <Panel>
          <PanelHeader title="Score distribution" meta={`Scorecard v${data.scorecardVersion} and earlier`} />
          <PanelBody>
            <table className="w-full text-[12.5px]">
              <caption className="sr-only">Scored calls by score range</caption>
              <thead className="sr-only">
                <tr>
                  <th scope="col">Score</th>
                  <th scope="col">Calls</th>
                </tr>
              </thead>
              <tbody>
                {data.distribution.map((b) => (
                  <tr key={b.from}>
                    <th scope="row" className="w-[72px] py-0.5 pr-2 text-left font-normal tabular-nums text-[var(--text-muted)]">
                      {b.from}–{b.to}
                    </th>
                    <td className="py-0.5">
                      <span className="flex items-center gap-2">
                        <span className="relative h-2.5 flex-1 overflow-hidden rounded-full bg-[var(--surface-hover)]">
                          <span
                            className="absolute inset-y-0 left-0 rounded-full bg-[var(--accent)]"
                            style={{ width: `${(100 * b.count) / maxBucket}%` }}
                          />
                        </span>
                        <span className="w-8 text-right tabular-nums">{b.count}</span>
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </PanelBody>
        </Panel>

        <Panel>
          <PanelHeader title="Points" meta="Current scorecard · share of calls where the point applied and was passed" />
          <ul className="divide-y divide-[var(--border)]">
            {data.criteria.map((c) => (
              <li key={c.key} className="grid gap-2 px-4 py-2.5 text-[13px] sm:grid-cols-[minmax(0,1fr)_200px_auto] sm:items-center">
                <span className="min-w-0">{c.question}</span>
                <ShareBar value={c.passShare} label={`Passed on “${c.question}”`} />
                <span className="flex items-center gap-3 text-[12px] text-[var(--text-muted)]">
                  <span className="tabular-nums">
                    {c.passed} of {c.applied}
                  </span>
                  {c.applied > c.passed ? (
                    <Link
                      href={practicePath(
                        workspaceId,
                        `calls?persona=${encodeURIComponent(personaId)}&missed=${encodeURIComponent(`${personaId}:${c.key}`)}`,
                      )}
                      className="font-medium text-[var(--accent)] hover:underline"
                    >
                      Calls that missed it
                    </Link>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        </Panel>

        {data.versions.length > 1 ? (
          <Panel>
            <PanelHeader title="Scorecard versions" meta="Scores from different versions are not like for like" />
            <div className="overflow-x-auto">
              <table className="w-full min-w-[420px] text-[13px]">
                <thead>
                  <tr className="text-left text-[11.5px] tracking-[0.06em] text-[var(--text-faint)] uppercase">
                    <th scope="col" className="px-4 py-2 font-medium">Version</th>
                    <th scope="col" className="px-4 py-2 font-medium">Since</th>
                    <th scope="col" className="px-4 py-2 text-right font-medium">Calls</th>
                    <th scope="col" className="px-4 py-2 text-right font-medium">Avg score</th>
                    <th scope="col" className="px-4 py-2 text-right font-medium">Pass rate</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border)]">
                  {data.versions.map((v) => (
                    <tr key={v.version}>
                      <th scope="row" className="px-4 py-2 text-left font-medium">
                        v{v.version}
                        {v.version === data.scorecardVersion ? (
                          <span className="ml-1.5 text-[12px] font-normal text-[var(--text-muted)]">current</span>
                        ) : null}
                      </th>
                      <td className="px-4 py-2 text-[var(--text-muted)]">{formatDate(v.createdAt)}</td>
                      <td className="px-4 py-2 text-right tabular-nums">{v.calls.toLocaleString()}</td>
                      <td className="px-4 py-2 text-right tabular-nums">{formatScore(v.averageScore)}</td>
                      <td className="px-4 py-2 text-right tabular-nums">{formatPercent(v.passRate)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
        ) : null}
      </div>
    );
  })();

  return (
    <div className="flex flex-col gap-4">
      <FilterBar filters={filters} update={update} showPersona={false} showDifficulty={false} showAgent={false} />
      {body}
    </div>
  );
}
