'use client';

import { Suspense } from 'react';
import Link from 'next/link';
import { Plus, UserRound } from 'lucide-react';
import { GridCell, GridList, GridRow, RowLink, type GridColumn } from '@/components/agents/grid-list';
import { EmptyState, SkeletonRows } from '@/components/evals/states';
import { useLoad } from '@/components/evals/use-load';
import { buttonClass } from '@/components/ui/primitives';
import { FilterBar, usePracticeFilters } from '@/components/practice-admin/filters';
import { DifficultyBadge, PublishedPill } from '@/components/practice-admin/marks';
import { PracticeLoadError } from '@/components/practice-admin/states';
import { practicePath, usePracticeApi } from '@/lib/practice/api';
import { formatDate, formatPercent, formatScore } from '@/lib/practice/format';
import type { Persona } from '@/lib/practice/types';

/**
 * The workspace's personas (PRD A1–A10): the AI customers agents practise
 * against. Published ones are open to their audience (the workspace, or one
 * lead's team); drafts reach nobody. Calls, average score, pass rate and last
 * call are for the chosen window; lead test calls are never counted.
 *
 * The name is shown once, beside its difficulty badge — never "Manoj (Hard)"
 * next to a "Hard" badge.
 */

const COLUMNS: GridColumn[] = [
  { key: 'persona', label: 'Persona' },
  { key: 'difficulty', label: 'Difficulty' },
  { key: 'state', label: 'State' },
  { key: 'calls', label: 'Calls', align: 'end' },
  { key: 'avg', label: 'Avg score', align: 'end' },
  { key: 'pass', label: 'Pass rate', align: 'end' },
  { key: 'last', label: 'Last call' },
  { key: 'voice', label: 'Voice' },
];
const TEMPLATE = 'minmax(200px,2fr) 100px 130px 64px 84px 84px 130px minmax(110px,1fr)';

function PersonasBody() {
  const api = usePracticeApi();
  const workspaceId = api.workspaceId ?? '';
  const { filters, update } = usePracticeFilters();
  const personas = useLoad<Persona[]>(api.workspaceId ? `practice-personas-list|${api.workspaceId}|${filters.key}` : null, () =>
    api.personas(filters.query),
  );
  const addHref = practicePath(workspaceId, 'personas/new');

  return (
    <>
      <FilterBar filters={filters} update={update} showPersona={false} showDifficulty={false} showAgent={false}>
        <div className="ml-auto">
          <Link href={addHref} className={`${buttonClass('primary')} inline-flex`}>
            <Plus size={14} aria-hidden />
            Add persona
          </Link>
        </div>
      </FilterBar>

      {personas.error ? (
        <PracticeLoadError error={personas.error} what="personas" onRetry={personas.reload} />
      ) : personas.loading || !personas.data ? (
        <SkeletonRows rows={5} label="Loading personas" />
      ) : personas.data.length === 0 ? (
        <EmptyState
          icon={UserRound}
          title="No personas yet"
          action={
            <Link href={addHref} className={`${buttonClass('primary')} inline-flex`}>
              Add persona
            </Link>
          }
        >
          Copy a ready-made persona from the library or build one from scratch, then publish it so your agents can
          practise.
        </EmptyState>
      ) : (
        <div className="overflow-x-auto">
          <div className="min-w-[960px]">
            <GridList columns={COLUMNS} template={TEMPLATE} label="Personas">
              {personas.data.map((persona) => (
                <GridRow key={persona.id} template={TEMPLATE} interactive>
                  <GridCell>
                    <RowLink href={practicePath(workspaceId, `personas/${encodeURIComponent(persona.id)}`)}>
                      <span className="font-medium">{persona.name}</span>
                    </RowLink>
                    {persona.audience === 'TEAM' ? (
                      <span className="ml-2 text-[12px] text-[var(--text-muted)]">One team</span>
                    ) : null}
                  </GridCell>
                  <GridCell>
                    <DifficultyBadge difficulty={persona.difficulty} />
                  </GridCell>
                  <GridCell className="flex flex-wrap items-center gap-1">
                    <PublishedPill published={persona.published} />
                    {!persona.testedAt ? (
                      <span className="text-[11.5px] text-[var(--text-faint)]">Not tested</span>
                    ) : null}
                  </GridCell>
                  <GridCell align="end" className="tabular-nums">
                    {persona.calls.toLocaleString()}
                  </GridCell>
                  <GridCell align="end" className="tabular-nums">
                    {formatScore(persona.averageScore)}
                  </GridCell>
                  <GridCell align="end" className="tabular-nums">
                    {formatPercent(persona.passRate)}
                  </GridCell>
                  <GridCell className="text-[12.5px] text-[var(--text-muted)]">
                    {persona.lastCallAt ? formatDate(persona.lastCallAt) : 'No calls yet'}
                  </GridCell>
                  <GridCell className="truncate text-[var(--text-muted)]">{persona.voiceName ?? 'Not set'}</GridCell>
                </GridRow>
              ))}
            </GridList>
          </div>
        </div>
      )}
    </>
  );
}

export default function PersonasPage() {
  return (
    <Suspense fallback={<SkeletonRows rows={5} label="Loading personas" />}>
      <PersonasBody />
    </Suspense>
  );
}
