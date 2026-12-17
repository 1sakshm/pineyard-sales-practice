import { duration } from '@/components/calls/format';

/**
 * The words this surface uses for a campaign's two vocabularies, in one file.
 *
 * **They are two vocabularies and they never merge.** A *contact status* is a
 * position in the queue — where this person is in the campaign's own process.
 * A *disposition* is what the last dial reported — what the telephone network
 * said happened. `COMPLETED` and `completed` are not the same claim: a contact
 * whose status is COMPLETED may have reached voicemail, and a table that shows
 * only the status reports every voicemail as a success. They are rendered by
 * two different badges for that reason, never the same one.
 *
 * Pure functions, no JSX: inside a component these rules would only be
 * reachable through a render, which is how a rule acquires a second, different
 * copy — the failure `lib/dialing-window.ts` exists to avoid.
 */

/**
 * How strongly a value is drawn. Never the only channel: every badge in this
 * app carries its label, so a reader who cannot separate the hues still reads
 * the word.
 */
export type Tone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger' | 'faint';

export interface Meta {
  label: string;
  tone: Tone;
}

/**
 * A wire value nobody wrote copy for, as a sentence.
 *
 * Both enums grow without this dashboard deploying, so an unrecognised value
 * is expected rather than exceptional. It renders itself, in neutral styling —
 * hiding it would misreport a real contact, and forcing it into a known bucket
 * would misreport it more confidently.
 */
export function humaniseEnum(value: string): string {
  return value
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
    .replace(/^./, (c) => c.toUpperCase());
}

/**
 * Where a contact stands in the queue.
 *
 * `SKIPPED` and `EXCLUDED` are deliberately different words. Skipped is
 * something the *campaign* did — it was stopped, or its retry budget was
 * lowered past what this contact had used — and removed is something a
 * *person* did. An operator told they removed somebody they never touched goes
 * looking for a colleague who did not do it.
 */
export const CONTACT_STATUS_META: Record<string, Meta> = {
  PENDING: { label: 'Waiting', tone: 'neutral' },
  QUEUED: { label: 'Dialing', tone: 'accent' },
  // A legacy row's live state. Kept apart from QUEUED rather than folded in:
  // the two are different moments and the enum still carries both.
  CALLING: { label: 'On a call', tone: 'accent' },
  COMPLETED: { label: 'Completed', tone: 'success' },
  FAILED: { label: 'Failed', tone: 'danger' },
  SKIPPED: { label: 'Skipped', tone: 'faint' },
  EXCLUDED: { label: 'Removed', tone: 'faint' },
};

export function contactStatusMeta(status: string): Meta {
  return CONTACT_STATUS_META[status] ?? { label: humaniseEnum(status), tone: 'neutral' };
}

/**
 * Where the campaign stands.
 *
 * `CREDIT_EXHAUSTED` says "Out of credits" rather than "Paused" because
 * nobody chose it and the remedy is on another page. Rendered as a pause, the
 * one action that would restart the campaign — topping up — is the one the
 * reader is never prompted toward.
 */
export const CAMPAIGN_STATUS_META: Record<string, Meta> = {
  DRAFT: { label: 'Draft', tone: 'neutral' },
  SCHEDULED: { label: 'Scheduled', tone: 'neutral' },
  RUNNING: { label: 'Running', tone: 'accent' },
  PAUSED: { label: 'Paused', tone: 'warning' },
  COMPLETED: { label: 'Completed', tone: 'success' },
  STOPPED: { label: 'Stopped', tone: 'faint' },
  CREDIT_EXHAUSTED: { label: 'Out of credits', tone: 'danger' },
};

export function campaignStatusMeta(status: string): Meta {
  return CAMPAIGN_STATUS_META[status] ?? { label: humaniseEnum(status), tone: 'neutral' };
}

/**
 * The nine outcomes the platform documents, in the order stats report them.
 *
 * A display contract, not a constraint: the column holds whatever the carrier
 * said, and a tenth value is counted as settled-unknown rather than dropped.
 */
export const CANONICAL_DISPOSITIONS = [
  'completed',
  'transferred',
  'voicemail',
  'user_hangup_no_speech',
  'no_answer',
  'busy',
  'canceled',
  'blocked',
  'failed',
] as const;

const DISPOSITION_LABEL: Record<string, string> = {
  // Not "Completed". The status beside it already says completed, and the
  // question this column answers is whether anybody was actually spoken to.
  completed: 'Conversation',
  transferred: 'Transferred',
  voicemail: 'Voicemail',
  user_hangup_no_speech: 'Hung up before speaking',
  no_answer: 'No answer',
  busy: 'Busy',
  canceled: 'Canceled',
  blocked: 'Blocked',
  failed: 'Call failed',
};

export function dispositionLabel(disposition: string): string {
  return DISPOSITION_LABEL[disposition] ?? humaniseEnum(disposition);
}

/**
 * What a reader does about it, which is the only grouping worth drawing.
 *
 * - `reached` — somebody was spoken to.
 * - `no-conversation` — the call happened and nobody was spoken to. Worth
 *   another dial, which is exactly the set the retry engine re-arms.
 * - `blocked` — the call will not be placed again, whatever the budget says.
 */
export type DispositionTier = 'reached' | 'no-conversation' | 'blocked';

