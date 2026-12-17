import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { prisma } from '../src/lib/prisma.js';
import { truncateAll } from './setup.js';
import { addMember, as, makeAccount, makeAgent, makeWorkspace } from './helpers.js';

/**
 * How much of the campaigns list a caller pays for.
 *
 * The list's per-row aggregates — the outcome mix and the lead buckets — are
 * what the Campaigns page draws, and the lead buckets are the expensive half:
 * they re-read the extraction of every reached call. Every other page that
 * fetches the list does so to fill a campaign picker or count rows, and paid
 * for both aggregates anyway, on every view, until the request timed out.
 *
 * `include` lets a caller say what it draws. With no `include` the list answers
 * exactly as it always has, so a dashboard still on the old build keeps working
 * while the two deploy.
 *
 * The lead buckets move to their own readout, computed once per workspace and
 * shared by every viewer, so a refresh is not another full computation.
 */

const app = createApp();
const ALICE = as('user_alice', 'alice@pineyard.test');

let seq = 0;

async function seedWorkspace() {
  const alice = await makeAccount('alice');
  const workspace = await makeWorkspace(alice, 'A Co');
  const agent = await makeAgent(workspace, 'Caller');

  const sorting = await prisma.campaign.create({
    data: {
      workspaceId: workspace.id,
      name: 'Sorting',
      agentId: agent.id,
      leadBucketKey: 'lead_stage',
      wonBuckets: ['Hot'],
    },
  });
  const plain = await prisma.campaign.create({
    data: { workspaceId: workspace.id, name: 'Plain', agentId: agent.id },
  });

  return { alice, workspace, sorting, plain };
}

/** One contact on `campaignId` whose one dial reached somebody and extracted `stage`. */
async function reachedLead(
  ctx: Awaited<ReturnType<typeof seedWorkspace>>,
  campaignId: string,
  stage: string,
) {
  seq += 1;
  const contact = await prisma.contact.create({
    data: { workspaceId: ctx.workspace.id, phone: `+9198766${String(10000 + seq).slice(-5)}` },
  });
  const link = await prisma.campaignContact.create({ data: { campaignId, contactId: contact.id } });
  await prisma.callAttempt.create({
    data: {
      campaignId,
      campaignContactId: link.id,
      workspaceId: ctx.workspace.id,
      accountId: ctx.alice.id,
      attemptNo: 1,
      status: 'COMPLETED',
      disposition: 'completed',
      extraction: { lead_stage: stage },
    },
  });
}

const byName = (campaigns: { name: string }[], name: string) =>
  campaigns.find((c) => c.name === name) as Record<string, unknown>;

beforeEach(async () => {
  await truncateAll();
});

describe('GET /api/workspaces/:id/campaigns?include=', () => {
  it('answers with no aggregates for include=none, but still counts contacts', async () => {
    const ctx = await seedWorkspace();
    await reachedLead(ctx, ctx.sorting.id, 'Hot');

    const res = await request(app)
      .get(`/api/workspaces/${ctx.workspace.id}/campaigns?include=none`)
      .set(...ALICE);

    expect(res.status).toBe(200);
    const sorting = byName(res.body.data.campaigns, 'Sorting');
    expect(sorting).toMatchObject({ name: 'Sorting', contactCount: 1 });
    expect(sorting).not.toHaveProperty('outcomes');
    expect(sorting).not.toHaveProperty('leadBuckets');
  });

  it('answers with the outcome mix and no lead buckets for include=outcomes', async () => {
    const ctx = await seedWorkspace();
    await reachedLead(ctx, ctx.sorting.id, 'Hot');

    const res = await request(app)
      .get(`/api/workspaces/${ctx.workspace.id}/campaigns?include=outcomes`)
      .set(...ALICE);

    expect(res.status).toBe(200);
    const sorting = byName(res.body.data.campaigns, 'Sorting');
    expect(sorting.outcomes).toMatchObject({ connect: { connected: 1 } });
    expect(sorting).not.toHaveProperty('leadBuckets');
  });

  it('keeps the status filter alongside include', async () => {
    const ctx = await seedWorkspace();
    await prisma.campaign.update({ where: { id: ctx.plain.id }, data: { status: 'RUNNING' } });

    const res = await request(app)
      .get(`/api/workspaces/${ctx.workspace.id}/campaigns?status=RUNNING&include=none`)
      .set(...ALICE);

    expect(res.status).toBe(200);
    expect(res.body.data.campaigns.map((c: { name: string }) => c.name)).toEqual(['Plain']);
  });

  it('answers exactly as before when include is absent', async () => {
    const ctx = await seedWorkspace();
    await reachedLead(ctx, ctx.sorting.id, 'Hot');

    const res = await request(app).get(`/api/workspaces/${ctx.workspace.id}/campaigns`).set(...ALICE);

    expect(res.status).toBe(200);
    const sorting = byName(res.body.data.campaigns, 'Sorting');
    expect(sorting.outcomes).toMatchObject({ connect: { connected: 1 } });
    expect(sorting.leadBuckets).toMatchObject({ key: 'lead_stage', bucketed: 1, won: 1 });
  });

  it('rejects an include it does not know', async () => {
    const ctx = await seedWorkspace();

    const res = await request(app)
      .get(`/api/workspaces/${ctx.workspace.id}/campaigns?include=everything`)
      .set(...ALICE);

    expect(res.status).toBe(400);
  });
});

