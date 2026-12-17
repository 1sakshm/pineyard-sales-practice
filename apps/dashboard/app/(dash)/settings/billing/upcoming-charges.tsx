'use client';

import { Loader2 } from 'lucide-react';
import type { PhoneNumber, UpcomingRenewals } from '@/lib/types';
import { absoluteTime, relativeTime } from '@/lib/format';
import { formatCredits } from '@/lib/credits';

/**
 * What this workspace is about to be charged, and whether the balance stretches
 * to it.
 *
 * The **shortfall warning sits above the table, not below it.** It is the only
 * thing on this page that needs an action, and a reader who scrolls past the
 * rows has missed it. The arithmetic behind it is the backend's — the same sum
 * the renewal sweep performs — so this component never adds a credit value; it
 * prints what it was told.
 *
 * The prices shown are what *this* workspace agreed to when it rented, which is
 * what its renewals will actually cost, not the catalog price staff may have
 * changed since.
 */

const HEADERS = ['Number', 'Renews', 'Price'];

/**
 * The held numbers renewing inside the projection's window, soonest first.
 *
 * Filtered to `windowDays`, not merely to "has a renewal date". The footer
 * below prints the backend's `total_credits`, which is scoped to that window,
 * so listing every scheduled number here made the Price column visibly not sum
 * to the total beneath it. That is not a rare case: renewal dates come from
 * the backend's calendar-aware `addOneMonth` while the window is a fixed 30
 * days, so a number rented during a 31-day month is outside the window from
 * the moment it is rented — seven months of the year.
 *
 * The horizon has to come from `windowDays` rather than a constant here, or
 * the same drift reappears the day the backend widens the window.
 */
function renewalRows(numbers: PhoneNumber[], windowDays: number): PhoneNumber[] {
  const horizon = new Date(Date.now() + windowDays * 24 * 60 * 60 * 1000).toISOString();

  return numbers
    .filter((number) => number.next_renewal_at !== null && number.next_renewal_at <= horizon)
    .sort((a, b) => {
      if (a.next_renewal_at! < b.next_renewal_at!) return -1;
      return a.next_renewal_at! > b.next_renewal_at! ? 1 : 0;
    });
}

