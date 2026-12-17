import type { Campaign } from '@/lib/types';

/**
 * What the campaign payload says about its caller number, as four distinct
 * answers.
 *
 * `unknown` is the deploy-ordering case: an API that predates the `phoneNumber`
 * field omits it entirely. Folding that into `unavailable` — which is what
 * happens if you only test truthiness — would paint every campaign in the
 * product red until the backend caught up. The honest answer while the field is
 * absent is that we do not know, so nothing is claimed.
 *
 * Deliberately a sibling of `agentState` rather than a generalisation of it.
 * They agree today because the two payload shapes agree; a single helper over
 * both would make that agreement a requirement, and the next field that needs a
 * fifth state would have to break one surface to get it.
 */
export type PhoneState = 'set' | 'unavailable' | 'unset' | 'unknown';

export function phoneState(campaign: Pick<Campaign, 'phoneNumberId' | 'phoneNumber'>): PhoneState {
  if (campaign.phoneNumber) return 'set';
  if (campaign.phoneNumber === undefined) return campaign.phoneNumberId ? 'unknown' : 'unset';
  return campaign.phoneNumberId ? 'unavailable' : 'unset';
}

/**
 * The caller number, in every state a campaign can be in.
 *
 * Never blank. A blank cell reads as a rendering fault, and these states have
 * different explanations:
 *
 * - **A DID** — chosen, and still this workspace's.
 * - **Unavailable** — a number was chosen and has since been released or moved.
 *   The backend withholds the DID deliberately (it may now belong to somebody
 *   else), but the pointer is still there. Collapsing it into "Not set" would
 *   hide a state with its own cause.
 * - **Not set** — no number has been chosen. Legal today: start does not
 *   require one.
 * - **The raw id** — the API has not told us either way. See `phoneState`.
 */
export function PhoneCell({
  campaign,
}: {
  campaign: Pick<Campaign, 'phoneNumberId' | 'phoneNumber'>;
}) {
  const state = phoneState(campaign);

  if (state === 'set' && campaign.phoneNumber) {
    return <span className="tabular-nums">{campaign.phoneNumber.did}</span>;
  }

  if (state === 'unavailable') {
    // Stated, not hovered: a `title` tooltip is unreachable on a touchscreen
    // and invisible to a keyboard.
    return <span className="text-[var(--danger)]">Unavailable</span>;
  }

  if (state === 'unknown') {
    return (
      <span className="font-mono text-[12px] text-[var(--text-muted)]">
        {campaign.phoneNumberId}
      </span>
    );
  }

  return <span className="text-[var(--text-faint)]">Not set</span>;
}
