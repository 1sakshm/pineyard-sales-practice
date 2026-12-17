'use client';

import { useState } from 'react';
import type { AvailablePhoneNumber } from '@/lib/types';
import { compareCredits, creditUnitsOrNull, sumCredits } from '@/lib/credits';
import { Button, Checkbox, FieldError, Input, Label } from '@/components/ui/primitives';
import { ConfirmDialog, Figure } from '@/components/ui/confirm-dialog';
import { useNumberTable } from './use-number-table';
import { HEADER_CELL, SortableHeader } from './sortable-header';
import {
  DidList,
  NoMatchRow,
  NotSet,
  NumberSearch,
  SelectAllCheckbox,
  RefusedError,
  countNumbers,
  selectedLabel,
} from './table-parts';

/** The backend's ceiling on one bulk rent. */
export const MAX_BULK_RENT = 100;

/** What a bulk rent asks for: these numbers, or the first N of the pool. */
export type RentRequest = { ids: string[] } | { count: number };

const COLUMNS = {
  did: (number: AvailablePhoneNumber) => number.did,
  type: (number: AvailablePhoneNumber) => number.number_type,
  price: (number: AvailablePhoneNumber) => creditUnitsOrNull(number.monthly_price_credits),
};

/**
 * The first `count` numbers the backend will take for `{ count }`: the pool by
 * `did` ascending. Plain code-point order, as Postgres compares these strings,
 * not locale collation — the point is to total the same numbers it will rent.
 */
function firstByDid(numbers: AvailablePhoneNumber[], count: number): AvailablePhoneNumber[] {
  return [...numbers].sort((a, b) => (a.did < b.did ? -1 : a.did > b.did ? 1 : 0)).slice(0, count);
}

/**
 * Whether the owner's balance falls short of `total`.
 *
 * Through `lib/credits.ts`, which compares in integer units. Never
 * `Number(a) < Number(b)`: these carry four decimal places and can exceed what
 * a double holds exactly, which is why the backend sends strings.
 *
 * An unreadable side counts as short, not as fine: staying quiet about
 * affordability because we could not read the price is the one direction this
 * warning must not fail in. An unloaded balance is not short — it is shown as
 * "Could not be loaded", and the backend's own guard is the authority.
 */
function isShort(balance: string | null, total: string | null): boolean {
  if (balance === null) return false;
  if (total === null) return true;
  const comparison = compareCredits(balance, total);
  return comparison === null || comparison < 0;
}

type Pending =
  | { kind: 'one'; number: AvailablePhoneNumber }
  | { kind: 'selected'; rows: AvailablePhoneNumber[] }
  | { kind: 'count' };

