import type { Agent, AgentDirection } from '@/lib/types';

/**
 * How many configurations an agent has, whichever vocabulary the backend
 * speaks.
 *
 * The column used to hold three values and the two that mattered to a reader
 * were the same thing: one persona. `OUTBOUND` and `INBOUND` differed only in
 * whether a face existed upstream — a fact about the platform's plumbing that
 * `inbound_enabled` already carries — so both collapse to `UNI`, and `BOTH`,
 * the one mode that ever had two configurations to edit, becomes `BI`.
 *
 * **The mapping is not optional.** This app deploys on Vercel ahead of the
 * backend on Render, so for one release every response still says `OUTBOUND`,
 * `INBOUND` or `BOTH`, and a build that only understood the new pair would
 * label every agent in the product from its fallback.
 */
export function readDirection(raw: unknown, inboundEnabled?: boolean): AgentDirection {
  if (raw === 'UNI' || raw === 'BI') return raw;
  if (raw === 'BOTH') return 'BI';
  if (raw === 'OUTBOUND' || raw === 'INBOUND') return 'UNI';

  /**
   * Nothing recognisable — an older backend that omits the column, or a newer
   * one that has grown a value this build has never heard of. The face is the
   * older fact and still served, and an agent with one is the one that might
   * hold two configurations: reading it as `UNI` would show a single editor
   * over an agent whose inbound persona is real, and the first save would
   * mirror the outbound one over it.
   */
  return inboundEnabled ? 'BI' : 'UNI';
}

/** One vocabulary for the mode, shared by the list and the control that
 *  changes it — two spellings of one value is how a page comes to call the
 *  same agent two things. */
export const DIRECTION_LABELS: Record<AgentDirection, string> = {
  UNI: 'Uni-directional',
  BI: 'Bi-directional',
};

/**
 * What the agent is, as a row prints it.
 *
 * Read from `direction` and `inbound_enabled`, and **never** from
 * `agent_type`, which is a label for the workspace's own filing and controls
 * nothing about how an agent is configured or called.
 */
export function direction(agent: Pick<Agent, 'direction' | 'inbound_enabled'>): string {
  return DIRECTION_LABELS[readDirection(agent.direction, agent.inbound_enabled)];
}
