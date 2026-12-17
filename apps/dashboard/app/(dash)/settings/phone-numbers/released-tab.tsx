'use client';

import type { PhoneNumberReleaseReason, ReleasedPhoneNumber } from '@/lib/types';
import { useNumberTable } from './use-number-table';
import { SortableHeader } from './sortable-header';
import { DateCell, NoMatchRow, NotSet, NumberSearch } from './table-parts';

/**
 * Customer wording for why a number left. Never names who supplies the
 * numbers: "the carrier" is the approved word for an upstream release.
 */
export const REASON_LABELS: Record<PhoneNumberReleaseReason, string> = {
  RELEASED_BY_WORKSPACE: 'Released by you',
  NONPAYMENT: 'Payment failed',
  RELEASED_UPSTREAM: 'Released by the carrier',
  STAFF: 'Removed by Pineyard',
};

/** A reason newer than this build reads as plain "Released" rather than as
 *  the raw code, which would print an internal name to a customer. */
export function reasonLabel(reason: string): string {
  return REASON_LABELS[reason as PhoneNumberReleaseReason] ?? 'Released';
}

const COLUMNS = {
  did: (row: ReleasedPhoneNumber) => row.did,
  type: (row: ReleasedPhoneNumber) => row.number_type,
  rented_at: (row: ReleasedPhoneNumber) => row.rented_at,
  released_at: (row: ReleasedPhoneNumber) => row.released_at,
  reason: (row: ReleasedPhoneNumber) => reasonLabel(row.reason),
};

/**
 * Numbers this workspace held and no longer does, newest release first.
 * Read-only for everybody: a released number is back in the pool (or gone
 * upstream), and renting it again happens on Get a number like any other.
 */
export function ReleasedTab({ rows }: { rows: ReleasedPhoneNumber[] }) {
  const table = useNumberTable(rows, {
    columns: COLUMNS,
    defaultSort: { key: 'released_at', dir: 'desc' },
  });

  if (rows.length === 0) {
    return (
      <div className="rounded-[var(--radius-lg)] border border-[var(--border)] px-5 py-8 text-center">
        <p className="text-[13.5px] font-medium">No released numbers yet.</p>
        <p className="mx-auto mt-1 max-w-[52ch] text-[13px] text-[var(--text-muted)]">
          Numbers this workspace gives back, or loses to a failed renewal, are listed here.
        </p>
      </div>
    );
  }

  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <NumberSearch value={table.query} onChange={table.setQuery} label="Search released numbers" />
      </div>

      <div className="overflow-x-auto rounded-[var(--radius-lg)] border border-[var(--border)]">
        <table className="w-full min-w-[640px] text-left">
          <thead>
            <tr className="border-b border-[var(--border)] bg-[var(--surface)]">
              <SortableHeader label="Number" sortKey="did" sort={table.sort} onSort={table.toggleSort} />
              <SortableHeader label="Type" sortKey="type" sort={table.sort} onSort={table.toggleSort} />
              <SortableHeader
                label="Date of purchase"
                sortKey="rented_at"
                sort={table.sort}
                onSort={table.toggleSort}
              />
              <SortableHeader
                label="Released on"
                sortKey="released_at"
                sort={table.sort}
                onSort={table.toggleSort}
              />
              <SortableHeader label="Reason" sortKey="reason" sort={table.sort} onSort={table.toggleSort} />
            </tr>
          </thead>
          <tbody>
            {table.rows.length === 0 ? <NoMatchRow colSpan={5} /> : null}
            {table.rows.map((row) => (
              <tr
                key={row.id}
                className="border-b border-[var(--border)] last:border-b-0 hover:bg-[var(--surface)]"
              >
                <td className="px-3.5 py-2.5 text-[13.5px] font-medium tabular-nums">{row.did}</td>
                <td className="px-3.5 py-2.5 text-[13px] text-[var(--text-muted)]">
                  {row.number_type ?? <NotSet />}
                </td>
                <td className="px-3.5 py-2.5 text-[13px] text-[var(--text-muted)]">
                  <DateCell iso={row.rented_at} />
                </td>
                <td className="px-3.5 py-2.5 text-[13px] text-[var(--text-muted)]">
                  <DateCell iso={row.released_at} />
                </td>
                <td className="px-3.5 py-2.5 text-[13px] text-[var(--text-muted)]">
                  {reasonLabel(row.reason)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
