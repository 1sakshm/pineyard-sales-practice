'use client';

import Link from 'next/link';
import { ClipboardList, Plus } from 'lucide-react';
import { GridCell, GridList, GridRow, RowLink, type GridColumn } from '@/components/agents/grid-list';
import { buttonClass } from '@/components/ui/primitives';
import { useScorecards, useWorkspaceAgents } from '@/components/evals/use-references';
import { EmptyState, LoadError, SkeletonRows } from '@/components/evals/states';
import { useCanManageEvals } from '@/lib/evals/api';
import { relativeTime, absoluteTime } from '@/lib/format';
import { TEMPLATES } from '@/lib/evals/templates';

/**
 * The workspace's scorecards: what each one audits, the pass mark, and which
 * agents' calls it scores.
 *
 * A scorecard with no agent attached scores nothing, and that is said on the
 * row in words. It is the most likely reason somebody's Overview is empty.
 */

const COLUMNS: GridColumn[] = [
  { key: 'name', label: 'Scorecard' },
  { key: 'questions', label: 'Questions', align: 'end' },
  { key: 'pass', label: 'Pass mark', align: 'end' },
  { key: 'agents', label: 'Agents' },
  { key: 'scored', label: 'Calls scored', align: 'end' },
  { key: 'updated', label: 'Updated', align: 'end' },
];
const TEMPLATE = 'minmax(200px,1.6fr) 84px 84px minmax(160px,1.2fr) 100px 110px';

export default function ScorecardsPage() {
  const scorecards = useScorecards();
  const agents = useWorkspaceAgents();
  const canManage = useCanManageEvals();

  const agentName = (id: string) => agents.data?.find((a) => a.id === id)?.name ?? null;

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-[64ch] text-[13px] text-[var(--text-muted)]">
          A scorecard is the audit every call is checked against. Each question is answered Yes / No
          or on a 0–10 scale, weighted, and can be marked must-pass.
        </p>
        {canManage ? (
          <Link href="/evals/scorecards/new" className={buttonClass('primary')}>
            <Plus size={15} aria-hidden />
            New scorecard
          </Link>
        ) : null}
      </div>

      {scorecards.error ? (
        <LoadError error={scorecards.error} what="scorecards" onRetry={scorecards.reload} />
      ) : scorecards.loading || !scorecards.data ? (
        <SkeletonRows rows={3} label="Loading scorecards" />
      ) : scorecards.data.length === 0 ? (
        canManage ? (
          <div className="rounded-[var(--radius-lg)] border border-dashed border-[var(--border-strong)] px-5 py-10">
            <div className="text-center">
              <span
                aria-hidden
                className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-[10px] bg-[var(--surface)] text-[var(--text-muted)]"
              >
                <ClipboardList size={18} />
              </span>
              <p className="text-[14px] font-medium">Create your first scorecard</p>
              <p className="mx-auto mt-1 max-w-[56ch] text-[13px] text-[var(--text-muted)]">
                Start from a standard audit and adjust the questions, or build one from scratch.
              </p>
            </div>
            <ul className="mx-auto mt-5 grid max-w-[720px] gap-3 sm:grid-cols-3">
              {TEMPLATES.map((template) => (
                <li key={template.id}>
                  <Link
                    href={`/evals/scorecards/new?template=${template.id}`}
                    className="flex h-full flex-col rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--bg)] p-3.5 text-left transition-colors hover:border-[var(--accent)]"
                  >
                    <span className="text-[13.5px] font-medium">{template.name}</span>
                    <span className="mt-1 text-[12.5px] text-[var(--text-muted)]">{template.blurb}</span>
                    <span className="mt-auto pt-3 text-[11.5px] text-[var(--text-faint)]">
                      {template.sections.reduce((n, s) => n + s.criteria.length, 0)} questions · pass at{' '}
                      {template.pass_score}
                    </span>
                  </Link>
                </li>
              ))}
              <li>
                <Link
                  href="/evals/scorecards/new"
                  className="flex h-full flex-col justify-center rounded-[var(--radius-lg)] border border-dashed border-[var(--border-strong)] p-3.5 text-center transition-colors hover:border-[var(--accent)]"
                >
                  <span className="text-[13.5px] font-medium">Blank scorecard</span>
                  <span className="mt-1 text-[12.5px] text-[var(--text-muted)]">Write your own questions</span>
                </Link>
              </li>
            </ul>
          </div>
        ) : (
          <EmptyState icon={ClipboardList} title="No scorecards yet">
            A workspace admin sets up the scorecard your calls are audited against. Once one is attached
            to an agent, its calls are scored here.
          </EmptyState>
        )
      ) : (
        <div className="overflow-x-auto">
          <div className="min-w-[780px]">
            <GridList columns={COLUMNS} template={TEMPLATE} label="Scorecards">
              {scorecards.data.map((card) => {
                const names = card.agent_ids.map(agentName).filter((n): n is string => Boolean(n));
                return (
                  <GridRow key={card.id} template={TEMPLATE} interactive>
                    <GridCell>
                      <RowLink href={`/evals/scorecards/${encodeURIComponent(card.id)}`}>
                        <span className="font-medium">{card.name}</span>
                      </RowLink>
                      {card.description ? (
                        <span className="block truncate text-[11.5px] text-[var(--text-faint)]">{card.description}</span>
                      ) : null}
                    </GridCell>
                    <GridCell align="end" className="tabular-nums">
                      {card.criteria_count}
                    </GridCell>
                    <GridCell align="end" className="tabular-nums">
                      {card.pass_score}
                    </GridCell>
                    <GridCell>
                      {card.agent_ids.length === 0 ? (
                        <span className="text-[var(--warning)]">Not attached to an agent</span>
                      ) : (
                        <span title={names.join(', ')} className="text-[var(--text-muted)]">
                          {names.length ? names.join(', ') : `${card.agent_ids.length} agents`}
                        </span>
                      )}
                    </GridCell>
                    <GridCell align="end" className="tabular-nums">
                      {card.evaluation_count?.toLocaleString() ?? '—'}
                    </GridCell>
                    <GridCell align="end" className="text-[var(--text-muted)]">
                      {card.updated_at ? <span title={absoluteTime(card.updated_at)}>{relativeTime(card.updated_at)}</span> : '—'}
                    </GridCell>
                  </GridRow>
                );
              })}
            </GridList>
          </div>
        </div>
      )}
    </>
  );
}
