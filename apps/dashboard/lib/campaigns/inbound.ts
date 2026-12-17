import type { Campaign, PhoneNumber } from '@/lib/types';

/**
 * Whether a campaign ONLY answers — the one branch the campaign page and the
 * list row turn on.
 *
 * Deliberately not `isInboundFacing`, which is true for BOTH as well. A BOTH
 * campaign still dials its list, so the outbound reading of its row — the
 * ring, the queue, the attempt pips — is the right one; only a campaign that
 * never dials needs the page that describes calls received instead.
 *
 * `type` is optional on the wire through the deploy-skew rule, and an absent
 * type is OUTBOUND: the only kind of campaign that existed before the column.
 */
export function isInboundOnly(campaign: Pick<Campaign, 'type'> | { type?: undefined }): boolean {
  return campaign.type === 'INBOUND';
}

/**
 * Whether a campaign ANSWERS at all — `INBOUND` or `BOTH`.
 *
 * The backend computes and ships the whole inbound block for both (its
 * `isInboundFacing`), so gating every consumer on `isInboundOnly` left a `BOTH`
 * campaign's received calls rendered nowhere: not the list row, not the
 * Overview, not a tab, while `/inbound-calls` happily returned rows nobody
 * could reach. This is the predicate for "does this campaign have calls
 * received to show"; `isInboundOnly` stays the predicate for "should the whole
 * page stop describing dialling", which a `BOTH` campaign still does.
 */
export function isInboundFacing(campaign: Pick<Campaign, 'type'> | { type?: undefined }): boolean {
  return campaign.type === 'INBOUND' || campaign.type === 'BOTH';
}

/**
 * Whether this campaign's settings should offer dialing at all.
 *
 * Takes the TYPE rather than the campaign, because two of the four surfaces
 * that ask are editing a campaign whose type is in a picker on the same screen
 * — the create page and the draft settings form both hold it in form state. A
 * predicate that read `campaign.type` there would keep drawing a retry ladder
 * under a picker that now says INBOUND, and the payload built on the next
 * render would still carry a dialing schedule that governs nothing.
 *
 * INBOUND alone. A BOTH campaign dials its list and keeps every knob.
 *
 * `undefined` dials, matching `isInboundOnly`: the only kind of campaign that
 * existed before the column was an outbound one, and a build in front of a
 * backend that does not send `type` must not strip the controls off every
 * campaign in the product.
 */
export function dialsCalls(type: Campaign['type'] | undefined): boolean {
  return type !== 'INBOUND';
}

/**
 * Seconds as the reader says them: the largest two units, nothing padded.
 * `null` stays `null` — a call still open has no duration, and "0s" would
 * claim it was over in an instant.
 */
export function formatTalkTime(secs: number | null): string | null {
  if (secs === null) return null;
  const whole = Math.max(0, Math.floor(secs));
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const seconds = whole % 60;

  if (hours > 0) return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
  if (minutes > 0) return seconds > 0 ? `${minutes}m ${seconds}s` : `${minutes}m`;
  return `${seconds}s`;
}

/**
 * How a call ended as the carrier reported it, as a phrase.
 *
 * Beside the bot's verdict rather than instead of it: they answer different
 * questions, and a call with `disposition: no_answer` and no verdict at all —
 * the ordinary shape of a ring nobody picked up — has something to say and
 * used to render as "Not reported".
 */
export function dispositionLabel(disposition: string | null): string | null {
  if (!disposition) return null;
  const known: Record<string, string> = {
    completed: 'Answered',
    answered: 'Answered',
    no_answer: 'No answer',
    'no-answer': 'No answer',
    busy: 'Busy',
    failed: 'Failed',
    cancelled: 'Cancelled',
    canceled: 'Cancelled',
    voicemail: 'Voicemail',
    transferred: 'Transferred',
  };
  // Unknown values are shown rather than swallowed: the platform adds
  // dispositions, and hiding one makes a real call read as reporting nothing.
  return known[disposition.toLowerCase()] ?? disposition.replace(/[_-]+/g, ' ');
}

/** The bot's own verdict off the call note, as a word. */
export function callOutcomeLabel(outcome: 'incomplete' | 'stop' | 'completed' | null): string | null {
  switch (outcome) {
    case 'completed':
      return 'Completed';
    case 'incomplete':
      return 'Incomplete';
    case 'stop':
      return 'Asked not to be called';
    default:
      return null;
  }
}

/**
 * Why an inbound campaign cannot answer on this number, or null when it can —
 * the picker's reading of `PhoneNumber.inbound_agent`, mirroring the backend's
 * start gate (`CAMPAIGN_INBOUND_DID_IN_USE`).
 *
 * The number is in use when the platform has it answering inbound for an
 * agent that is NOT `agentId`, the campaign's own. Its own agent is a restart
 * finding its own binding, and is fine. A bound agent this workspace may not
 * see (`agent_id: null`) is never the campaign's, so it is always in use, and
 * so is any bound agent while the form has no agent chosen yet — choosing the
 * right one clears it.
 *
 * Absent `inbound_agent` is unknown, and unknown is not a reason to stop
 * somebody choosing a number: the start gate is the enforcement and will say
 * so in its own words. This is the hint.
 */
export function inboundInUseLabel(
  number: Pick<PhoneNumber, 'inbound_agent'>,
  agentId: string | null,
): string | null {
  const bound = number.inbound_agent;
  if (!bound) return null;
  if (agentId && bound.agent_id === agentId) return null;
  return bound.name ? `Answers inbound for ${bound.name}` : 'Answers inbound for another agent';
}
