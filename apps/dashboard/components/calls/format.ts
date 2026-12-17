import type { CallSummary } from '@/lib/types';

/**
 * The one duration formatter, shared with the billing history so both surfaces
 * call the same call by the same name. Null in, null out — deliberately not
 * "0:00": a call of unknown length is not a call of no length, and the caller
 * renders the difference as `Not set`.
 */
export { duration } from '@/lib/format';

/**
 * The other end of the call, as a person would name it.
 *
 * Which number that is depends on the direction: on an outbound call the
 * workspace dialled `toNumber`, and on an inbound one the caller rang in from
 * `fromNumber`. Showing the same column for both would label our own DID as
 * the customer half the time.
 */
export function counterparty(call: CallSummary): string | null {
  // A prefix match, not an equality one. This file's own premise is that
  // carrier vocabularies drift, and `inbound_api` or `inbound-call` would
  // otherwise label our own DID as the customer — the exact failure the
  // comment above describes.
  return call.direction?.toLowerCase().startsWith('inbound') ? call.fromNumber : call.toNumber;
}

/**
 * Both ends, for a header where there is room to be unambiguous.
 *
 * Always `from → to`, in the direction the call actually travelled, so the
 * arrow means the same thing on an inbound row as on an outbound one. A number
 * upstream did not report reads "Unknown" rather than being silently omitted,
 * which would leave a lone arrow.
 */
export function party(call: CallSummary): string {
  return `${call.fromNumber ?? 'Unknown'} → ${call.toNumber ?? 'Unknown'}`;
}

/**
 * The bare date a picker gives, as an instant with a zone on it.
 *
 * `<input type="date">` yields `YYYY-MM-DD`, and to the API a bare date is a
 * **UTC** day — which is not the day the reader picked unless they happen to
 * live at Greenwich. In IST the UTC day starts at 05:30 local, so "1 August"
 * quietly dropped that morning's calls and included the next morning's, and
 * reported the difference as a fact about the workspace rather than as a
 * timezone.
 *
 * So the browser resolves it here, where the reader's zone is actually known,
 * and sends both ends as explicit instants. The query string keeps the plain
 * date: it is what the input renders and what makes a filtered link readable.
 */
function dayBound(date: string, endOfDay: boolean): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) return null;

  const [, year, month, day] = match;
  // Local-time construction on purpose — this is the whole point.
  const at = new Date(
    Number(year),
    Number(month) - 1,
    Number(day),
    endOfDay ? 23 : 0,
    endOfDay ? 59 : 0,
    endOfDay ? 59 : 0,
    endOfDay ? 999 : 0,
  );

  return Number.isNaN(at.getTime()) ? null : at.toISOString();
}

/** Midnight local on the picked day. */
export const dayStart = (date: string): string | null => dayBound(date, false);

/** The last millisecond local of the picked day, so one day includes itself. */
export const dayEnd = (date: string): string | null => dayBound(date, true);
