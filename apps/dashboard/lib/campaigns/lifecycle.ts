import { ApiError } from '@/lib/api';
import { userMessage } from '@/lib/errors';
import { formatInstant } from '@/lib/campaigns/presentation';
import type { Campaign, CampaignStatus } from '@/lib/types';

/**
 * What a campaign in a given status may be asked to do, as data.
 *
 * The map exists so the page never offers a click the API would answer with a
 * 409. Three rules hold it together, none of them visible in the JSX that
 * consumes it and all of them pinned by `test/campaign-lifecycle.test.ts`:
 *
 * - **exactly one forward action**, ever. Two would ask the reader to choose
 *   between them with nothing on the screen to choose by;
 * - **delete in every status**, including RUNNING. The API accepts it there,
 *   and a campaign that cannot be deleted while it is live is one nobody can
 *   clean up after;
 * - **complete only on STOPPED**, because that is the only status the API
 *   accepts it from — it is a relabel, not a way to finish a running campaign.
 *
 * Status-driven actions are **absent, not disabled**: a greyed-out Resume on a
 * draft is a puzzle rather than a hint. The one exception is a primary action
 * blocked for a stated reason, which stays in the tab order with
 * `aria-disabled` and a sentence beside it — that is the component's job.
 */

export type LifecycleAction =
  | 'start'
  | 'pause'
  | 'resume'
  | 'stop'
  | 'complete'
  | 'delete'
  | 'schedule';

export interface LifecycleItem {
  action: LifecycleAction;
  label: string;
  /** Drawn in `--danger` and fenced below a separator. The word still carries
   *  the meaning — colour never carries it alone. */
  destructive?: boolean;
}

export interface LifecycleSeparator {
  separator: true;
}

export type LifecycleMenuItem = LifecycleItem | LifecycleSeparator;

export interface LifecycleView {
  /** The one forward button, or null when the campaign has finished. */
  primary: LifecycleItem | null;
  overflow: LifecycleMenuItem[];
  /** Why there is no forward action, for a campaign that has none. */
  note: string | null;
}

export interface LifecycleCampaign {
  status: CampaignStatus;
  scheduledStartAt: string | null;
  /**
   * Set by `stop` and never cleared, including by the relabel to COMPLETED —
   * which is why a completed campaign needs it to know which sentence is true
   * of it.
   */
  stoppedAt: string | null;
}

const DELETE: LifecycleItem = { action: 'delete', label: 'Delete campaign', destructive: true };
const STOP: LifecycleItem = { action: 'stop', label: 'Stop campaign', destructive: true };
const COMPLETE: LifecycleItem = { action: 'complete', label: 'Mark complete' };
const SCHEDULE: LifecycleItem = { action: 'schedule', label: 'Schedule start' };

/** A campaign the dialer is still holding: deleting one stops it on the way. */
export const LIVE_STATUSES: CampaignStatus[] = ['RUNNING', 'PAUSED', 'CREDIT_EXHAUSTED'];

const STOPPED_NOTE = 'This campaign was stopped. Its configuration and results are read-only.';

const STOPPED_THEN_COMPLETED_NOTE =
  'This campaign was stopped and marked complete. Its configuration and results are read-only.';

// Deliberately a different sentence from the one above. A campaign that
// finished on its own still takes contacts, and telling its operator it is
// read-only full stop would send them to create a campaign they do not need.
const COMPLETED_NOTE =
  'This campaign has finished. Its configuration and results are read-only, but you can ' +
  'still add contacts to re-open it.';

/**
 * The menu, with the destructive tail fenced off.
 *
 * The separator is added only when something precedes it: a menu that opens on
 * a rule reads as one that has lost its first item.
 */
function menu(before: LifecycleItem[], destructive: LifecycleItem[]): LifecycleMenuItem[] {
  if (before.length === 0) return destructive;

  return [...before, { separator: true }, ...destructive];
}