export function AvailableTab({
  numbers,
  isAdmin,
  balance,
  onRent,
  onRentMany,
}: {
  numbers: AvailablePhoneNumber[];
  isAdmin: boolean;
  /** The workspace OWNER's balance. Null when it could not be read — which is
   *  shown as such rather than as zero, since zero blocks the action. */
  balance: string | null;
  onRent: (number: AvailablePhoneNumber) => Promise<void>;
  onRentMany: (request: RentRequest) => Promise<void>;
}) {
  const table = useNumberTable(numbers, {
    columns: COLUMNS,
    defaultSort: { key: 'did', dir: 'asc' },
  });

  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [countDraft, setCountDraft] = useState('');
  /** What the backend said was left after a `NOT_ENOUGH_NUMBERS`, so the
   *  field's ceiling follows the server even before the refresh lands. */
  const [poolLimit, setPoolLimit] = useState<number | null>(null);

  const cap = Math.min(MAX_BULK_RENT, numbers.length, poolLimit ?? Number.POSITIVE_INFINITY);
  const count = /^\d+$/.test(countDraft.trim()) ? Number(countDraft.trim()) : null;
  const countValid = count !== null && count >= 1 && count <= cap;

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
        await onRent(pending.number);
      } else if (pending.kind === 'selected') {
        await onRentMany({ ids: pending.rows.map((row) => row.id) });
        table.clear();
      } else if (count !== null) {
        await onRentMany({ count });
        setCountDraft('');
      }
      setPending(null);
    } catch (err) {
      const refusal = err instanceof RefusedError ? err : null;
      // A taken number has already left the refreshed pool and the selection
      // with it; a dialog still listing it would offer a click that fails the
      // same way. The toast has said what happened.
      if (pending.kind !== 'one' && refusal?.code === 'PHONE_NUMBER_TAKEN') {
        setPending(null);
        return;
      }
      if (refusal?.code === 'NOT_ENOUGH_NUMBERS') {
        const available = (refusal.details as { available?: unknown } | undefined)?.available;
        if (typeof available === 'number') setPoolLimit(available);
      }
      setError(err instanceof Error ? err.message : 'Could not rent that number.');
    } finally {
      setBusy(false);
    }
  };

  if (numbers.length === 0) {
    return (
      <div className="rounded-[var(--radius-lg)] border border-[var(--border)] px-5 py-8 text-center">
        <p className="text-[13.5px] font-medium">No numbers available</p>
        <p className="mx-auto mt-1 max-w-[52ch] text-[13px] text-[var(--text-muted)]">
          Every number is currently rented. The Pineyard team adds new ones to the pool.
        </p>
      </div>
    );
  }

  const selectedRows = numbers.filter((number) => table.selected.has(number.id));
  const selectedTotal = sumCredits(selectedRows.map((row) => row.monthly_price_credits));
  const colSpan = isAdmin ? 5 : 3;

  /** The figures every rent dialog carries: what is charged now against the
   *  owner's balance, and the warning when it does not cover it. */
  const figures = (total: string | null, rows: AvailablePhoneNumber[]) => {
    const short = isShort(balance, total);
    const recycled = rows.filter((row) => row.released_for_nonpayment).length;
    return (
      <>
        <div className="space-y-1.5 rounded-[var(--radius)] border border-[var(--border)] px-3 py-2.5">
          <Figure
            label={rows.length === 1 ? 'Price per month' : 'Total charged now'}
            value={total === null ? 'Could not be totalled' : `${total} credits`}
          />
          {/* Named as the owner's, because an admin who is not the owner
              would otherwise read it as their own. A balance that could not
              be loaded says so rather than showing a zero nobody can act on. */}
          <Figure
            label="Owner’s balance"
            value={balance === null ? 'Could not be loaded' : `${balance} credits`}
            tone={short ? 'danger' : undefined}
          />
        </div>

        {short ? (
          <p className="text-[var(--danger)]">
            That balance does not cover {rows.length === 1 ? 'this number' : 'these numbers'}. Top
            up the owner’s account before renting.
          </p>
        ) : null}

        {/* Said rather than hidden: somebody renting a number should know it
            came back from another workspace, not discover it from a call
            history that predates them. */}
        {rows.length === 1 && recycled === 1 ? (
          <p>
            This number was previously released from another workspace when a
            renewal could not be paid.
          </p>
        ) : null}
        {rows.length > 1 && recycled > 0 ? (
          <p>
            {recycled === 1 ? 'One of these was' : `${recycled} of these were`} previously
            released from another workspace when a renewal could not be paid.
          </p>
        ) : null}
      </>
    );
  };

  const countRows = countValid && count !== null ? firstByDid(numbers, count) : [];
  const countTotal = countValid ? sumCredits(countRows.map((row) => row.monthly_price_credits)) : null;

  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <NumberSearch value={table.query} onChange={table.setQuery} label="Search available numbers" />
        {isAdmin ? (
          <Button
            className="ml-auto"
            onClick={() => {
              setCountDraft('');
              setPoolLimit(null);
              open({ kind: 'count' });
            }}
          >
            Rent several
          </Button>
        ) : null}
      </div>

      {isAdmin && selectedRows.length > 0 ? (
        <div
          role="region"
          aria-label="Selected numbers"
          className="mb-3 flex flex-wrap items-center gap-2 rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2"
        >
          <span className="text-[13px] font-medium">
            {selectedLabel(selectedRows.length, table.hiddenSelected)}
          </span>
          <span className="mr-auto text-[13px] tabular-nums text-[var(--text-muted)]">
            {selectedRows.length > MAX_BULK_RENT ? (
              <span className="text-[var(--danger)]">
                You can rent up to {MAX_BULK_RENT} numbers at a time.
              </span>
            ) : selectedTotal === null ? (
              ''
            ) : (
              `${selectedTotal} credits / month`
            )}
          </span>
          <Button variant="primary" onClick={() => open({ kind: 'selected', rows: selectedRows })}>
            Rent selected ({selectedRows.length})
          </Button>
          <Button variant="ghost" onClick={table.clear}>
            Clear
          </Button>
        </div>
      ) : null}

      <div className="overflow-x-auto rounded-[var(--radius-lg)] border border-[var(--border)]">
        <table className="w-full min-w-[640px] text-left">
          <thead>
            <tr className="border-b border-[var(--border)] bg-[var(--surface)]">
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
              <SortableHeader label="Price / month" sortKey="price" sort={table.sort} onSort={table.toggleSort} />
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
                <td className="px-3.5 py-2.5">
                  <span className="text-[13.5px] font-medium tabular-nums">{number.did}</span>
                  {/* Badged rather than hidden: somebody renting this number
                      should know it came back from another workspace, not
                      discover it from a call history that predates them. */}
                  {number.released_for_nonpayment ? (
                    <span className="ml-2 rounded-[var(--radius)] border border-[var(--border-strong)] px-1.5 py-0.5 text-[11px] text-[var(--text-muted)]">
                      Previously released
                    </span>
                  ) : null}
                </td>
                <td className="px-3.5 py-2.5 text-[13px] text-[var(--text-muted)]">
                  {number.number_type ?? <NotSet />}
                </td>
                <td className="px-3.5 py-2.5 text-[13px] tabular-nums text-[var(--text-muted)]">
                  {number.monthly_price_credits} credits
                </td>
                {isAdmin ? (
                  <td className="px-3.5 py-2.5 text-right">
                    <Button variant="primary" onClick={() => open({ kind: 'one', number })}>
                      Rent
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
          title={`Rent ${pending.number.did}?`}
          confirmLabel="Rent number"
          busy={busy}
          busyNotice="Adding the number to your workspace. This can take a few seconds."
          error={error}
          // The backend's `credits >= price` guard is the authority, and it is
          // the one that cannot be raced. This only stops a click that is
          // already known to fail — the warning says why, so the control is
          // not promising a capability without explaining its absence.
          disabled={isShort(balance, pending.number.monthly_price_credits)}
          onConfirm={() => void confirm()}
          onCancel={() => setPending(null)}
        >
          <p>
            The full monthly price is charged now to the workspace owner’s
            account, and again each month on the renewal date until the number
            is released.
          </p>
          {figures(pending.number.monthly_price_credits, [pending.number])}
        </ConfirmDialog>
      ) : null}

      {pending?.kind === 'selected' ? (
        <ConfirmDialog
          key="selected"
          title={`Rent ${countNumbers(pending.rows.length)}?`}
          confirmLabel={`Rent ${countNumbers(pending.rows.length)}`}
          busy={busy}
          busyNotice="Adding the numbers to your workspace. This can take a few seconds."
          error={error}
          disabled={
            pending.rows.length > MAX_BULK_RENT ||
            isShort(balance, sumCredits(pending.rows.map((row) => row.monthly_price_credits)))
          }
          onConfirm={() => void confirm()}
          onCancel={() => setPending(null)}
        >
          <p>
            Each number’s monthly price is charged now to the workspace owner’s
            account, and again each month on its renewal date until it is
            released. Either all of them are rented or none is.
          </p>
          <DidList dids={pending.rows.map((row) => row.did)} />
          {pending.rows.length > MAX_BULK_RENT ? (
            <p className="text-[var(--danger)]">
              You can rent up to {MAX_BULK_RENT} numbers at a time. Untick some and try again.
            </p>
          ) : null}
          {figures(sumCredits(pending.rows.map((row) => row.monthly_price_credits)), pending.rows)}
        </ConfirmDialog>
      ) : null}

      {pending?.kind === 'count' ? (
        <ConfirmDialog
          key="count"
          title="Rent several numbers"
          confirmLabel={countValid && count !== null ? `Rent ${countNumbers(count)}` : 'Rent numbers'}
          busy={busy}
          busyNotice="Adding the numbers to your workspace. This can take a few seconds."
          error={error}
          disabled={!countValid || isShort(balance, countTotal)}
          onConfirm={() => void confirm()}
          onCancel={() => setPending(null)}
        >
          <p>
            Takes the first available numbers in number order. Each one’s monthly
            price is charged now to the workspace owner’s account, and again each
            month until it is released. Either all of them are rented or none is.
          </p>
          <div>
            <Label htmlFor="rent-count">How many numbers</Label>
            <Input
              id="rent-count"
              type="number"
              inputMode="numeric"
              min={1}
              max={cap}
              step={1}
              value={countDraft}
              onChange={(event) => setCountDraft(event.target.value)}
              aria-describedby="rent-count-hint rent-count-error"
              disabled={busy}
            />
            <p id="rent-count-hint" className="mt-1.5 text-[12px] text-[var(--text-faint)]">
              {cap < MAX_BULK_RENT
                ? `Up to ${cap} — that is every number available right now.`
                : `Up to ${MAX_BULK_RENT} at a time.`}
            </p>
            {/* Only once something is typed: an empty box on open is not an
                error, it is a question not answered yet. */}
            <FieldError id="rent-count-error">
              {countDraft.trim() !== '' && !countValid
                ? `Enter a whole number from 1 to ${cap}.`
                : null}
            </FieldError>
          </div>
          {countValid ? (
            <>
              {/* The numbers it will take, so a count is never a blind
                  purchase. The backend picks at confirm time, so if the pool
                  moved meanwhile it may take the next ones instead; the
                  success toast carries what it actually charged. */}
              <DidList dids={countRows.map((row) => row.did)} />
              {figures(countTotal, countRows)}
            </>
          ) : null}
        </ConfirmDialog>
      ) : null}
    </>
  );
}
