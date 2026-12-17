import type { Tone } from './presentation';

/**
 * The retry policy's rules, as pure functions.
 *
 * The template is `lib/dialing-window.ts`: the claims a rule-heavy control
 * makes to the operator live in a file that can be tested without a DOM.
 * Inside the JSX they would only be reachable through a render, which is how a
 * validation rule quietly acquires a second, different copy.
 *
 * Two of these are load-bearing in a way their signatures do not show:
 *
 * - `commitRetryCountDraft` returns **null** for a box with no number in it,
 *   and the caller must keep the previous value. Committing 0 there resizes
 *   the custom ladder to nothing, so selecting "1" and typing "12" destroyed
 *   eleven hand-typed gaps between the two keystrokes.
 * - `resizeCustomDelays` never returns more rows than the count. A trailing
 *   row nobody can see is still submitted, and still governs an attempt.
 */

/** Also the ladder's maximum length: a gap past the last retry describes a
 *  wait that never happens. Mirrors the backend's own cap. */
export const MAX_RETRY_COUNT = 20;

/** One week, for the flat gap and for every ladder entry. */
export const MAX_DELAY_MINUTES = 10080;

/** Where a campaign's gap starts, and what a hidden control is restored to. */
export const DEFAULT_COOLDOWN_MINUTES = 30;

export interface RetryPolicy {
  /** Retries AFTER the first call. A contact is dialled at most this many
   *  times more, never this many times in total. */
  retryCount: number;
  /** The gap used for any retry the ladder has no row for. */
  cooldownMinutes: number;
  /** Per-retry gaps, 1-based by position. */
  retryDelaysMinutes: number[];
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(value, max));
}

/**
 * What a typed retry count commits to, or null for "commit nothing".
 *
 * Out of range clamps rather than refuses — an overshoot becomes the cap, where
 * a refusal would leave the box showing a number the campaign does not have.
 * A box with no number in it is the one case that commits nothing: it is a box
 * on its way to being retyped, not a request for zero retries.
 */
export function commitRetryCountDraft(raw: string): number | null {
  const parsed = Number.parseInt(raw, 10);
  if (Number.isNaN(parsed)) return null;

  return clamp(parsed, 0, MAX_RETRY_COUNT);
}

/**
 * The ladder resized to a new retry count: truncate the tail, pad from the
 * flat cooldown.
 *
 * Never longer than the count. A row past the last retry is invisible in the
 * editor and still part of what submit sends, so it would silently govern an
 * attempt the operator never configured.
 */
export function resizeCustomDelays(
  current: readonly number[],
  retryCount: number,
  cooldownMinutes: number,
): number[] {
  const target = clamp(Math.trunc(retryCount) || 0, 0, MAX_RETRY_COUNT);
  const next = current.slice(0, target);
  while (next.length < target) next.push(cooldownMinutes);

  return next;
}

/**
 * The same resize, over the longest ladder seen so far.
 *
 * Shrinking the count is frequently a step on the way to a different one, and a
 * plain resize forgets everything past the new length — so an operator who
 * typed twelve gaps, dropped to one and went back to twelve got twelve copies
 * of the flat cooldown. The live rows overlay the memory, so an edit made after
 * the shrink still wins.
 *
 * The returned `memory` is the merged ladder and **must be fed back in** on the
 * next resize; the caller keeps it in a ref, since it never drives a render.
 */
export function resizeCustomDelaysWithMemory(
  current: readonly number[],
  retryCount: number,
  cooldownMinutes: number,
  memory: readonly number[],
): { delays: number[]; memory: number[] } {
  const merged = memory.slice();
  current.forEach((minutes, index) => {
    merged[index] = minutes;
  });

  return {
    delays: resizeCustomDelays(merged, retryCount, cooldownMinutes),
    memory: merged,
  };
}

