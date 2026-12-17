'use client';

import { Info } from 'lucide-react';
import { Select } from '@/components/ui/primitives';
import type { ScorecardChange, VersionFilter } from '@/lib/practice/types';

/**
 * Scorecard-version awareness in reports (bigger bet): a persona whose
 * scorecard changed inside the window is scored on two different rulers, and a
 * report that mixes them says so. The banner names each change and how many
 * calls fall on either side; the version filter narrows to each persona's
 * current scorecard ("latest") or keeps every call ("all").
 */

export function readVersions(params: URLSearchParams, fallback: VersionFilter): VersionFilter {
  const raw = params.get('versions');
  return raw === 'all' || raw === 'latest' ? raw : fallback;
}

export function VersionSelect({
  value,
  fallback,
  onChange,
}: {
  value: VersionFilter;
  /** The page's default, written to the URL as "no parameter". */
  fallback: VersionFilter;
  onChange: (next: string | null) => void;
}) {
  return (
    <label className="flex flex-col gap-1 text-[12px] font-medium text-[var(--text-muted)]">
      Scorecard
      <Select
        value={value}
        onChange={(event) => onChange(event.target.value === fallback ? null : event.target.value)}
        className="w-[190px]"
      >
        <option value="latest">Current version only</option>
        <option value="all">Every version</option>
      </Select>
    </label>
  );
}

function changeDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) });
}

export function ScorecardChangesBanner({
  changes,
  versions,
  onShowLatest,
}: {
  changes: ScorecardChange[] | null | undefined;
  versions: VersionFilter;
  /** Offered when the report mixes versions. */
  onShowLatest?: () => void;
}) {
  const list = changes ?? [];
  if (list.length === 0) return null;
  return (
    <div
      role="note"
      className="mb-4 flex gap-2.5 rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-[13px]"
    >
      <Info size={15} aria-hidden className="mt-0.5 shrink-0 text-[var(--text-muted)]" />
      <div className="min-w-0 flex-1">
        <p className="font-medium">
          {list.length === 1 ? 'A scorecard changed in this range' : `${list.length} scorecards changed in this range`}
        </p>
        <ul className="mt-1 space-y-0.5 text-[12.5px] text-[var(--text-muted)]">
          {list.map((change) => (
            <li key={`${change.personaId}-${change.toVersion}`}>
              <span className="text-[var(--text)]">{change.personaName}</span>: v{change.fromVersion} → v{change.toVersion} on{' '}
              {changeDate(change.changedAt)} · {change.callsBefore.toLocaleString()} calls before,{' '}
              {change.callsAfter.toLocaleString()} after
            </li>
          ))}
        </ul>
        <p className="mt-1.5 text-[12.5px] text-[var(--text-muted)]">
          {versions === 'latest'
            ? "Showing calls on each persona's current scorecard only."
            : 'Calls on older scorecards are included, so scores here mix two rulers.'}
          {versions === 'all' && onShowLatest ? (
            <>
              {' '}
              <button type="button" onClick={onShowLatest} className="font-medium text-[var(--text)] underline">
                Show the current version only
              </button>
            </>
          ) : null}
        </p>
      </div>
    </div>
  );
}