export function lifecycleActionsFor(campaign: LifecycleCampaign): LifecycleView {
  switch (campaign.status) {
    // A row written before the schedule moved into its own column. Nothing
    // writes it any more and `start` still accepts it, so it is read as the
    // draft it now would be rather than rendered as a status with no actions.
    case 'DRAFT':
    case 'SCHEDULED':
      return {
        primary: {
          action: 'start',
          // "Start" beside "Starts tomorrow at 10:00" reads as the thing that
          // is already going to happen.
          label: campaign.scheduledStartAt ? 'Start now' : 'Start',
        },
        // Scheduling is offered once. With a start booked, the sticker under
        // the button carries "Cancel schedule", and a second entry here would
        // be two controls for one fact.
        overflow: menu(campaign.scheduledStartAt ? [] : [SCHEDULE], [DELETE]),
        note: null,
      };

    case 'RUNNING':
      // Both items in the menu end this run, so there is nothing to fence them
      // from — a separator with nothing above it is a rule, not a boundary.
      return { primary: { action: 'pause', label: 'Pause' }, overflow: [STOP, DELETE], note: null };

    case 'PAUSED':
    // The dialer stopped this one, not an operator. Resume re-runs the balance
    // check, so the way back is the same door — what differs is the reason it
    // stopped, which the status pill says.
    case 'CREDIT_EXHAUSTED':
      return {
        primary: { action: 'resume', label: 'Resume' },
        overflow: [STOP, DELETE],
        note: null,
      };

    case 'COMPLETED':
      return {
        primary: null,
        overflow: [DELETE],
        note: campaign.stoppedAt ? STOPPED_THEN_COMPLETED_NOTE : COMPLETED_NOTE,
      };

    case 'STOPPED':
      return { primary: null, overflow: menu([COMPLETE], [DELETE]), note: STOPPED_NOTE };

    // A status this build has never heard of. Nothing is claimed about it and
    // no forward action is offered, but it is still the reader's campaign and
    // still theirs to delete.
    default:
      return { primary: null, overflow: [DELETE], note: null };
  }
}

export interface LifecycleDialog {
  title: string;
  body: string;
  cta: string;
  tone: 'default' | 'danger';
}

/**
 * What Stop costs, said before the click rather than discovered after it.
 *
 * The last sentence names Pause, because this is the moment somebody finds out
 * they wanted the other button — and the two are one keystroke apart with one
 * of them unreversible.
 */
export function stopDialog(): LifecycleDialog {
  return {
    title: 'Stop this campaign?',
    body:
      'Every contact still waiting is marked skipped, and the campaign cannot be resumed. ' +
      'Calls already connected keep running to their natural end. To hold dialing and keep ' +
      'the queue, pause instead.',
    cta: 'Stop campaign',
    tone: 'danger',
  };
}

/**
 * The trap in pausing an inbound-facing campaign, said before the click.
 *
 * Only RUNNING holds an inbound DID claim, so pausing releases the numbers this
 * campaign answers on — and a rival campaign may take them while it is paused,
 * which makes the resume refuse rather than silently re-point the number away
 * from whoever is now using it. The refusal is correct; the surprise is not, so
 * it is named here. Do not soften it. Returns null for an OUTBOUND campaign,
 * which loses nothing by pausing.
 */
export function pauseDialog(campaign: Campaign): LifecycleDialog | null {
  const type = campaign.type ?? 'OUTBOUND';
  if (type === 'OUTBOUND') return null;

  const dids = (campaign.phoneNumbers ?? []).map((n) => n.did);
  const numbers = dids.length > 0 ? dids.join(', ') : 'this campaign’s numbers';
  const them = dids.length > 1 ? 'them' : 'it';

  return {
    title: 'Pause this campaign?',
    body:
      `Pausing stops answering calls on ${numbers}. Another campaign can claim ${them} while ` +
      'you are paused, and you may not be able to resume. Calls already connected keep running.',
    cta: 'Pause campaign',
    tone: 'default',
  };
}

const DELETE_TAIL =
  'The contacts themselves and past call history stay. This cannot be undone.';

export function deleteDialog(status: CampaignStatus): LifecycleDialog {
  if (status === 'DRAFT' || status === 'SCHEDULED') {
    return {
      title: 'Delete this draft?',
      body:
        'Deleting removes this campaign and the contact assignments made to it. The contacts ' +
        'themselves stay in your workspace and can be added to another campaign. This cannot ' +
        'be undone.',
      cta: 'Delete draft',
      tone: 'danger',
    };
  }

  if (LIVE_STATUSES.includes(status)) {
    return {
      title: 'Delete this campaign?',
      body:
        'This campaign is still live. Deleting stops it — no further calls are placed, calls ' +
        `already connected finish normally — and erases its results, queue and contact ` +
        `assignments. ${DELETE_TAIL}`,
      // The label carries the stop, because a reader deleting a running
      // campaign is stopping it whether or not they came here meaning to.
      cta: 'Stop and delete',
      tone: 'danger',
    };
  }

  return {
    title: 'Delete this campaign?',
    body: `Deleting erases its results, queue and contact assignments. ${DELETE_TAIL}`,
    cta: 'Delete campaign',
    tone: 'danger',
  };
}

