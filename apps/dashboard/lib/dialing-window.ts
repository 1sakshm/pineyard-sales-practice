import type { Campaign } from './types';

/**
 * The dialing window's rules, as pure functions.
 *
 * Separated from the component deliberately: these are the claims the form
 * makes to the operator, and they are worth testing without a DOM. Left inside
 * the JSX they would only be reachable through a render, which is how a
 * validation rule quietly acquires a second, different copy.
 *
 * None of this is enforced by the API. `fromTime`, `toTime` and `timezone` are
 * independently nullable and independently PATCH-able, and a cross-field rule
 * across a partial update is an invariant that belongs with the dispatcher —
 * the component that will finally have an opinion about what a window means.
 * These checks are guidance on a form; the API remains the authority.
 */

/** A short, ordered list rather than every zone the runtime knows about. */
export const TIMEZONES = [
  'Asia/Kolkata',
  'Asia/Dubai',
  'Asia/Singapore',
  'Europe/London',
  'America/New_York',
  'America/Chicago',
  'America/Los_Angeles',
  'Australia/Sydney',
  'UTC',
];

/**
 * Where a campaign with no timezone starts.
 *
 * Not "Not set". No window is still expressible — the empty option stays — but
 * as an opening position it is the wrong one: nearly every workspace here dials
 * India, and an operator should not have to know to change it.
 */
export const FALLBACK_TIMEZONE = 'Asia/Kolkata';

/**
 * Windows worth one click. Buttons, not a fourth select: a preset is an action
 * that fills two fields, and rendering it as a value would imply the form
 * remembers which one was used.
 */
export const PRESETS = [
  { label: 'Business hours 9–6', from: '09:00', to: '18:00' },
  { label: 'Extended 8–9', from: '08:00', to: '21:00' },
  { label: 'All day', from: '00:00', to: '23:30' },
] as const;

const STEP_MINUTES = 30;

function toMinutes(time: string): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time);
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

function toLabel(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/**
 * The 48 half-hour slots, plus `stored` if it is not one of them.
 *
 * A campaign is not scheduled to the minute, so the grid is coarse on purpose.
 * But the grid is a display decision and the stored value is data: a campaign
 * saved earlier with 09:15 must not have that silently rewritten by somebody
 * opening the page. It is injected in its sorted position and stays selected
 * until the operator picks something else — loading a page must never edit what
 * it is showing.
 */
export function timeOptions(stored: string): string[] {
  const slots = Array.from({ length: (24 * 60) / STEP_MINUTES }, (_, i) =>
    toLabel(i * STEP_MINUTES),
  );

  const minutes = toMinutes(stored);
  if (minutes === null || minutes % STEP_MINUTES === 0) return slots;

  const at = slots.findIndex((slot) => toMinutes(slot)! > minutes);
  const index = at === -1 ? slots.length : at;
  return [...slots.slice(0, index), stored, ...slots.slice(index)];
}

export interface WindowValue {
  fromTime: string;
  toTime: string;
  timezone: string;
  /**
   * Weekdays this campaign dials on, 0 = Sunday … 6 = Saturday. Every day is
   * the full seven, never the empty array — the API's `[]` and a full set are
   * one state, and a form that could express "none" would be a form that can
   * save a campaign which never dials.
   *
   * Optional, matching `Campaign.dialDays`: absent reads as unrestricted,
   * which is what a campaign written before the field existed actually is.
   * The enforcement point is the dispatcher's own gate, where the equivalent
   * field IS required — these are the form's rules, and the API remains the
   * authority, exactly as this module's header already says.
   */
  dialDays?: number[];
}

/** Monday-first, which is how a week is read — the stored numbering is
 *  Sunday-first and the `day` values keep it, so `0` sits at the end. The
 *  order is the order the checkboxes render in, and the order `daysSentence`
 *  looks for a contiguous run in, which is what makes Mon–Fri a range. */
export const WEEKDAYS: { day: number; short: string; long: string }[] = [
  { day: 1, short: 'Mon', long: 'Monday' },
  { day: 2, short: 'Tue', long: 'Tuesday' },
  { day: 3, short: 'Wed', long: 'Wednesday' },
  { day: 4, short: 'Thu', long: 'Thursday' },
  { day: 5, short: 'Fri', long: 'Friday' },
  { day: 6, short: 'Sat', long: 'Saturday' },
  { day: 0, short: 'Sun', long: 'Sunday' },
];

export const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];
export const WEEKDAYS_ONLY = [1, 2, 3, 4, 5];

