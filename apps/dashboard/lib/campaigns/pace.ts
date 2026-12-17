import type { CampaignStatus } from '@/lib/types';

/**
 * When a running campaign is likely to be finished.
 *
 * The only figure on the metric strip that is not a measurement, which is why
 * nearly all of this file is about **refusing to produce one**. Four guards,
 * each corresponding to a way the extrapolation would be a guess wearing a
 * measurement's clothes:
 *
 * - not RUNNING — a paused campaign's rate describes the past, and the finish
 *   time it implies is one nothing is working toward;
 * - under a minute of elapsed time — one contact settling eight seconds in
 *   extrapolates to a finish that moves by hours on the next poll;
 * - nothing settled — a zero rate is an infinite finish time, and "over a day"
 *   would be inventing the one number we do not have;
 * - nothing remaining — there is no wait left to describe.
 *
 * `null` renders as the **absence of the tile**, never as "unknown" and never
 * as a dash. A strip where one figure reads "unknown" invites the reader to
 * wonder what went wrong; a strip one figure shorter invites nothing.
 */

export interface FinishProjection {
  finishesAt: Date;
  remainingMs: number;
}

export function projectFinish({
  status,
  startedAt,
  settled,
  total,
  now = new Date(),
}: {
  status: CampaignStatus;
  startedAt: string | null;
  /** Contacts whose outcome is in: the numerator of the rate. */
  settled: number;
  /** The roster the settled count is measured against. */
  total: number;
  now?: Date;
}): FinishProjection | null {
  if (status !== 'RUNNING' || !startedAt) return null;

  const began = new Date(startedAt);
  if (Number.isNaN(began.getTime())) return null;

  const elapsedMs = now.getTime() - began.getTime();
  if (elapsedMs < 60_000) return null;

  if (settled <= 0) return null;

  // Counters move one at a time and a poll can land between two of them, so a
  // remainder below zero is a real transient rather than an error to render.
  const remaining = total - settled;
  if (remaining <= 0) return null;

  const remainingMs = Math.round((remaining * elapsedMs) / settled);

  return { finishesAt: new Date(now.getTime() + remainingMs), remainingMs };
}

/**
 * The projected instant as a clock, in the reader's own zone.
 *
 * **Twelve-hour with a meridiem**, because the figure it replaced — a bare
 * `07:32` — is the one time of day an operator cannot act on: morning and
 * evening are the difference between a campaign that finishes before they
 * leave and one that does not, and a 24-hour clock buries that distinction in
 * a digit some readers do not scan.
 *
 * Assembled from `formatToParts` rather than taken from `toLocaleTimeString`,
 * which is what `retry-schedule.ts` already does and for the same reason: the
 * space before the meridiem is a narrow no-break space in some ICU builds and
 * an ordinary one in others, so a whole formatted string cannot be pinned in a
 * test without pinning the reader's ICU version too.
 *
 * `locales` is the reader's own by default and every caller leaves it so. It is
 * a parameter because the ordering rule below is only observable in a locale
 * that puts the meridiem first, and the suite cannot change the machine's.
 */
export function formatClock(at: Date, locales?: Intl.LocalesArgument): string {
  const parts = new Intl.DateTimeFormat(locales, {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).formatToParts(at);

  /*
    Emitted in the order ICU put them, not in a fixed one.

    Reassembling as `hh:mm MERIDIEM` formats in the reader's locale and then
    overrides it: ja, zh and ko put the meridiem FIRST, so those readers got
    `9:05 午前` for what their own clock writes as `午前 9:05`. Walking the parts
    keeps the ordering decision with the formatter and keeps the reason this
    function exists at all — the separator ICU chose, narrow no-break space or
    ordinary one, travels with the parts instead of being guessed here.
  */
  return parts
    .map((part) => (part.type === 'dayPeriod' ? part.value.toUpperCase() : part.value))
    .join('')
    .trim();
}

/**
 * The day the projection lands on, as words.
 *
 * Beside a clock that now carries a meridiem, the remaining question is which
 * day — and "over a day" answered it only by refusing to. A campaign finishing
 * at 7:32 AM is a different plan depending on whether that is tomorrow or next
 * Tuesday, and the date is the one form of that answer nobody has to compute.
 */
export function formatFinishDate(at: Date): string {
  return at.toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}
