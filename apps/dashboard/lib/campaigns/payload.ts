/**
 * What a campaign settings save puts on the wire.
 *
 * Two builders, never one with a flag. The API accepts the whole configuration
 * while a campaign is a draft and **exactly ten fields** once it has left one
 * — a body carrying any other changed key is refused with
 * `CAMPAIGN_CONFIG_LOCKED`, naming fields the operator never touched. A single
 * builder with a `midCampaign` flag would put that refusal one forgotten
 * branch away, and the failure it produces is a 400 on a save that looked
 * ordinary.
 *
 * Pure functions rather than object literals inside the form: inside the JSX
 * these rules would only be reachable through a render, which is how a payload
 * rule acquires a second, different copy — the failure `lib/dialing-window.ts`
 * exists to avoid. Their key sets are pinned by `test/campaign-payload.test.ts`,
 * and that pinning is load-bearing rather than tidy: both builders name every
 * key they send, so a field added to the goal editor and spread into the
 * argument here is dropped in silence. `immediateCallbackMinutes` shipped that
 * way — a spread into an object literal is exempt from excess-property
 * checking, so `tsc` saw nothing, and the knob was settable at creation and
 * uneditable for ever after.
 */

import { dialsCalls } from './inbound';
import type { CampaignType } from '@/lib/types';

/** The draft form's fields, as the form holds them: text boxes hold strings. */
export interface DraftSettingsDraft {
  name: string;
  /**
   * What the campaign does with calls. DRAFT-only — it decides what the
   * campaign IS — so it is on this builder and deliberately absent from
   * `MidCampaignDraft`, where sending it would trip `CAMPAIGN_CONFIG_LOCKED`.
   */
  type: CampaignType;
  description: string;
  /** Empty means "no agent", which is a real choice and clears the field. */
  agentId: string;
  /** The rotation, in dial order. */
  phoneNumberIds: string[];
  fromTime: string;
  toTime: string;
  timezone: string;
  /** Weekdays this campaign dials on. Every day is the full seven; the API
   *  reads `[]` the same way, so either spelling is safe to send. */
  dialDays: number[];
  defaultCountry: string;
  concurrencyLimit: number;
  retryConcurrency: number;
  retrySharePercent: number;
  retryCount: number;
  cooldownMinutes: number;
  /** Already resized to the count. A flat cadence is `[]`, never omitted. */
  retryDelaysMinutes: number[];
  /**
   * The mapping, already reduced from the editor's rows. `null` CLEARS it and
   * returns the campaign to the agent's own declared variables; `{}` would be
   * a mapping that maps nothing, which the dispatcher reads as "send no
   * variables at all".
   */
  variableMap: Record<string, string> | null;
  /**
   * The follow-up lane's own budget and clock, and the daily cap.
   *
   * Sent explicitly on every save for the reason the ladder is: omitted, a
   * stored budget stays in force and paces follow-ups nobody on the form can
   * see. New campaigns default `maxGoalFollowUps` to 0 from the form, so
   * nothing opts a customer into follow-ups by accident — the API's own
   * default is 2, which is what existing campaigns already hold.
   */
  maxGoalFollowUps: number;
  followUpDelayHours: number;
  maxDialsPerDay: number;
}

/**
 * The fields the API still accepts once a campaign has left DRAFT: the retry
 * settings, the pacing knobs, the rotation, and the follow-up lane's three.
 *
 * `callbackEnabled` was here and is not any more. The switch that set it has
 * been taken off every form — callbacks are always on, and whether one is
 * booked is decided by the extraction — so sending it would be posting a
 * constant the operator has no way to change.
 *
 * The switch is here because a boolean has no history to rewrite. The prose it
 * replaced was DRAFT-only for a reason that did not survive it — every verdict
 * already recorded had been judged against the words standing at the time, so
 * editing them changed what that history claimed. What is left is ordinary
 * dispatcher policy, which the next claim re-reads.
 */
