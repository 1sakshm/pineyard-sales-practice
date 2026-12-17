import { MAX_RETRY_COUNT, formatMinutes, type RetryPolicy } from './retry-policy';

/**
 * When each retry would go out, and whether the campaign may dial then.
 *
 * A pure function over a policy, an anchor and the campaign's own window, for
 * the reason `lib/dialing-window.ts` records: these are claims the editor makes
 * to an operator, and they are worth testing without a DOM.
 *
 * Two rules here are the ones somebody acts on:
 *
 * - **The day is a calendar day in the campaign's timezone**, not a count of
 *   elapsed hours. Twenty hours after 10am is tomorrow morning; labelled
 *   "today" by elapsed time, a reader plans their afternoon around a call that
 *   is not coming.
 * - **A step outside the window is marked, never moved.** Shifting the shown
 *   time to the next open hour would claim a precision the dispatcher does not
 *   have — a stated slip is information where a hidden correction is a lie.
 *
 * The clock labels here are deliberately **not** `formatRelativeToNow` from
 * `contact-state.ts`. That formatter answers "how long from now" about a fact
 * on the server; this one answers "at what time of day, in the campaign's own
 * zone" about a projection. One helper over both would have to know which
 * question it was being asked.
 */

/** The campaign's calling hours, as the API stores them. Any field may be
 *  null: a half-set window is not a window, and nothing is claimed about it. */
export interface DialWindow {
  fromTime: string | null;
  toTime: string | null;
  timezone: string | null;
  /** Weekdays the campaign dials on, 0 = Sunday … 6 = Saturday. Empty, absent
   *  and a full seven all mean every day — the API's own reading. */
  dialDays?: readonly number[] | null;
}

export interface RetryScheduleStep {
  /** 0-based position in the ladder. */
  index: number;
  /** `Retry 1` … `Retry 20`. 1-based and never spelled out — the retry tables
   *  elsewhere on this surface name the same tier the same way. */
  name: string;
  /** The gap this retry waits, after the previous attempt. */
  delayMinutes: number;
  /** The offset from the first call. */
  cumulativeMinutes: number;
  /** The offset as prose — `after 30 minutes`, `at about +1 hour`. */
  label: string;
  /** The projected time of day, or null when there is nothing to compute it
   *  from. Never a guess: no anchor or no timezone means no clock. */
  clock: string | null;
  /** True only when we know the window and know the step falls outside it. */
  outsideDialWindow: boolean;
}

/** Pinned rather than inherited from the host: the runtime's locale differs
 *  between the server render and the browser, which is a hydration mismatch,
 *  and it would make these labels depend on the machine. */
const LOCALE = 'en-IN';

function minutesOfDay(time: string): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time);
  if (!match) return null;

  return Number(match[1]) * 60 + Number(match[2]);
}

interface ZonedParts {
  year: number;
  month: number;
  day: number;
  minutes: number;
}

/** The wall clock in `timezone`, or null when the runtime cannot resolve it. */
function zonedParts(instant: Date, timezone: string): ZonedParts | null {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(instant);

    const read = (type: Intl.DateTimeFormatPartTypes) =>
      Number(parts.find((part) => part.type === type)?.value);

    const year = read('year');
    const month = read('month');
    const day = read('day');
    const hour = read('hour');
    const minute = read('minute');

    if ([year, month, day, hour, minute].some((value) => Number.isNaN(value))) return null;

    return { year, month, day, minutes: hour * 60 + minute };
  } catch {
    // An unknown zone is a fact about the campaign's configuration, not a
    // reason to take the whole editor down.
    return null;
  }
}

/** Calendar days between two wall-clock dates in the same zone. */
function dayDifference(from: ZonedParts, to: ZonedParts): number {
  const day = 24 * 60 * 60 * 1000;
  const at = (parts: ZonedParts) => Date.UTC(parts.year, parts.month - 1, parts.day);

  return Math.round((at(to) - at(from)) / day);
}

function timeOfDayLabel(instant: Date, timezone: string): string | null {
  try {
    const parts = new Intl.DateTimeFormat(LOCALE, {
      timeZone: timezone,
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    }).formatToParts(instant);

    const hour = parts.find((part) => part.type === 'hour')?.value;
    const minute = parts.find((part) => part.type === 'minute')?.value;
    const meridiem = parts.find((part) => part.type === 'dayPeriod')?.value;
    if (!hour || !minute || !meridiem) return null;

    // Assembled from parts rather than taken as a formatted string: the
    // separator between the time and the meridiem is a narrow no-break space
    // in some runtimes and an ordinary one in others, and a test that pins the
    // sentence would then pass or fail by ICU version.
    return `${hour}:${minute} ${meridiem.toUpperCase().replace(/\./g, '')}`;
  } catch {
    return null;
  }
}

