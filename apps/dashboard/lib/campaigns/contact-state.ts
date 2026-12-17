import type { CampaignContactStatus, ContactArmKind } from '@/lib/types';
import type { Tone } from '@/lib/campaigns/presentation';

/**
 * What is going to happen to this contact next.
 *
 * **Every row renders this, never the raw status.** A status is a database
 * column and answers "where is this row"; an operator is asking "what is the
 * campaign going to do about this person, and when". `PENDING` alone is the
 * answer to neither: it covers a contact nobody has dialled, a contact cooling
 * down between retries, a contact going back for the rest of a partly
 * collected goal, a contact whose call cut out mid-sentence, and a contact who
 * was promised a call at four o'clock, and those five want five different
 * things done about them.
 *
 * Pure, and given `now` rather than reading the clock, so the phrasing at a
 * boundary can be pinned by a test instead of being reproduced by waiting.
 */

/** The subset of a contact row this rule reads. Both queue and list rows
 *  carry it, so the same contact derives the same state on every surface. */
export interface ContactStateInput {
  status: CampaignContactStatus;
  /** Retries consumed, not dials made. */
  attempts: number;
  callbackAt: string | null;
  nextEligibleAt: string | null;
  /**
   * Follow-ups consumed after a partly collected goal — the third counter,
   * and the one that tells a follow-up from a retry. The goal re-arm moves
   * only this, so on `attempts` alone the two waits are the same row.
   *
   * Optional, and **absent reads as none**: a row from a backend that never
   * sent the field must stay an ordinary cooldown rather than be relabelled.
   */
  followUpCount?: number;
  /**
   * Why the clock is set, straight from the backend — the answer the two
   * timestamps below could only ever be a guess at.
   *
   * Read here for one case: `RESUME`. A resume is the engine picking a dropped
   * conversation back up, and until the backend stopped arming `callbackAt`
   * for it, every surface called it a callback the lead had asked for.
   * Optional, and absent leaves the derivation exactly as it was.
   */
  armKind?: ContactArmKind;
}

export type ContactStateKind =
  | 'callback-scheduled'
  | 'callback-overdue'
  | 'dialing'
  | 'resume-scheduled'
  | 'resume-due'
  | 'follow-up-scheduled'
  | 'follow-up-due'
  | 'cooling-down'
  | 'retry-due'
  | 'waiting'
  | 'completed'
  | 'failed'
  | 'skipped'
  | 'excluded';

export interface ContactState {
  kind: ContactStateKind;
  label: string;
  tone: Tone;
  /** The second line, when there is something true to put in it. */
  detail: string | null;
}

function instant(value: string | null): number | null {
  if (value === null) return null;

  const ms = new Date(value).getTime();

  return Number.isFinite(ms) ? ms : null;
}

/**
 * Whether this contact is holding a callback somebody actually asked for.
 *
 * `armKind` answers this outright, and where it is sent it is the answer — the
 * timestamps below were only ever an inference from it. The status is still
 * part of the question: `armKind` is meaningful while a contact is waiting,
 * and a settled row keeps whatever it last carried.
 *
 * The fallback, for a backend that sends no `armKind`, is **equality of the
 * two instants** rather than the presence of `callbackAt`. A contact who was
 * called back once keeps that timestamp forever, and the retry engine then
 * sets `nextEligibleAt` to an ordinary cooldown — so a bare `callbackAt`
 * relabels every subsequent retry as a promise nobody made, on exactly the
 * contacts an operator is most careful about.
 *
 * Compared by **value**: `2026-08-28T11:00:00.000Z` and
 * `2026-08-28T16:30:00+05:30` are one moment and two strings.
 */
function isArmed(contact: ContactStateInput): boolean {
  if (contact.status !== 'PENDING') return false;
  if (contact.armKind !== undefined) return contact.armKind === 'CALLBACK';

  const callback = instant(contact.callbackAt);
  const eligible = instant(contact.nextEligibleAt);

  return callback !== null && eligible !== null && callback === eligible;
}