/**
 * The stored value as the form holds it: `[]` becomes every day.
 *
 * The API treats an empty list and a full week as one state — no restriction —
 * so the form shows the seven boxes ticked for both. Loading `[]` as seven
 * empty boxes would show every campaign in the product as dialing on no day.
 */
export function daysFromStored(stored: readonly number[] | null | undefined): number[] {
  if (!stored || stored.length === 0) return [...EVERY_DAY];

  const held = new Set(stored.filter((day) => Number.isInteger(day) && day >= 0 && day <= 6));

  return held.size === 0 ? [...EVERY_DAY] : [...held].sort((a, b) => a - b);
}

/** One day on or off, kept sorted so two forms holding the same week compare
 *  equal and the payload does not churn on a reorder. */
export function toggleDay(days: readonly number[], day: number): number[] {
  const next = days.includes(day) ? days.filter((held) => held !== day) : [...days, day];

  return next.sort((a, b) => a - b);
}

/**
 * What is wrong with this window, or null.
 *
 * The empty window is valid: a campaign with no window is one that may be
 * dialed at any time, which is a real configuration and the one every campaign
 * starts in.
 */
export function windowError({ fromTime, toTime, timezone, dialDays }: WindowValue): string | null {
  const days = dialDays ?? EVERY_DAY;

  // A campaign that dials on no day never dials, which is a paused campaign
  // said in the wrong vocabulary — and the API cannot express it either, since
  // an empty list there means every day. Refused here so the form cannot save
  // a week the backend would read as its opposite.
  if (days.length === 0) return 'Choose at least one day, or the campaign never dials.';

  const everyDay = days.length === EVERY_DAY.length;

  // Restricting days needs a zone for the same reason hours do: "not on
  // Sunday" is a claim about somebody's calendar and we do not know whose. The
  // dispatcher calls that combination incomplete and PAUSES the campaign, so
  // the form must never be able to save it.
  if (!everyDay && !timezone) {
    return 'Choose a timezone — calling on some days and not others needs one to mean anything.';
  }

  if (!fromTime && !toTime) return null;

  // One end without the other is not a window, it is a half-typed one. The
  // empty field is named so the operator does not have to work out which.
  if (!toTime) return 'Choose an end time, or clear the start time to remove the window.';
  if (!fromTime) return 'Choose a start time, or clear the end time to remove the window.';

  const from = toMinutes(fromTime);
  const to = toMinutes(toTime);
  if (from === null || to === null) return 'Use 24-hour times, e.g. 09:00.';

  // Equal is refused too: a zero-length window means the campaign never dials,
  // which is not what anybody typing it meant. A window that runs past midnight
  // is refused as backwards rather than supported, because nothing downstream
  // knows how to read one and accepting it would promise behaviour the
  // dispatcher does not have.
  if (from >= to) return 'The start time must be before the end time.';

  if (!timezone) return 'Choose a timezone — a window needs one to mean anything.';

  return null;
}

/**
 * The zone's short name — `IST`, `GST`, `EDT` — falling back to its IANA id.
 *
 * Two locales, in order, because no single one names every zone. `en-IN` is
 * asked first: it is the primary market here, and it is the only one that says
 * `IST` rather than `GMT+5:30`. But it answers `GMT-4` for New York, which
 * `en-US` calls `EDT`, so a bare offset from the first is retried on the
 * second. Whichever answers, the label is correct — one is simply more
 * recognisable than the other.
 *
 * `Asia/Kolkata` is never shown here. That is what a computer calls the zone;
 * it stays visible in the select itself, so nothing is hidden.
 */
const ZONE_LABEL_LOCALES = ['en-IN', 'en-US'];

/** A label like `GMT+5:30` — technically right, and not what anyone calls it. */
const BARE_OFFSET = /^GMT[+-]/;

