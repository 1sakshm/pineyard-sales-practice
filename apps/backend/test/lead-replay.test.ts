import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { CampaignStatus, CampaignType, Prisma, Workspace } from '@prisma/client';
import { createApp } from '../src/app.js';
import { prisma } from '../src/lib/prisma.js';
import { generateApiKey, generateHookToken } from '../src/lib/apiKeys.js';
import { logger } from '../src/lib/logger.js';
import {
  LEAD_PAYLOAD_SETTLE_MS,
  LEAD_REPLAY_BATCH,
  pruneLeadPayloads,
  replayLeadPayloads,
} from '../src/services/leadIntake.js';
import { truncateAll } from './setup.js';
import { addMember, as, makeAccount, makeWorkspace } from './helpers.js';

/**
 * Every lead request a campaign takes is kept for 30 days, so a lead the
 * campaign refused — a mapping reading the wrong field, a broken mapping — can
 * be replayed once the campaign is fixed.
 *
 * The properties it protects: the body is kept on both doors, settled as
 * rejected or not by what the request did; a skip rule is a choice, not a
 * rejection; nothing is kept for a campaign that could never take the lead;
 * keeping it never fails a push; a replay goes through the same intake a live
 * lead does, so it never adds anybody twice, keeps no sample and no second
 * payload, and leaves a payload still refused in the count for the next fix.
 */

vi.mock('../src/adapter/vocobase.js', () => ({
  voicelinkCallReady: vi.fn(async () => ({ ready: true, readiness: { state: 'READY', issues: [] } })),
  startCall: vi.fn(),
  getConcurrency: vi.fn(),
  getCall: vi.fn(),
  listExtractionSets: vi.fn(async () => ({ extraction_sets: [] })),
  createExtractionSet: vi.fn(),
  listAgentExtractionSets: vi.fn(async () => ({ extraction_sets: [] })),
  attachAgentExtractionSet: vi.fn(),
  detachAgentExtractionSet: vi.fn(),
  getAgent: vi.fn(async () => ({ extraction_enabled: true })),
  updateAgent: vi.fn(),
}));

const app = createApp();
const ALICE = as('user_alice', 'alice@pineyard.test');
const BOB = as('user_bob', 'bob@pineyard.test');
const DAY_MS = 24 * 60 * 60 * 1000;

/** What LeadSquared sent on 2026-10-31, reduced. */
function lsq(phone: string, extra: Record<string, unknown> = {}) {
  return { Current: { Phone: `+91-${phone}`, FirstName: 'Lead', ProspectID: `p-${phone}`, ...extra } };
}

/** The mapping the campaign had that night: a field LeadSquared does not send. */
const WRONG = {
  listPath: null,
  fields: { phone: ['phoneNumber'], name: ['name'] },
  variables: {},
  skipIf: [{ path: 'Current.DoNotCall', op: 'equals', value: '1' }],
};
const RIGHT = {
  listPath: null,
  fields: { phone: ['Current.Phone'], name: ['Current.FirstName'] },
  variables: { crm_id: ['Current.ProspectID'] },
  skipIf: [{ path: 'Current.DoNotCall', op: 'equals', value: '1' }],
};

beforeEach(async () => {
  await truncateAll();
  vi.restoreAllMocks();
});

async function setup(
  campaign: {
    status?: CampaignStatus;
    type?: CampaignType;
    stoppedAt?: Date;
    leadMapping?: Prisma.InputJsonValue;
  } = {},
) {
  const alice = await makeAccount('alice');
  const ws = await makeWorkspace(alice, 'A Co');
  const row = await prisma.campaign.create({
    data: { workspaceId: ws.id, name: 'Intake', status: 'DRAFT', leadMapping: WRONG, ...campaign },
  });
  const { token, tokenHash, lastFour } = generateHookToken();
  await prisma.campaignLeadHook.create({
    data: { campaignId: row.id, tokenHash, lastFour, createdByAccountId: alice.id },
  });
  return { ws, campaign: row, token, base: `/api/workspaces/${ws.id}/campaigns/${row.id}` };
}