export function deriveContactState(contact: ContactStateInput, now: Date): ContactState {
  switch (contact.status) {
    case 'EXCLUDED':
      // Somebody took this person off the list. Never the same word as
      // SKIPPED, which is something the campaign did on its own.
      return { kind: 'excluded', label: 'Removed', tone: 'neutral', detail: null };

    case 'SKIPPED':
      return {
        kind: 'skipped',
        label: 'Skipped',
        tone: 'neutral',
        detail: 'Campaign stopped before this contact was dialed',
      };

    case 'COMPLETED':
      // No detail: the outcome badge beside this says how the call landed, and
      // a second copy of that claim here would be free to disagree with it.
      return { kind: 'completed', label: 'Completed', tone: 'success', detail: null };

    case 'FAILED':
      return {
        kind: 'failed',
        label: 'Failed',
        tone: 'danger',
        detail:
          contact.attempts > 0
            ? `After ${contact.attempts} ${contact.attempts === 1 ? 'retry' : 'retries'}`
            : // A permanent outcome settles on the first call whatever the
              // budget allows. "After 0 retries" would read as a budget that
              // ran out, and send the operator to raise a limit that would
              // change nothing.
              'Will not retry',
      };

    case 'QUEUED':
    case 'CALLING':
      return { kind: 'dialing', label: 'On a call', tone: 'accent', detail: null };

    default:
      break;
  }

  /**
   * A resume is checked **before everything**, on `armKind` alone.
   *
   * It is the one state the timestamps cannot be trusted about. A contact
   * called back once keeps `callbackAt` for ever, so a resume armed after that
   * can land on the pair by coincidence and be announced as a promise the lead
   * made — and a resume is the opposite of a promise: the call cut out, and
   * Pineyard picked the moment to try again. The word for it must never be
   * "callback", so the authoritative field is read before the guess.
   *
   * The label says who chose, because that is the whole distinction. A reader
   * deciding whether to apologise for being late needs to know nobody was
   * given a time.
   */
  if (contact.armKind === 'RESUME') {
    const eligibleAt = instant(contact.nextEligibleAt);

    return eligibleAt !== null && eligibleAt > now.getTime()
      ? {
          kind: 'resume-scheduled',
          label: 'Resuming a dropped call',
          tone: 'accent',
          detail: withPrefix('Eligible', formatRelativeToNow(contact.nextEligibleAt!, now)),
        }
      : {
          kind: 'resume-due',
          label: 'Resume due',
          tone: 'accent',
          // The retry wording, for the retry reason: the sweep runs on an
          // interval, so this is eligibility and not a ringing telephone.
          detail: 'Eligible now',
        };
  }

  /**
   * Callbacks are checked **before** retries.
   *
   * The two share `nextEligibleAt`, so a contact who was retried and then
   * booked a callback satisfies both readings. The promise wins: somebody was
   * given a time, and "Retry scheduled" does not say that — it says the
   * campaign will get to them when it gets to them.
   */
  if (isArmed(contact)) {
    const due = instant(contact.callbackAt)!;

    return due > now.getTime()
      ? {
          kind: 'callback-scheduled',
          label: 'Callback scheduled',
          tone: 'accent',
          detail: withPrefix('Due', formatRelativeToNow(contact.callbackAt!, now)),
        }
      : {
          kind: 'callback-overdue',
          label: 'Callback overdue',
          tone: 'danger',
          detail: formatRelativeToNow(contact.callbackAt!, now, { past: 'late' }),
        };
  }

  const eligible = instant(contact.nextEligibleAt);

  /**
   * Follow-ups are checked **before** retries, on the backend's own gate.
   *
   * The goal re-arm writes `PENDING`, a new `nextEligibleAt` and one more
   * `followUpCount`, and deliberately touches neither `attempts` nor
   * `callbackAt` — so a contact pursuing the rest of its goal satisfies the
   * retry reading exactly, and every surface called it "Retry scheduled". An
   * operator who lowered `retryCount` to stop those redials changed nothing.
   *
   * `dialer.ts` labels the dial it eventually places the same way and in the
   * same order — callback claim, else `followUpCount > 0`, else the ladder —
   * including its one accepted blur: a retry *of* a follow-up reads as a
   * follow-up. Mirroring that is deliberate. The alternative is a second,
   * differently-wrong answer from the one the attempt row will carry.
   */
  if ((contact.followUpCount ?? 0) > 0) {
    return eligible !== null && eligible > now.getTime()
      ? {
          kind: 'follow-up-scheduled',
          label: 'Follow-up scheduled',
          tone: 'accent',
          detail: withPrefix('Eligible', formatRelativeToNow(contact.nextEligibleAt!, now)),
        }
      : {
          kind: 'follow-up-due',
          label: 'Follow-up due',
          tone: 'accent',
          // The retry wording, for the retry reason: the sweep runs on an
          // interval, so this is eligibility and not a ringing telephone.
          detail: 'Eligible now',
        };
  }

  if (contact.attempts > 0) {
    return eligible !== null && eligible > now.getTime()
      ? {
          kind: 'cooling-down',
          label: 'Retry scheduled',
          tone: 'warning',
          detail: withPrefix('Eligible', formatRelativeToNow(contact.nextEligibleAt!, now)),
        }
      : {
          kind: 'retry-due',
          label: 'Retry due',
          tone: 'warning',
          // Not "now-ish": the sweep runs on an interval, so this says the
          // contact is eligible rather than that a telephone is ringing.
          detail: 'Eligible now',
        };
  }

  return {
    kind: 'waiting',
    label: 'Waiting',
    tone: 'neutral',
    detail:
      eligible !== null && eligible > now.getTime()
        ? withPrefix('Eligible', formatRelativeToNow(contact.nextEligibleAt!, now))
        : null,
  };
}

