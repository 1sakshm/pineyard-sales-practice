import type { Campaign } from '@/lib/types';

/**
 * The follow-up policy: two lane budgets, two clocks, and a daily cap.
 *
 * There were five controls here until 2026-09-06 — a switch, a total-dials
 * ceiling, a follow-up budget, a follow-up delay and a resume gap — and all
 * five were removed when the engine stopped reading their columns.
 *
 * TWO of them came back on 2026-09-09, because one budget turned out to be one
 * too few. A contact who has ANSWERED and a number nobody has ever reached are
 * not the same person: the second is chased on a minutes ladder until the
 * retries run out, and the first should be gone back to a handful of times, a
 * day or so apart. So `maxGoalFollowUps` and `followUpDelayHours` are the
 * follow-up lane's own budget and clock, `retryCount` and the cooldown ladder
 * are the retry lane's, and the first answer moves a contact between them for
 * good — forfeiting whatever retries were left.
 *
 * `maxDialsPerDay` is new beside them: however many calls those budgets allow,
 * no contact takes more than this many in one day of the campaign's timezone.
 *
 * Still retired, and still read by nothing here: `goalEnabled`,
 * `maxTotalDials` and `immediateCallbackMinutes`. The `Campaign` type keeps
 * them because the API still returns them, as effective values rather than as
 * the columns hold them.
 */

/**
 * The API's own bounds, mirrored here so the two forms and the card between
 * them cannot disagree about what a box accepts.
 *
 * Mirrored rather than derived: the server is the authority and refuses out of
 * range with a message naming the bound, so these exist to stop the operator
 * reaching that refusal — never to stand in for it. Kept in one module for the
 * reason `lib/dialing-window.ts` exists: a bound copied into a form is a bound
 * that drifts from the one beside it.
 */
export const MIN_FOLLOW_UPS = 0;
/** Deliberately narrower than the dial ceiling: this budget is spent by
 *  somebody who already answered. Fifteen rather than the five this shipped
 *  at, raised on request for campaigns that were already carrying up to
 *  fourteen follow-ups under the one-budget rule. */
export const MAX_FOLLOW_UPS = 15;
export const MIN_FOLLOW_UP_HOURS = 1;
/** One week. */
export const MAX_FOLLOW_UP_HOURS = 168;
export const MIN_DIALS_PER_DAY = 1;
export const MAX_DIALS_PER_DAY = 10;
/**
 * What a saved campaign's box shows when the backend did not send the value:
 * the API's own column defaults, which is what the stored row almost
 * certainly holds. (A NEW campaign defaults to 0 follow-ups on the create
 * page — that is a choice about opting nobody in, not a guess about a row.)
 */
export const DEFAULT_FOLLOW_UPS = 2;
export const DEFAULT_FOLLOW_UP_HOURS = 24;
export const DEFAULT_DIALS_PER_DAY = 2;

/** The two lane budgets a contact's absolute ceiling is read from. */
export interface DialBudgetInput {
  retryCount: number;
  /** Optional for the deploy-skew reason on `Campaign`; absent reads as 0. */
  maxGoalFollowUps?: number;
}

/**
 * How many calls one contact can receive, of every kind.
 *
 * `retryCount + maxGoalFollowUps + 1` — the first call, the retries, and the
 * follow-ups. No contact actually reaches it: the two budgets are spent by two
 * different contacts, since the first answer forfeits the retries. It is the
 * ceiling over both lanes rather than a budget of its own, and it is what the
 * API reports as `maxTotalDials`.
 *
 * It is deliberately NOT the stored `maxTotalDials`, which is an inert column
 * the engine does not read either. Floored at one: a contact is always called
 * at least once, and neither budget can be negative through the API.
 */
export function dialBudget(campaign: DialBudgetInput): number {
  return Math.max(
    1,
    Math.trunc(campaign.retryCount) + 1 + Math.max(0, Math.trunc(campaign.maxGoalFollowUps ?? 0)),
  );
}

const LOCALE = 'en-IN';

function count(value: number): string {
  return value.toLocaleString(LOCALE);
}

/**
 * The policy in three sentences, computed live off the boxes that decide it.
 *
 * One sentence per lane and one for the cap, in the order an operator meets
 * them: what happens to somebody who never picks up, what happens once they
 * do, and the ceiling over both. Live off the boxes rather than off a saved
 * campaign, so the create page and the settings tab can both draw it beside
 * the controls.
 *
 * **Nothing here mentions the three-minute resume any more.** That was the
 * sentence's second clause, describing a lane behind `IMMEDIATE_RESUME_ENABLED`
 * — off since 2026-09-08 — so it promised the operator a behaviour their
 * campaigns did not have.
 *
 * Counts CALLS, never follow-ups on their own: a bare "2" reads as two calls
 * to everybody who has not read the schema.
 */
export function followUpPolicyLine(
  retryCount: number,
  /**
   * Each of the three lane numbers may be `null`: a saved campaign read from a
   * backend that did not send it. The clause it decides is then LEFT OUT
   * rather than written from a default, because the sentence is a promise
   * about what the engine does and a promise built from a guessed number is
   * the one thing this line must never be.
   */
  maxGoalFollowUps: number | null,
  followUpDelayHours: number | null,
  maxDialsPerDay: number | null,
): string {
  const retries = Math.max(0, Math.trunc(retryCount));
  const followUps = maxGoalFollowUps === null ? null : Math.max(0, Math.trunc(maxGoalFollowUps));
  const hours = followUpDelayHours === null ? null : Math.max(1, Math.trunc(followUpDelayHours));
  const perDay = maxDialsPerDay === null ? null : Math.max(1, Math.trunc(maxDialsPerDay));

  const unreached =
    retries === 0
      ? 'A contact who never answers is called once in total.'
      : `A contact who never answers is called up to ${count(retries + 1)} times in total: ` +
        `the first call plus ${count(retries)} more.`;

  // Zero is a real setting and has to be said. Silence would read as "some
  // unstated number of follow-ups", which is the state this replaced.
  // "and the conversation was not finished": only an unfinished conversation
  // is followed up (a finished one, or a "stop", settles), and a sentence
  // that left that out would read as every answered call being rung again.
  const reached =
    followUps === null
      ? null
      : followUps === 0
        ? 'Once somebody answers, an unfinished conversation is not picked back up.'
        : `Once somebody answers and the conversation was not finished, they may get up to ` +
          `${count(followUps)} more ${followUps === 1 ? 'call' : 'calls'}` +
          `${hours === null ? '' : `, ${hoursPhrase(hours)} apart`}.`;

  const cap =
    perDay === null
      ? null
      : `No contact is called more than ${perDay === 1 ? 'once' : `${count(perDay)} times`} a day, ` +
        'callbacks they asked for aside.';

  return [unreached, reached, cap].filter((clause) => clause !== null).join(' ');
}

/** "1 hour", "6 hours": the wait's floor is one hour, so the singular is a
 *  reachable, saved state and not a corner. */
export function hoursPhrase(hours: number): string {
  return hours === 1 ? '1 hour' : `${count(hours)} hours`;
}

/**
 * The same policy for a SAVED campaign, on the read-only surfaces.
 *
 * The three retired columns the API still sends are deliberately not read:
 * `goalEnabled`, `maxTotalDials` and `immediateCallbackMinutes` change nothing
 * about what a campaign actually does.
 */
export function goalPolicyLine(campaign: Campaign): string {
  return followUpPolicyLine(
    campaign.retryCount,
    campaign.maxGoalFollowUps ?? null,
    campaign.followUpDelayHours ?? null,
    campaign.maxDialsPerDay ?? null,
  );
}