/**
 * A flat gap the backend will accept.
 *
 * The flat gap is submitted even when its control is off screen — it is the
 * fallback for every custom row, and the API checks it unconditionally — so a
 * value below the minimum left behind a hidden control would block the save
 * with nothing highlighted to fix. Every transition that hides the control
 * restores a usable value instead.
 */
export function usableCooldown(minutes: number): number {
  return minutes >= 1 ? minutes : DEFAULT_COOLDOWN_MINUTES;
}

export interface RetryIssue {
  /** `retryCount`, `cooldownMinutes`, `retryDelaysMinutes`, or
   *  `retryDelaysMinutes.{i}` for one row. */
  field: string;
  message: string;
}

function isWholeInRange(value: number, min: number, max: number): boolean {
  return Number.isInteger(value) && value >= min && value <= max;
}

/**
 * What the API would refuse, said next to the control instead of as a 400.
 *
 * The messages mirror the backend's bounds exactly. They are deliberately not
 * the backend's own sentences — those name field names and are written for a
 * developer reading a response body — but every bound is the same, so a policy
 * this accepts is one the API accepts.
 */
export function validateRetryPolicy(policy: RetryPolicy): RetryIssue[] {
  const issues: RetryIssue[] = [];

  if (!isWholeInRange(policy.retryCount, 0, MAX_RETRY_COUNT)) {
    issues.push({
      field: 'retryCount',
      message: 'Enter a whole number of retries between 0 and 20.',
    });
  }

  // Lower bound 1, unlike a ladder row's 0: a zero fallback is the dialer
  // re-calling a number the moment it hung up, for every retry it ever makes.
  if (!isWholeInRange(policy.cooldownMinutes, 1, MAX_DELAY_MINUTES)) {
    issues.push({
      field: 'cooldownMinutes',
      message: `The gap must be between 1 and ${MAX_DELAY_MINUTES.toLocaleString()} minutes (7 days).`,
    });
  }

  if (policy.retryDelaysMinutes.length > MAX_RETRY_COUNT) {
    issues.push({ field: 'retryDelaysMinutes', message: 'At most 20 custom gaps.' });
  }

  policy.retryDelaysMinutes.forEach((minutes, index) => {
    // 0 is legal here and means "dial again on the next pass".
    if (!isWholeInRange(minutes, 0, MAX_DELAY_MINUTES)) {
      issues.push({
        field: `retryDelaysMinutes.${index}`,
        message: `Enter a whole gap between 0 and ${MAX_DELAY_MINUTES.toLocaleString()} minutes (7 days).`,
      });
    }
  });

  return issues;
}

/**
 * The units a gap is DISPLAYED in. Not an input contract: every gap is entered
 * and stored in minutes, and these exist so a served or projected gap reads as
 * "2 h" rather than "120 min" where a sentence is being written about it.
 */
export type DurationUnit = 'minutes' | 'hours' | 'days';

const UNIT_MINUTES: Record<DurationUnit, number> = {
  minutes: 1,
  hours: 60,
  days: 1440,
};

/**
 * The gap as an amount and the largest unit that divides it evenly.
 *
 * Zero stays in minutes. It is a real, allowed custom gap — "dial again on the
 * next pass" — and "0 days" would read as a wait.
 */
export function decomposeMinutes(total: number): { amount: number; unit: DurationUnit } {
  if (total > 0 && total % UNIT_MINUTES.days === 0) {
    return { amount: total / UNIT_MINUTES.days, unit: 'days' };
  }
  if (total > 0 && total % UNIT_MINUTES.hours === 0) {
    return { amount: total / UNIT_MINUTES.hours, unit: 'hours' };
  }

  return { amount: total, unit: 'minutes' };
}

function plural(count: number, unit: string): string {
  return `${count} ${unit}${count === 1 ? '' : 's'}`;
}

/**
 * The gap as prose: largest component first, non-zero components only.
 *
 * Zero is `immediately`, which is already a complete adverb — the callers that
 * compose this into a sentence drop their connective rather than gluing one on,
 * so nothing ever reads "after immediately".
 */