export function UpcomingCharges({
  numbers,
  upcoming,
  loading,
  error,
}: {
  /** Null while loading or after a failure — the list and the projection come
   *  from different requests and either can be missing on its own. */
  numbers: PhoneNumber[] | null;
  upcoming: UpcomingRenewals | null;
  loading: boolean;
  error: string | null;
}) {
  // No window, no rows: without `upcoming` there is no horizon to filter to,
  // and a list that does not know which of its rows are in the total is worse
  // than no list. The panel falls back to its loading/error states below.
  const rows = numbers && upcoming ? renewalRows(numbers, upcoming.window_days) : [];

  return (
    <section aria-labelledby="upcoming-heading">
      <h2 id="upcoming-heading" className="mb-2 text-[13.5px] font-semibold">
        Upcoming charges
        {upcoming ? (
          <span className="ml-2 font-normal text-[13px] text-[var(--text-muted)]">
            next {upcoming.window_days} days
          </span>
        ) : null}
      </h2>

      {/* Announced, because it can appear after the page has settled — and it
          is the one thing here somebody has to act on. */}
      {upcoming && !upcoming.covers ? (
        <div
          role="alert"
          className="mb-3 rounded-[var(--radius)] border border-[var(--danger)] px-3.5 py-3"
        >
          <p className="text-[13.5px] font-medium text-[var(--danger)]">
            The balance will not cover the next {upcoming.window_days} days
          </p>
          <p className="mt-1 max-w-[62ch] text-[13px] text-[var(--text-muted)]">
            Renewals due in this period come to{' '}
            <strong className="font-medium text-[var(--text)]">
              {formatCredits(upcoming.account_total_credits)} credits
            </strong>
            {/* The account-wide figure, because that is what `covers` was
                judged against and what the balance has to pay. Named as such
                only when it differs from this workspace's own total, so the
                common single-workspace case does not carry a distinction it
                does not have. */}
            {upcoming.account_total_credits !== upcoming.total_credits
              ? ' across every workspace on this account'
              : ''}
            {upcoming.shortfall_credits !== null ? (
              <>
                , which is{' '}
                <strong className="font-medium text-[var(--text)]">
                  {formatCredits(upcoming.shortfall_credits)} credits
                </strong>{' '}
                more than the owner’s balance
              </>
            ) : null}
            . A number whose renewal is declined
            keeps working for a short grace period and is then returned to the
            shared pool — contact the Pineyard team to add credits before then.
          </p>
        </div>
      ) : null}

      {loading ? (
        <p className="flex items-center gap-2 text-[13px] text-[var(--text-muted)]">
          <Loader2 size={14} className="animate-spin" /> Loading upcoming charges…
        </p>
      ) : error ? (
        // No retry here: this panel reads the same two requests the rest of the
        // page does, and the page-level retry re-runs both. A second button
        // that re-ran only half of it would leave the panels disagreeing.
        <p className="text-[13px] text-[var(--text-muted)]">{error}</p>
      ) : rows.length === 0 ? (
        <p className="rounded-[var(--radius-lg)] border border-[var(--border)] px-5 py-6 text-center text-[13px] text-[var(--text-muted)]">
          {/* Two different facts, and the second one used to be told as the
              first. "Not being billed for any numbers" is false whenever the
              workspace holds numbers whose renewal date is merely unknown —
              and the line directly beneath this one says how many. */}
          {upcoming && upcoming.unscheduled_count > 0
            ? 'Nothing is due in this window. The numbers below have no scheduled renewal date.'
            : 'No renewals are scheduled. This workspace is not being billed for any numbers.'}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-[var(--radius-lg)] border border-[var(--border)]">
          <table className="w-full min-w-[520px] text-left">
            <caption className="sr-only">
              Phone numbers held by this workspace renewing in the next{' '}
              {upcoming?.window_days ?? 30} days, with their renewal dates and
              monthly prices.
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
              {rows.map((number) => (
                <tr
                  key={number.id}
                  className="border-b border-[var(--border)] last:border-b-0"
                >
                  <td className="px-3.5 py-2.5 text-[13.5px] font-medium tabular-nums">
                    {number.did}
                    {/* A renewal already failing is the strongest reason the
                        balance matters, and the number still rings until the
                        grace window closes — so it is said here rather than
                        left to be discovered when it stops. */}
                    {number.past_due_since ? (
                      <span className="ml-2 rounded-[var(--radius)] border border-[var(--danger)] px-1.5 py-0.5 align-middle text-[11px] font-medium text-[var(--danger)]">
                        Payment failed
                      </span>
                    ) : null}
                  </td>
                  <td className="px-3.5 py-2.5 text-[13px] text-[var(--text-muted)]">
                    {/* `title` alone never reaches a keyboard or touch reader,
                        so the exact date is in the accessible name too. */}
                    <time
                      dateTime={number.next_renewal_at!}
                      title={absoluteTime(number.next_renewal_at!)}
                      aria-label={absoluteTime(number.next_renewal_at!)}
                    >
                      {relativeTime(number.next_renewal_at!)}
                    </time>
                  </td>
                  <td className="px-3.5 py-2.5 text-[13px] tabular-nums text-[var(--text-muted)]">
                    {formatCredits(number.monthly_price_credits)} credits
                  </td>
                </tr>
              ))}
            </tbody>
            {upcoming ? (
              <tfoot>
                <tr className="border-t border-[var(--border)] bg-[var(--surface)]">
                  <td
                    colSpan={2}
                    className="px-3.5 py-2.5 text-[13px] font-medium"
                  >
                    Total due in {upcoming.window_days} days
                  </td>
                  <td className="px-3.5 py-2.5 text-[13px] font-medium tabular-nums">
                    {formatCredits(upcoming.total_credits)} credits
                  </td>
                </tr>
              </tfoot>
            ) : null}
          </table>
        </div>
      )}

      {/* The other half of what the balance owes.
          Shown only when it differs from this workspace's own total, which is
          to say only when the owner has more than one workspace with something
          due. It is the figure `covers` was judged against, and without it the
          shortfall above cannot be reconciled with the total in the table. */}
      {upcoming && upcoming.account_total_credits !== upcoming.total_credits ? (
        <p className="mt-2 text-[12.5px] text-[var(--text-muted)]">
          Across every workspace on this account,{' '}
          <strong className="font-medium text-[var(--text)]">
            {formatCredits(upcoming.account_total_credits)} credits
          </strong>{' '}
          are due in this window. One balance funds them all, so that is the
          figure measured against it.
        </p>
      ) : null}

      {/* Counted rather than priced. Nobody knows when these will next be
          billed, so folding them into the total would present a guess as a
          sum — but hiding them makes the total look complete when it is not. */}
      {upcoming && upcoming.unscheduled_count > 0 ? (
        <p className="mt-2 text-[12.5px] text-[var(--text-muted)]">
          {upcoming.unscheduled_count === 1
            ? '1 number has no scheduled renewal, so it is'
            : `${upcoming.unscheduled_count} numbers have no scheduled renewal, so they are`}{' '}
          not included in this total. Contact the Pineyard team if that looks wrong.
        </p>
      ) : null}
    </section>
  );
}