/**
 * Mark complete, which does less than its name suggests.
 *
 * It relabels a stopped campaign and nothing else — and the sentence says so,
 * because "complete" is the word an operator reaches for when they want the
 * campaign to finish its queue, which this will never do.
 */
export function completeDialog(): LifecycleDialog {
  return {
    title: 'Mark this campaign complete?',
    body:
      'This only changes the label. Nothing is dialed, no contact changes, and the campaign ' +
      'still will not take new contacts afterwards — stopping it skipped the rest of its ' +
      'queue on purpose, so create a new campaign for further calls.',
    cta: 'Mark complete',
    tone: 'default',
  };
}

/**
 * Duplicate, whose one surprise is what does *not* come along.
 *
 * Said first and plainly: an operator duplicating a campaign to run the same
 * list again is duplicating the configuration, and a copy that quietly arrives
 * empty is discovered at Start.
 */
export function duplicateDialog(): LifecycleDialog {
  return {
    title: 'Duplicate this campaign?',
    body:
      'The copy arrives empty. Its agent, numbers, dialing window, retry policy and pace are ' +
      'copied; no contacts are, and nothing is dialed until you add some and start it.',
    cta: 'Create the copy',
    tone: 'default',
  };
}

export function scheduleDialog(): LifecycleDialog {
  return {
    title: 'Schedule this start',
    body:
      'At that time the campaign starts on its own, subject to the same checks Start runs ' +
      'now — an agent, a number to dial from, contacts waiting and enough credits. The ' +
      "campaign's own calling window still applies, so dialing begins at the next open hour.",
    cta: 'Schedule start',
    tone: 'default',
  };
}

/** The one line that keeps a campaign which silently did not run from looking
 *  like one nobody scheduled. The reason is quoted, never summarised. */