export function formatMinutes(total: number): string {
  if (total <= 0) return 'immediately';

  const days = Math.floor(total / UNIT_MINUTES.days);
  const hours = Math.floor((total % UNIT_MINUTES.days) / UNIT_MINUTES.hours);
  const minutes = total % UNIT_MINUTES.hours;

  const parts: string[] = [];
  if (days) parts.push(plural(days, 'day'));
  if (hours) parts.push(plural(hours, 'hour'));
  if (minutes) parts.push(plural(minutes, 'minute'));

  return parts.join(' ');
}

const COMPACT_UNIT: Record<DurationUnit, string> = {
  minutes: 'min',
  hours: 'h',
  days: 'd',
};

/** The gap for a table cell — `30 min`, `2 h`, `7 d`. Zero is `0 min` here:
 *  in a column of gaps it is a number among numbers, not a sentence. */
export function formatMinutesCompact(total: number): string {
  const { amount, unit } = decomposeMinutes(total);

  return `${amount} ${COMPACT_UNIT[unit]}`;
}

/**
 * How loudly the cost sentence is drawn, judged **per contact**.
 *
 * Total volume is a budget question; per-contact volume is a "should we"
 * question. Fifty thousand calls across fifty thousand contacts is one call
 * each and unremarkable, while twenty-one calls to one person is the thing
 * worth stopping to look at.
 *
 * Mapped onto the surface's own `Tone` scale rather than a private one, so the
 * editor's prominence and every badge on the campaign pages are drawn from a
 * single vocabulary.
 */
export function retryCostTone(retryCount: number): Tone {
  const retries = Math.max(0, retryCount);

  if (retries <= 5) return 'faint';
  if (retries <= 12) return 'neutral';

  return 'warning';
}

/**
 * The number pinned to the locale that names the market this dials into.
 *
 * Pinned rather than inherited: the host locale differs between the server
 * render and the browser, which is a hydration mismatch, and it makes the
 * copy tests depend on the machine that runs them.
 */
const LOCALE = 'en-IN';

function count(value: number): string {
  return value.toLocaleString(LOCALE);
}

/**
 * The retries a contact can receive — which is simply the count, cleaned up.
 *
 * There used to be a second ceiling to reconcile against: the campaign goal
 * carried its own `maxTotalDials`, and past it a contact was unclaimable in
 * every lane, so the retry count was a request the dispatcher would not
 * honour. The goal has no budget of its own since 2026-09-06 — a contact's
 * total calls ARE `retryCount + 1` — so there is nothing left to take a
 * minimum against.
 *
 * Kept as a function rather than inlined: it is the one place that says what
 * "the retries a contact can actually receive" means, and callers read better
 * for asking it by name.
 */
export function effectiveRetries(retryCount: number): number {
  return Math.max(0, Math.trunc(retryCount) || 0);
}

/**
 * What this policy costs, **in calls**.
 *
 * Deliberately not in credits. A credit figure needs an average call length,
 * which does not exist before a campaign has run; quoting one from no data
 * would be inventing a number to make the sentence feel precise. The call
 * ceiling is derivable exactly, and it is the figure that changes behaviour.
 *
 * "Up to" is load-bearing and stays in the copy, and the sentence never quotes
 * a ceiling of zero — on a draft with no contacts yet the roster total is
 * simply not the thing to say.
 */
