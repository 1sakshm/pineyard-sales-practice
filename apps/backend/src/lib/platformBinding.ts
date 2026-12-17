import { prisma } from './prisma.js';
import { canonicalizeE164 } from './phone.js';
import type { PlatformPhoneNumber } from '../adapter/vocobase.js';

/**
 * What the voice platform has a phone number bound to for INBOUND, as opposed
 * to what Pineyard's own claim table says.
 *
 * The two are different facts and only the second used to be asked. A claim
 * records which Pineyard campaign holds a number; the platform's phone-number row
 * records which agent actually answers it — and that row can be written from
 * the platform's own console, by staff, for an agent no Pineyard campaign knows
 * about. On 2026-10-19 a support-triage line was repointed that way and
 * dropped calls for a day and a half before anybody noticed. An inbound
 * campaign starting on such a number used to rebind it to the campaign's
 * agent without a word, and leave it bound to nobody when the campaign
 * stopped. This module is the read that lets the start refuse instead, the
 * release leave someone else's binding alone, and the number picker say so
 * before anybody presses Start.
 */

/** The local half of the match — exactly what `PhoneNumber` stores. */
export interface LocalDid {
  did: string;
  externalId: string | null;
}

/**
 * The platform row for one local number, or null when the platform lists none.
 *
 * **The platform's id first, then the number.** `PhoneNumber.externalId` is
 * what sync mirrored from the VoiceLink purchased-DID list — the carrier's own
 * DID id — and the platform's phone-number id is a UUID of its own, so in
 * today's data the first test never matches and the number is what joins the
 * two inventories. It is kept first anyway: should sync ever start recording
 * the platform's id, an exact id match is the stronger evidence and costs
 * nothing to prefer.
 *
 * Both sides of the number comparison go through the one canonicalizer. The
 * local value already did on the way in; the platform canonicalizes on its own
 * side too, but a match that depended on two services formatting a number the
 * same way would fail silently — "no row" reads as "nothing bound" — which is
 * the direction this read must never fail in. A platform number that will not
 * canonicalize is compared verbatim rather than dropped.
 */
export function matchPlatformNumber(
  rows: PlatformPhoneNumber[],
  local: LocalDid,
): PlatformPhoneNumber | null {
  if (local.externalId) {
    const byId = rows.find((row) => row.id === local.externalId);
    if (byId) return byId;
  }

  const want = canonicalizeE164(local.did) ?? local.did;
  return (
    rows.find((row) => (canonicalizeE164(row.phone_number) ?? row.phone_number) === want) ?? null
  );
}

/**
 * The agent a platform row answers inbound calls with, or null when it answers
 * none.
 *
 * Both halves are required. An agent bound with `inbound_enabled` off is an
 * outbound caller-id binding, which the readiness call does not take over;
 * `inbound_enabled` with no agent is a number that reaches the bot and is
 * rejected — nothing is answering it, so there is nothing to take over either.
 */
export function inboundAgentOf(
  row: PlatformPhoneNumber | null,
): { id: string; name: string | null } | null {
  if (!row || !row.inbound_enabled || !row.agent) return null;
  return row.agent;
}

/**
 * How a platform agent may be named to THIS workspace.
 *
 * The platform's agent ids are partner-wide and never reach a customer, and
 * neither may another tenant's agent name: one partner account sits behind
 * every Pineyard workspace, so the agent answering a number could be a previous
 * renter's, or one that lives only in the pool. The rule is the one
 * `serializeCampaign` applies to a campaign's own agent — named when the
 * agent is mirrored into this workspace, withheld otherwise.
 *
 * `agentId` is the LOCAL `Agent.id` when it is this workspace's, which is what
 * lets the dashboard tell "bound to this campaign's own agent" (fine) from
 * "bound to another of your agents" (named) without ever holding an upstream
 * id. A withheld agent is `{ agentId: null, name: null }`, never omitted: the
 * number is still answered by somebody, and that is the fact that matters.
 */
export interface VisibleInboundAgent {
  agentId: string | null;
  name: string | null;
}

/**
 * Resolves each distinct platform agent id to what this workspace may see of
 * it, in ONE query however many numbers are bound — the picker lists every
 * number a workspace rents.
 */
export async function visibleInboundAgents(
  workspaceId: string,
  platformAgentIds: string[],
): Promise<Map<string, VisibleInboundAgent>> {
  const ids = [...new Set(platformAgentIds)];
  const result = new Map<string, VisibleInboundAgent>();
  if (ids.length === 0) return result;

  const mirrored = await prisma.agent.findMany({
    where: { externalId: { in: ids }, workspaceId },
    select: { id: true, externalId: true, name: true },
  });
  const ours = new Map(mirrored.map((agent) => [agent.externalId, agent]));

  for (const id of ids) {
    const agent = ours.get(id);
    result.set(id, agent ? { agentId: agent.id, name: agent.name } : { agentId: null, name: null });
  }
  return result;
}