export interface MidCampaignDraft {
  retryCount: number;
  cooldownMinutes: number;
  retryDelaysMinutes: number[];
  /**
   * The two pacing knobs and the rotation, which a campaign mid-dial now
   * accepts: the dispatcher re-reads all three on its next pass, so each
   * describes the calls that have NOT been placed. The agent is the one that
   * stays locked — it is checked once at start and never looked at again.
   */
  concurrencyLimit: number;
  retryConcurrency: number;
  /**
   * The retries' share, beside the two knobs it divides. The API accepts it
   * in every status — `changedBy` never names it, so it cannot trip the lock —
   * and it re-paces only the next claim. It rode on a card of its own below
   * this form once; a pacing setting under a different Save from the other
   * two was the wrong shape for an operator re-pacing a live campaign.
   */
  retrySharePercent: number;
  /**
   * The follow-up lane's three, mid-campaign editable since 2026-09-09 for the
   * reason everything else on this list is: the dispatcher re-reads all three
   * on its next pass, so each describes the calls that have NOT been placed.
   * Lowering `maxGoalFollowUps` also sweeps contacts already waiting on a
   * follow-up it no longer covers — server-side and immediate, which is why
   * the form says so before the click.
   */
  maxGoalFollowUps: number;
  followUpDelayHours: number;
  maxDialsPerDay: number;
  phoneNumberIds: string[];
}

/** Empty is "unset", not the empty string — which is not a value the API
 *  accepts, and would not mean this if it were. */
function orNull(value: string): string | null {
  return value.trim() ? value.trim() : null;
}

/**
 * Everything the draft settings form edits.
 *
 * Two rules here are claims rather than plumbing:
 *
 * - **`description` is sent as `null`, never `""`.** An empty note is not a
 *   note, and the two would render identically while comparing unequal.
 * - **An emptied variable map is sent as `null`, never `{}`.** See
 *   `variableMapPayload`: `null` clears the mapping and returns the campaign to
 *   the agent's declared variables, while `{}` is a mapping that maps nothing.
 * - **An empty rotation is omitted.** `[]` and "the numbers could not be
 *   loaded" are the same value on this form, and the API reads `[]` as "dial
 *   from nothing" — so a request nobody meant to make would erase a working
 *   campaign's caller ids. The form refuses to submit an empty rotation
 *   deliberately, which makes omission the only path that reaches here.
 */
export function buildUpdateCampaignPayload(form: DraftSettingsDraft): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    name: form.name.trim(),
    // DRAFT-only, and only this builder carries it — the mid-campaign body must
    // not, or the API refuses the whole save with CAMPAIGN_CONFIG_LOCKED.
    type: form.type,
    description: orNull(form.description),
    // Accepted on a draft — `assertEditable` lets every field through while
    // nothing has been dialed, and the agent lock is a RUNNING rule.
    agentId: orNull(form.agentId),
    // Copied for the ladder's reason below: the editor holds the live object,
    // and a payload still pointing at it describes whatever was typed after
    // the send.
    //
    // NOT a dialing setting, and so outside the branch below: the variable map
    // is how a known caller's fields reach the bot on an inbound ANSWER —
    // `buildInboundVariables` reads it — so an inbound campaign needs it as
    // much as an outbound one.
    variableMap: form.variableMap === null ? null : { ...form.variableMap },
  };

  /**
   * A campaign that never dials sends nothing about dialing.
   *
   * The branch is here rather than at the call site because this builder is
   * the one canonical statement of what the form means, and `useIsDirty`
   * compares its serialized output. A form that hid a panel while this went on
   * sending the field would leave a key that is always present and never
   * changes — harmless today, and precisely what a later change to a default
   * turns into a Save armed on load with nothing to save.
   *
   * `form.type`, not the saved campaign's: the picker is on this very form.
   *
   * And not merely cosmetic on the wire either. Stored, these columns describe
   * a window, a ladder and a pace that govern nothing, and the next reader of
   * that row — a person, a query, a support conversation — would believe them.
   */
  if (dialsCalls(form.type)) {
    payload.fromTime = orNull(form.fromTime);
    payload.toTime = orNull(form.toTime);
    payload.timezone = orNull(form.timezone);
    // Always the explicit list, even when it is the whole week — and the API
    // stores `[]` for a campaign created without one. Both spell the same
    // state, "no restriction", and both are legal on the wire; the form has
    // seven boxes and sends what they say. Copied, for the ladder's reason:
    // the control holds the live array, and a payload still pointing at it
    // describes whatever was ticked after the send.
    payload.dialDays = [...form.dialDays];
    payload.defaultCountry = orNull(form.defaultCountry);
    payload.concurrencyLimit = form.concurrencyLimit;
    payload.retryConcurrency = form.retryConcurrency;
    payload.retrySharePercent = form.retrySharePercent;
    payload.retryCount = form.retryCount;
    payload.cooldownMinutes = form.cooldownMinutes;
    // Sent even when flat: omitted, a stored ladder stays in force and governs
    // retries nobody on the form can see.
    payload.retryDelaysMinutes = [...form.retryDelaysMinutes];
    // Sent even at their defaults, for the ladder's reason: omitted, a stored
    // budget stays in force and paces follow-ups nobody on the form can see.
    payload.maxGoalFollowUps = form.maxGoalFollowUps;
    payload.followUpDelayHours = form.followUpDelayHours;
    payload.maxDialsPerDay = form.maxDialsPerDay;
  }

  if (form.phoneNumberIds.length > 0) payload.phoneNumberIds = [...form.phoneNumberIds];

  return payload;
}

