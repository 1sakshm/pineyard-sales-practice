import { renewsSoon } from './renewals';
import { timeOf, type SortValue } from './sort';
import type { PhoneNumberRow, ReleasedPhoneNumberRow } from './types';

/**
 * Why a number left a workspace, in staff words. Staff need to tell "the
 * customer gave it back" from "we took it" from "the carrier took it", because
 * each is answered by a different person.
 */
export const RELEASE_REASON_LABELS: Record<string, string> = {
  RELEASED_BY_WORKSPACE: 'Released by workspace',
  NONPAYMENT: 'Payment failed',
  RELEASED_UPSTREAM: 'Released by carrier (VoiceLink)',
  STAFF: 'Removed by staff',
};

/** An unrecognised reason renders as itself rather than as a blank cell. */
export function releaseReasonLabel(reason: string): string {
  return RELEASE_REASON_LABELS[reason] ?? reason;
}

export const INVENTORY_SORTS = ['number', 'rented', 'renewal'] as const;
export type InventorySort = (typeof INVENTORY_SORTS)[number];

export const INVENTORY_SORT_COLUMNS: Record<InventorySort, (row: PhoneNumberRow) => SortValue> = {
  number: (row) => row.did,
  rented: (row) => timeOf(row.rented_at),
  renewal: (row) => timeOf(row.next_renewal_at),
};

export const RELEASED_SORTS = ['number', 'released'] as const;
export type ReleasedSort = (typeof RELEASED_SORTS)[number];

export const RELEASED_SORT_COLUMNS: Record<
  ReleasedSort,
  (row: ReleasedPhoneNumberRow) => SortValue
> = {
  number: (row) => row.did,
  released: (row) => timeOf(row.released_at),
};

/** Search over the released list: the DID, or the workspace that rented it. */
export function matchesReleased(row: ReleasedPhoneNumberRow, term: string): boolean {
  if (!term) return true;
  return (
    row.did.toLowerCase().includes(term) ||
    (row.workspace?.name.toLowerCase().includes(term) ?? false) ||
    (row.workspace?.slug.toLowerCase().includes(term) ?? false)
  );
}

/** Search over the inventory: the DID, the carrier's id, or the renting workspace. */
function matchesInventorySearch(row: PhoneNumberRow, term: string): boolean {
  if (!term) return true;
  return (
    row.did.toLowerCase().includes(term) ||
    row.external_id.toLowerCase().includes(term) ||
    (row.workspace?.name.toLowerCase().includes(term) ?? false)
  );
}

/**
 * Whether an inventory row belongs under a filter chip, narrowed by the
 * lower-cased search `term`. The search applies inside every chip so that
 * a chip's count is a count of the table on screen, not of a different one.
 *
 * "In the pool" is the idle stock a workspace could rent: unrented, and
 * neither released by the carrier (the platform no longer pays for it and
 * nobody can rent it) nor reserved (no workspace can rent it). "Reserved"
 * counts only an explicit `true` — an API that cannot say sends `undefined`,
 * and that is not a reservation. An unknown key matches everything.
 */
export function matchesInventory(
  row: PhoneNumberRow,
  key: string,
  term: string,
  now: number,
): boolean {
  if (!matchesInventorySearch(row, term)) return false;
  switch (key) {
    case 'rented':
      return Boolean(row.workspace);
    case 'pool':
      return !row.workspace && row.status !== 'RELEASED_UPSTREAM' && !row.reserved;
    case 'reserved':
      return row.reserved === true;
    case 'expiring':
      return renewsSoon(row.next_renewal_at, now);
    case 'past-due':
      return Boolean(row.past_due_since);
    default:
      return true;
  }
}

/**
 * One calendar month on, clamped to the last day of the target month, in UTC.
 * A copy of the backend's `addOneMonth` (`pineyard-voice-backend`
 * `src/lib/billingCycle.ts`), which is what sets a rental's `nextRenewalAt`:
 * 31 January becomes 28 (or 29) February, never 3 March. Keep the two in step
 * — a date promised here that the backend does not then charge on is a
 * billing claim nobody made.
 */
export function addOneMonth(from: Date): Date {
  const year = from.getUTCFullYear();
  const month = from.getUTCMonth();
  const day = from.getUTCDate();

  const targetYear = month === 11 ? year + 1 : year;
  const targetMonth = month === 11 ? 0 : month + 1;

  // Day 0 of the month after the target is the target's last day.
  const lastDay = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();

  return new Date(
    Date.UTC(
      targetYear,
      targetMonth,
      Math.min(day, lastDay),
      from.getUTCHours(),
      from.getUTCMinutes(),
      from.getUTCSeconds(),
      from.getUTCMilliseconds(),
    ),
  );
}

/** When a number assigned at `now` is first billed, as a UTC date. */
export function firstBillingDate(now: number): string {
  return addOneMonth(new Date(now)).toLocaleDateString('en-GB', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    timeZone: 'UTC',
  });
}

/**
 * The unrented numbers staff may assign: everything but a number VoiceLink
 * released, which the backend's assign and onboarding both refuse. A reserved
 * number stays — only workspaces are kept from renting it, not staff.
 */
export function onboardableNumbers<T extends { status: string }>(rows: readonly T[]): T[] {
  return rows.filter((row) => row.status !== 'RELEASED_UPSTREAM');
}