function dateLabel(instant: Date, timezone: string): string | null {
  try {
    const parts = new Intl.DateTimeFormat(LOCALE, {
      timeZone: timezone,
      day: 'numeric',
      month: 'short',
    }).formatToParts(instant);

    const day = parts.find((part) => part.type === 'day')?.value;
    const month = parts.find((part) => part.type === 'month')?.value;
    if (!day || !month) return null;

    return `${day} ${month}`;
  } catch {
    return null;
  }
}

/**
 * `2:30 PM today`, `9:00 AM tomorrow`, `10:00 AM on 18 Aug`.
 *
 * The suffix is a calendar-day comparison in the campaign's zone. Anything
 * beyond tomorrow gets a date rather than "in 3 days": a count of days is
 * arithmetic the reader has to redo against a calendar, and a date is not.
 */
function clockLabel(instant: Date, anchor: Date, timezone: string): string | null {
  const time = timeOfDayLabel(instant, timezone);
  if (!time) return null;

  const here = zonedParts(anchor, timezone);
  const there = zonedParts(instant, timezone);
  if (!here || !there) return null;

  const days = dayDifference(here, there);
  if (days === 0) return `${time} today`;
  if (days === 1) return `${time} tomorrow`;

  const date = dateLabel(instant, timezone);

  return date ? `${time} on ${date}` : time;
}

/**
 * Whether the campaign is forbidden to dial at this moment.
 *
 * Open-inclusive, close-exclusive: a window of 09:00–21:00 dials at 09:00 and
 * through the 20:00 hour, and not at 21:00. A window that runs past midnight
 * wraps rather than reading backwards.
 *
 * **False is also what "we do not know" looks like.** A half-set window, an
 * unresolvable zone, a zero-length window: none of those are a rule this
 * campaign has, and marking every row against a rule that does not exist is a
 * warning about nothing.
 */
function outsideWindow(instant: Date, window: DialWindow | null | undefined): boolean {
  if (!window?.timezone) return false;

  const parts = zonedParts(instant, window.timezone);
  if (!parts) return false;

  // The day gate first, and on its own: a campaign may restrict days without
  // setting hours, and returning early on the null times would draw a Saturday
  // retry as perfectly fine on a campaign that only dials on weekdays.
  const days = window.dialDays;
  if (days && days.length > 0 && days.length < 7) {
    const weekday = new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay();
    if (!days.includes(weekday)) return true;
  }

  if (!window.fromTime || !window.toTime) return false;

  const from = minutesOfDay(window.fromTime);
  const to = minutesOfDay(window.toTime);
  if (from === null || to === null || from === to) return false;

  const inside =
    from < to
      ? parts.minutes >= from && parts.minutes < to
      : parts.minutes >= from || parts.minutes < to;

  return !inside;
}

export interface RetryScheduleOptions {
  /**
   * The moment the first call is assumed to go out. Captured once by the
   * caller — read inline it would re-anchor on every keystroke and the
   * projected list would never sit still.
   */
  anchor?: Date | null;
  /** The campaign's own calling hours. Not this app's, and not the reader's. */
  window?: DialWindow | null;
}

export function retrySchedule(
  policy: RetryPolicy,
  { anchor, window }: RetryScheduleOptions,
): RetryScheduleStep[] {
  const rows = Math.max(0, Math.min(Math.trunc(policy.retryCount) || 0, MAX_RETRY_COUNT));
  const steps: RetryScheduleStep[] = [];

  let cumulativeMinutes = 0;

  for (let index = 0; index < rows; index += 1) {
    const delayMinutes = policy.retryDelaysMinutes[index] ?? policy.cooldownMinutes;
    cumulativeMinutes += delayMinutes;

    // The first row is measured from the first call and the rest from the
    // start of the run, so the two read differently on purpose. `immediately`
    // is a complete adverb and takes no connective in either.
    const label =
      index === 0
        ? delayMinutes === 0
          ? 'immediately'
          : `after ${formatMinutes(delayMinutes)}`
        : cumulativeMinutes === 0
          ? 'immediately'
          : `at about +${formatMinutes(cumulativeMinutes)}`;

    const at = anchor ? new Date(anchor.getTime() + cumulativeMinutes * 60_000) : null;

    steps.push({
      index,
      name: `Retry ${index + 1}`,
      delayMinutes,
      cumulativeMinutes,
      label,
      clock: at && window?.timezone ? clockLabel(at, anchor!, window.timezone) : null,
      outsideDialWindow: at ? outsideWindow(at, window) : false,
    });
  }

  return steps;
}