/**
 * The only body a RUNNING, PAUSED or CREDIT_EXHAUSTED campaign accepts.
 *
 * Ten keys — the retry settings, the two pacing knobs, the retries' share, the
 * follow-up lane's three, and the rotation. The gate refuses fields that
 * **change**, so posting an unchanged name back is
 * harmless in principle — but "in principle" is a rule about the *current*
 * form, and a field that starts differing later turns every save on this shape
 * into a 400. So the list is what the API's own mid-campaign field set says it
 * is, and nothing else rides along.
 *
 * `retryConcurrency` is here because `concurrencyLimit` is. The reservation
 * lives INSIDE the limit and the API refuses lowering the limit below a
 * reservation the body leaves alone, so a form that could raise the ceiling
 * and not the reservation would be a form that cannot lower the ceiling again.
 *
 * **An empty rotation is omitted**, exactly as the draft builder omits it:
 * `[]` and "the numbers could not be loaded" are the same value on a form, and
 * on a live campaign the API answers `[]` with `CAMPAIGN_NEEDS_PHONE_NUMBER`.
 * A failed number load must not turn an unrelated retry edit into a refusal.
 */
export function buildMidCampaignUpdatePayload(form: MidCampaignDraft): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    retryCount: form.retryCount,
    cooldownMinutes: form.cooldownMinutes,
    // Copied, not referenced: the editor holds the live array, and a payload
    // that keeps pointing at it describes whatever was typed after the send.
    retryDelaysMinutes: [...form.retryDelaysMinutes],
    concurrencyLimit: form.concurrencyLimit,
    retryConcurrency: form.retryConcurrency,
    retrySharePercent: form.retrySharePercent,
    maxGoalFollowUps: form.maxGoalFollowUps,
    followUpDelayHours: form.followUpDelayHours,
    maxDialsPerDay: form.maxDialsPerDay,
  };

  // Copied for the ladder's reason: the picker holds the live array.
  if (form.phoneNumberIds.length > 0) payload.phoneNumberIds = [...form.phoneNumberIds];

  return payload;
}

/**
 * What lowering the retry budget does to contacts already past the new ceiling.
 *
 * The sweep is **server-side and immediate**, so this is a consequence of
 * pressing Save rather than of anything the dialer does later — which is why
 * it is said before the click and not in a result banner afterwards.
 *
 * The callback sentence is not a footnote. Read without it, an operator
 * lowering a budget believes they are cancelling the promises somebody made on
 * the phone, and they will not lower a budget that should be lowered.
 */
/**
 * The same sentence for the FOLLOW-UP budget, and it needs its own words.
 *
 * `retryLoweringWarning` counts attempts and the sweep it describes keys on
 * `attempts`; this one counts follow-ups and its sweep keys on
 * `followUpCount`. One function taking a noun would produce "waiting on an
 * attempt above 1" for a contact that has spent no attempts at all — the two
 * budgets are spent by two different contacts, and a sentence that blurred
 * them would name the wrong population on the one screen where an operator is
 * deciding whether to cancel it.
 */
export function followUpLoweringWarning(saved: number, drafted: number): string | null {
  if (!Number.isFinite(saved) || !Number.isFinite(drafted) || drafted >= saved) return null;

  return (
    `Saving this will also cancel any contacts already waiting on follow-up #${drafted + 1} or ` +
    'later. They are marked skipped and will not be called again. Contacts waiting on a callback ' +
    'someone asked for are kept.'
  );
}

export function retryLoweringWarning(saved: number, drafted: number): string | null {
  if (!Number.isFinite(saved) || !Number.isFinite(drafted) || drafted >= saved) return null;

  return (
    `Saving this will also cancel any contacts already waiting on an attempt above ${drafted}. ` +
    'They are marked skipped and will not be called again. Contacts waiting on a callback ' +
    'someone asked for are kept.'
  );
}
