'use client';

import { Fragment, Suspense, useState } from 'react';
import Link from 'next/link';
import { CheckCircle2, ClipboardList, Sparkles, Target } from 'lucide-react';
import { EmptyState, SkeletonRows } from '@/components/evals/states';
import { useLoad } from '@/components/evals/use-load';
import { Select } from '@/components/ui/primitives';
import { AssignDialog, type AssignPrefill } from '@/components/practice-admin/assign-dialog';
import { BestExamplesPanel } from '@/components/practice-admin/best-examples';
import { ExportButton } from '@/components/practice-admin/export-button';
import { FilterBar, usePracticeFilters, withFilters } from '@/components/practice-admin/filters';
import { DifficultyBadge } from '@/components/practice-admin/marks';
import { ShareBar } from '@/components/practice-admin/report-bits';
import { readVersions, ScorecardChangesBanner, VersionSelect } from '@/components/practice-admin/scorecard-changes';
import { PracticeLoadError } from '@/components/practice-admin/states';
import { useAgentList, usePersonaList, useReportLoad } from '@/components/practice-admin/use-practice';
import { missedParam } from '@/lib/practice/calls';
import { practicePath, usePracticeApi } from '@/lib/practice/api';
import { repName } from '@/lib/practice/format';
import type { GapRow, ScorecardChange } from '@/lib/practice/types';

/**
 * What the team keeps missing (PRD C7/C9, Top-10 #6).
 *
 * One row per persona and point by default (S26/B6: a question two personas
 * share is two rows, each with its own misses), or merged by question with
 * the toggle. Lowest pass share first. Each row links to the calls that missed
 * it — overall and per rep — assigns practice on it to the reps who missed it,
 * and opens how the best reps handled it. Gaps default to each persona's
 * current scorecard, with a banner when a scorecard changed in the window.
 */

const TYPE_LABEL: Record<string, string> = { yes_no: 'Yes / No', scale_0_10: '0–10 scale' };
type GroupBy = 'persona' | 'question';

function readGroup(params: URLSearchParams): GroupBy {
  return params.get('group') === 'question' ? 'question' : 'persona';
}