describe('GET /api/workspaces/:id/campaigns/lead-buckets', () => {
  it('reports every campaign’s buckets exactly as the full list does', async () => {
    const ctx = await seedWorkspace();
    await reachedLead(ctx, ctx.sorting.id, 'Hot');
    await reachedLead(ctx, ctx.sorting.id, 'cold');
    await reachedLead(ctx, ctx.plain.id, 'Hot');

    const full = await request(app).get(`/api/workspaces/${ctx.workspace.id}/campaigns`).set(...ALICE);
    const res = await request(app)
      .get(`/api/workspaces/${ctx.workspace.id}/campaigns/lead-buckets`)
      .set(...ALICE);

    expect(res.status).toBe(200);
    expect(res.body.data.leadBuckets[ctx.sorting.id]).toEqual(
      byName(full.body.data.campaigns, 'Sorting').leadBuckets,
    );
    expect(res.body.data.leadBuckets[ctx.plain.id]).toEqual(
      byName(full.body.data.campaigns, 'Plain').leadBuckets,
    );
    expect(Date.parse(res.body.data.computedAt)).not.toBeNaN();
    expect(res.body.data.refreshing).toBe(false);
  });

  it('serves the shared result to the next viewer instead of computing again', async () => {
    const ctx = await seedWorkspace();
    await reachedLead(ctx, ctx.sorting.id, 'Hot');

    const url = `/api/workspaces/${ctx.workspace.id}/campaigns/lead-buckets`;
    const first = await request(app).get(url).set(...ALICE);
    await reachedLead(ctx, ctx.sorting.id, 'Hot');
    const second = await request(app).get(url).set(...ALICE);

    expect(first.body.data.leadBuckets[ctx.sorting.id].bucketed).toBe(1);
    expect(second.body.data.leadBuckets[ctx.sorting.id].bucketed).toBe(1);
    expect(second.body.data.computedAt).toBe(first.body.data.computedAt);
  });

  it('recomputes at once when a campaign changes what it sorts by', async () => {
    const ctx = await seedWorkspace();
    await reachedLead(ctx, ctx.sorting.id, 'Hot');

    const url = `/api/workspaces/${ctx.workspace.id}/campaigns/lead-buckets`;
    await request(app).get(url).set(...ALICE);
    await prisma.campaign.update({ where: { id: ctx.sorting.id }, data: { leadBucketKey: 'budget' } });
    const res = await request(app).get(url).set(...ALICE);

    expect(res.body.data.leadBuckets[ctx.sorting.id]).toMatchObject({ key: 'budget', bucketed: 0 });
  });

  it('includes a campaign created after the shared result was computed', async () => {
    const ctx = await seedWorkspace();
    const url = `/api/workspaces/${ctx.workspace.id}/campaigns/lead-buckets`;
    await request(app).get(url).set(...ALICE);

    const later = await prisma.campaign.create({
      data: { workspaceId: ctx.workspace.id, name: 'Later', leadBucketKey: 'lead_stage' },
    });
    const res = await request(app).get(url).set(...ALICE);

    expect(res.body.data.leadBuckets[later.id]).toMatchObject({ key: 'lead_stage', bucketed: 0 });
  });

  it('is open to a MEMBER, like the list', async () => {
    const ctx = await seedWorkspace();
    const bob = await makeAccount('bob');
    await addMember(ctx.workspace, bob, 'MEMBER');

    const res = await request(app)
      .get(`/api/workspaces/${ctx.workspace.id}/campaigns/lead-buckets`)
      .set(...as('user_bob', 'bob@pineyard.test'));

    expect(res.status).toBe(200);
  });

  it('403s a workspace the caller is not a member of', async () => {
    const ctx = await seedWorkspace();
    await makeAccount('bob');

    const res = await request(app)
      .get(`/api/workspaces/${ctx.workspace.id}/campaigns/lead-buckets`)
      .set(...as('user_bob', 'bob@pineyard.test'));

    expect(res.status).toBe(403);
  });
});
