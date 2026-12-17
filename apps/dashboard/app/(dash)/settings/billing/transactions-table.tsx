'use client';

import { Loader2 } from 'lucide-react';
import { Pagination } from '@heroui/react';
import type { CreditTransactionType, LedgerRow, TransactionPage } from '@/lib/types';
import { absoluteTime, billedDuration, relativeTime } from '@/lib/format';
import { creditUnits, signedCredits } from '@/lib/credits';
import { Button } from '@/components/ui/primitives';
import { DateRangeField } from '@/components/ui/date-range-field';
import { pageRange } from '@/components/ui/pager';
import { TypeBadge } from './type-badge';

/**
 * The workspace's transaction history.
 *
 * **There is no running-balance column, and adding one would mean inventing
 * it.** A running balance can only be reconstructed by summing, and summing
 * describes reality only over a complete contiguous series — this list is one
 * workspace's movements out of an account-wide balance, filtered again by
 * whatever the reader selected. A figure derived from it would name a balance
 * the account was never in. The honest version needs a balance snapshot
 * recorded when the money moved; the backend says the same in
 * `serializeLedgerRow`.
 *
 * Filters and paging are the server's: the URL carries them, the backend
 * answers one page, and nothing here slices a list it was handed.
 */

const HEADERS = ['Date', 'Type', 'Amount', 'Call', 'Reference'];

export const TYPES: Array<{ value: '' | CreditTransactionType; label: string }> = [
  { value: '', label: 'All types' },
  { value: 'DID_PURCHASE', label: 'Number rented' },
  { value: 'DID_RENEWAL', label: 'Monthly renewal' },
  { value: 'DID_RELEASE', label: 'Number returned' },
  { value: 'DID_RELEASE_NONPAYMENT', label: 'Number reclaimed' },
  { value: 'ADJUSTMENT', label: 'Credit adjustment' },
];

export interface Filters {
  type: string;
  from: string;
  to: string;
  page: number;
}

const FIELD =
  'h-9 rounded-[var(--radius)] border border-[var(--border-control)] bg-[var(--bg)] px-2.5 text-[13px]';

/**
 * What a call charge was for.
 *
 * Both figures when a billing increment rounded the call up — which is the
 * question the increment prompts, answered on the row rather than left for a
 * support ticket — and one figure when it did not. A charge settled before
 * those seconds were recorded says so: `0:00` would claim the call was billed
 * for nothing, and repeating the duration would claim a figure nobody stored.
 *
 * A row that is not a call at all shows an em dash, like every other absent
 * value on this table. A blank cell reads as a rendering fault.
 *
 * `undefined` is accepted alongside `null` because this page is deployed
 * separately from the API that feeds it: for the length of a rolling deploy
 * the field is simply absent, and a column that threw on that would take the
 * whole history down rather than showing one em dash.
 */
function Call({ call }: { call?: LedgerRow['call'] }) {
  if (!call) return <span className="text-[var(--text-faint)]">—</span>;

  const phrase = billedDuration(call.duration_secs, call.billed_secs);

  if (phrase === null) {
    return <span className="text-[var(--text-faint)]">Not recorded</span>;
  }

  return (
    <>
      <span className="tabular-nums whitespace-nowrap">{phrase}</span>
      {call.billed_secs === null ? (
        <span className="block text-[12px] text-[var(--text-faint)]">
          Billed seconds not recorded
        </span>
      ) : null}
    </>
  );
}

/** What a row is about: the staff note if there is one, else the number the
 *  charge was for. Never both invented — a rental has no note and does not get
 *  a sentence written for it. */
function Reference({
  note,
  reference,
  did,
}: {
  note: string | null;
  reference: string | null;
  did: string | null;
}) {
  if (note || reference) {
    return (
      <>
        {note ? <span>{note}</span> : null}
        {reference ? (
          <span className={`block text-[12px] text-[var(--text-faint)] ${note ? 'mt-0.5' : ''}`}>
            {reference}
          </span>
        ) : null}
      </>
    );
  }

  if (did) return <span className="tabular-nums">{did}</span>;

  // Absent, and shown as absent. A blank cell reads as a rendering fault.
  return <span className="text-[var(--text-faint)]">—</span>;
}

