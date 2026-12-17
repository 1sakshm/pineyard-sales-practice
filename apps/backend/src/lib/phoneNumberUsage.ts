import type { CampaignStatus } from '@prisma/client';
import { prisma } from './prisma.js';
import { NOT_REMOVED, agentIsUsable } from './agentVisibility.js';

/** One campaign using a number, and the agent it dials or answers with. */
export interface PhoneNumberUse {
  campaign_id: string;
  campaign_name: string;
  campaign_status: CampaignStatus;
  role: 'outbound' | 'inbound';
  agent_id: string | null;
  agent_name: string | null;
}

/**
 * Which of this workspace's campaigns use each number, and with which agent.
 *
 * Outbound: the dialing rotation (`CampaignPhoneNumber`) and the legacy
 * position-0 pointer (`Campaign.phoneNumberId`), which is kept in sync with it
 * but may be the only binding on rows written before the rotation existed.
 * Inbound: the live `CampaignInboundClaim`. Completed campaigns are over and
 * are not listed. Only this workspace's campaigns and agents ever appear: on
 * both paths the agent is re-resolved against the workspace with the same rule
 * as `serializeCampaign` (`agentIsUsable` / `NOT_REMOVED`), because staff can
 * move an agent to another workspace or retire it (`status: 'removed'`) under
 * a campaign or claim that still names it. Such an agent is dropped, id and
 * name both, rather than leaked.
 *
 * Ordered outbound before inbound, then by campaign name (id breaks a tie), so
 * the UI is stable. Three Prisma queries for the whole list, no platform call.
 */
export async function usageFor(
  workspaceId: string,
  phoneNumberIds: string[],
): Promise<Map<string, PhoneNumberUse[]>> {
  const usage = new Map<string, PhoneNumberUse[]>();
  if (phoneNumberIds.length === 0) return usage;
  const add = (id: string, use: PhoneNumberUse) => usage.set(id, [...(usage.get(id) ?? []), use]);

  const campaigns = await prisma.campaign.findMany({
    where: {
      workspaceId,
      status: { not: 'COMPLETED' },
      OR: [
        { phoneNumberId: { in: phoneNumberIds } },
        { dialNumbers: { some: { phoneNumberId: { in: phoneNumberIds } } } },
      ],
    },
    select: {
      id: true,
      name: true,
      status: true,
      phoneNumberId: true,
      agent: { select: { id: true, name: true, status: true, workspaceId: true } },
      dialNumbers: {
        where: { phoneNumberId: { in: phoneNumberIds } },
        select: { phoneNumberId: true },
      },
    },
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
  });

  const wanted = new Set(phoneNumberIds);
  for (const campaign of campaigns) {
    // Prisma cannot put a `where` on a to-one include, so the join returns the
    // agent whatever workspace it now sits in and whatever its status. Same
    // predicate as `serializeCampaign`: foreign or retired, the agent is not
    // this workspace's to name.
    const agent = campaign.agent && agentIsUsable(campaign.agent, workspaceId) ? campaign.agent : null;
    const ids = new Set(campaign.dialNumbers.map((row) => row.phoneNumberId));
    if (campaign.phoneNumberId && wanted.has(campaign.phoneNumberId)) {
      ids.add(campaign.phoneNumberId);
    }
    for (const id of ids) {
      add(id, {
        campaign_id: campaign.id,
        campaign_name: campaign.name,
        campaign_status: campaign.status,
        role: 'outbound',
        agent_id: agent?.id ?? null,
        agent_name: agent?.name ?? null,
      });
    }
  }

  const claims = await prisma.campaignInboundClaim.findMany({
    where: { phoneNumberId: { in: phoneNumberIds }, campaign: { workspaceId } },
    select: {
      phoneNumberId: true,
      agentId: true,
      campaign: { select: { id: true, name: true, status: true } },
    },
    orderBy: [{ campaign: { name: 'asc' } }, { campaignId: 'asc' }],
  });
  const agents = new Map(
    (
      await prisma.agent.findMany({
        where: { id: { in: claims.map((claim) => claim.agentId) }, workspaceId, ...NOT_REMOVED },
        select: { id: true, name: true },
      })
    ).map((agent) => [agent.id, agent.name]),
  );

  for (const claim of claims) {
    // A claim is only ever held by a RUNNING campaign; skipped for symmetry
    // with the outbound rows rather than because it can happen.
    if (claim.campaign.status === 'COMPLETED') continue;
    const name = agents.get(claim.agentId);
    add(claim.phoneNumberId, {
      campaign_id: claim.campaign.id,
      campaign_name: claim.campaign.name,
      campaign_status: claim.campaign.status,
      role: 'inbound',
      agent_id: name === undefined ? null : claim.agentId,
      agent_name: name ?? null,
    });
  }

  return usage;
}
