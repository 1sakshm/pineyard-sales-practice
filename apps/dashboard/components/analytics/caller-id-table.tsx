'use client';

import { useState } from 'react';
import { Phone } from 'lucide-react';
import { formatShare } from '@/lib/analytics-palette';
import type { CallerIdRow } from '@/lib/types';

const PAGE = 5;

/**
 * Which of this workspace's numbers are still being picked up.
 *
 * Ordered by connectivity, because that is the question: a number carriers
 * have started flagging answers at a visibly lower rate than its siblings,
 * and rotating it out is the action this table exists to prompt.
 *
 * **A row with no caller id is kept, labelled, never dropped.**
 * `CallAttempt.fromNumber` is nullable and every dial placed before the
 * rotation shipped carries null. Dropping them would make this table's dials
 * disagree with the tile above it, with nothing on screen saying why.
 */
export function CallerIdTable({ rows }: { rows: CallerIdRow[] }) {
  const [page, setPage] = useState(0);

  if (rows.length === 0) {
    return (
      <p className="rounded-[var(--radius)] border border-dashed border-[var(--border-strong)] px-3.5 py-6 text-center text-[13px] text-[var(--text-muted)]">
        No calls were placed in this range, so there is nothing to attribute to a number.
      </p>
    );
  }

  const pages = Math.ceil(rows.length / PAGE);
  const start = page * PAGE;
  const shown = rows.slice(start, start + PAGE);

  return (
    <div>
      <div className="overflow-hidden rounded-[var(--radius)] border border-[var(--border)]">
        <table className="w-full text-[13px]">
          <thead>
            <tr className="border-b border-[var(--border)] bg-[var(--surface)] text-left text-[11px] uppercase tracking-[0.06em] text-[var(--text-faint)]">
              <th scope="col" className="px-3.5 py-2 font-medium">Caller ID</th>
              <th scope="col" className="px-3.5 py-2 text-right font-medium">Dials</th>
              <th scope="col" className="px-3.5 py-2 text-right font-medium">Connected</th>
              <th scope="col" className="px-3.5 py-2 text-right font-medium">No answer</th>
              <th scope="col" className="px-3.5 py-2 text-right font-medium">Failed</th>
              <th scope="col" className="px-3.5 py-2 text-right font-medium">Connectivity</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((row) => (
              <tr
                key={row.fromNumber ?? '__unknown__'}
                className="border-b border-[var(--border)] last:border-0"
              >
                <td className="px-3.5 py-2.5">
                  <span className="flex items-center gap-2">
                    <span
                      aria-hidden
                      className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] bg-[var(--surface)]"
                    >
                      <Phone size={12} className="text-[var(--text-muted)]" />
                    </span>
                    {row.fromNumber ?? (
                      <span className="text-[var(--text-faint)]">Not recorded</span>
                    )}
                  </span>
                </td>
                <td className="px-3.5 py-2.5 text-right tabular-nums">
                  {row.attempted.toLocaleString()}
                </td>
                {/*
                  Tinted by what the column means, and every one of them still
                  reads as a number in its own right — colour is the second
                  cue here, never the only one, and the header says which is
                  which.
                */}
                <td
                  className="px-3.5 py-2.5 text-right tabular-nums"
                  style={{ color: 'var(--outcome-reached-ink)' }}
                >
                  {row.connected.toLocaleString()}
                </td>
                <td
                  className="px-3.5 py-2.5 text-right tabular-nums"
                  style={{ color: 'var(--outcome-none-ink)' }}
                >
                  {row.noAnswer.toLocaleString()}
                </td>
                <td
                  className="px-3.5 py-2.5 text-right tabular-nums"
                  style={{ color: 'var(--outcome-blocked-ink)' }}
                >
                  {row.failed.toLocaleString()}
                </td>
                <td className="px-3.5 py-2.5 text-right tabular-nums">
                  {/* Null, never 0%: a number nothing was dialled from has no
                      connectivity rather than a connectivity of nothing. */}
                  {row.connectivity === null
                    ? '—'
                    : formatShare(row.connectivity * 100)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {pages > 1 ? (
        <div className="mt-2 flex items-center justify-between text-[12px] text-[var(--text-faint)]">
          <span>
            Showing {start + 1} to {Math.min(start + PAGE, rows.length)} of{' '}
            {rows.length.toLocaleString()} numbers
          </span>
          <span className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setPage((value) => Math.max(0, value - 1))}
              disabled={page === 0}
              className="rounded-[var(--radius)] border border-[var(--border-control)] px-2 py-1 disabled:opacity-40"
            >
              Previous
            </button>
            <span className="tabular-nums">
              {page + 1} / {pages}
            </span>
            <button
              type="button"
              onClick={() => setPage((value) => Math.min(pages - 1, value + 1))}
              disabled={page >= pages - 1}
              className="rounded-[var(--radius)] border border-[var(--border-control)] px-2 py-1 disabled:opacity-40"
            >
              Next
            </button>
          </span>
        </div>
      ) : null}
    </div>
  );
}
