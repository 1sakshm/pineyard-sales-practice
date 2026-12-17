/**
 * When a DID renewal is worth knowing about.
 *
 * No endpoint reports expiry as a query, so the window lives in this app — and
 * it lives *here*, once, because the overview and the numbers page both answer
 * "which numbers are renewing soon" and two copies of the threshold can drift
 * into two different answers to the same question.
 */

/** How far ahead a renewal counts. Two weeks is long enough to act inside and
 *  short enough that the list stays a list. */
export const EXPIRY_WINDOW_DAYS = 14;

/**
 * Ahead of `now` as well as inside the window. A renewal date in the past is
 * not "renewing soon" — it already ran, or it failed and left the number past
 * due, and both are answered by a different check.
 */
export function renewsSoon(nextRenewalAt: string | null, now: number): boolean {
  if (!nextRenewalAt) return false;
  const at = new Date(nextRenewalAt).getTime();
  return Number.isFinite(at) && at >= now && at <= now + EXPIRY_WINDOW_DAYS * 24 * 60 * 60 * 1000;
}