function GapsBody() {
  const api = usePracticeApi();
  const workspaceId = api.workspaceId ?? '';
  const { filters, update } = usePracticeFilters();
  const personas = usePersonaList();
  const agents = useAgentList();
  const groupBy = readGroup(filters.params);
  const versions = readVersions(filters.params, 'latest');
  const query = { ...filters.query, versions };

  const gaps = useReportLoad<GapRow[]>(
    api.workspaceId ? `practice-gaps|${api.workspaceId}|${filters.key}|${groupBy}|${versions}` : null,
    () => api.gaps({ ...query, groupBy }),
  );
  const changes = useLoad<ScorecardChange[]>(
    api.workspaceId ? `practice-scorecard-changes|${api.workspaceId}|${filters.key}` : null,
    () => api.scorecardChanges(filters.query),
  );
  const [assign, setAssign] = useState<{ agentIds: string[]; label: string; prefill: AssignPrefill } | null>(null);
  const [openBest, setOpenBest] = useState<string | null>(null);

  const rows = (gaps.data ?? []).filter((g) => g.applied > 0);
  const allPassed = rows.length > 0 && rows.every((g) => g.passShare === 100);
  const rowId = (gap: GapRow) => `${gap.personaId ?? 'all'}:${gap.key}`;
  const callsHref = (gap: GapRow, agentId?: string) =>
    withFilters(practicePath(workspaceId, 'calls'), filters, undefined, {
      ...(gap.personaId ? { missed: missedParam(gap.personaId, gap.key), persona: gap.personaId } : {}),
      ...(agentId ? { agent: agentId } : {}),
      ...(versions === 'latest' ? { versions: 'latest' } : {}),
    });
  const openAssign = (gap: GapRow, missers: GapRow['agents']) =>
    setAssign({
      agentIds: missers.map((a) => a.agentId),
      label: missers.length === 1 ? repName({ email: missers[0].agent, name: missers[0].agentName }) : `${missers.length} reps`,
      prefill: {
        personaId: gap.personaId ?? undefined,
        criterionKey: gap.key,
        criterionQuestion: gap.question,
        note: `Practise this point: ${gap.question}`.slice(0, 500),
      },
    });
  const columns = ['Point', ...(groupBy === 'persona' ? ['Persona'] : ['Personas']), 'Type', 'Passed on', 'Passed', 'Missed most by', ''];

  return (
    <>
      <FilterBar filters={filters} update={update} personas={personas.data} agents={agents.data}>
        <label className="flex flex-col gap-1 text-[12px] font-medium text-[var(--text-muted)]">
          Group by
          <Select
            value={groupBy}
            onChange={(event) => update({ group: event.target.value === 'persona' ? null : event.target.value })}
            className="w-[160px]"
          >
            <option value="persona">Point per persona</option>
            <option value="question">Point (all personas)</option>
          </Select>
        </label>
        <VersionSelect value={versions} fallback="latest" onChange={(v) => update({ versions: v })} />
        <div className="ml-auto">
          <ExportButton kind="gaps" query={{ ...query, groupBy }} label="Export CSV" count={gaps.data ? rows.length : null} />
        </div>
      </FilterBar>

      <ScorecardChangesBanner
        changes={changes.data}
        versions={versions}
        onShowLatest={() => update({ versions: null })}
      />

      {gaps.error ? (
        <PracticeLoadError error={gaps.error} what="gaps" onRetry={gaps.reload} />
      ) : !gaps.data ? (
        <SkeletonRows rows={6} label="Loading gaps" />
      ) : rows.length === 0 ? (
        <EmptyState icon={Target} title="No scored calls in this range yet.">
          {versions === 'latest' ? 'Only calls on each persona’s current scorecard are counted. Try “Every version”.' : null}
        </EmptyState>
      ) : (
        <div aria-busy={gaps.stale || undefined} className={gaps.stale ? 'opacity-60 transition-opacity' : ''}>
          {allPassed ? (
            <p
              role="status"
              className="mb-4 flex items-center gap-2 rounded-[var(--radius-lg)] border border-[var(--success)]/40 bg-[var(--success)]/[0.06] px-4 py-3 text-[13px]"
            >
              <CheckCircle2 size={15} aria-hidden className="text-[var(--success)]" />
              Nobody missed a point in this range. Every point was passed every time it applied.
            </p>
          ) : null}
          {/* Below sm each point is a card: the table needs 1040px and a phone would scroll sideways. */}
          <ul className="flex flex-col gap-2 sm:hidden" aria-label="Scorecard points by how often reps passed them, lowest first">
            {rows.map((gap) => {
              const id = rowId(gap);
              const missers = gap.agents.filter((a) => a.missed > 0);
              const persona = gap.personaId ? personas.data?.find((p) => p.id === gap.personaId) : null;
              return (
                <li key={id} className="rounded-[var(--radius-lg)] border border-[var(--border)] px-3.5 py-3 text-[13px]">
                  <p className="font-medium">{gap.question}</p>
                  <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[12px] text-[var(--text-muted)]">
                    {groupBy === 'persona' ? (
                      <>
                        <span>{gap.personaName ?? '—'}</span>
                        {persona ? <DifficultyBadge difficulty={persona.difficulty} /> : null}
                      </>
                    ) : (
                      <span>
                        {gap.personaIds?.length === 1 ? '1 persona' : `${gap.personaIds?.length ?? 0} personas`}
                      </span>
                    )}
                    <span>· {TYPE_LABEL[gap.type] ?? gap.type}</span>
                  </p>
                  <div className="mt-2 flex items-center gap-3">
                    <div className="min-w-0 flex-1">
                      <ShareBar value={gap.passShare} label="Passed on" />
                    </div>
                    <span className="text-[12px] whitespace-nowrap tabular-nums text-[var(--text-muted)]">
                      {gap.passed.toLocaleString()} of {gap.applied.toLocaleString()}
                    </span>
                  </div>
                  {missers.length > 0 ? (
                    <p className="mt-2 text-[12px] text-[var(--text-muted)]">
                      Missed most by{' '}
                      {missers.slice(0, 3).map((agent, i) => {
                        const who = repName({ email: agent.agent, name: agent.agentName });
                        return (
                          <Fragment key={agent.agentId}>
                            {i > 0 ? ', ' : ''}
                            <Link
                              href={withFilters(practicePath(workspaceId, `agents/${encodeURIComponent(agent.agentId)}`), filters)}
                              className="font-medium text-[var(--text)] hover:underline"
                            >
                              {who}
                            </Link>{' '}
                            ({agent.missed} of {agent.applied})
                          </Fragment>
                        );
                      })}
                      {missers.length > 3 ? ` and ${missers.length - 3} more` : ''}
                    </p>
                  ) : (
                    <p className="mt-2 text-[12px] text-[var(--text-faint)]">Nobody missed it</p>
                  )}
                  <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[12px] font-medium text-[var(--text-muted)]">
                    {gap.personaId && gap.passShare !== 100 ? (
                      <Link href={callsHref(gap)} className="hover:text-[var(--text)] hover:underline">
                        Calls that missed it
                      </Link>
                    ) : null}
                    {!gap.personaId && gap.passShare !== 100
                      ? (gap.personaIds ?? []).map((personaId) => (
                          <Link key={personaId} href={callsHref({ ...gap, personaId })} className="hover:text-[var(--text)] hover:underline">
                            Calls on {personas.data?.find((p) => p.id === personaId)?.name ?? 'a persona'}
                          </Link>
                        ))
                      : null}
                    {gap.personaId && missers.length > 0 ? (
                      <button
                        type="button"
                        onClick={() => openAssign(gap, missers)}
                        className="inline-flex items-center gap-1 hover:text-[var(--text)] hover:underline"
                      >
                        <ClipboardList size={12} aria-hidden />
                        Assign practice
                        <span className="sr-only"> on “{gap.question}” to the reps who missed it</span>
                      </button>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
          <div className="hidden overflow-x-auto sm:block">
            <table className="w-full min-w-[1040px] border-separate border-spacing-0 overflow-hidden rounded-[var(--radius-lg)] border border-[var(--border)] text-[13px]">
              <caption className="sr-only">Scorecard points by how often reps passed them, lowest first</caption>
              <thead className="bg-[var(--surface)]">
                <tr>
                  {columns.map((h) => (
                    <th
                      key={h || 'actions'}
                      scope="col"
                      className={`border-b border-[var(--border)] px-4 py-2 text-left text-[11.5px] font-medium tracking-[0.06em] text-[var(--text-faint)] uppercase ${
                        h === 'Passed' ? 'text-right' : ''
                      }`}
                    >
                      {h || <span className="sr-only">Actions</span>}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((gap) => {
                  const id = rowId(gap);
                  const missers = gap.agents.filter((a) => a.missed > 0);
                  const persona = gap.personaId ? personas.data?.find((p) => p.id === gap.personaId) : null;
                  return (
                    <Fragment key={id}>
                      <tr className="align-top">
                        <td className="border-b border-[var(--border)] px-4 py-2.5">
                          {gap.question}
                          {gap.personaId && gap.passShare !== 100 ? (
                            <div className="mt-1">
                              <Link href={callsHref(gap)} className="text-[12px] font-medium text-[var(--text-muted)] hover:text-[var(--text)] hover:underline">
                                See the calls that missed it
                              </Link>
                            </div>
                          ) : null}
                          {!gap.personaId && gap.passShare !== 100 && gap.personaIds?.length ? (
                            // Merged across personas: a missed point is still one
                            // persona's key, so the calls are listed per persona.
                            <div className="mt-1 flex flex-wrap gap-x-2 text-[12px] text-[var(--text-muted)]">
                              <span>Calls that missed it:</span>
                              {gap.personaIds.map((personaId) => (
                                <Link
                                  key={personaId}
                                  href={callsHref({ ...gap, personaId })}
                                  className="font-medium hover:text-[var(--text)] hover:underline"
                                >
                                  {personas.data?.find((p) => p.id === personaId)?.name ?? 'a persona'}
                                </Link>
                              ))}
                            </div>
                          ) : null}
                        </td>
                        <td className="border-b border-[var(--border)] px-4 py-2.5">
                          {groupBy === 'persona' ? (
                            gap.personaName ? (
                              <span className="flex flex-wrap items-center gap-1.5">
                                <span className="font-medium">{gap.personaName}</span>
                                {persona ? <DifficultyBadge difficulty={persona.difficulty} /> : null}
                              </span>
                            ) : (
                              <span className="text-[var(--text-faint)]">—</span>
                            )
                          ) : (
                            <span className="text-[var(--text-muted)]">
                              {gap.personaIds?.length
                                ? gap.personaIds.length === 1
                                  ? '1 persona'
                                  : `${gap.personaIds.length} personas`
                                : '—'}
                            </span>
                          )}
                        </td>
                        <td className="border-b border-[var(--border)] px-4 py-2.5 whitespace-nowrap text-[var(--text-muted)]">
                          {TYPE_LABEL[gap.type] ?? gap.type}
                        </td>
                        <td className="w-[200px] border-b border-[var(--border)] px-4 py-2.5">
                          <ShareBar value={gap.passShare} label="Passed on" />
                        </td>
                        <td className="border-b border-[var(--border)] px-4 py-2.5 text-right whitespace-nowrap tabular-nums">
                          {gap.passed.toLocaleString()} of {gap.applied.toLocaleString()}
                        </td>
                        <td className="border-b border-[var(--border)] px-4 py-2.5">
                          {missers.length > 0 ? (
                            <ul className="space-y-0.5">
                              {missers.map((agent) => {
                                const who = repName({ email: agent.agent, name: agent.agentName });
                                return (
                                  <li key={agent.agentId}>
                                    <Link
                                      href={withFilters(practicePath(workspaceId, `agents/${encodeURIComponent(agent.agentId)}`), filters)}
                                      className="hover:underline"
                                    >
                                      {who}
                                    </Link>
                                    <span className="text-[12px] text-[var(--text-muted)]">
                                      {' '}
                                      — missed {agent.missed} of {agent.applied} ·{' '}
                                      <Link href={callsHref(gap, agent.agentId)} className="hover:underline">
                                        calls<span className="sr-only"> where {who} missed it</span>
                                      </Link>
                                    </span>
                                  </li>
                                );
                              })}
                            </ul>
                          ) : (
                            <span className="text-[var(--text-faint)]">Nobody missed it</span>
                          )}
                        </td>
                        <td className="border-b border-[var(--border)] px-4 py-2.5">
                          {gap.personaId ? (
                            <div className="flex flex-col items-start gap-1">
                              {missers.length > 0 ? (
                                <button
                                  type="button"
                                  onClick={() => openAssign(gap, missers)}
                                  className="inline-flex items-center gap-1 rounded-[var(--radius)] px-1 text-[12px] font-medium whitespace-nowrap text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
                                >
                                  <ClipboardList size={12} aria-hidden />
                                  Assign practice
                                  <span className="sr-only"> on “{gap.question}” to the reps who missed it</span>
                                </button>
                              ) : null}
                              <button
                                type="button"
                                aria-expanded={openBest === id}
                                onClick={() => setOpenBest((current) => (current === id ? null : id))}
                                className="inline-flex items-center gap-1 rounded-[var(--radius)] px-1 text-[12px] font-medium whitespace-nowrap text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
                              >
                                <Sparkles size={12} aria-hidden />
                                {openBest === id ? 'Hide examples' : 'Best examples'}
                              </button>
                            </div>
                          ) : null}
                        </td>
                      </tr>
                      {openBest === id && gap.personaId ? (
                        <tr>
                          <td colSpan={columns.length} className="border-b border-[var(--border)] bg-[var(--surface)] px-4 py-3">
                            <BestExamplesPanel personaId={gap.personaId} personaName={gap.personaName} onlyKey={gap.key} />
                          </td>
                        </tr>
                      ) : null}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {assign ? (
        <AssignDialog
          agentIds={assign.agentIds}
          agentLabel={assign.label}
          prefill={assign.prefill}
          onClose={() => setAssign(null)}
        />
      ) : null}
    </>
  );
}

export default function GapsPage() {
  return (
    <Suspense fallback={<SkeletonRows rows={6} label="Loading gaps" />}>
      <GapsBody />
    </Suspense>
  );
}