function zoneLabel(timezone: string): string {
  let fallback: string | null = null;

  for (const locale of ZONE_LABEL_LOCALES) {
    try {
      const parts = new Intl.DateTimeFormat(locale, {
        timeZone: timezone,
        timeZoneName: 'short',
      }).formatToParts(new Date());
      const label = parts.find((part) => part.type === 'timeZoneName')?.value;
      if (!label) continue;
      if (!BARE_OFFSET.test(label)) return label;
      // Kept in case every locale offers only an offset, which is still a
      // better answer than the IANA id.
      fallback ??= label;
    } catch {
      // An unknown zone degrades to its own name. Throwing here would take the
      // whole form down over a label.
      return timezone;
    }
  }

  return fallback ?? timezone;
}

/**
 * The window as one sentence, recomputed as the fields change.
 *
 * Never blank. A missing summary reads as a rendering fault, and "no window"
 * has a consequence worth stating rather than leaving to be inferred.
 */
export function windowSummary({ fromTime, toTime, timezone, dialDays }: WindowValue): string {
  // No day ticked has no window to describe: a campaign that dials on no day
  // never dials, whatever its hours say, so quoting them would describe a
  // window that never comes round. `windowError` refuses this state, and the
  // summary sits under the control that produced it — so it names the missing
  // choice rather than narrating it back as a sentence.
  if (dialDays && dialDays.length === 0) {
    return 'No calling days selected — pick at least one day, or the campaign never dials.';
  }

  const days = daysSentence(dialDays ?? EVERY_DAY);

  if (!fromTime || !toTime) {
    return days
      ? `Calls go out on ${days}; contacts are never dialed on other days.`
      : 'No window set — contacts may be dialed at any time.';
  }

  const zone = timezone ? ` ${zoneLabel(timezone)}` : '';
  const when = days ? `${days}, ${fromTime}–${toTime}` : `${fromTime}–${toTime}`;

  return `Calls go out ${when}${zone}; contacts are never dialed outside this window.`;
}

/**
 * The chosen days as words, or `null` when every day is chosen.
 *
 * Null rather than "every day": the summary reads better without a clause that
 * says nothing, and the whole point of the sentence is to name the restriction
 * when there is one. A contiguous run collapses to a range, because "Mon–Fri"
 * is how anybody says it and "Mon, Tue, Wed, Thu, Fri" is a list to be counted.
 */
export function daysSentence(days: readonly number[]): string | null {
  // A fragment, for a caller that has something to put it in. `windowSummary`
  // is not one — "Calls go out no days" is not a sentence — and states the
  // empty week itself before it ever reaches here.
  if (days.length === 0) return 'no days';
  if (days.length >= EVERY_DAY.length) return null;

  // Ordered as the checkbox row is — Monday first — so the sentence and the
  // control read in the same direction. A run is contiguous IN THAT ORDER,
  // which is what makes Mon–Fri a range and Sat/Sun a pair rather than the
  // Sunday-first numbering's split.
  const ordered = WEEKDAYS.filter((entry) => days.includes(entry.day));

  if (ordered.length >= 3) {
    const positions = ordered.map((entry) => WEEKDAYS.findIndex((w) => w.day === entry.day));
    const contiguous = positions.every((at, index) => index === 0 || at === positions[index - 1]! + 1);

    if (contiguous) return `${ordered[0]!.short}–${ordered[ordered.length - 1]!.short}`;
  }

  return ordered.map((entry) => entry.short).join(', ');
}

/** True when the runtime can actually resolve this zone. */
function isResolvable(timezone: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: timezone });
    return true;
  } catch {
    return false;
  }
}

/**
 * The timezone a campaign with none should open on: the workspace's own most
 * recent choice, else `Asia/Kolkata`.
 *
 * Read from the campaigns the workspace already has rather than the browser's
 * zone. `Intl.DateTimeFormat().resolvedOptions()` reports the operator's
 * laptop, which is frequently not the region being dialed — somebody in Dubai
 * configuring an India campaign would be handed Asia/Dubai and might not
 * notice.
 *
 * `null` means the list could not be read, which says nothing about what to
 * default to, so it takes the same fallback as an empty list.
 *
 * This is a form default, not a write: it is persisted when the operator saves,
 * like any other field they left alone, and it never overrides a timezone the
 * campaign already has — that decision belongs to the caller.
 */
export function seedTimezone(
  campaigns: Pick<Campaign, 'timezone' | 'updatedAt'>[] | null,
): string {
  const withZone = (campaigns ?? [])
    .filter((campaign) => campaign.timezone && isResolvable(campaign.timezone))
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));

  return withZone[0]?.timezone ?? FALLBACK_TIMEZONE;
}