export function retryCostSentence(retryCount: number, totalContacts: number): string {
  const retries = effectiveRetries(retryCount);
  const contacts = Math.max(0, Math.trunc(totalContacts) || 0);

  if (retries === 0) {
    return contacts > 0
      ? `Each of the ${count(contacts)} contacts is called once. Nobody is called back.`
      : 'Each contact is called once. Nobody is called back.';
  }

  const perContact = retries + 1;
  // "Someone who answered is never called again" used to end this sentence,
  // and it stopped being true when follow-ups became always-on: an unfinished
  // conversation is picked back up out of this same budget. Naming both the
  // silence and the unfinished conversation is what makes the number below
  // mean what it says.
  const behaviour =
    `A contact who reaches voicemail, rings out, or hits a busy tone is dialled up to ` +
    `${count(retries)} more time${retries === 1 ? '' : 's'} — and so is one whose ` +
    'conversation the agent says was left unfinished.';

  const roster = ` Across ${count(contacts)} contacts that is up to ${count(
    contacts * perContact,
  )} calls.`;

  if (retryCostTone(retries) === 'faint') {
    return contacts > 0
      ? `${behaviour}${roster}`
      : `${behaviour} That is up to ${count(perContact)} calls per contact.`;
  }

  // The per-person figure leads, even when a roster total exists. "Up to
  // 21,000 calls" is a budget line an operator skims; "up to 21 calls to the
  // same person" is the fact that should stop them, and burying it behind a
  // five-figure total is how it gets missed.
  const person = `${behaviour} That is up to ${count(perContact)} calls to the same person.`;

  return contacts > 0 ? `${person}${roster}` : person;
}

/**
 * Whether any retry in the ladder waits a different length from the rest.
 *
 * Only the rows *within the count* are asked. A stored ladder longer than the
 * current count describes retries that never happen — reading them would call
 * a flat policy custom on the strength of gaps nobody can see and nothing will
 * use.
 */
export function hasCustomCadence(policy: RetryPolicy): boolean {
  return policy.retryDelaysMinutes
    .slice(0, Math.max(0, policy.retryCount))
    .some((minutes) => minutes !== policy.cooldownMinutes);
}

/** The gap a given 1-based retry actually waits: its own row, or the fallback
 *  for every retry the ladder has no row for. */
export function retryGapAt(policy: RetryPolicy, retry: number): number {
  const row = policy.retryDelaysMinutes[retry - 1];

  return row === undefined ? policy.cooldownMinutes : row;
}

/**
 * The policy in one sentence, counting **calls** rather than retries.
 *
 * `retryCount` is retries after the first call, and every reader who has not
 * read that comment reads "3 retries" as three calls. The ceiling is the
 * figure an operator judges by, so it leads.
 */
export function retryPolicyHeadline(policy: RetryPolicy): string {
  const retries = Math.max(0, Math.trunc(policy.retryCount) || 0);

  if (retries === 0) {
    return 'Retries are off. An unanswered call settles after its first attempt.';
  }

  const cadence = hasCustomCadence(policy)
    ? 'custom cadence'
    : `${formatMinutes(policy.cooldownMinutes)} apart`;

  return (
    `Up to ${retries + 1} calls per contact ` +
    `(${retries} ${retries === 1 ? 'retry' : 'retries'}, ${cadence}).`
  );
}

/** One row per retry that will actually be attempted, 1-based, each with the
 *  gap it waits. */
export function retryLadder(policy: RetryPolicy): { label: string; gap: string }[] {
  const retries = Math.max(0, Math.trunc(policy.retryCount) || 0);

  return Array.from({ length: Math.min(retries, MAX_RETRY_COUNT) }, (_, index) => ({
    label: `Retry ${index + 1}`,
    gap: formatMinutes(retryGapAt(policy, index + 1)),
  }));
}

/**
 * The policy for a table cell.
 *
 * `Off` rather than `0 retries`: a column of numbers where one of them means
 * "this feature is not in use" is a column that has to be read twice.
 */
export function retryPolicySummary(policy: RetryPolicy): string {
  const retries = Math.max(0, Math.trunc(policy.retryCount) || 0);
  if (retries === 0) return 'Off';

  const cadence = hasCustomCadence(policy)
    ? 'custom cadence'
    : formatMinutesCompact(policy.cooldownMinutes);

  return `${retries} ${retries === 1 ? 'retry' : 'retries'} · ${cadence}`;
}