export function TransactionsTable({
  page,
  filters,
  loading,
  error,
  onFilterChange,
  onPageChange,
  onRetry,
}: {
  page: TransactionPage | null;
  filters: Filters;
  loading: boolean;
  error: string | null;
  /** A filter change resets to page 1: page 4 of the old result set names
   *  nothing in the new one. */
  onFilterChange: (next: Partial<Omit<Filters, 'page'>>) => void;
  onPageChange: (page: number) => void;
  onRetry: () => void;
}) {
  const total = page?.total ?? 0;
  const limit = page?.limit ?? 25;
  const current = page?.page ?? filters.page;
  const shown = page?.items.length ?? 0;
  // Derived from what actually came back, not from `current * limit`. A page
  // past the end has `current * limit > total`, which printed "Showing 51–10
  // of 10"; anchoring on the row count means the readout describes the rows on
  // screen or reads 0–0 of N, which is true.
  const first = shown === 0 ? 0 : (current - 1) * limit + 1;
  const last = shown === 0 ? 0 : first + shown - 1;
  // At least the page being shown, so a page past the count (which only the
  // "Nothing on this page" branch reaches anyway) never draws an empty row.
  const pageCount = Math.max(1, Math.ceil(total / limit), current);

  return (
    <section aria-labelledby="history-heading">
      <h2 id="history-heading" className="mb-2 text-[13.5px] font-semibold">
        Transactions
      </h2>

      <div className="mb-3 flex flex-wrap items-end gap-2">
        <div>
          <label
            htmlFor="filter-type"
            className="mb-1 block text-[12px] font-medium text-[var(--text-muted)]"
          >
            Type
          </label>
          <select
            id="filter-type"
            className={FIELD}
            value={filters.type}
            onChange={(event) => onFilterChange({ type: event.target.value })}
          >
            {TYPES.map(({ value, label }) => (
              <option key={value || 'all'} value={value}>
                {label}
              </option>
            ))}
          </select>
        </div>

        {/* One range where From and To were. A backwards range is unreachable
            by construction, which is what the `min` / `max` pair the two
            inputs bounded each other with was for. The values are still the
            plain `YYYY-MM-DD` days the URL carries: the field translates at
            its edge, and the request behind it does not change.

            The filters are UTC calendar days — the backend reads them that way
            — while the Date column renders in the reader's own zone. Far
            enough east or west those are different days, and a row can sit
            just outside a range that looks like it should contain it. The
            label says so, where it will be read. */}
        <DateRangeField
          id="filter-dates"
          label="Dates (UTC days)"
          value={{ from: filters.from || null, to: filters.to || null }}
          onChange={(next) => onFilterChange({ from: next.from ?? '', to: next.to ?? '' })}
          className="min-w-[260px]"
        />

        {filters.type || filters.from || filters.to ? (
          <Button
            variant="ghost"
            onClick={() => onFilterChange({ type: '', from: '', to: '' })}
          >
            Clear filters
          </Button>
        ) : null}
      </div>

      {/* A reload with rows already on screen dims them instead of replacing
          them. Swapping the table for a spinner took the pagination controls
          with it, so Next moved out from under the cursor on every page step.
          Only the first load, which has nothing to keep, shows the spinner
          alone. */}
      {loading && page ? (
        <p
          aria-live="polite"
          className="mb-2 flex items-center gap-2 text-[13px] text-[var(--text-muted)]"
        >
          <Loader2 size={14} className="animate-spin" /> Loading transactions…
        </p>
      ) : null}

      {loading && !page ? (
        <p className="flex items-center gap-2 text-[13px] text-[var(--text-muted)]">
          <Loader2 size={14} className="animate-spin" /> Loading transactions…
        </p>
      ) : error ? (
        /* A failed request and an empty history are different facts and never
           share a rendering: one is retryable, the other is not, and an error
           drawn as "no transactions" tells the reader something untrue about
           their own account. */
        <div className="rounded-[var(--radius-lg)] border border-[var(--border)] px-5 py-8 text-center">
          <p className="text-[13.5px] font-medium">Could not load transactions</p>
          <p className="mx-auto mt-1 max-w-[52ch] text-[13px] text-[var(--text-muted)]">{error}</p>
          <Button className="mt-4" onClick={onRetry}>
            Try again
          </Button>
        </div>
      ) : page && page.items.length === 0 && page.total > 0 ? (
        /* An empty page of a non-empty history: the reader is past the end,
           usually from a bookmarked or shared `?page=`. Saying "nothing has
           been charged to this workspace" here would tell an admin something
           untrue about their own account — and this branch renders no
           pagination controls, so there would be no Previous button to
           recover with either. */
        <div className="rounded-[var(--radius-lg)] border border-[var(--border)] px-5 py-8 text-center">
          <p className="text-[13.5px] font-medium">Nothing on this page</p>
          <p className="mx-auto mt-1 max-w-[52ch] text-[13px] text-[var(--text-muted)]">
            This history has {total} {total === 1 ? 'transaction' : 'transactions'}, which
            {total === 1 ? ' is' : ' are'} on earlier pages.
          </p>
          <Button className="mt-4" onClick={() => onPageChange(1)}>
            Back to the first page
          </Button>
        </div>
      ) : page && page.items.length === 0 ? (
        <div className="rounded-[var(--radius-lg)] border border-[var(--border)] px-5 py-8 text-center">
          <p className="text-[13.5px] font-medium">No transactions</p>
          <p className="mx-auto mt-1 max-w-[52ch] text-[13px] text-[var(--text-muted)]">
            {filters.type || filters.from || filters.to
              ? 'Nothing matches these filters. Clear them to see the full history.'
              : 'Nothing has been charged to this workspace yet.'}
          </p>
        </div>
      ) : page ? (
        <div
          aria-busy={loading}
          className={loading ? 'pointer-events-none opacity-60 transition-opacity' : undefined}
        >
          <div className="overflow-x-auto rounded-[var(--radius-lg)] border border-[var(--border)]">
            <table className="w-full min-w-[790px] text-left">
              <caption className="sr-only">
                Credit transactions for this workspace, newest first.
              </caption>
              <thead>
                <tr className="border-b border-[var(--border)] bg-[var(--surface)]">
                  {HEADERS.map((header) => (
                    <th
                      key={header}
                      scope="col"
                      className="px-3.5 py-2 text-[11.5px] font-medium uppercase tracking-[0.06em] text-[var(--text-faint)]"
                    >
                      {header}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {page.items.map((row) => (
                  <tr
                    key={row.id}
                    className="border-b border-[var(--border)] last:border-b-0 hover:bg-[var(--surface)]"
                  >
                    <td className="px-3.5 py-2.5 text-[13px] whitespace-nowrap text-[var(--text-muted)]">
                      <time
                        dateTime={row.created_at}
                        title={absoluteTime(row.created_at)}
                        aria-label={absoluteTime(row.created_at)}
                      >
                        {relativeTime(row.created_at)}
                      </time>
                    </td>
                    <td className="px-3.5 py-2.5">
                      <TypeBadge type={row.type} amount={row.amount} />
                    </td>
                    {/* The sign is in the text, so colour is never the only
                        thing saying which way the money went. */}
                    <td
                      className={`px-3.5 py-2.5 text-[13.5px] font-medium tabular-nums whitespace-nowrap ${
                        creditUnits(row.amount) > BigInt(0) ? 'text-[var(--success)]' : ''
                      }`}
                    >
                      {signedCredits(row.amount)}
                    </td>
                    <td className="px-3.5 py-2.5 text-[13px] text-[var(--text-muted)]">
                      <Call call={row.call} />
                    </td>
                    <td className="px-3.5 py-2.5 text-[13px] text-[var(--text-muted)]">
                      <Reference
                        note={row.note}
                        reference={row.reference}
                        did={row.phone_number?.did ?? null}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="mt-3 flex items-center justify-between gap-3">
            <p aria-live="polite" className="text-[12.5px] text-[var(--text-muted)]">
              Showing {first}–{last} of {total}
            </p>
            {/* Numbered, because the set is counted: `total` and `limit` name
                the last page, so it is offered. The row is `pageRange`, the
                one window every pager draws — first, last, the current page's
                neighbours, a gap for the rest — so a long history does not
                unroll forty links. Previous and Next keep the exact enabling
                the two buttons had, and every step lands on the same URL
                `goToPage` always wrote. */}
            <Pagination aria-label="Transaction pages">
              <Pagination.Content>
                <Pagination.Item>
                  <Pagination.Previous
                    isDisabled={current <= 1}
                    onPress={() => onPageChange(current - 1)}
                  >
                    <Pagination.PreviousIcon />
                    Previous
                  </Pagination.Previous>
                </Pagination.Item>
                {pageRange({ page: current, last: pageCount }).map((n, i) =>
                  n === '…' ? (
                    <Pagination.Item key={`gap-${i}`}>
                      <Pagination.Ellipsis data-testid="history-pages-gap" />
                    </Pagination.Item>
                  ) : (
                    <Pagination.Item key={n}>
                      <Pagination.Link
                        isActive={n === current}
                        aria-label={`Page ${n}`}
                        aria-current={n === current ? 'page' : undefined}
                        onPress={() => onPageChange(n)}
                      >
                        {n}
                      </Pagination.Link>
                    </Pagination.Item>
                  ),
                )}
                <Pagination.Item>
                  <Pagination.Next
                    isDisabled={last >= total || shown === 0}
                    onPress={() => onPageChange(current + 1)}
                  >
                    Next
                    <Pagination.NextIcon />
                  </Pagination.Next>
                </Pagination.Item>
              </Pagination.Content>
            </Pagination>
          </div>
        </div>
      ) : null}

      {/* Said plainly rather than left to be discovered. The balance is the
          owner's and account-wide; this list is one workspace's movements plus
          the grants that funded them, so the two do not have to reconcile.
          Listing every workspace's charges would leak one customer team's
          spending to another's admin, which is worse than an explained gap. */}
      <p className="mt-3 max-w-[70ch] text-[12.5px] text-[var(--text-faint)]">
        This history covers charges made by this workspace and credits added to
        the owner’s account. It does not include activity in the owner’s other
        workspaces, so it will not always add up to the balance above.
      </p>
    </section>
  );
}