async function keyFor(workspace: Workspace) {
  const { key, keyHash, lastFour } = generateApiKey();
  await prisma.apiKey.create({
    data: { workspaceId: workspace.id, name: 'CRM', keyHash, lastFour, createdByAccountId: workspace.ownerAccountId },
  });
  return key;
}

function hook(token: string, body: unknown) {
  return request(app).post(`/api/v1/hooks/${token}`).send(body as object);
}

function payloads(campaignId: string) {
  return prisma.leadPayload.findMany({ where: { campaignId }, orderBy: { receivedAt: 'asc' } });
}

async function fixMapping(campaignId: string) {
  await prisma.campaign.update({ where: { id: campaignId }, data: { leadMapping: RIGHT } });
}

describe('keeping every lead request', () => {
  it('keeps a refused lead whole, marked rejected with the reason', async () => {
    const { campaign, token } = await setup();

    const res = await hook(token, lsq('8100000075'));

    expect(res.status).toBe(200);
    const [row, ...rest] = await payloads(campaign.id);
    expect(rest).toEqual([]);
    expect(row).toMatchObject({ via: 'HOOK', rejected: true, firstReason: 'PHONE_NOT_FOUND', replayCount: 0 });
    expect(row!.body).toEqual(lsq('8100000075'));
  });

  it('keeps an accepted lead too, marked not rejected', async () => {
    const { campaign, token } = await setup({ leadMapping: RIGHT });

    await hook(token, lsq('8100000075'));

    expect(await payloads(campaign.id)).toMatchObject([{ rejected: false, firstReason: null }]);
  });

  it('does not call a lead a skip rule matched rejected', async () => {
    const { campaign, token } = await setup({ leadMapping: RIGHT });

    await hook(token, lsq('8100000075', { DoNotCall: '1' }));

    expect(await payloads(campaign.id)).toMatchObject([{ rejected: false }]);
  });

  it('keeps the keyed door too, including a body it answers 400', async () => {
    const { ws, campaign } = await setup({ leadMapping: { ...RIGHT, listPath: 'leads' } });
    const key = await keyFor(ws);

    const res = await request(app)
      .post(`/api/v1/campaigns/${campaign.id}/leads`)
      .set('Authorization', `Bearer ${key}`)
      .send({ nope: true });

    expect(res.status).toBe(400);
    expect(await payloads(campaign.id)).toMatchObject([
      { via: 'KEY', rejected: true, firstReason: 'NO_LEADS', body: { nope: true } },
    ]);
  });

  it('keeps a request the stored mapping could not read at all', async () => {
    const { campaign, token } = await setup({ leadMapping: { fields: {} } });

    await hook(token, lsq('8100000075'));

    expect(await payloads(campaign.id)).toMatchObject([{ rejected: true, firstReason: 'LEAD_MAPPING_INVALID' }]);
  });

  it('keeps nothing for a campaign that could never take the lead, or a body with nothing in it', async () => {
    const { campaign, token } = await setup({ type: 'INBOUND' });
    await hook(token, lsq('8100000075'));
    await hook(token, {});
    await prisma.campaign.update({
      where: { id: campaign.id },
      data: { type: 'OUTBOUND', stoppedAt: new Date(), status: 'STOPPED' },
    });
    await hook(token, lsq('8100000075'));

    expect(await prisma.leadPayload.count()).toBe(0);
  });

  it('does not fail the push when the payload cannot be kept, and logs no body', async () => {
    const { campaign, token } = await setup({ leadMapping: RIGHT });
    vi.spyOn(prisma.leadPayload, 'create').mockRejectedValueOnce(
      Object.assign(new Error('insert failed: +918100000075'), { code: 'P2000' }),
    );
    const error = vi.spyOn(logger, 'error');

    const res = await hook(token, lsq('8100000075'));

    expect(res.body.data).toMatchObject({ added: 1 });
    expect(await prisma.campaignContact.count({ where: { campaignId: campaign.id } })).toBe(1);
    expect(error).toHaveBeenCalledWith(
      { campaignId: campaign.id, code: 'P2000' },
      'lead intake: could not keep the lead payload',
    );
    expect(JSON.stringify(error.mock.calls)).not.toContain('8100000075');
  });
});