export function scheduleErrorLine(reason: string): string {
  return `Scheduled start failed: ${reason} Fix the issue, then start or reschedule.`;
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

/** An instant as a `datetime-local` value, in the reader's own zone — which is
 *  the zone that control reads and writes. */
function toLocalInput(at: Date): string {
  return (
    `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}` +
    `T${pad(at.getHours())}:${pad(at.getMinutes())}`
  );
}

/**
 * Where the picker opens: an hour out, on the minute.
 *
 * Far enough ahead that the value is not already in the past by the time
 * somebody reads the dialog, and seconds are dropped because a `datetime-local`
 * carrying them renders a field in some browsers that nothing here needs.
 */
export function scheduleSeed(now: Date = new Date()): string {
  const at = new Date(now.getTime() + 60 * 60 * 1000);
  at.setSeconds(0, 0);

  return toLocalInput(at);
}

/** The earliest value the control will accept, so the browser refuses a past
 *  date before the API has to. */
export function scheduleMin(now: Date = new Date()): string {
  return toLocalInput(now);
}

/**
 * What the API would refuse, said in the dialog instead of as a 400.
 *
 * Both bounds mirror the backend exactly: a value it cannot read, and a value
 * that has already passed.
 */
export function validateScheduleAt(value: string, now: Date = new Date()): string | null {
  const when = new Date(value);

  if (!value.trim() || Number.isNaN(when.getTime())) return 'Choose the date and time to start.';
  if (when.getTime() <= now.getTime()) return 'Choose a time in the future.';

  return null;
}

/**
 * A booked start, in the reader's locale.
 *
 * An instant is the same moment however it is spelled, so it is rendered where
 * the reader is. Unreadable renders as words rather than as an ISO string or a
 * blank — a sticker saying "Starts Invalid Date" reads as a rendering fault.
 */
export function formatScheduledStart(at: string): string {
  // One formatter for every absolute instant on this surface, so the sticker
  // and the queue's own columns cannot spell one moment two ways. The fallback
  // is this caller's: a sticker cannot render a dash, where a column can.
  return formatInstant(at) ?? 'an unreadable time';
}

/**
 * The dialer's own refusals, which are the ones worth printing verbatim.
 *
 * Every one of these is authored in the backend for an operator to read, and
 * each names the single thing to fix — several carry a count that only the
 * backend has ("3 calls are still connected"). Rewording them here would give
 * one sentence two copies that drift; summarising them would drop the count.
 *
 * They are passed through as `userMessage` overrides rather than added to the
 * app-wide pass-through set, because the rule is about this surface: an
 * `UPSTREAM_ERROR` or `INTERNAL_ERROR` can still quote the partner's own
 * response, and those keep their curated sentences.
 *
 * `INSUFFICIENT_CREDITS` is the one that must be here rather than merely may:
 * the shared map curates it for renting a phone number, so without this a
 * refused Start would tell the reader they cannot afford a DID they never
 * asked for.
 */
const SPEAKS_FOR_ITSELF = new Set([
  'INVALID_CAMPAIGN_TRANSITION',
  'CAMPAIGN_AGENT_REQUIRED',
  'CAMPAIGN_AGENT_NOT_FOUND',
  'CAMPAIGN_PHONE_NUMBER_REQUIRED',
  'CAMPAIGN_PHONE_NUMBER_NOT_FOUND',
  'CAMPAIGN_REQUIRES_PENDING_CONTACTS',
  'CAMPAIGN_CALLS_IN_FLIGHT',
  'CAMPAIGN_WINDOW_INCOMPLETE',
  'CAMPAIGN_RATE_UNAVAILABLE',
  'CAMPAIGN_DID_NOT_CALL_READY',
  'CAMPAIGN_CONTACTS_LOCKED',
  'DIALER_DISABLED',
  'INSUFFICIENT_CREDITS',
  // The inbound half of start and resume. Each names the one thing to fix —
  // the rival campaign holding a number, the number that never reached
  // inbound-ready, the agent with no inbound face — and the pause dialog's
  // whole warning is that resume may be refused this way; rendering that
  // refusal as "That did not work" would say nothing the warning did not.
  'CAMPAIGN_INBOUND_DID_CONFLICT',
  // A number the platform itself has answering for another agent, named with
  // the agent when it is this workspace's — and the platform's inventory being
  // unreadable, which refuses rather than guesses and says to try again.
  'CAMPAIGN_INBOUND_DID_IN_USE',
  'CAMPAIGN_INBOUND_DID_UNVERIFIED',
  'CAMPAIGN_INBOUND_DID_REQUIRED',
  'CAMPAIGN_INBOUND_DID_UNAVAILABLE',
  'CAMPAIGN_DID_NOT_INBOUND_READY',
  'AGENT_INBOUND_NOT_ENABLED',
  'INBOUND_DISABLED',
]);

export function lifecycleMessage(err: unknown, fallback: string): string {
  const overrides =
    err instanceof ApiError && SPEAKS_FOR_ITSELF.has(err.code) && err.message.trim()
      ? { [err.code]: err.message }
      : undefined;

  return userMessage(err, fallback, overrides);
}

/**
 * Whether contacts may still be added to this campaign.
 *
 * **The gate is `stoppedAt`, not the status**, and that is the whole point:
 * `complete` relabels a stopped campaign to COMPLETED, and a completed
 * campaign normally takes contacts — so a status-keyed check hides the add
 * panel, then offers it again one menu click later, and the operator finds out
 * with a 400 after a full CSV parse and a column mapping. The column is
 * written once by `stop` and never cleared, which is why the backend refuses
 * on it too.
 *
 * An older payload that has no such field reads as **addable**. The API is the
 * enforcement point and refuses on its own terms; withholding the panel from
 * every campaign in the product because one field has not shipped yet is the
 * expensive direction to be wrong in.
 */
export function canAddContacts(campaign: Pick<LifecycleCampaign, 'stoppedAt'>): boolean {
  return !campaign.stoppedAt;
}

/** Said where the add panel would have been, so its absence is explained
 *  rather than looking like a permission the reader has lost. */
export const STOPPED_TOPUP_NOTE =
  'This campaign was stopped, so no new contacts can be added — the rest of its queue was ' +
  'skipped on purpose. Create a new campaign for further calls.';

/**
 * What happens to a contact added to a campaign in this status, in one line.
 *
 * Four arms, and PAUSED and CREDIT_EXHAUSTED are two of them rather than
 * falling into the running case: the backend deliberately leaves a paused
 * campaign paused, so an operator told their new contacts would be dialled
 * waits for calls that are never placed and never looks for Resume.
 *
 * `null` for a draft, which has nothing to explain — nothing is dialled until
 * it is started — and for a status this build has never heard of.
 */
export function topupCaption(status: CampaignStatus): string | null {
  switch (status) {
    case 'COMPLETED':
      return 'Adding contacts to a finished campaign re-opens it as paused, holding just the new contacts. Nothing is dialled until you press Resume, and everyone already dialled is left alone.';
    case 'PAUSED':
      return 'New contacts join the back of the queue. This campaign is paused, so nothing is dialled until you press Resume — an upload on its own does not restart it.';
    case 'CREDIT_EXHAUSTED':
      return 'New contacts join the back of the queue. This campaign ran out of credits, so nothing is dialled until you top up your credits and press Resume.';
    case 'RUNNING':
      return 'New contacts join the back of the queue and are dialled with this campaign’s existing settings. Contacts already dialled are not called again.';
    default:
      return null;
  }
}
