/**
 * The analytics date range, as pure functions.
 *
 * Pure and in `lib/` rather than inside the picker, for the reason
 * `lib/dialing-window.ts` gives: a rule reachable only through a render
 * acquires a second, different copy the first time somebody needs it elsewhere.
 *
 * **The rule these exist to keep.** A bare `YYYY-MM-DD` is a *UTC* day to the
 * API, which for a reader in IST begins at 05:30 local — so a picker that sent
 * bare dates would drop this morning's calls and include tomorrow's, and
 * nothing on the resulting chart would say so. The browser is the only place
 * the reader's zone is known, so both ends are resolved to instants here and
 * sent with an explicit zone. The query string keeps the plain preset, since
 * that is what the control renders and what makes a shared link readable.
 */

export const PRESETS = [7, 30, 90] as const;

export type PresetDays = (typeof PRESETS)[number];

export const DEFAULT_DAYS: PresetDays = 30;

export interface LocalRange {
  from: Date;
  to: Date;
}

/**
 * `?days=` as a preset, or the default.
 *
 * Falls back rather than throwing. The value arrives from a URL somebody may
 * have shared, edited or kept from an older build, and refusing to render a
 * page over it would punish a reader who never typed it. Contrast the API,
 * which refuses a malformed *date* — there a fallback would answer over a
 * window the caller did not ask for, which is the worse failure.
 */
export function readDays(raw: string | null): PresetDays {
  const value = Number(raw);

  return (PRESETS as readonly number[]).includes(value) ? (value as PresetDays) : DEFAULT_DAYS;
}

/**
 * The last `days` days, bounded by the reader's own local midnight.
 *
 * Inclusive of today: `resolveRange(7)` is today plus the six days before it,
 * which is what "last 7 days" means to the person reading it.
 */
export function resolveRange(days: PresetDays): LocalRange {
  const now = new Date();

  const to = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
  const from = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (days - 1), 0, 0, 0, 0);

  return { from, to };
}

/**
 * The window the page is showing: one of the presets, or two named days.
 *
 * A discriminated union rather than a nullable `days`, so nothing downstream
 * can hold a preset and a custom pair at once and have to guess which wins.
 */
export type AnalyticsWindow =
  | { kind: 'preset'; days: PresetDays }
  | { kind: 'custom'; from: string; to: string };

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/**
 * A `YYYY-MM-DD` as the reader's local calendar day at the given time, or null
 * for anything that is not a real day.
 *
 * Round-tripped rather than pattern-matched alone: `new Date(2026, 1, 31)`
 * rolls quietly into March, and a window that silently moved is the failure
 * this file exists to prevent.
 */
function parseDay(raw: string, atEnd: boolean): Date | null {
  if (!DAY_PATTERN.test(raw)) return null;

  const [year, month, day] = raw.split('-').map(Number);
  const date = atEnd
    ? new Date(year, month - 1, day, 23, 59, 59, 999)
    : new Date(year, month - 1, day, 0, 0, 0, 0);

  return localDay(date) === raw ? date : null;
}

/** A Date as the reader's local `YYYY-MM-DD` — what the range field shows. */
export function localDay(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');

  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/**
 * The window from the query string.
 *
 * `from` and `to` as plain local days win when both are present, readable and
 * in order; otherwise the preset in `days`, or the default. The same fallback
 * rule as `readDays`, for the same reason: a shared link with one bound
 * missing or a day that does not exist should render the page over a window
 * the reader can see, not refuse to render at all.
 */
export function readWindow(params: { get(name: string): string | null }): AnalyticsWindow {
  const from = params.get('from');
  const to = params.get('to');

  if (from && to && parseDay(from, false) && parseDay(to, true) && from <= to) {
    return { kind: 'custom', from, to };
  }

  return { kind: 'preset', days: readDays(params.get('days')) };
}

/**
 * The window as local instants: a preset resolved against today, or two
 * named days from local midnight to the last millisecond of the second.
 *
 * Only ever called with a window `readWindow` produced, so the days parse;
 * the fallback to the default preset is for the type, not for a path.
 */
export function resolveWindow(window: AnalyticsWindow): LocalRange {
  if (window.kind === 'preset') return resolveRange(window.days);

  const from = parseDay(window.from, false);
  const to = parseDay(window.to, true);

  return from && to ? { from, to } : resolveRange(DEFAULT_DAYS);
}

/**
 * How many local days a range spans, inclusive of both ends.
 *
 * Counted in calendar days rather than in milliseconds over 86,400,000: a
 * window across a daylight-saving change is one hour short or long, and
 * dividing would put the comparison window a day off.
 */
export function dayCount(range: LocalRange): number {
  const start = new Date(range.from.getFullYear(), range.from.getMonth(), range.from.getDate());
  const end = new Date(range.to.getFullYear(), range.to.getMonth(), range.to.getDate());

  return Math.round((end.getTime() - start.getTime()) / 86_400_000) + 1;
}

/**
 * The range as query parameters for the API.
 *
 * ISO instants, always with a zone. The API refuses a timestamp without one on
 * purpose — resolved against the server's clock it would mean a different
 * instant per deployment, and nothing about the answer would say it had been
 * read differently than intended.
 */
export function rangeParams(range: LocalRange): Record<string, string> {
  return { from: range.from.toISOString(), to: range.to.toISOString() };
}

const DAY_FORMAT: Intl.DateTimeFormatOptions = {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
};

/**
 * The resolved range in words, for the line under the picker.
 *
 * Rendered rather than left implicit: a page showing "1,204 calls" over a
 * window the reader did not choose and cannot see is a number with no question
 * attached to it.
 */
export function rangeSummary(range: LocalRange): string {
  const from = range.from.toLocaleDateString(undefined, DAY_FORMAT);
  const to = range.to.toLocaleDateString(undefined, DAY_FORMAT);

  return from === to ? from : `${from} – ${to}`;
}

/**
 * The window of the same length immediately before this one.
 *
 * Ends one millisecond before `range.from` and runs back `days` days, so the
 * two windows are the same length and share no instant. An overlap of even one
 * day would put the same calls on both sides of a comparison and understate
 * every change on the page.
 */
export function previousRange(range: LocalRange, days: number): LocalRange {
  const to = new Date(range.from.getTime() - 1);
  const from = new Date(
    to.getFullYear(),
    to.getMonth(),
    to.getDate() - (days - 1),
    0,
    0,
    0,
    0,
  );

  return { from, to };
}

/**
 * What a delta pill is comparing against, in words.
 *
 * Named rather than left implicit. "+12%" against an unnamed window is not a
 * measurement, and a reader who has just changed the range from 7 to 90 days
 * has no way to know the comparison moved with it.
 */
export function previousLabel(days: number): string {
  return `previous ${days} days`;
}

/**
 * Whether a previous window is one this workspace actually existed through.
 *
 * The guard the delta pills need. A workspace whose first call is inside the
 * current window has not grown — it has just started, and comparing it against
 * a window in which it did not exist produces a rise from nothing that reads as
 * performance.
 *
 * `firstCallAt` absent reads as **not comparable**. An older backend that does
 * not send it cannot tell us the workspace existed, and the safe direction here
 * is the one that shows no pill rather than the one that shows an invented one.
 */
export function comparable(firstCallAt: string | null | undefined, previous: LocalRange): boolean {
  if (!firstCallAt) return false;

  return new Date(firstCallAt).getTime() <= previous.from.getTime();
}