describe('what counts as rejected', () => {
  it('does not call a request rejected when some of its leads were taken', async () => {
    const { ws, campaign } = await setup({ leadMapping: { ...RIGHT, listPath: 'leads' } });
    const key = await keyFor(ws);

    await request(app)
      .post(`/api/v1/campaigns/${campaign.id}/leads`)
      .set('Authorization', `Bearer ${key}`)
      .send({ leads: [lsq('8100000001'), { Current: { Phone: 'not a number' } }] });

    // Replaying it would re-write the lead it did take from an old body.
    expect(await payloads(campaign.id)).toMatchObject([{ rejected: false }]);
  });

  it('does not call a request rejected when it failed after its leads were in', async () => {
    const { campaign, token } = await setup({ leadMapping: RIGHT });
    // The re-read after the commit: the leads are in, the request then 500s.
    vi.spyOn(prisma.campaign, 'findUniqueOrThrow').mockRejectedValueOnce(
      Object.assign(new Error('connection lost'), { code: 'P1017' }),
    );

    await hook(token, lsq('8100000075'));

    expect(await prisma.campaignContact.count({ where: { campaignId: campaign.id } })).toBe(1);
    expect(await payloads(campaign.id)).toMatchObject([{ rejected: false, firstReason: 'INTERNAL_ERROR' }]);
  });

  it('keeps a request that fails before taking anybody rejected, for a replay', async () => {
    const { campaign, token } = await setup({ leadMapping: RIGHT });
    // The library upsert, before the core commits anybody.
    vi.spyOn(prisma.contact, 'findMany').mockRejectedValueOnce(
      Object.assign(new Error('connection lost'), { code: 'P1017' }),
    );

    await hook(token, lsq('8100000075'));

    expect(await prisma.campaignContact.count({ where: { campaignId: campaign.id } })).toBe(0);
    expect(await payloads(campaign.id)).toMatchObject([{ rejected: true, firstReason: 'INTERNAL_ERROR' }]);
    expect((await payloads(campaign.id))[0]!.settledAt).not.toBeNull();
  });
});

describe('payload retention', () => {
  it('deletes payloads 30 days old or older, and keeps younger ones', async () => {
    const { campaign } = await setup();
    const now = new Date('2026-11-01T12:00:00Z');
    const at = (ms: number) =>
      prisma.leadPayload.create({
        data: { campaignId: campaign.id, via: 'HOOK', body: {}, receivedAt: new Date(now.getTime() - ms) },
      });
    await at(31 * DAY_MS);
    await at(30 * DAY_MS);
    const young = await at(30 * DAY_MS - 60_000);

    expect(await pruneLeadPayloads(now)).toBe(2);
    expect((await prisma.leadPayload.findMany()).map((p) => p.id)).toEqual([young.id]);
  });
});

