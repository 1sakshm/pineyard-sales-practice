import type { CampaignInboundActivity } from '@/lib/types';

/**
 * Folding the backend's UTC quarter-hour grid into the reader's own days.
 *
 * The grid deliberately carries no time zone: it is one UTC quarter-hour
 * series serving BOTH charts on the page, and folding it into local days on
 * the backend would answer one of them and not the other. So the fold is here,
 * where the reader's own `Intl` does it.
 *
 * **Nothing here "corrects" a zone name, and that is load-bearing.** `Intl`
 * and Postgres canonicalise in opposite directions — `Intl` maps
 * `Asia/Kolkata` to `Asia/Calcutta`, and `pg_timezone_names` carries only the
 * reverse — so a name normalised for one is wrong for the other. A name is
 * used exactly as given, or replaced wholesale when `Intl` will not take it at
 * all. The backend has `resolvePgTimeZone` for its own half of that problem;
 * this half must not try to help it.
 *
 * Every offset in the IANA database is a whole multiple of fifteen minutes, so
 * a local hour is exactly four buckets and a local day exactly ninety-six —
 * for every zone, including the half-hour and quarter-hour ones. That is the
 * property the bucket size was chosen for, and it is what makes this fold a
 * sum rather than an interpolation.
 */

/** Ninety-six quarter-hours. A local day is exactly this many buckets. */
export const BUCKETS_PER_DAY = 96;

const HOURS = 24;

/**
 * The zone to fold in: the campaign's own, or the reader's when that one is
 * unreadable.
 *
 * The campaign's zone rather than the browser's, because "when do calls come
 * in" is a question about the business's day — a support line in Ahmedabad is
 * busy at 11am there whoever is reading the chart. Falling back to the reader's
 * is the honest second choice: it is a real zone, and the chart says which one
 * it drew.
 */
export function resolveZone(zone: string | null | undefined): string {
  if (zone) {
    try {
      // `format` rather than the constructor: some engines defer the range
      // check, so a bad zone throws on first use instead of on construction.
      new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(new Date());

      return zone;
    } catch {
      // Falls through. An unreadable stored zone is a configuration fact, not
      // a reason to render nothing.
    }
  }

  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/**
 * One formatter per zone, reused.
 *
 * A fortnight is 1,440 buckets and each one asks for its wall clock;
 * constructing a formatter per bucket is the difference between a fold that is
 * imperceptible and one that is not.
 */
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(zone: string): Intl.DateTimeFormat {
  const held = formatters.get(zone);
  if (held) return held;

  const made = new Intl.DateTimeFormat('en-CA', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hour12: false,
  });
  formatters.set(zone, made);

  return made;
}

function partsOf(at: Date, zone: string): { day: string; hour: number } {
  const parts = formatterFor(zone).formatToParts(at);
  let year = '';
  let month = '';
  let day = '';
  let hour = 0;

  for (const part of parts) {
    if (part.type === 'year') year = part.value;
    else if (part.type === 'month') month = part.value;
    else if (part.type === 'day') day = part.value;
    // `hour12: false` reports midnight as `24` in some engines, which would
    // index an hour that does not exist and drop every midnight call off the
    // chart. The modulo is the fix, and it is why the hour is read here rather
    // than parsed out of a formatted string somewhere else.
    else if (part.type === 'hour') hour = Number(part.value) % HOURS;
  }

  return { day: `${year}-${month}-${day}`, hour };
}

/** The wall-clock date in `zone`, as `YYYY-MM-DD`. */
export function localDayOf(at: Date, zone: string): string {
  return partsOf(at, zone).day;
}

/** The wall-clock hour in `zone`, 0–23. */
export function localHourOf(at: Date, zone: string): number {
  return partsOf(at, zone).hour;
}

/**
 * Whether a payload is actually a grid.
 *
 * Truthiness is not enough, and this is the second time that has bitten on an
 * inbound surface: a response that is present but the wrong shape passes every
 * `!== null` check and then throws on the first property the reader trusts —
 * the same failure as an inbound face read one level too flat, which returned a
 * non-null EMPTY object and defeated every guard downstream of it.
 *
 * So the grid is checked where it ARRIVES rather than defended against at each
 * of its four readers. A payload that is not a grid is treated exactly as a
 * 404 is: the chart is absent, and nothing on the page claims a measurement.
 */
export function isActivityGrid(value: unknown): value is CampaignInboundActivity {
  if (typeof value !== 'object' || value === null) return false;
  const grid = value as Partial<CampaignInboundActivity>;

  return (
    Array.isArray(grid.buckets) &&
    Array.isArray(grid.outcomes) &&
    typeof grid.since === 'string' &&
    typeof grid.days === 'number' &&
    typeof grid.bucketMinutes === 'number' &&
    grid.bucketMinutes > 0 &&
    // Checked because it is READ: the empty states ask it whether this line
    // has ever rung, and `undefined` from a body that does not carry it would
    // answer that question "never" on a campaign with years of history.
    (grid.firstCallAt === null || typeof grid.firstCallAt === 'string')
  );
}

export interface ArrivalDay {
  /** `YYYY-MM-DD` in the folded zone. */
  date: string;
  calls: number;
  /** Twenty-four counts, always. A quiet hour is a zero that is present. */
  hours: number[];
}

/**
 * The last `activity.days` local days, oldest first, each with its own hours.
 *
 * Both charts on the Overview come out of this one call: the day-by-day bars
 * are `calls` per entry, and today's hour-by-hour bars are the last entry's
 * `hours`. One fold rather than two, so the two charts cannot disagree about
 * which calls happened when.
 *
 * Days are emitted even when nothing arrived on them — a sparse series drawn
 * as bars silently closes over its own gaps, and a quiet Sunday then reads as
 * a week that was one day shorter.
 */
export function arrivalDays(
  activity: CampaignInboundActivity,
  zone: string,
  now: Date,
): ArrivalDay[] {
  const bucketMs = activity.bucketMinutes * 60_000;
  const since = new Date(activity.since).getTime();

  // Seeded from the calendar rather than from the buckets, so the window is
  // the days the caller asked for whether or not any of them has a call in it.
  const byDay = new Map<string, ArrivalDay>();
  const order: string[] = [];
  const today = localDayOf(now, zone);
  const cursor = new Date(`${today}T12:00:00.000Z`);

  for (let back = activity.days - 1; back >= 0; back -= 1) {
    const at = new Date(cursor.getTime() - back * 24 * 60 * 60 * 1000);
    // Noon UTC, walked by whole days and re-read as a date: the wall clock is
    // never within twelve hours of a boundary, so no offset a zone can have —
    // nor a DST shift on the day — moves the label onto its neighbour.
    const date = at.toISOString().slice(0, 10);
    byDay.set(date, { date, calls: 0, hours: new Array<number>(HOURS).fill(0) });
    order.push(date);
  }

  // Length off the array itself rather than a trusted field: a grid whose
  // `buckets` is shorter than its window is a partial answer, not a crash.
  const buckets = activity.buckets ?? [];

  for (let index = 0; index < buckets.length; index += 1) {
    const calls = buckets[index];
    if (!calls) continue;

    const { day, hour } = partsOf(new Date(since + index * bucketMs), zone);
    // A bucket outside the window is the slack day the backend sends so this
    // fold can reach a local day that begins before the grid's own start. It
    // has no row here and is dropped, which is what keeps the totals equal to
    // what the rows show.
    const row = byDay.get(day);
    if (!row) continue;

    row.hours[hour] += calls;
    row.calls += calls;
  }

  return order.map((date) => byDay.get(date)!);
}
