'use client';

import { useState } from 'react';
import type { PhoneNumber } from '@/lib/types';
import { absoluteTime, relativeTime } from '@/lib/format';
import { creditUnitsOrNull, sumCredits } from '@/lib/credits';
import { Button, Checkbox, Select } from '@/components/ui/primitives';
import { ConfirmDialog, Figure } from '@/components/ui/confirm-dialog';
import { useNumberTable } from './use-number-table';
import { HEADER_CELL, SortableHeader } from './sortable-header';
import {
  DateCell,
  DidList,
  NoMatchRow,
  NotSet,
  NumberSearch,
  SelectAllCheckbox,
  UsedByCell,
  countNumbers,
  selectedLabel,
} from './table-parts';

/** The backend's ceiling on one bulk release. */
export const MAX_BULK_RELEASE = 500;

type StatusFilter = 'all' | 'active' | 'past_due';

/** A failing renewal is `past_due_since`; the status says the same on newer
 *  backends, and either alone is enough to count. */
function isPastDue(number: PhoneNumber): boolean {
  return number.past_due_since !== null || number.status === 'PAST_DUE';
}

const FILTERS: Record<StatusFilter, ((number: PhoneNumber) => boolean) | undefined> = {
  all: undefined,
  active: (number) => !isPastDue(number),
  past_due: isPastDue,
};

const COLUMNS = {
  did: (number: PhoneNumber) => number.did,
  type: (number: PhoneNumber) => number.number_type,
  // The first campaign: the backend orders them, so this is stable.
  used_by: (number: PhoneNumber) => number.used_by?.[0]?.campaign_name ?? null,
  // Integer units, never a float: prices are decimal strings for a reason.
  price: (number: PhoneNumber) => creditUnitsOrNull(number.monthly_price_credits),
  rented_at: (number: PhoneNumber) => number.rented_at,
  next_renewal_at: (number: PhoneNumber) => number.next_renewal_at,
};

/** Pending confirmation: one row's Release, or the selection's. */
type Pending = { kind: 'one'; number: PhoneNumber } | { kind: 'many'; rows: PhoneNumber[] };

