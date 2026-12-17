import { beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../src/lib/prisma.js';
import { truncateAll } from './setup.js';
import { makeAccount, makeAgent, makePhoneNumber, makeWorkspace } from './helpers.js';
import { usageFor } from '../src/lib/phoneNumberUsage.js';

beforeEach(truncateAll);

/**
 * Which campaigns (and so which agents) use a number. The listing behind the
 * Your numbers table and its release warnings: never a completed campaign,
 * never another workspace's campaign or agent.
 */
describe('usageFor', () => {
  it('lists an outbound campaign that dials from the number, with its agent', async () => {
    const owner = await makeAccount('owner');
    const workspace = await makeWorkspace(owner, 'Acme');
    const agent = await makeAgent(workspace, 'Priya');
    const number = await makePhoneNumber(workspace, '+9190000');
    const campaign = await prisma.campaign.create({
      data: {
        workspaceId: workspace.id,
        name: 'Diwali leads',
        status: 'RUNNING',
        agentId: agent.id,
        phoneNumberId: number.id,
        dialNumbers: { create: { phoneNumberId: number.id, position: 0 } },
      },
    });

    const usage = await usageFor(workspace.id, [number.id]);

    expect(usage.get(number.id)).toEqual([
      {
        campaign_id: campaign.id,
        campaign_name: 'Diwali leads',
        campaign_status: 'RUNNING',
        role: 'outbound',
        agent_id: agent.id,
        agent_name: 'Priya',
      },
    ]);
  });

  it('hides a completed campaign', async () => {
    const owner = await makeAccount('owner');
    const workspace = await makeWorkspace(owner, 'Acme');
    const agent = await makeAgent(workspace, 'Priya');
    const number = await makePhoneNumber(workspace, '+9190000');
    await prisma.campaign.create({
      data: {
        workspaceId: workspace.id,
        name: 'Last season',
        status: 'COMPLETED',
        agentId: agent.id,
        phoneNumberId: number.id,
        dialNumbers: { create: { phoneNumberId: number.id, position: 0 } },
      },
    });

    const usage = await usageFor(workspace.id, [number.id]);

    expect(usage.get(number.id)).toBeUndefined();
  });

  it("hides another workspace's campaign", async () => {
    const owner = await makeAccount('owner');
    const workspace = await makeWorkspace(owner, 'Acme');
    const rival = await makeWorkspace(await makeAccount('rival'), 'Rival');
    const number = await makePhoneNumber(workspace, '+9190000');
    // A stale binding: the number moved workspaces under a campaign still
    // pointing at it. The listing is scoped to the caller's workspace.
    await prisma.campaign.create({
      data: {
        workspaceId: rival.id,
        name: 'Poach',
        status: 'RUNNING',
        agentId: (await makeAgent(rival, 'Rahul')).id,
        phoneNumberId: number.id,
        dialNumbers: { create: { phoneNumberId: number.id, position: 0 } },
      },
    });

    const usage = await usageFor(workspace.id, [number.id]);

    expect(usage.get(number.id)).toBeUndefined();
  });

  it('returns the legacy pointer when the rotation row is missing', async () => {
    const owner = await makeAccount('owner');
    const workspace = await makeWorkspace(owner, 'Acme');
    const number = await makePhoneNumber(workspace, '+9190000');
    const campaign = await prisma.campaign.create({
      data: { workspaceId: workspace.id, name: 'Old draft', status: 'DRAFT', phoneNumberId: number.id },
    });

    const usage = await usageFor(workspace.id, [number.id]);

    expect(usage.get(number.id)).toEqual([
      {
        campaign_id: campaign.id,
        campaign_name: 'Old draft',
        campaign_status: 'DRAFT',
        role: 'outbound',
        agent_id: null,
        agent_name: null,
      },
    ]);
  });

  it("names no agent when the campaign's agent belongs to another workspace", async () => {
    const owner = await makeAccount('owner');
    const workspace = await makeWorkspace(owner, 'Acme');
    const rival = await makeWorkspace(await makeAccount('rival'), 'Rival');
    // Staff moved the agent after the campaign was written. The foreign key
    // still resolves, so the relation returns the row: neither its id nor its
    // name may reach this workspace.
    const foreign = await makeAgent(rival, 'Rival Desk');
    const number = await makePhoneNumber(workspace, '+9190000');
    const campaign = await prisma.campaign.create({
      data: {
        workspaceId: workspace.id,
        name: 'Diwali leads',
        status: 'RUNNING',
        agentId: foreign.id,
        phoneNumberId: number.id,
        dialNumbers: { create: { phoneNumberId: number.id, position: 0 } },
      },
    });

    const usage = await usageFor(workspace.id, [number.id]);

    expect(usage.get(number.id)).toEqual([
      {
        campaign_id: campaign.id,
        campaign_name: 'Diwali leads',
        campaign_status: 'RUNNING',
        role: 'outbound',
        agent_id: null,
        agent_name: null,
      },
    ]);
    expect(JSON.stringify([...usage])).not.toContain(foreign.id);
  });

  it("names no agent when the campaign's agent has been retired", async () => {
    const owner = await makeAccount('owner');
    const workspace = await makeWorkspace(owner, 'Acme');
    // Sync retires by setting status and leaves workspaceId intact, so the
    // agent still resolves in this workspace. It is not a live agent.
    const retired = await makeAgent(workspace, 'Old', 'removed');
    const number = await makePhoneNumber(workspace, '+9190000');
    const campaign = await prisma.campaign.create({
      data: {
        workspaceId: workspace.id,
        name: 'Diwali leads',
        status: 'RUNNING',
        agentId: retired.id,
        phoneNumberId: number.id,
        dialNumbers: { create: { phoneNumberId: number.id, position: 0 } },
      },
    });

    const usage = await usageFor(workspace.id, [number.id]);

    expect(usage.get(number.id)).toEqual([
      {
        campaign_id: campaign.id,
        campaign_name: 'Diwali leads',
        campaign_status: 'RUNNING',
        role: 'outbound',
        agent_id: null,
        agent_name: null,
      },
    ]);
  });

  it('lists two outbound campaigns on one number in campaign-name order', async () => {
    const owner = await makeAccount('owner');
    const workspace = await makeWorkspace(owner, 'Acme');
    const agent = await makeAgent(workspace, 'Priya');
    const number = await makePhoneNumber(workspace, '+9190000');
    const outbound = (name: string) =>
      prisma.campaign.create({
        data: {
          workspaceId: workspace.id,
          name,
          status: 'RUNNING',
          agentId: agent.id,
          phoneNumberId: number.id,
          dialNumbers: { create: { phoneNumberId: number.id, position: 0 } },
        },
      });
    const zeta = await outbound('Zeta');
    const alpha = await outbound('Alpha');

    const usage = await usageFor(workspace.id, [number.id]);

    expect(usage.get(number.id)?.map((use) => [use.role, use.campaign_name, use.campaign_id])).toEqual([
      ['outbound', 'Alpha', alpha.id],
      ['outbound', 'Zeta', zeta.id],
    ]);
  });

  it('lists a rotation binding and a legacy-pointer-only binding as two outbound rows', async () => {
    const owner = await makeAccount('owner');
    const workspace = await makeWorkspace(owner, 'Acme');
    const number = await makePhoneNumber(workspace, '+9190000');
    const rotation = await prisma.campaign.create({
      data: {
        workspaceId: workspace.id,
        name: 'A rotation',
        status: 'RUNNING',
        dialNumbers: { create: { phoneNumberId: number.id, position: 0 } },
      },
    });
    const legacy = await prisma.campaign.create({
      data: { workspaceId: workspace.id, name: 'B legacy', status: 'DRAFT', phoneNumberId: number.id },
    });

    const usage = await usageFor(workspace.id, [number.id]);

    expect(usage.get(number.id)?.map((use) => [use.role, use.campaign_id])).toEqual([
      ['outbound', rotation.id],
      ['outbound', legacy.id],
    ]);
  });

  it('breaks a campaign-name tie by id', async () => {
    const owner = await makeAccount('owner');
    const workspace = await makeWorkspace(owner, 'Acme');
    const number = await makePhoneNumber(workspace, '+9190000');
    // Same name twice, inserted in reverse id order, so a name-only sort that
    // falls back on heap order comes out backwards. Only outbound can tie
    // within one number: a number holds at most one inbound claim.
    const outbound = (id: string) =>
      prisma.campaign.create({
        data: {
          id,
          workspaceId: workspace.id,
          name: 'Same',
          status: 'RUNNING',
          dialNumbers: { create: { phoneNumberId: number.id, position: 0 } },
        },
      });
    await outbound('out-b');
    await outbound('out-a');

    const usage = await usageFor(workspace.id, [number.id]);

    expect(usage.get(number.id)?.map((use) => use.campaign_id)).toEqual(['out-a', 'out-b']);
  });

  it('lists the inbound campaign claiming the number, with the claim agent', async () => {
    const owner = await makeAccount('owner');
    const workspace = await makeWorkspace(owner, 'Acme');
    const agent = await makeAgent(workspace, 'Rahul');
    const number = await makePhoneNumber(workspace, '+9190000');
    const campaign = await prisma.campaign.create({
      data: { workspaceId: workspace.id, name: 'Winback', status: 'RUNNING', type: 'INBOUND', agentId: agent.id },
    });
    await prisma.campaignInboundClaim.create({
      data: { phoneNumberId: number.id, campaignId: campaign.id, agentId: agent.id },
    });

    const usage = await usageFor(workspace.id, [number.id]);

    expect(usage.get(number.id)).toEqual([
      {
        campaign_id: campaign.id,
        campaign_name: 'Winback',
        campaign_status: 'RUNNING',
        role: 'inbound',
        agent_id: agent.id,
        agent_name: 'Rahul',
      },
    ]);
  });

  it('names no agent when the claim agent belongs to another workspace', async () => {
    const owner = await makeAccount('owner');
    const workspace = await makeWorkspace(owner, 'Acme');
    const rival = await makeWorkspace(await makeAccount('rival'), 'Rival');
    // Staff moved the agent after the claim was written; the claim's agentId
    // is a plain column and still names it. Neither its id nor its name may
    // reach this workspace.
    const foreign = await makeAgent(rival, 'Rival Desk');
    const number = await makePhoneNumber(workspace, '+9190000');
    const campaign = await prisma.campaign.create({
      data: { workspaceId: workspace.id, name: 'Winback', status: 'RUNNING', type: 'INBOUND' },
    });
    await prisma.campaignInboundClaim.create({
      data: { phoneNumberId: number.id, campaignId: campaign.id, agentId: foreign.id },
    });

    const usage = await usageFor(workspace.id, [number.id]);

    expect(usage.get(number.id)).toEqual([
      {
        campaign_id: campaign.id,
        campaign_name: 'Winback',
        campaign_status: 'RUNNING',
        role: 'inbound',
        agent_id: null,
        agent_name: null,
      },
    ]);
    expect(JSON.stringify([...usage])).not.toContain(foreign.id);
  });

  it('names no agent when the claim agent has been retired', async () => {
    const owner = await makeAccount('owner');
    const workspace = await makeWorkspace(owner, 'Acme');
    // Retired by sync: status set, workspaceId intact, so a workspace-only
    // lookup would still find it. Same rule as the outbound rows.
    const retired = await makeAgent(workspace, 'Old', 'removed');
    const number = await makePhoneNumber(workspace, '+9190000');
    const campaign = await prisma.campaign.create({
      data: { workspaceId: workspace.id, name: 'Winback', status: 'RUNNING', type: 'INBOUND' },
    });
    await prisma.campaignInboundClaim.create({
      data: { phoneNumberId: number.id, campaignId: campaign.id, agentId: retired.id },
    });

    const usage = await usageFor(workspace.id, [number.id]);

    expect(usage.get(number.id)).toEqual([
      {
        campaign_id: campaign.id,
        campaign_name: 'Winback',
        campaign_status: 'RUNNING',
        role: 'inbound',
        agent_id: null,
        agent_name: null,
      },
    ]);
  });

  it('puts outbound before inbound and sorts by campaign name', async () => {
    const owner = await makeAccount('owner');
    const workspace = await makeWorkspace(owner, 'Acme');
    const agent = await makeAgent(workspace, 'Priya');
    const number = await makePhoneNumber(workspace, '+9190000');
    const zeta = await prisma.campaign.create({
      data: {
        workspaceId: workspace.id,
        name: 'Zeta',
        status: 'RUNNING',
        agentId: agent.id,
        phoneNumberId: number.id,
        dialNumbers: { create: { phoneNumberId: number.id, position: 0 } },
      },
    });
    const alpha = await prisma.campaign.create({
      data: { workspaceId: workspace.id, name: 'Alpha', status: 'RUNNING', type: 'INBOUND', agentId: agent.id },
    });
    await prisma.campaignInboundClaim.create({
      data: { phoneNumberId: number.id, campaignId: alpha.id, agentId: agent.id },
    });

    const usage = await usageFor(workspace.id, [number.id]);

    expect(usage.get(number.id)?.map((use) => [use.role, use.campaign_name, use.campaign_id])).toEqual([
      ['outbound', 'Zeta', zeta.id],
      ['inbound', 'Alpha', alpha.id],
    ]);
  });
});
