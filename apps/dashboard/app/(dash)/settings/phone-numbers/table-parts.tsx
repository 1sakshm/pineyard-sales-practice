'use client';

import { useEffect, useRef } from 'react';
import Link from 'next/link';
import { Search } from 'lucide-react';
import type { PhoneNumberUse } from '@/lib/types';
import { absoluteTime, localDate } from '@/lib/format';
import { Checkbox } from '@/components/ui/primitives';
import { StatusPill } from '@/app/(dash)/campaigns/status-pill';

/**
 * Pieces the three phone-number tables share, so the Owned, Get-a-number and
 * Released tabs cannot drift apart in how they search, select or print a date.
 */

/** An absent value is shown, never hidden — a blank cell reads as a bug, and
 *  hiding it makes "not set" indistinguishable from "does not exist". */
export function NotSet() {
  return <span className="text-[var(--text-faint)]">Not set</span>;
}

/** A day, with the exact instant in the accessible name — `title` alone never
 *  reaches a keyboard or touch reader. */
export function DateCell({ iso }: { iso: string | null }) {
  if (!iso) return <NotSet />;
  return (
    <time dateTime={iso} title={absoluteTime(iso)} aria-label={absoluteTime(iso)}>
      {localDate(iso)}
    </time>
  );
}

/**
 * The campaigns using a number, one line each: the campaign (a link), where it
 * stands, "Inbound" when it answers on the number rather than dials from it,
 * and the agent it does that with. The reader about to release a number is
 * the one this is for, so an unused number says so with a dash rather than an
 * empty cell that could mean "not loaded". The dash is for the eye; a screen
 * reader gets the sentence instead (an `aria-label` on a bare span is skipped),
 * and that sentence tells "unused" from "the backend did not say" — an absent
 * answer is not a free number.
 */
export function UsedByCell({ uses }: { uses: PhoneNumberUse[] | undefined }) {
  if (!uses || uses.length === 0) {
    return (
      <>
        <span aria-hidden="true" className="text-[var(--text-faint)]">
          —
        </span>
        <span className="sr-only">{uses ? 'Not used by any campaign' : 'Usage not reported'}</span>
      </>
    );
  }
  return (
    <ul className="space-y-1 text-[13px] text-[var(--text-muted)]">
      {uses.map((use) => (
        <li key={`${use.campaign_id}:${use.role}`} className="flex flex-wrap items-center gap-x-1.5">
          <Link
            href={`/campaigns/${use.campaign_id}`}
            className="font-medium text-[var(--text)] hover:underline"
          >
            {use.campaign_name}
          </Link>
          <StatusPill status={use.campaign_status} />
          {use.role === 'inbound' ? (
            <span className="rounded-[var(--radius)] border border-[var(--border-strong)] px-1.5 py-0.5 text-[11px] font-medium">
              Inbound
            </span>
          ) : null}
          {use.agent_name ? (
            <>
              <span aria-hidden="true">·</span>
              <span>{use.agent_name}</span>
            </>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/** The search box, styled as the leads page's. Searches the number, and
 *  whatever else the table's `searchText` adds — a table that adds something
 *  passes a `placeholder` saying so, and an `inputMode` that lets letters be
 *  typed on a phone keyboard. */
export function NumberSearch({
  value,
  onChange,
  label,
  placeholder = 'Search by number',
  inputMode = 'tel',
}: {
  value: string;
  onChange: (value: string) => void;
  label: string;
  placeholder?: string;
  inputMode?: 'tel' | 'search';
}) {
  return (
    <label className="relative min-w-[200px] max-w-[320px] flex-[1_1_240px]">
      <Search
        aria-hidden
        size={14}
        className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-faint)]"
      />
      <input
        type="search"
        aria-label={label}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        maxLength={40}
        inputMode={inputMode}
        className="h-9 w-full rounded-[var(--radius)] border border-[var(--border-control)] bg-[var(--bg)] pl-8 pr-3 text-[13px] placeholder:text-[var(--text-faint)] focus:border-[var(--accent)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--accent)]"
      />
    </label>
  );
}

/**
 * The header checkbox. Indeterminate while some but not all shown rows are
 * ticked — a property, not an attribute, so it is set on the element.
 */
export function SelectAllCheckbox({
  all,
  some,
  disabled,
  onChange,
}: {
  all: boolean;
  some: boolean;
  disabled?: boolean;
  onChange: () => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = some;
  }, [some]);

  return (
    <th scope="col" className="w-10 px-3.5 py-2">
      <Checkbox
        ref={ref}
        checked={all}
        disabled={disabled}
        onChange={onChange}
        aria-label="Select all shown numbers"
      />
    </th>
  );
}

/** "1 number" / "3 numbers". */
export function countNumbers(count: number): string {
  return `${count} ${count === 1 ? 'number' : 'numbers'}`;
}

/** The numbers a bulk dialog acts on, listed so nothing is acted on unseen. */
export function DidList({ dids }: { dids: string[] }) {
  return (
    <ul
      aria-label="Numbers"
      className="max-h-36 overflow-y-auto rounded-[var(--radius)] border border-[var(--border)] px-3 py-2 text-[13px] tabular-nums text-[var(--text)]"
    >
      {dids.map((did) => (
        <li key={did}>{did}</li>
      ))}
    </ul>
  );
}

/** The row a filtered table shows when nothing matches. */
export function NoMatchRow({ colSpan }: { colSpan: number }) {
  return (
    <tr>
      <td colSpan={colSpan} className="px-3.5 py-6 text-center text-[13px] text-[var(--text-muted)]">
        No numbers match.
      </td>
    </tr>
  );
}

/**
 * What a bulk action's handler throws: the sentence to show, plus the code and
 * `details` of the refusal, so the dialog can act on *which* refusal it was
 * (close on a taken number, re-cap on a short pool) without re-parsing copy.
 */
export class RefusedError extends Error {
  constructor(
    message: string,
    readonly code?: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'RefusedError';
  }
}

/** "3 selected", or "3 selected (1 hidden by search)" when some ticked rows
 *  are off screen and would still be acted on. */
export function selectedLabel(count: number, hidden: number): string {
  return hidden > 0 ? `${count} selected (${hidden} hidden by search)` : `${count} selected`;
}
