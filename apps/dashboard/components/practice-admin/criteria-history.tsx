'use client';

import Link from 'next/link';
import type { AgentReport } from '@/lib/practice/types';

/**
 * Each scorecard point's history for one rep, as a row of dots — oldest to
 * newest, filled green for passed, hollow red for missed, grey for "did not
 * apply" — each a link to its call. Replaces the v1 "Extracted values" panel,
 * which listed raw snake_case keys nobody could act on.
 */

type Row = AgentReport['criteriaHistory'][number];

export function pointSummary(results: Row['results']): { passed: number; missed: number; applied: number } {
  let passed = 0;
  let missed = 0;
  for (const r of results) {
    if (r.passed === true) passed += 1;
    else if (r.passed === false) missed += 1;
  }
  return { passed, missed, applied: passed + missed };
}

function dateText(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

export function CriteriaHistory({
  rows,
  personaName,
  callHref,
  missedHref,
}: {
  rows: Row[];
  /** A persona's name by id, for the row label. */
  personaName: (personaId: string) => string | null;
  callHref: (callId: string) => string;
  missedHref: (row: Row) => string;
}) {
  if (rows.length === 0) {
    return <p className="px-4 py-8 text-center text-[13px] text-[var(--text-faint)]">No scored calls in this range yet.</p>;
  }
  return (
    <ul className="divide-y divide-[var(--border)]">
      {rows.map((row) => {
        const summary = pointSummary(row.results);
        const ordered = [...row.results].sort((a, b) => a.at.localeCompare(b.at));
        const persona = personaName(row.personaId);
        return (
          <li key={`${row.personaId}:${row.key}`} className="flex flex-col gap-1.5 px-4 py-2.5 text-[13px] sm:flex-row sm:items-center sm:gap-4">
            <div className="min-w-0 flex-1">
              <p>{row.question}</p>
              <p className="text-[12px] text-[var(--text-muted)]">
                {persona ? `${persona} · ` : ''}
                passed {summary.passed} of {summary.applied}
                {summary.missed > 0 ? (
                  <>
                    {' · '}
                    <Link href={missedHref(row)} className="hover:underline">
                      missed calls<span className="sr-only"> for “{row.question}”</span>
                    </Link>
                  </>
                ) : null}
              </p>
            </div>
            <ol aria-label={`History of “${row.question}”, oldest first`} className="flex shrink-0 flex-wrap items-center gap-1">
              {ordered.map((r) => {
                const word = r.passed === true ? 'passed' : r.passed === false ? 'missed' : 'did not apply';
                const look =
                  r.passed === true
                    ? 'border-[var(--success)] bg-[var(--success)]'
                    : r.passed === false
                      ? 'border-[var(--danger)] bg-transparent'
                      : 'border-[var(--border-control)] bg-[var(--surface-hover)]';
                return (
                  <li key={r.callId}>
                    <Link
                      href={callHref(r.callId)}
                      title={`${dateText(r.at)}: ${word}`}
                      className={`block h-3 w-3 rounded-full border-2 ${look} focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--accent)]`}
                    >
                      <span className="sr-only">
                        {dateText(r.at)}: {word}
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ol>
          </li>
        );
      })}
    </ul>
  );
}
