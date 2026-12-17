import Link from 'next/link';
import { StatusPill } from '@/components/ui/status-pill';
import type { Campaign } from '@/lib/types';

/**
 * What the campaign payload says about its agent, as four distinct answers.
 *
 * `unknown` is the deploy-ordering case: an API that predates the `agent` field
 * omits it entirely. Folding that into `unavailable` — which is what happens if
 * you only test truthiness — would paint every campaign in the product red and
 * refuse every Start until the backend caught up. The honest answer while the
 * field is absent is that we do not know, so nothing is claimed and nothing is
 * blocked; the API is still the authority and refuses on its own terms.
 */
export type AgentState = 'assigned' | 'unavailable' | 'unset' | 'unknown';

export function agentState(campaign: Pick<Campaign, 'agentId' | 'agent'>): AgentState {
  if (campaign.agent) return 'assigned';
  if (campaign.agent === undefined) return campaign.agentId ? 'unknown' : 'unset';
  return campaign.agentId ? 'unavailable' : 'unset';
}

/**
 * The assigned agent, in every state a campaign can be in.
 *
 * Never blank. A blank cell reads as a rendering fault, and these states have
 * different explanations:
 *
 * - **A name** — assigned, and it links to the agent.
 * - **Unavailable** — an agent was chosen and has since been unassigned from
 *   this workspace or retired. The backend withholds its name deliberately (it
 *   may now belong to somebody else), but the pointer is still there, and this
 *   is why Start is refused. Collapsing it into "Not set" would hide a state
 *   with its own cause.
 * - **Not set** — no agent has been chosen. The campaign is unfinished.
 * - **The raw id** — the API has not told us either way. See `agentState`.
 */
export function AgentCell({ campaign }: { campaign: Pick<Campaign, 'agentId' | 'agent'> }) {
  const state = agentState(campaign);

  if (state === 'assigned' && campaign.agent) {
    return (
      <span className="inline-flex items-center gap-1.5">
        <Link
          href={`/agents/${campaign.agent.id}`}
          className="hover:text-[var(--accent)] hover:underline"
        >
          {campaign.agent.name}
        </Link>
        {/* Active is the unremarkable case and needs no pill; anything else is
            worth seeing without opening the picker. */}
        {campaign.agent.status && campaign.agent.status !== 'active' ? (
          <StatusPill status={campaign.agent.status} />
        ) : null}
      </span>
    );
  }

  if (state === 'unavailable') {
    // Stated, not hovered. A `title` tooltip is unreachable on a touchscreen
    // and invisible to a keyboard, which is the same objection this feature
    // makes to explaining a disabled button with one.
    return <span className="text-[var(--danger)]">Unavailable</span>;
  }

  if (state === 'unknown') {
    return <span className="font-mono text-[12px] text-[var(--text-muted)]">{campaign.agentId}</span>;
  }

  return <span className="text-[var(--text-faint)]">Not set</span>;
}