describe('replaying rejected leads', () => {
  it('counts what a replay would take, by window', async () => {
    const { campaign, token, base } = await setup();
    await hook(token, lsq('8100000001'));
    await hook(token, lsq('8100000002'));
    const old = await prisma.leadPayload.findFirstOrThrow({ where: { campaignId: campaign.id } });
    await prisma.leadPayload.update({ where: { id: old.id }, data: { receivedAt: new Date(Date.now() - 3 * DAY_MS) } });

    const day = await request(app).get(`${base}/lead-replay?days=1`).set(...ALICE);
    const week = await request(app).get(`${base}/lead-replay?days=7`).set(...ALICE);

    expect(day.status).toBe(200);
    expect(day.body.data).toMatchObject({ days: 1, rejected: 1, batch: LEAD_REPLAY_BATCH });
    expect(typeof day.body.data.since).toBe('string');
    expect(week.body.data).toMatchObject({ days: 7, rejected: 2 });
  });

  it('adds the leads once the mapping is fixed, through the same intake', async () => {
    const { campaign, token, base } = await setup();
    await hook(token, lsq('8100000001'));
    await hook(token, lsq('8100000002'));
    await fixMapping(campaign.id);
    const sampleBefore = await prisma.campaignLeadSample.findUniqueOrThrow({ where: { campaignId: campaign.id } });

    const res = await request(app).post(`${base}/lead-replay`).set(...ALICE).send({ days: 1 });

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ replayed: 2, added: 2, duplicates: 0, stillRejected: 0, remaining: 0 });
    const links = await prisma.campaignContact.findMany({
      where: { campaignId: campaign.id },
      include: { contact: true },
    });
    expect(links.map((l) => l.contact.phone).sort()).toEqual(['+918100000001', '+918100000002']);
    expect(links.every((l) => l.source === 'API')).toBe(true);
    expect(links[0]!.contact.metadata).toMatchObject({ crm_id: expect.stringMatching(/^p-/) });

    // Settled, not duplicated; logged as a replay; the sample left alone.
    expect(await payloads(campaign.id)).toMatchObject([
      { rejected: false, firstReason: null, replayCount: 1, replayedAt: expect.any(Date) },
      { rejected: false, firstReason: null, replayCount: 1, replayedAt: expect.any(Date) },
    ]);
    const replays = await prisma.leadDelivery.findMany({ where: { campaignId: campaign.id, via: 'REPLAY' } });
    expect(replays).toMatchObject([{ leads: 2, added: 2, duplicates: 0, invalid: 0, firstReason: null }]);
    const sampleAfter = await prisma.campaignLeadSample.findUniqueOrThrow({ where: { campaignId: campaign.id } });
    expect(sampleAfter.receivedAt).toEqual(sampleBefore.receivedAt);
  });

  it('never adds anybody twice, and a second replay has nothing to do', async () => {
    const { campaign, token, base } = await setup();
    await hook(token, lsq('8100000001'));
    await hook(token, lsq('8100000001'));
    await fixMapping(campaign.id);

    const first = await request(app).post(`${base}/lead-replay`).set(...ALICE).send({ days: 1 });
    const second = await request(app).post(`${base}/lead-replay`).set(...ALICE).send({ days: 1 });

    expect(first.body.data).toMatchObject({ replayed: 2, added: 1, duplicates: 1 });
    expect(second.body.data).toMatchObject({ replayed: 0, added: 0 });
    expect(await prisma.campaignContact.count({ where: { campaignId: campaign.id } })).toBe(1);
  });

  it('leaves a payload still refused in the count, for the next fix', async () => {
    const { campaign, token, base } = await setup();
    await hook(token, lsq('8100000001'));

    const res = await request(app).post(`${base}/lead-replay`).set(...ALICE).send({ days: 1 });

    expect(res.body.data).toMatchObject({ replayed: 1, added: 0, stillRejected: 1, remaining: 0 });
    expect(await payloads(campaign.id)).toMatchObject([
      { rejected: true, firstReason: 'PHONE_NOT_FOUND', replayCount: 1 },
    ]);
    const count = await request(app).get(`${base}/lead-replay?days=1`).set(...ALICE);
    expect(count.body.data.rejected).toBe(1);
  });

  it('takes the oldest first, a batch at a time, and says what remains', async () => {
    const { campaign, base } = await setup({ leadMapping: RIGHT });
    const now = Date.now();
    await prisma.leadPayload.createMany({
      data: Array.from({ length: LEAD_REPLAY_BATCH + 2 }, (_, i) => ({
        campaignId: campaign.id,
        via: 'HOOK' as const,
        body: lsq(String(8100000000 + i)),
        receivedAt: new Date(now - (LEAD_REPLAY_BATCH + 2 - i) * 1000),
        settledAt: new Date(now),
      })),
    });

    const res = await request(app).post(`${base}/lead-replay`).set(...ALICE).send({ days: 1 });

    expect(res.body.data).toMatchObject({ replayed: LEAD_REPLAY_BATCH, added: LEAD_REPLAY_BATCH, remaining: 2 });
    const left = await prisma.leadPayload.findMany({ where: { campaignId: campaign.id, rejected: true } });
    expect(left.map((p) => (p.body as { Current: { Phone: string } }).Current.Phone).sort()).toEqual([
      `+91-${8100000000 + LEAD_REPLAY_BATCH}`,
      `+91-${8100000000 + LEAD_REPLAY_BATCH + 1}`,
    ]);
  }, 60_000);

  it('reaches newer payloads before ones it already replayed and could not take', async () => {
    const { campaign, token, ws } = await setup();
    await hook(token, lsq('8100000001'));
    await hook(token, lsq('8100000002'));
    const since = new Date(Date.now() - DAY_MS);
    // Both refused again: the mapping is still wrong.
    await replayLeadPayloads({ workspaceId: ws.id, campaignId: campaign.id, since, batch: 2 });
    await hook(token, lsq('8100000003'));
    await fixMapping(campaign.id);

    const res = await replayLeadPayloads({ workspaceId: ws.id, campaignId: campaign.id, since, batch: 1 });

    expect(res).toMatchObject({ replayed: 1, added: 1, remaining: 2 });
    const phones = await prisma.contact.findMany({ select: { phone: true } });
    expect(phones).toEqual([{ phone: '+918100000003' }]);
  });

  it('keeps the real deliveries in the log: one row for the whole replay', async () => {
    const { campaign, token, base } = await setup();
    for (let i = 0; i < 25; i++) await hook(token, lsq(String(8100000100 + i)));
    await fixMapping(campaign.id);

    await request(app).post(`${base}/lead-replay`).set(...ALICE).send({ days: 1 });

    const log = await prisma.leadDelivery.findMany({ where: { campaignId: campaign.id } });
    expect(log.filter((d) => d.via === 'REPLAY')).toMatchObject([{ leads: 25, added: 25 }]);
    expect(log.filter((d) => d.via === 'HOOK').length).toBe(19);
  });

  it('carries on past a payload that fails unexpectedly, and says so on it', async () => {
    const { campaign, token, ws } = await setup();
    await hook(token, lsq('8100000001'));
    await hook(token, lsq('8100000002'));
    await fixMapping(campaign.id);
    const real = prisma.campaign.findFirst.bind(prisma.campaign);
    let calls = 0;
    vi.spyOn(prisma.campaign, 'findFirst').mockImplementation(((args: never) => {
      calls += 1;
      if (calls === 1) return Promise.reject(Object.assign(new Error('pool timeout'), { code: 'P2024' }));
      return real(args);
    }) as never);

    const res = await replayLeadPayloads({ workspaceId: ws.id, campaignId: campaign.id, since: new Date(0) });

    expect(res).toMatchObject({ replayed: 2, added: 1, stillRejected: 1 });
    expect(await payloads(campaign.id)).toMatchObject([
      { rejected: true, firstReason: 'INTERNAL_ERROR' },
      { rejected: false },
    ]);
  });

  it('leaves a request still running alone, and takes one that died mid-way once it is old enough', async () => {
    const { ws, campaign, base } = await setup({ leadMapping: RIGHT });
    // Kept, not yet settled: a live push still in its parse and writes.
    const row = await prisma.leadPayload.create({
      data: { campaignId: campaign.id, via: 'HOOK', body: lsq('8100000075') },
    });

    const count = await request(app).get(`${base}/lead-replay?days=1`).set(...ALICE);
    expect(count.body.data.rejected).toBe(0);
    const res = await replayLeadPayloads({ workspaceId: ws.id, campaignId: campaign.id, since: new Date(0) });
    expect(res).toMatchObject({ replayed: 0, remaining: 0 });
    expect(await payloads(campaign.id)).toMatchObject([{ replayCount: 0, settledAt: null }]);

    // Still unsettled past the settle window: the request died, so it is replayable.
    await prisma.leadPayload.update({
      where: { id: row.id },
      data: { receivedAt: new Date(Date.now() - LEAD_PAYLOAD_SETTLE_MS - 1000) },
    });
    const again = await replayLeadPayloads({ workspaceId: ws.id, campaignId: campaign.id, since: new Date(0) });
    expect(again).toMatchObject({ replayed: 1, added: 1 });
    expect(await payloads(campaign.id)).toMatchObject([{ rejected: false, replayCount: 1 }]);
  });

  it('does not fail the replay when a payload cannot be settled afterwards', async () => {
    const { campaign, token, ws } = await setup();
    await hook(token, lsq('8100000001'));
    await fixMapping(campaign.id);
    vi.spyOn(prisma.leadPayload, 'update').mockRejectedValueOnce(
      Object.assign(new Error('connection lost'), { code: 'P1017' }),
    );
    const error = vi.spyOn(logger, 'error');

    const res = await replayLeadPayloads({ workspaceId: ws.id, campaignId: campaign.id, since: new Date(0) });

    expect(res).toMatchObject({ replayed: 1, added: 1 });
    expect(await prisma.leadDelivery.count({ where: { campaignId: campaign.id, via: 'REPLAY' } })).toBe(1);
    expect(error).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'P1017' }),
      'lead intake: could not settle a replayed payload',
    );
  });

  it('stops when its time is up, and says what remains', async () => {
    const { campaign, token, ws } = await setup();
    await hook(token, lsq('8100000001'));
    await hook(token, lsq('8100000002'));
    await fixMapping(campaign.id);

    const res = await replayLeadPayloads({
      workspaceId: ws.id,
      campaignId: campaign.id,
      since: new Date(0),
      budgetMs: 0,
    });

    expect(res).toMatchObject({ replayed: 1, remaining: 1 });
  });

  it('refuses a second replay of the same campaign while one is running', async () => {
    const { campaign, token, base } = await setup();
    await hook(token, lsq('8100000001'));

    const [a, b] = await Promise.all([
      request(app).post(`${base}/lead-replay`).set(...ALICE).send({ days: 1 }),
      request(app).post(`${base}/lead-replay`).set(...ALICE).send({ days: 1 }),
    ]);

    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const refused = a.status === 409 ? a : b;
    expect(refused.body.error.code).toBe('LEAD_REPLAY_IN_PROGRESS');
    expect(await payloads(campaign.id)).toMatchObject([{ replayCount: 1 }]);
  });

  it('only replays inside the window asked for', async () => {
    const { campaign, token, base } = await setup();
    await hook(token, lsq('8100000001'));
    await prisma.leadPayload.updateMany({ data: { receivedAt: new Date(Date.now() - 2 * DAY_MS) } });
    await fixMapping(campaign.id);

    const res = await request(app).post(`${base}/lead-replay`).set(...ALICE).send({ days: 1 });

    expect(res.body.data).toMatchObject({ replayed: 0 });
  });

  it('refuses a window it does not offer', async () => {
    const { base } = await setup();

    for (const days of [0, 2, 31, '7', null]) {
      const res = await request(app).post(`${base}/lead-replay`).set(...ALICE).send({ days });
      expect(res.status, String(days)).toBe(400);
    }
    expect((await request(app).get(`${base}/lead-replay?days=3`).set(...ALICE)).status).toBe(400);
  });

  it('refuses a stopped campaign with 409 and replays nothing', async () => {
    const { campaign, token, base } = await setup();
    await hook(token, lsq('8100000001'));
    await prisma.campaign.update({ where: { id: campaign.id }, data: { stoppedAt: new Date(), status: 'STOPPED' } });

    const res = await request(app).post(`${base}/lead-replay`).set(...ALICE).send({ days: 1 });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('CAMPAIGN_CONTACTS_LOCKED');
    expect(await payloads(campaign.id)).toMatchObject([{ replayCount: 0 }]);
  });

  it('is ADMIN only, and 404 for another workspace', async () => {
    const { ws, campaign, base } = await setup();
    await addMember(ws, await makeAccount('bob'), 'MEMBER');
    const outsider = await makeAccount('carol');
    const other = await makeWorkspace(outsider, 'C Co');
    const CAROL = as('user_carol', 'carol@pineyard.test');

    expect((await request(app).get(`${base}/lead-replay?days=1`).set(...BOB)).status).toBe(403);
    expect((await request(app).post(`${base}/lead-replay`).set(...BOB).send({ days: 1 })).status).toBe(403);
    const foreign = `/api/workspaces/${other.id}/campaigns/${campaign.id}/lead-replay`;
    expect((await request(app).get(`${foreign}?days=1`).set(...CAROL)).status).toBe(404);
    expect((await request(app).post(foreign).set(...CAROL).send({ days: 1 })).status).toBe(404);
  });
});