/** "A", "A and B", "A, B and C". */
function listNames(names: string[]): string {
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/**
 * The campaigns a release would take the number from. Said before the click,
 * because a campaign that loses its number stops dialing — or answering — and
 * nothing on this page would otherwise say why. A warning, not a gate: the
 * reader may well be releasing the number *because* the campaign is over.
 * Nothing is rendered when nothing uses the numbers, or when the backend
 * predates `used_by` — an absent answer is not "unused", and a sentence
 * saying so would be a guess.
 */
function UsageWarning({ rows }: { rows: PhoneNumber[] }) {
  const inUse = rows.filter((row) => (row.used_by?.length ?? 0) > 0);
  if (inUse.length === 0) return null;

  // Distinct by id, in the order they appear: one campaign on two numbers is
  // one campaign losing two numbers, not two campaigns — and two campaigns
  // that happen to share a name are still two campaigns losing a number.
  const byId = new Map<string, string>();
  for (const row of inUse) {
    for (const use of row.used_by ?? []) {
      if (!byId.has(use.campaign_id)) byId.set(use.campaign_id, use.campaign_name);
    }
  }
  const names = [...byId.values()];
  const sentence =
    rows.length === 1
      ? `Used by ${listNames(names)}. ${names.length === 1 ? 'It' : 'They'} will lose this number.`
      : `${inUse.length} of ${rows.length} numbers ${inUse.length === 1 ? 'is' : 'are'} used by ${
          names.length === 1 ? 'a campaign' : 'campaigns'
        }: ${listNames(names)}.`;

  return (
    <p role="note" className="font-medium text-[var(--danger)]">
      {sentence}
    </p>
  );
}

export function OwnedTab({
  numbers,
  isAdmin,
  onRelease,
  onReleaseMany,
}: {
  numbers: PhoneNumber[];
  isAdmin: boolean;
  onRelease: (number: PhoneNumber) => Promise<void>;
  onReleaseMany: (ids: string[]) => Promise<void>;
}) {
  const [status, setStatus] = useState<StatusFilter>('all');
  const table = useNumberTable(numbers, {
    columns: COLUMNS,
    defaultSort: { key: 'did', dir: 'asc' },
    filter: FILTERS[status],
    // A number is found by the campaign or agent using it as well as by its
    // digits: "which number is Diwali leads on" is the question this page
    // gets asked.
    searchText: (number) =>
      [number.did, ...(number.used_by ?? []).flatMap((use) => [use.campaign_name, use.agent_name ?? ''])].join(
        ' ',
      ),
  });

  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const open = (next: Pending) => {
    setError(null);
    setPending(next);
  };

  const confirm = async () => {
    if (!pending) return;
    setBusy(true);
    setError(null);
    try {
      if (pending.kind === 'one') {
        await onRelease(pending.number);
      } else {
        await onReleaseMany(pending.rows.map((row) => row.id));
        table.clear();
      }
      setPending(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not release that number.');
    } finally {
      setBusy(false);
    }
  };

  if (numbers.length === 0) {
    return (
      <div className="rounded-[var(--radius-lg)] border border-[var(--border)] px-5 py-8 text-center">
        <p className="text-[13.5px] font-medium">No phone numbers yet</p>
        <p className="mx-auto mt-1 max-w-[52ch] text-[13px] text-[var(--text-muted)]">
          {isAdmin
            ? 'Rent one from the available pool to give this workspace a number.'
            : 'A workspace admin can rent a number for this workspace.'}
        </p>
      </div>
    );
  }

  const selectedRows = numbers.filter((number) => table.selected.has(number.id));
  // Checkbox, six data columns, and the action column.
  const colSpan = isAdmin ? 8 : 6;

  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <NumberSearch
          value={table.query}
          onChange={table.setQuery}
          label="Search your numbers"
          placeholder="Search by number, campaign or agent"
          inputMode="search"
        />
        <Select
          aria-label="Status"
          value={status}
          onChange={(event) => setStatus(event.target.value as StatusFilter)}
          className="!w-auto text-[13px]"
        >
          <option value="all">All</option>
          <option value="active">Active</option>
          <option value="past_due">Payment failed</option>
        </Select>
      </div>

      {/* Only while something is ticked: a bar saying "0 selected" is a row
          of controls that do nothing. */}
      {isAdmin && selectedRows.length > 0 ? (
        <div
          role="region"
          aria-label="Selected numbers"
          className="mb-3 flex flex-wrap items-center gap-2 rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2"
        >
          <span className="text-[13px] font-medium">
            {selectedLabel(selectedRows.length, table.hiddenSelected)}
          </span>
          <span className="mr-auto text-[13px] text-[var(--danger)]">
            {selectedRows.length > MAX_BULK_RELEASE
              ? `You can release up to ${MAX_BULK_RELEASE} numbers at a time.`
              : ''}
          </span>
          <Button variant="danger" onClick={() => open({ kind: 'many', rows: selectedRows })}>
            Release selected
          </Button>
          <Button variant="ghost" onClick={table.clear}>
            Clear
          </Button>
        </div>
      ) : null}

      <div className="overflow-x-auto rounded-[var(--radius-lg)] border border-[var(--border)]">
        <table className="w-full min-w-[880px] text-left">
          <thead>
            <tr className="border-b border-[var(--border)] bg-[var(--surface)]">
              {/* Admins only: a MEMBER can act on nothing, so a selection
                  would be a control with no consequence. */}
              {isAdmin ? (
                <SelectAllCheckbox
                  all={table.allSelected}
                  some={table.someSelected}
                  disabled={table.rows.length === 0}
                  onChange={table.toggleAll}
                />
              ) : null}
              <SortableHeader label="Number" sortKey="did" sort={table.sort} onSort={table.toggleSort} />
              <SortableHeader label="Type" sortKey="type" sort={table.sort} onSort={table.toggleSort} />
              <SortableHeader label="Used by" sortKey="used_by" sort={table.sort} onSort={table.toggleSort} />
              <SortableHeader label="Price / month" sortKey="price" sort={table.sort} onSort={table.toggleSort} />
              <SortableHeader
                label="Date of purchase"
                sortKey="rented_at"
                sort={table.sort}
                onSort={table.toggleSort}
              />
              <SortableHeader
                label="Next renewal"
                sortKey="next_renewal_at"
                sort={table.sort}
                onSort={table.toggleSort}
              />
              {/* Only rendered for an admin: a header over a column that is
                  always empty is a promise of a control that is not coming. */}
              {isAdmin ? <th scope="col" className={HEADER_CELL} /> : null}
            </tr>
          </thead>
          <tbody>
            {table.rows.length === 0 ? <NoMatchRow colSpan={colSpan} /> : null}
            {table.rows.map((number) => (
              <tr
                key={number.id}
                className="border-b border-[var(--border)] last:border-b-0 hover:bg-[var(--surface)]"
              >
                {isAdmin ? (
                  <td className="w-10 px-3.5 py-2.5">
                    <Checkbox
                      checked={table.selected.has(number.id)}
                      onChange={() => table.toggle(number.id)}
                      aria-label={`Select ${number.did}`}
                    />
                  </td>
                ) : null}
                <td className="px-3.5 py-2.5 text-[13.5px] font-medium tabular-nums">
                  {number.did}
                  {/* A failing renewal is the one thing on this row somebody
                      has to act on, and the number keeps working until the
                      grace window runs out — so it has to be said here rather
                      than left to be discovered when the number stops
                      ringing. */}
                  {number.past_due_since ? (
                    <span className="ml-2 rounded-[var(--radius)] border border-[var(--danger)] px-1.5 py-0.5 align-middle text-[11px] font-medium text-[var(--danger)]">
                      Payment failed
                    </span>
                  ) : null}
                </td>
                <td className="px-3.5 py-2.5 text-[13px] text-[var(--text-muted)]">
                  {number.number_type ?? <NotSet />}
                </td>
                <td className="px-3.5 py-2.5">
                  <UsedByCell uses={number.used_by} />
                </td>
                <td className="px-3.5 py-2.5 text-[13px] tabular-nums text-[var(--text-muted)]">
                  {number.monthly_price_credits} credits
                </td>
                <td className="px-3.5 py-2.5 text-[13px] text-[var(--text-muted)]">
                  <DateCell iso={number.rented_at} />
                </td>
                <td className="px-3.5 py-2.5 text-[13px] text-[var(--text-muted)]">
                  {number.next_renewal_at ? (
                    <time
                      dateTime={number.next_renewal_at}
                      title={absoluteTime(number.next_renewal_at)}
                      aria-label={absoluteTime(number.next_renewal_at)}
                    >
                      {relativeTime(number.next_renewal_at)}
                    </time>
                  ) : (
                    <NotSet />
                  )}
                </td>
                {isAdmin ? (
                  <td className="px-3.5 py-2.5 text-right">
                    <Button variant="danger" onClick={() => open({ kind: 'one', number })}>
                      Release
                    </Button>
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {pending?.kind === 'one' ? (
        <ConfirmDialog
          // Keyed, so swapping which number is pending remounts the dialog and
          // re-captures the opener. Without it focus returns to whichever
          // control opened the *first* dialog.
          key={pending.number.id}
          title={`Release ${pending.number.did}?`}
          confirmLabel="Release number"
          tone="danger"
          busy={busy}
          busyNotice="Releasing the number…"
          error={error}
          onConfirm={() => void confirm()}
          onCancel={() => setPending(null)}
        >
          <p>
            The number returns to the shared pool and this workspace stops being
            able to use it. Somebody else may rent it immediately.
          </p>
          <UsageWarning rows={[pending.number]} />
          <p className="font-medium text-[var(--text)]">The current month is not refunded.</p>
          <Figure
            label="Price paid this month"
            value={`${pending.number.monthly_price_credits} credits`}
          />
        </ConfirmDialog>
      ) : null}

      {pending?.kind === 'many' ? (
        <ConfirmDialog
          key="many"
          title={`Release ${countNumbers(pending.rows.length)}?`}
          confirmLabel={`Release ${countNumbers(pending.rows.length)}`}
          tone="danger"
          busy={busy}
          busyNotice="Releasing the numbers…"
          error={error}
          // The backend refuses more than this in one request; say so here
          // rather than let the click come back as a validation error.
          disabled={pending.rows.length > MAX_BULK_RELEASE}
          onConfirm={() => void confirm()}
          onCancel={() => setPending(null)}
        >
          <p>
            These numbers return to the shared pool and this workspace stops being
            able to use them. Somebody else may rent them immediately.
          </p>
          <DidList dids={pending.rows.map((row) => row.did)} />
          <UsageWarning rows={pending.rows} />
          {pending.rows.length > MAX_BULK_RELEASE ? (
            <p className="text-[var(--danger)]">
              You can release up to {MAX_BULK_RELEASE} numbers at a time. Untick some and try again.
            </p>
          ) : null}
          <p className="font-medium text-[var(--text)]">The current month is not refunded.</p>
          {(() => {
            const total = sumCredits(pending.rows.map((row) => row.monthly_price_credits));
            return total === null ? null : (
              <Figure label="Price paid this month, in total" value={`${total} credits`} />
            );
          })()}
        </ConfirmDialog>
      ) : null}
    </>
  );
}