export const DISPOSITION_TIERS: Record<DispositionTier, readonly string[]> = {
  reached: ['completed', 'transferred'],
  'no-conversation': ['voicemail', 'user_hangup_no_speech', 'no_answer', 'busy'],
  blocked: ['canceled', 'blocked', 'failed'],
};

export const TIER_LABEL: Record<DispositionTier, string> = {
  reached: 'Reached a person',
  'no-conversation': 'No conversation',
  blocked: 'Blocked or failed',
};

const TIER_TONE: Record<DispositionTier, Tone> = {
  reached: 'success',
  'no-conversation': 'warning',
  blocked: 'danger',
};

/**
 * `null` for an outcome outside the nine, and callers must handle it.
 *
 * Guessing a tier would move a real count into a bucket it does not belong in,
 * and every rate computed off that tier would then be wrong in a way nothing
 * on the page could reveal.
 */
export function dispositionTier(disposition: string): DispositionTier | null {
  for (const [tier, members] of Object.entries(DISPOSITION_TIERS)) {
    if (members.includes(disposition)) return tier as DispositionTier;
  }

  return null;
}

export function dispositionTone(disposition: string): Tone {
  const tier = dispositionTier(disposition);

  return tier === null ? 'neutral' : TIER_TONE[tier];
}

/**
 * What a contact with no disposition gets: a sentence, not an empty badge.
 *
 * An empty badge is a rendering fault to look at, and "no outcome" is a real
 * and common state — every contact is in it until its first call resolves.
 */
export const NO_OUTCOME_SENTENCE = 'No call outcome yet';

/**
 * Who picked up, as the platform reports it.
 *
 * Four values and an absence, and none of them may be rendered as a negative.
 * `null` is "we were told nothing", which is not the same as "nobody
 * answered" — the second is a fact about the call and the first is a fact
 * about our records.
 */
const ANSWERED_BY_LABEL: Record<string, string> = {
  human: 'A person',
  machine: 'A machine',
  not_answered: 'Nobody answered',
  unknown: 'Could not tell',
};

const ANSWERED_BY_PHRASE: Record<string, string> = {
  human: 'Answered by a person',
  machine: 'Answered by a machine',
  not_answered: 'Nobody answered',
  unknown: 'We could not tell who answered',
};

export function answeredByLabel(answeredBy: string | null): string {
  if (!answeredBy) return 'Not reported';

  return ANSWERED_BY_LABEL[answeredBy] ?? humaniseEnum(answeredBy);
}

export function answeredByPhrase(answeredBy: string | null): string {
  if (!answeredBy) return 'Answerer not reported';

  const known = ANSWERED_BY_PHRASE[answeredBy];
  if (known) return known;

  return `Answered by ${humaniseEnum(answeredBy).toLowerCase()}`;
}

/**
 * How long the call ran, or the fact that nobody measured it.
 *
 * Zero is a real measurement — a call that connected and ended immediately —
 * and renders as a duration. `null` is an absence and says so in words. The
 * numerals come from `components/calls/format.ts`, the formatter the calls
 * table and the attempts feed already share: two formatters for one value is
 * how `0:45` on one page becomes `45s` on another and a reader starts
 * wondering whether they are looking at the same call.
 */
export function durationLabel(seconds: number | null): string {
  return duration(seconds) ?? 'Not recorded';
}

/**
 * An instant, in the reader's own locale.
 *
 * One formatter for every absolute time this surface prints, so the queue's
 * "Promised for" and the schedule sticker cannot spell the same moment two
 * ways — the rule `components/calls/format.ts` already holds for durations.
 *
 * `null` for an absent or unreadable timestamp, and callers must handle it: a
 * queue row with no eligibility instant renders a dash, and `Invalid Date` in
 * a column of times reads as a rendering fault.
 */
export function formatInstant(at: string | null): string | null {
  if (!at) return null;

  const when = new Date(at);
  if (Number.isNaN(when.getTime())) return null;

  return when.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

/**
 * What this status means for the contacts on the list, in one line.
 *
 * The pill says where the campaign is; this says what is happening to the
 * people on it, which is the question an operator actually arrives with. Six
 * sentences and no shared clauses, because the remedy differs in each: a
 * paused campaign needs somebody to resume it, an out-of-credits one needs a
 * top-up first, and a stopped one needs a new campaign entirely.
 *
 * `null` for a status this build has never heard of — saying nothing is the
 * only honest reading of a status we cannot describe.
 */
export function campaignStatusDetail(status: string): string | null {
  switch (status) {
    case 'DRAFT':
    case 'SCHEDULED':
      return 'Nothing has been dialed yet. Starting this campaign begins working through its contacts.';
    case 'RUNNING':
      return 'The dialer is working through this campaign’s contacts now, within its calling hours.';
    case 'PAUSED':
      return 'Dialing is on hold. Nobody is called until this campaign is resumed; the queue is kept.';
    case 'CREDIT_EXHAUSTED':
      return 'Dialing stopped because the workspace owner’s balance ran out. Top up, then resume it.';
    case 'COMPLETED':
      return 'Every contact has been worked through. Adding contacts re-opens it, paused, holding just the new ones.';
    case 'STOPPED':
      return 'The rest of the queue was skipped when this campaign was stopped, and it cannot be resumed.';
    default:
      return null;
  }
}