/**
 * Whether no further call is coming for this contact.
 *
 * Read off the derived kind rather than the raw status, so a surface that
 * needs the split — a goal block deciding whether `achieved === null` means
 * "still in play" or "settled and never judged" — agrees with the row label
 * beside it about which contacts are finished with.
 */
export function isSettledContactState(state: ContactState): boolean {
  return (
    state.kind === 'completed' ||
    state.kind === 'failed' ||
    state.kind === 'skipped' ||
    state.kind === 'excluded'
  );
}

function withPrefix(prefix: string, phrase: string | null): string | null {
  return phrase === null ? null : `${prefix} ${phrase}`;
}

/**
 * How far away a moment is, coarsely, and **never as a negative number**.
 *
 * "in -14 minutes" is what a bare subtraction renders, and it is the one
 * phrasing that makes a reader distrust the whole column. A moment that has
 * passed gets a phrase that says so, in whichever direction the caller means:
 * a callback is *late*, a last attempt was *ago*, and by default a past
 * instant is simply "now" — the honest reading for an eligibility that the
 * sweep has not reached yet.
 *
 * Coarse on purpose. These instants are compared against a sweep that runs on
 * an interval, so "in 3 minutes and 12 seconds" is precision the campaign
 * cannot honour and an operator would hold us to.
 *
 * `null` for a timestamp that cannot be read, and callers must handle it: an
 * unreadable instant is not "now", and printing a phrase for one would put a
 * fabricated time on a row the platform told us nothing about.
 */
export function formatRelativeToNow(
  target: string | Date,
  now: Date,
  { past }: { past?: 'late' | 'ago' } = {},
): string | null {
  const at = target instanceof Date ? target.getTime() : new Date(target).getTime();
  if (!Number.isFinite(at)) return null;

  const delta = at - now.getTime();

  if (delta > 0) {
    const size = coarse(delta);

    return size === null ? 'in under a minute' : `in ${size.approx ? 'about ' : ''}${size.text}`;
  }

  if (past === undefined) return 'now';

  const size = coarse(-delta);
  if (size === null) return past === 'late' ? 'due now' : 'just now';

  return `${size.approx ? 'about ' : ''}${size.text} ${past}`;
}

/**
 * The magnitude, in the largest unit that does not overstate it.
 *
 * Rolls up rather than printing "60 minutes" or "24 hours": rounding to the
 * unit and then printing it produces exactly those, and they read as a
 * rounding bug rather than as an hour and a day.
 *
 * `approx` is false only for minutes, which are the one unit here fine enough
 * to be worth stating plainly.
 */
function coarse(ms: number): { text: string; approx: boolean } | null {
  const seconds = ms / 1000;
  if (seconds < 60) return null;

  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return { text: plural(minutes, 'minute'), approx: false };

  const hours = Math.round(seconds / 3600);
  if (hours < 24) return { text: plural(hours, 'hour'), approx: true };

  return { text: plural(Math.round(seconds / 86400), 'day'), approx: true };
}

function plural(count: number, unit: string): string {
  return `${count} ${unit}${count === 1 ? '' : 's'}`;
}
