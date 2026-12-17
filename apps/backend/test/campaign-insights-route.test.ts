import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { Campaign, Prisma, Workspace } from '@prisma/client';
import { createApp } from '../src/app.js';
import { prisma, prismaReports } from '../src/lib/prisma.js';
import { truncateAll } from './setup.js';
import { as, makeAccount, makePhoneNumber, makeWorkspace } from './helpers.js';
import {
  INSIGHTS_CACHE_MAX_CAMPAIGNS,
  INSIGHTS_CACHE_TTL_MS,
  buildCampaignInsights,
  clearInsightsCache,
} from '../src/services/campaignInsights.js';

/**
 * The campaign Analytics tab's one payload.
 *
 * Seeded like the Moomba campaign: a lead-bucket key whose answers are HOT /
 * WARM / COLD / NOT INTERESTED, the first two won, in Asia/Kolkata — so every
 * date and hour below is written in IST and converted, and a test that got the
 * zone wrong would put a call on the wrong day.
 */

const app = createApp();
const auth = as('user_owner', 'owner@pineyard.test');

beforeEach(async () => {
  await truncateAll();
  clearInsightsCache();
});

let seq = 0;

type CampaignFields = Partial<Omit<Prisma.CampaignUncheckedCreateInput, 'workspaceId' | 'name'>>;

async function setup(fields: CampaignFields = {}) {
  const owner = await makeAccount('owner');
  const ws = await makeWorkspace(owner, 'Moomba');
  const campaign = await prisma.campaign.create({
    data: {
      workspaceId: ws.id,
      name: 'Outbound',
      status: 'RUNNING',
      timezone: 'Asia/Kolkata',
      leadBucketKey: 'disposition',
      wonBuckets: ['HOT', 'WARM'],
      ...fields,
    },
  });
  return { owner, ws, campaign };
}

/** An instant given as an IST wall-clock time. */
function ist(date: string, hour = 11, minute = 0): Date {
  return new Date(`${date}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00+05:30`);
}

async function lead(
  ws: Workspace,
  campaign: Campaign,
  fields: { createdAt?: Date; name?: string; metadata?: object; phone?: string } = {},
) {
  seq += 1;
  const contact = await prisma.contact.create({
    data: {
      workspaceId: ws.id,
      phone: fields.phone ?? `+9198765${String(10000 + seq).padStart(5, '0')}`,
      name: fields.name,
      metadata: fields.metadata ?? {},
    },
  });
  return prisma.campaignContact.create({
    data: {
      campaignId: campaign.id,
      contactId: contact.id,
      createdAt: fields.createdAt ?? ist('2026-09-01', 9),
    },
  });
}

async function dial(
  ws: Workspace,
  accountId: string,
  cc: { id: string; campaignId: string },
  attemptNo: number,
  fields: {
    at?: Date;
    disposition?: string | null;
    bucket?: string;
    durationSecs?: number;
    refused?: boolean;
    variables?: object;
    transcript?: object[];
    sessionId?: string;
  } = {},
) {
  const at = fields.at ?? new Date(Date.UTC(2026, 8, 20, 5, attemptNo));
  return prisma.callAttempt.create({
    data: {
      workspaceId: ws.id,
      accountId,
      campaignId: cc.campaignId,
      campaignContactId: cc.id,
      attemptNo,
      startedAt: at,
      status: fields.refused ? 'FAILED' : 'COMPLETED',
      launchError: fields.refused ? 'refused' : null,
      resolvedAt: at,
      disposition: fields.disposition === undefined ? (fields.bucket ? 'completed' : 'no_answer') : fields.disposition,
      durationSecs: fields.durationSecs ?? 0,
      extraction: fields.bucket ? { disposition: fields.bucket } : undefined,
      variables: fields.variables,
      transcript: fields.transcript,
      upstreamSessionId: fields.sessionId,
    },
  });
}

async function charge(ws: Workspace, accountId: string, attempt: { id: string }, credits: number) {
  await prisma.creditTransaction.create({
    data: {
      accountId,
      workspaceId: ws.id,
      callAttemptId: attempt.id,
      amount: -BigInt(Math.round(credits * 10_000)),
      type: 'CALL_USAGE',
      reference: attempt.id,
    },
  });
}

const url = (ws: Workspace, campaign: Campaign, query = '') =>
  `/api/workspaces/${ws.id}/campaigns/${campaign.id}/insights${query}`;

async function insights(ws: Workspace, campaign: Campaign, query = '') {
  const res = await request(app).get(url(ws, campaign, query)).set(...auth);
  expect(res.status).toBe(200);
  expect(res.body.success).toBe(true);
  return res.body.data;
}

/**
 * Five leads across the four tiers, plus the two kinds of nothing:
 *
 * - A: no answer, then HOT (spend 1.00 + 2.00)
 * - B: COLD (spend 0.50)
 * - C: WARM, then NOT INTERESTED — best-ever is WARM
 * - D: a refused claim (not a dial), then no answer
 * - E: never dialled
 */
async function moomba() {
  const ctx = await setup();
  const { owner, ws, campaign } = ctx;
  const a = await lead(ws, campaign);
  const b = await lead(ws, campaign);
  const c = await lead(ws, campaign);
  const d = await lead(ws, campaign);
  const e = await lead(ws, campaign);

  await charge(ws, owner.id, await dial(ws, owner.id, a, 1), 1);
  await charge(ws, owner.id, await dial(ws, owner.id, a, 2, { bucket: 'HOT', durationSecs: 90 }), 2);
  await charge(ws, owner.id, await dial(ws, owner.id, b, 1, { bucket: 'COLD', durationSecs: 40 }), 0.5);
  await dial(ws, owner.id, c, 1, { bucket: 'WARM', durationSecs: 61 });
  await dial(ws, owner.id, c, 2, { bucket: 'NOT INTERESTED', durationSecs: 20 });
  await dial(ws, owner.id, d, 1, { refused: true, disposition: null });
  await dial(ws, owner.id, d, 2);

  return { ...ctx, a, b, c, d, e };
}

describe('GET /campaigns/:cid/insights — access', () => {
  it('answers 403 to somebody who is not a member', async () => {
    const { ws, campaign } = await setup();
    await makeAccount('stranger');

    const res = await request(app).get(url(ws, campaign)).set(...as('user_stranger', 'stranger@pineyard.test'));
    expect(res.status).toBe(403);
  });

  it('answers 404 for another workspace’s campaign', async () => {
    const { ws } = await setup();
    const other = await makeAccount('other');
    const ows = await makeWorkspace(other, 'Other');
    const foreign = await prisma.campaign.create({ data: { workspaceId: ows.id, name: 'Theirs' } });

    const res = await request(app).get(url(ws, foreign)).set(...auth);
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('answers 404 for an inbound-only campaign, callers and all', async () => {
    // The Leads page reads these campaigns' callers; this report never does.
    // It is about dialling, and an inbound-only campaign has none to report.
    const { ws, campaign } = await setup({ type: 'INBOUND' });
    const cc = await lead(ws, campaign);
    await prisma.campaignInboundCall.create({
      data: {
        campaignId: campaign.id,
        campaignContactId: cc.id,
        workspaceId: ws.id,
        phoneNumberId: 'pn_help',
        fromNumber: '+919000000001',
        arrivedAt: ist('2026-09-20', 11),
        endedAt: ist('2026-09-20', 11, 2),
        durationSecs: 120,
        extraction: { disposition: 'HOT' },
      },
    });

    const res = await request(app).get(url(ws, campaign)).set(...auth);
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('refuses a query value longer than 120 characters', async () => {
    const { ws, campaign } = await setup();

    const res = await request(app)
      .get(url(ws, campaign, `?segmentA=${'x'.repeat(121)}`))
      .set(...auth);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('checks the workspace before it reads the cache', async () => {
    const { ws, campaign } = await setup();
    await lead(ws, campaign);
    // Primed by the owner: the report for this campaign is now warm.
    await insights(ws, campaign);

    await makeAccount('stranger');
    const stranger = await request(app).get(url(ws, campaign)).set(...as('user_stranger', 'stranger@pineyard.test'));
    expect(stranger.status).toBe(403);

    // A member of another workspace, asking for this campaign through their
    // own workspace's URL: a warm cache must not answer for a campaign the
    // workspace does not hold.
    const other = await makeAccount('other');
    const ows = await makeWorkspace(other, 'Other');
    const foreign = await request(app)
      .get(`/api/workspaces/${ows.id}/campaigns/${campaign.id}/insights`)
      .set(...as('user_other', 'other@pineyard.test'));
    expect(foreign.status).toBe(404);
    expect(foreign.body.error.code).toBe('NOT_FOUND');
  });
});

describe('GET /campaigns/:cid/insights — rate limit', () => {
  it('caps a workspace at 120 reads a minute, and not its neighbours', async () => {
    const { ws, campaign } = await setup();
    const other = await makeAccount('other');
    const ows = await makeWorkspace(other, 'Other');
    const theirs = await prisma.campaign.create({ data: { workspaceId: ows.id, name: 'Theirs', status: 'RUNNING' } });

    // Cheap to repeat: every read after the first is served from the cache.
    const statuses: number[] = [];
    for (let i = 0; i < 120; i += 1) {
      statuses.push((await request(app).get(url(ws, campaign)).set(...auth)).status);
    }
    expect(new Set(statuses)).toEqual(new Set([200]));

    const over = await request(app).get(url(ws, campaign)).set(...auth);
    expect(over.status).toBe(429);
    expect(over.body.error.code).toBe('RATE_LIMITED');
    expect(Number(over.headers['retry-after'])).toBeGreaterThan(0);

    // Keyed on the workspace: another workspace's budget is its own.
    const neighbour = await request(app).get(url(ows, theirs)).set(...as('user_other', 'other@pineyard.test'));
    expect(neighbour.status).toBe(200);
  });
});

describe('the insights cache', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  /**
   * Counts raw reads, the statements a report build is made of — on BOTH
   * clients: the route is heavy and reads through the reports client, while a
   * direct `buildCampaignInsights` call reads through the default one. Spying
   * on only one made every "no read happened" assertion pass whatever the
   * cache did.
   */
  function countReads() {
    const spies = [vi.spyOn(prisma, '$queryRaw'), vi.spyOn(prismaReports, '$queryRaw')];
    return () => spies.reduce((sum, spy) => sum + spy.mock.calls.length, 0);
  }

  it('serves every query of a campaign from one cached read', async () => {
    const { ws, campaign } = await setup();
    await lead(ws, campaign);

    expect((await insights(ws, campaign)).kpis.leads).toBe(1);
    await lead(ws, campaign);
    const reads = countReads();

    // Same campaign, any query — including one made up to dodge the cache.
    expect((await insights(ws, campaign)).kpis.leads).toBe(1);
    expect((await insights(ws, campaign, '?segmentA=city')).kpis.leads).toBe(1);
    expect((await insights(ws, campaign, `?category=${Math.random().toString(36).slice(2)}`)).kpis.leads).toBe(1);
    expect(reads()).toBe(0);

    clearInsightsCache();
    expect((await insights(ws, campaign)).kpis.leads).toBe(2);
    expect(reads()).toBeGreaterThan(0);
  });

  it('keeps apart two queries that only a joined key would confuse', async () => {
    const { ws, campaign } = await setup({ insightConfig: { fields: { city: 'city', category: 'category' } } });
    await lead(ws, campaign, { metadata: { city: 'Pune', category: 'Sweets' } });

    // Joined with "|", both of these are "||city||kirana".
    const first = await insights(ws, campaign, `?segmentB=${encodeURIComponent('city|')}&category=kirana`);
    const second = await insights(ws, campaign, `?segmentB=city&category=${encodeURIComponent('|kirana')}`);

    expect(first.segments.b).toBeNull();
    expect(first.retry.category).toBe('kirana');
    expect(second.segments.b.field).toBe('city');
    expect(second.retry.category).toBe('|kirana');
  });

  it('is still warm one poll later, and rebuilt once its time is up', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const start = new Date('2026-09-29T06:00:00Z');
    vi.setSystemTime(start);
    const { ws, campaign } = await setup();
    await lead(ws, campaign);
    await insights(ws, campaign);
    await lead(ws, campaign);

    // The tab polls every 30 s: the next poll, and the one after a slow build,
    // must not pay for a rebuild.
    expect(INSIGHTS_CACHE_TTL_MS).toBeGreaterThanOrEqual(45_000);
    vi.setSystemTime(start.getTime() + 31_000);
    expect((await insights(ws, campaign)).kpis.leads).toBe(1);

    vi.setSystemTime(start.getTime() + INSIGHTS_CACHE_TTL_MS + 1);
    expect((await insights(ws, campaign)).kpis.leads).toBe(2);
  });

  it('builds once for readers who arrive while it is building', async () => {
    const { ws, campaign } = await setup();
    await lead(ws, campaign);

    let reads = countReads();
    await buildCampaignInsights(ws.id, campaign.id);
    const one = reads();
    vi.restoreAllMocks();
    clearInsightsCache();

    reads = countReads();
    const all = await Promise.all([
      buildCampaignInsights(ws.id, campaign.id),
      buildCampaignInsights(ws.id, campaign.id, { segmentA: 'city' }),
      buildCampaignInsights(ws.id, campaign.id, { category: 'x' }),
    ]);
    expect(reads()).toBe(one);
    expect(all.map((r) => r.kpis.leads)).toEqual([1, 1, 1]);
  });

  it('forgets a failed build, and only its own', async () => {
    const { ws, campaign } = await setup();
    await lead(ws, campaign);

    // A build that fails is not remembered: the next reader tries again.
    const spy = vi.spyOn(prisma, '$queryRaw');
    spy.mockRejectedValueOnce(new Error('db down'));
    await expect(buildCampaignInsights(ws.id, campaign.id)).rejects.toThrow('db down');
    expect((await buildCampaignInsights(ws.id, campaign.id)).kpis.leads).toBe(1);

    // A build that fails AFTER a newer one replaced it must not evict the newer.
    clearInsightsCache();
    let fail!: (err: Error) => void;
    spy.mockImplementationOnce(() => new Promise((_, reject) => (fail = reject)) as never);
    const stale = buildCampaignInsights(ws.id, campaign.id);
    await vi.waitFor(() => expect(fail).toBeTypeOf('function'));
    clearInsightsCache();
    await buildCampaignInsights(ws.id, campaign.id);
    fail(new Error('late failure'));
    await expect(stale).rejects.toThrow('late failure');

    const before = spy.mock.calls.length;
    await buildCampaignInsights(ws.id, campaign.id);
    expect(spy.mock.calls.length).toBe(before);
  });

  it('forgets a campaign whose settings were saved, and only that one', async () => {
    const { owner, ws, campaign } = await setup({ insightConfig: { themes: [{ id: 'rates', label: 'Rate list', keywords: ['rate list'], action: false }] } });
    const other = await prisma.campaign.create({ data: { workspaceId: ws.id, name: 'Other', status: 'RUNNING' } });
    const cc = await lead(ws, campaign);
    await dial(ws, owner.id, cc, 1, { bucket: 'HOT', durationSecs: 60, transcript: [{ role: 'user', content: 'rate list aur bulk order chahiye' }] });

    expect((await insights(ws, campaign)).voice.themes.map((t: { id: string }) => t.id)).toEqual(['rates']);
    await insights(ws, other);

    const themes = [{ id: 'bulk', label: 'Bulk order', keywords: ['bulk'], action: true }];
    const saved = await request(app)
      .patch(`/api/workspaces/${ws.id}/campaigns/${campaign.id}`)
      .set(...auth)
      .send({ insightConfig: { themes } });
    expect(saved.status).toBe(200);

    // Well inside the cache's lifetime: the save, not the clock, rebuilt it.
    const reads = countReads();
    expect((await insights(ws, campaign)).voice.themes).toEqual([
      { id: 'bulk', label: 'Bulk order', action: true, calls: 1, wonRate: 100 },
    ]);
    expect(reads()).toBeGreaterThan(0);
    const after = reads();
    await insights(ws, other);
    expect(reads()).toBe(after);
  });

  it('holds a bounded number of campaigns, the least recently read going first', async () => {
    const { ws, campaign } = await setup();
    const others: Campaign[] = [];
    for (let i = 0; i < INSIGHTS_CACHE_MAX_CAMPAIGNS; i += 1) {
      others.push(await prisma.campaign.create({ data: { workspaceId: ws.id, name: `C${i}`, status: 'RUNNING' } }));
    }

    await buildCampaignInsights(ws.id, campaign.id);
    await buildCampaignInsights(ws.id, others[0].id);
    for (const c of others.slice(1, -1)) await buildCampaignInsights(ws.id, c.id);
    // Read again, so it is no longer the least recent.
    await buildCampaignInsights(ws.id, campaign.id);
    // One past the ceiling.
    await buildCampaignInsights(ws.id, others.at(-1)!.id);

    const reads = countReads();
    await buildCampaignInsights(ws.id, campaign.id);
    expect(reads()).toBe(0);
    await buildCampaignInsights(ws.id, others[0].id);
    expect(reads()).toBeGreaterThan(0);
  });
});

describe('tiers, KPIs and the funnel', () => {
  it('reads tiers in rank order with the won and disqualified marks', async () => {
    const { ws, campaign } = await moomba();
    const data = await insights(ws, campaign);

    expect(data.timezone).toBe('Asia/Kolkata');
    expect(data.bucketKey).toBe('disposition');
    expect(typeof data.generatedAt).toBe('string');
    expect(data.tiers).toEqual([
      { key: 'hot', name: 'HOT', won: true, disqualified: false, rank: 0 },
      { key: 'warm', name: 'WARM', won: true, disqualified: false, rank: 1 },
      { key: 'cold', name: 'COLD', won: false, disqualified: false, rank: 2 },
      { key: 'not interested', name: 'NOT INTERESTED', won: false, disqualified: true, rank: 3 },
    ]);
  });

  it('counts leads, placed dials, best-ever tiers and ledger spend', async () => {
    const { ws, campaign } = await moomba();
    const { kpis } = await insights(ws, campaign);

    expect(kpis).toEqual({
      leads: 5,
      calls: 6,
      avgAttempts: 1.2,
      pickedUp: 3,
      tierCounts: [
        { key: 'hot', count: 1 },
        { key: 'warm', count: 1 },
        { key: 'cold', count: 1 },
        { key: 'not interested', count: 0 },
      ],
      won: 2,
      spendCredits: 3.5,
      perWonCredits: 1.75,
      perTopTierCredits: 3.5,
    });
  });

  it('draws the funnel from enrolled to the top tier', async () => {
    const { ws, campaign } = await moomba();
    const { funnel } = await insights(ws, campaign);

    expect(funnel).toEqual([
      { key: 'enrolled', label: 'Enrolled', count: 5 },
      { key: 'dialled', label: 'Dialled at least once', count: 4 },
      { key: 'picked_up', label: 'Picked up at least once', count: 3 },
      { key: 'won', label: 'Won · HOT + WARM', count: 2 },
      { key: 'top_tier', label: 'HOT', count: 1 },
    ]);
  });

  it('has no tiers, no won stage and nulls where it cannot divide without a bucket key', async () => {
    const { owner, ws, campaign } = await setup({ leadBucketKey: null, wonBuckets: [] });
    const cc = await lead(ws, campaign);
    await dial(ws, owner.id, cc, 1, { disposition: 'completed', durationSecs: 30 });

    const data = await insights(ws, campaign);
    expect(data.bucketKey).toBeNull();
    expect(data.tiers).toEqual([]);
    expect(data.kpis.tierCounts).toEqual([]);
    expect(data.kpis.won).toBe(0);
    expect(data.kpis.perWonCredits).toBeNull();
    expect(data.kpis.perTopTierCredits).toBeNull();
    expect(data.funnel.map((s: { key: string }) => s.key)).toEqual(['enrolled', 'dialled', 'picked_up']);
  });

  it('reports a null average on a campaign with no leads', async () => {
    const { ws, campaign } = await setup();
    const { kpis } = await insights(ws, campaign);
    expect(kpis.leads).toBe(0);
    expect(kpis.avgAttempts).toBeNull();
  });
});

async function whatsapp(sessionId: string, outcome: 'SENT' | 'SKIPPED' | 'FAILED', eventAt: Date) {
  seq += 1;
  await prisma.whatsappMessage.create({
    data: { dedupeKey: `m${seq}`, upstreamSessionId: sessionId, toNumber: '+91', outcome, eventAt },
  });
}

describe('cohorts', () => {
  it('groups leads by local enrollment date, imported history last, with a totals row', async () => {
    const { owner, ws, campaign } = await setup();
    const l1 = await lead(ws, campaign, { createdAt: ist('2026-09-20', 10) });
    // 20:00 UTC on the 20th is 01:30 on the 21st in India.
    const l2 = await lead(ws, campaign, { createdAt: new Date(Date.UTC(2026, 8, 20, 20, 0)) });
    await lead(ws, campaign, { createdAt: ist('2026-09-21', 10) });
    const l4 = await lead(ws, campaign, { createdAt: ist('2026-09-21', 10) });
    const l5 = await lead(ws, campaign, { createdAt: ist('2026-09-20', 12) });

    await charge(ws, owner.id, await dial(ws, owner.id, l1, 1, { at: ist('2026-09-20', 11), bucket: 'HOT', durationSecs: 45 }), 1);
    await dial(ws, owner.id, l2, 1, { at: ist('2026-09-21', 11) });
    // Dialled before it was enrolled here: history imported from elsewhere.
    await dial(ws, owner.id, l4, 1, { at: ist('2026-09-10', 11), bucket: 'NOT INTERESTED', durationSecs: 200, sessionId: 's-l4' });
    await dial(ws, owner.id, l5, 1, { at: ist('2026-09-20', 13), bucket: 'COLD', durationSecs: 10, sessionId: 's-l5a' });
    await charge(ws, owner.id, await dial(ws, owner.id, l5, 2, { at: ist('2026-09-22', 13), bucket: 'WARM', durationSecs: 130, sessionId: 's-l5b' }), 0.5);

    await whatsapp('s-l4', 'SENT', ist('2026-09-10', 12));
    // A lead's status is its LATEST message: sent, then skipped, is not sent.
    await whatsapp('s-l5a', 'SENT', ist('2026-09-20', 14));
    await whatsapp('s-l5b', 'SKIPPED', ist('2026-09-22', 14));

    const { cohorts } = await insights(ws, campaign);

    expect(cohorts.rows).toEqual([
      { date: '2026-09-21', leads: 2, dialled: 1, pickedUp: 0, durations: [0, 0, 0, 0, 0], whatsappSent: 0, won: 0, disqualified: 0, spendCredits: 0, perWonCredits: null },
      { date: '2026-09-20', leads: 2, dialled: 2, pickedUp: 2, durations: [1, 1, 0, 1, 0], whatsappSent: 0, won: 2, disqualified: 0, spendCredits: 1.5, perWonCredits: 0.75 },
      { date: null, leads: 1, dialled: 1, pickedUp: 1, durations: [0, 0, 0, 0, 1], whatsappSent: 1, won: 0, disqualified: 1, spendCredits: 0, perWonCredits: null },
    ]);
    expect(cohorts.totals).toEqual({
      date: 'total', leads: 5, dialled: 4, pickedUp: 3, durations: [1, 1, 0, 1, 1], whatsappSent: 1, won: 2, disqualified: 1, spendCredits: 1.5, perWonCredits: 0.75,
    });
  });
});

describe('days', () => {
  it('splits each local day into fresh and old leads over their whole history', async () => {
    const { owner, ws, campaign } = await setup();
    const p = await lead(ws, campaign);
    const q = await lead(ws, campaign);
    const r = await lead(ws, campaign);
    const s = await lead(ws, campaign);
    const t = await lead(ws, campaign);

    // P: a refused claim is not a dial, so its first placed dial is on the 20th.
    await dial(ws, owner.id, p, 1, { at: ist('2026-09-19', 11), refused: true, disposition: null });
    await dial(ws, owner.id, p, 2, { at: ist('2026-09-20', 11) });
    await charge(ws, owner.id, await dial(ws, owner.id, p, 3, { at: ist('2026-09-21', 11), bucket: 'HOT', durationSecs: 70, sessionId: 's-p' }), 1);
    // Q: two dials on one day; the second connects.
    await dial(ws, owner.id, q, 1, { at: ist('2026-09-21', 10), sessionId: 's-q1' });
    await charge(ws, owner.id, await dial(ws, owner.id, q, 2, { at: ist('2026-09-21', 15), bucket: 'COLD', durationSecs: 30 }), 0.5);
    // R: disqualified.
    await dial(ws, owner.id, r, 1, { at: ist('2026-09-21', 12), bucket: 'NOT INTERESTED', durationSecs: 200 });
    // S: won and disqualified on one day counts as won only.
    await dial(ws, owner.id, s, 1, { at: ist('2026-09-21', 12), bucket: 'WARM', durationSecs: 50 });
    await dial(ws, owner.id, s, 2, { at: ist('2026-09-21', 16), bucket: 'NOT INTERESTED', durationSecs: 100 });
    // T: 19:00 UTC on the 20th is 00:30 on the 21st in India.
    await dial(ws, owner.id, t, 1, { at: new Date(Date.UTC(2026, 8, 20, 19, 0)) });

    await whatsapp('s-q1', 'SENT', ist('2026-09-21', 10, 30));
    // Sent on a day nothing was dialled: no row for it.
    await whatsapp('s-p', 'SENT', ist('2026-09-22', 9));

    const { days } = await insights(ws, campaign);

    expect(days.rows).toEqual([
      { date: '2026-09-21', leadsDialled: 5, fresh: 4, old: 1, attempts: 7, pickedUp: 4, durations: [1, 1, 2, 0, 1], whatsappSent: 1, won: 2, disqualified: 1, spendCredits: 1.5, perWonCredits: 0.75 },
      { date: '2026-09-20', leadsDialled: 1, fresh: 1, old: 0, attempts: 1, pickedUp: 0, durations: [0, 0, 0, 0, 0], whatsappSent: 0, won: 0, disqualified: 0, spendCredits: 0, perWonCredits: null },
    ]);
    expect(days.totals).toEqual({
      date: 'total', leadsDialled: 5, fresh: 5, old: 1, attempts: 8, pickedUp: 4, durations: [1, 1, 2, 0, 1], whatsappSent: 1, won: 2, disqualified: 1, spendCredits: 1.5, perWonCredits: 0.75,
    });
  });

  it('keeps the newest 60 dialling days, and a lead first dialled before them is old', async () => {
    const { owner, ws, campaign } = await setup();
    const cc = await lead(ws, campaign);
    const start = Date.UTC(2026, 6, 1, 6, 0);
    for (let i = 0; i < 61; i += 1) {
      await dial(ws, owner.id, cc, i + 1, { at: new Date(start + i * 86_400_000) });
    }

    const { days } = await insights(ws, campaign);

    expect(days.rows).toHaveLength(60);
    expect(days.rows[0].date).toBe('2026-08-30');
    expect(days.rows[59].date).toBe('2026-07-02');
    // The first-ever dial (1 July) is outside the window, so no day is fresh.
    expect(days.totals.fresh).toBe(0);
    expect(days.totals.old).toBe(60);
    expect(days.totals.attempts).toBe(60);
    expect(days.totals.leadsDialled).toBe(1);
  });
});

describe('segments', () => {
  const FIELDS = { insightConfig: { fields: { category: 'category', volume: 'volume', city: 'city', business: null } } };

  async function seg(
    ctx: { ws: Workspace; campaign: Campaign; owner: { id: string } },
    category: string,
    extra: { bucket?: string; volume?: string; city?: string } = {},
  ) {
    const cc = await lead(ctx.ws, ctx.campaign, {
      metadata: { category, volume: extra.volume ?? '', city: extra.city ?? '' },
    });
    if (extra.bucket) await dial(ctx.ws, ctx.owner.id, cc, 1, { bucket: extra.bucket, durationSecs: 40 });
    return cc;
  }

  it('keeps the six biggest values, folds the rest into Other with a breakdown, and sorts by won', async () => {
    const ctx = await setup(FIELDS);
    await seg(ctx, 'Sweets', { bucket: 'HOT', city: 'Indore' });
    await seg(ctx, 'Sweets', { city: 'Indore' });
    // Spelled differently, folded into the same row.
    await seg(ctx, 'sweets', { bucket: 'COLD', city: 'Bhopal' });
    await seg(ctx, 'Kirana', { bucket: 'WARM' });
    await seg(ctx, 'Kirana');
    await seg(ctx, 'Kirana');
    for (const c of ['Dairy', 'Dairy', 'Bakery', 'Bakery', 'Hardware', 'Hardware', '', '  ', 'Pharma', 'Tea, Coffee']) {
      await seg(ctx, c);
    }
    // The largest value of all, but a multi-value cell is never a top-six row.
    await seg(ctx, 'Sweets|Kirana', { bucket: 'HOT' });
    for (let i = 0; i < 3; i += 1) await seg(ctx, 'Sweets|Kirana');

    const { segments } = await insights(ctx.ws, ctx.campaign);

    expect(segments.availableFields).toEqual(['category', 'volume', 'city']);
    expect(segments.a.field).toBe('category');
    expect(segments.a.rows).toEqual([
      { name: 'Kirana', leads: 3, reached: 1, won: 1 },
      { name: 'Sweets', leads: 3, reached: 2, won: 1 },
      { name: '(not set)', leads: 2, reached: 0, won: 0 },
      { name: 'Bakery', leads: 2, reached: 0, won: 0 },
      { name: 'Dairy', leads: 2, reached: 0, won: 0 },
      { name: 'Hardware', leads: 2, reached: 0, won: 0 },
    ]);
    expect(segments.a.other).toEqual({
      name: 'Other (3 types)',
      leads: 6,
      reached: 1,
      won: 1,
      breakdown: [
        { name: 'Sweets|Kirana', leads: 4, reached: 1, won: 1 },
        { name: 'Pharma', leads: 1, reached: 0, won: 0 },
        { name: 'Tea, Coffee', leads: 1, reached: 0, won: 0 },
      ],
    });
    // The default second table is volume; every lead here left it blank.
    expect(segments.b).toEqual({ field: 'volume', rows: [{ name: '(not set)', leads: 20, reached: 4, won: 3 }], other: null });
  });

  it('reads the fields asked for, and has no table for a field the campaign does not map', async () => {
    const ctx = await setup(FIELDS);
    await seg(ctx, 'Sweets', { city: 'Indore', bucket: 'HOT' });
    await seg(ctx, 'Sweets', { city: 'indore' });
    await seg(ctx, 'Sweets', { city: 'Bhopal' });

    const { segments } = await insights(ctx.ws, ctx.campaign, '?segmentA=city&segmentB=business');

    expect(segments.a).toEqual({
      field: 'city',
      rows: [
        { name: 'Indore', leads: 2, reached: 1, won: 1 },
        { name: 'Bhopal', leads: 1, reached: 0, won: 0 },
      ],
      other: null,
    });
    expect(segments.b).toBeNull();
    expect((await insights(ctx.ws, ctx.campaign, '?segmentA=nonsense')).segments.a).toBeNull();
  });
});

const THEMES = [
  { id: 'rates', label: 'Rate list', keywords: ['rate list'], action: false },
  { id: 'bulk', label: 'Bulk order', keywords: ['bulk'], action: true },
  { id: 'never', label: 'Never said', keywords: ['xyzzy'], action: false },
];

const said = (content: string, role = 'user') => [{ role, content }];

describe('voice', () => {
  const L1_QUOTE = 'Rate list bhej do, bulk mein chahiye bhai sahab';
  const L5_QUOTE = 'Kal subah aana, abhi dukaan band hai';

  async function voiceCampaign() {
    const ctx = await setup({ insightConfig: { themes: THEMES, fields: { business: 'business', city: 'city' } } });
    const { owner, ws, campaign } = ctx;
    const l1 = await lead(ws, campaign, { name: 'Ramesh', metadata: { business: 'Agarwal Sweets', city: 'Indore' } });
    const l2 = await lead(ws, campaign);
    const l3 = await lead(ws, campaign);
    const l4 = await lead(ws, campaign);
    const l5 = await lead(ws, campaign, { name: 'Suresh' });
    const l6 = await lead(ws, campaign);

    await dial(ws, owner.id, l1, 1, { bucket: 'HOT', durationSecs: 90, transcript: said(L1_QUOTE) });
    await dial(ws, owner.id, l2, 1, { bucket: 'COLD', durationSecs: 40, transcript: said('rate list bhejo') });
    // A refused claim is not a call, whatever its row happens to hold.
    await dial(ws, owner.id, l3, 1, { refused: true, disposition: null, transcript: said('rate list please') });
    // The agent saying the word is not the customer raising it; and a short
    // answer is not a quote.
    await dial(ws, owner.id, l4, 1, {
      bucket: 'WARM',
      durationSecs: 50,
      transcript: [{ role: 'assistant', content: 'Do you want a bulk order?' }, { role: 'user', content: 'haan ji' }],
    });
    // The quote comes from the lead's best call, not its longest turn.
    await dial(ws, owner.id, l5, 1, { bucket: 'HOT', durationSecs: 70, transcript: said(L5_QUOTE) });
    await dial(ws, owner.id, l5, 2, {
      bucket: 'WARM',
      durationSecs: 80,
      transcript: said('Mujhe bahut saara maal chahiye agle mahine ke liye, pakka baat karenge aap se'),
    });
    // Not won: never quoted, however much was said.
    await dial(ws, owner.id, l6, 1, { bucket: 'COLD', durationSecs: 200, transcript: said('A very long answer from somebody who is not buying anything at all') });

    return ctx;
  }

  it('counts calls raising each theme, customer side only, with the share that were won', async () => {
    const { ws, campaign } = await voiceCampaign();
    const { voice } = await insights(ws, campaign);

    expect(voice.themes).toEqual([
      { id: 'rates', label: 'Rate list', action: false, calls: 2, wonRate: 50 },
      { id: 'bulk', label: 'Bulk order', action: true, calls: 1, wonRate: 100 },
    ]);
  });

  it('quotes won calls only, one per lead, longest first', async () => {
    const { ws, campaign } = await voiceCampaign();
    const { voice } = await insights(ws, campaign);

    expect(voice.quotes).toEqual([
      { text: L1_QUOTE, name: 'Ramesh', business: 'Agarwal Sweets', city: 'Indore', tier: 'HOT' },
      { text: L5_QUOTE, name: 'Suresh', business: null, city: null, tier: 'HOT' },
    ]);
  });

  it('has no won rate and no quotes without tiers', async () => {
    const { owner, ws, campaign } = await setup({ leadBucketKey: null, wonBuckets: [], insightConfig: { themes: THEMES } });
    const cc = await lead(ws, campaign);
    await dial(ws, owner.id, cc, 1, { disposition: 'completed', durationSecs: 60, transcript: said('rate list bhej do please, abhi ke abhi') });

    const { voice } = await insights(ws, campaign);
    expect(voice.themes).toEqual([{ id: 'rates', label: 'Rate list', action: false, calls: 1, wonRate: null }]);
    expect(voice.quotes).toEqual([]);
  });
});

describe('retry', () => {
  /**
   * - A (Sweets): no answer, then HOT — first reached on dial 2
   * - B (Sweets): COLD on dial 1
   * - C (Kirana): a refused claim, two no-answers, then a bucketless
   *   conversation — first reached on PLACED dial 3, not attemptNo 4
   * - D (Kirana): five no-answers, then WARM — the 5+ rung
   * - E (Dairy): never reached
   * - F (Dairy): reached only by calling in, so on no rung of a dial ladder
   */
  async function retryCampaign() {
    const ctx = await setup({ type: 'BOTH', insightConfig: { fields: { category: 'category' } } });
    const { owner, ws, campaign } = ctx;
    const cat = (category: string) => lead(ws, campaign, { metadata: { category } });
    const a = await cat('Sweets');
    const b = await cat('Sweets');
    const c = await cat('Kirana');
    const d = await cat('Kirana');
    const e = await cat('Dairy');
    const f = await cat('Dairy');

    await dial(ws, owner.id, a, 1, { at: ist('2026-09-20', 10, 15) });
    await dial(ws, owner.id, a, 2, { at: ist('2026-09-21', 10, 30), bucket: 'HOT', durationSecs: 60 });
    await dial(ws, owner.id, b, 1, { at: ist('2026-09-20', 14), bucket: 'COLD', durationSecs: 30 });
    await dial(ws, owner.id, c, 1, { at: ist('2026-09-19', 10), refused: true, disposition: null });
    await dial(ws, owner.id, c, 2, { at: ist('2026-09-20', 10) });
    await dial(ws, owner.id, c, 3, { at: ist('2026-09-21', 11) });
    await dial(ws, owner.id, c, 4, { at: ist('2026-09-22', 14, 10), disposition: 'completed', durationSecs: 90 });
    for (let i = 1; i <= 5; i += 1) await dial(ws, owner.id, d, i, { at: ist(`2026-09-1${i}`, 9) });
    await dial(ws, owner.id, d, 6, { at: ist('2026-09-16', 16), bucket: 'WARM', durationSecs: 120 });
    await dial(ws, owner.id, e, 1, { at: ist('2026-09-20', 11) });

    const did = await makePhoneNumber(ws, '+9180000');
    await prisma.campaignInboundCall.create({
      data: {
        campaignId: campaign.id,
        campaignContactId: f.id,
        workspaceId: ws.id,
        phoneNumberId: did.id,
        fromNumber: '+919999900000',
        arrivedAt: ist('2026-09-20', 12),
        endedAt: ist('2026-09-20', 12, 1),
        durationSecs: 45,
        disposition: 'completed',
      },
    });

    return { ...ctx, did };
  }

  const tier = (hot: number, warm: number, cold: number) => [
    { key: 'hot', count: hot },
    { key: 'warm', count: warm },
    { key: 'cold', count: cold },
  ];

  it('ladders reached leads by the placed dial that first reached them', async () => {
    const { ws, campaign } = await retryCampaign();
    const { retry } = await insights(ws, campaign);

    expect(retry.categories).toEqual(['Dairy', 'Kirana', 'Sweets']);
    expect(retry.category).toBeNull();
    expect(retry.ladder).toEqual([
      { attempt: '1', firstReached: 1, cumulativePct: 25, byTier: tier(0, 0, 1), unbucketed: 0 },
      { attempt: '2', firstReached: 1, cumulativePct: 50, byTier: tier(1, 0, 0), unbucketed: 0 },
      { attempt: '3', firstReached: 1, cumulativePct: 75, byTier: tier(0, 0, 0), unbucketed: 1 },
      { attempt: '4', firstReached: 0, cumulativePct: 75, byTier: tier(0, 0, 0), unbucketed: 0 },
      { attempt: '5+', firstReached: 1, cumulativePct: 100, byTier: tier(0, 1, 0), unbucketed: 0 },
    ]);
  });

  it('buckets dials by local hour, leaving out hours nothing was dialled', async () => {
    const { ws, campaign } = await retryCampaign();
    const { retry } = await insights(ws, campaign);

    expect(retry.hourly).toEqual([
      { hour: 9, dials: 5, pickedUp: 0, pickupRate: 0, byTier: tier(0, 0, 0), avgConnectedSecs: null },
      { hour: 10, dials: 3, pickedUp: 1, pickupRate: 0.333, byTier: tier(1, 0, 0), avgConnectedSecs: 60 },
      { hour: 11, dials: 2, pickedUp: 0, pickupRate: 0, byTier: tier(0, 0, 0), avgConnectedSecs: null },
      { hour: 14, dials: 2, pickedUp: 2, pickupRate: 1, byTier: tier(0, 0, 1), avgConnectedSecs: 60 },
      { hour: 16, dials: 1, pickedUp: 1, pickupRate: 1, byTier: tier(0, 1, 0), avgConnectedSecs: 120 },
    ]);
  });

  it('scopes both charts to one category, matched by its fold, and echoes it', async () => {
    const { ws, campaign } = await retryCampaign();
    const { retry } = await insights(ws, campaign, '?category=kirana');

    expect(retry.category).toBe('kirana');
    expect(retry.categories).toEqual(['Dairy', 'Kirana', 'Sweets']);
    expect(retry.ladder.map((r: { cumulativePct: number }) => r.cumulativePct)).toEqual([0, 0, 50, 50, 100]);
    expect(retry.hourly.map((h: { hour: number; dials: number }) => [h.hour, h.dials])).toEqual([
      [9, 5],
      [10, 1],
      [11, 1],
      [14, 1],
      [16, 1],
    ]);
  });
  it('never picks up more leads than it dialled, where a lead only ever called in', async () => {
    const { ws, campaign, did } = await retryCampaign();
    // G called in and was HOT, and was never dialled: F's case with a tier.
    const g = await lead(ws, campaign, { metadata: { category: 'Dairy' } });
    await prisma.campaignInboundCall.create({
      data: {
        campaignId: campaign.id,
        campaignContactId: g.id,
        workspaceId: ws.id,
        phoneNumberId: did.id,
        fromNumber: '+919999900001',
        arrivedAt: ist('2026-09-21', 12),
        endedAt: ist('2026-09-21', 12, 2),
        durationSecs: 80,
        disposition: 'completed',
        extraction: { disposition: 'HOT' },
      },
    });

    const { funnel, cohorts, kpis } = await insights(ws, campaign);

    // Each stage is a subset of the one before: F and G picked up, but not
    // off a dial, so they are past no stage beyond "dialled".
    expect(funnel).toEqual([
      { key: 'enrolled', label: 'Enrolled', count: 7 },
      { key: 'dialled', label: 'Dialled at least once', count: 5 },
      { key: 'picked_up', label: 'Picked up at least once', count: 4 },
      { key: 'won', label: 'Won · HOT + WARM', count: 2 },
      { key: 'top_tier', label: 'HOT', count: 1 },
    ]);
    for (const row of [...cohorts.rows, cohorts.totals]) {
      expect(row.pickedUp).toBeLessThanOrEqual(row.dialled);
    }
    expect(cohorts.totals).toMatchObject({ leads: 7, dialled: 5, pickedUp: 4 });
    // The lead-level state is unchanged: the tile counts every lead reached.
    expect(kpis.pickedUp).toBe(6);
    expect(kpis.won).toBe(3);
  });

  it('narrows a warm report exactly as a cold one', async () => {
    const { ws, campaign } = await retryCampaign();
    const cold = await insights(ws, campaign, '?category=kirana&segmentA=category');
    clearInsightsCache();

    // Warmed by an unscoped read, then asked the scoped question.
    await insights(ws, campaign);
    const warm = await insights(ws, campaign, '?category=kirana&segmentA=category');

    expect({ ...warm, generatedAt: null }).toEqual({ ...cold, generatedAt: null });
    expect(warm.retry.category).toBe('kirana');
  });
});

const ACTION_THEMES = [
  ...THEMES,
  { id: 'dealer', label: 'Dealership', keywords: ['dealer'], action: true },
];

async function armCallback(cc: { id: string }, callbackAt: Date, fields: Partial<Prisma.CampaignContactUpdateInput> = {}) {
  await prisma.campaignContact.update({
    where: { id: cc.id },
    data: { status: 'PENDING', armKind: 'CALLBACK', callbackAt, nextEligibleAt: callbackAt, ...fields },
  });
}

describe('signals', () => {
  /** `n` leads each reached once at `hour`, `hot` of them HOT, the rest COLD. */
  async function reachedAt(
    ctx: { ws: Workspace; campaign: Campaign; owner: { id: string } },
    hour: number,
    n: number,
    hot: number,
    first: { transcript?: object[] } = {},
  ) {
    for (let i = 0; i < n; i += 1) {
      const cc = await lead(ctx.ws, ctx.campaign);
      await dial(ctx.ws, ctx.owner.id, cc, 1, {
        at: ist('2026-09-20', hour, i),
        bucket: i < hot ? 'HOT' : 'COLD',
        durationSecs: 40,
        transcript: i === 0 ? first.transcript : undefined,
      });
    }
  }

  it('fires each rule that holds, in order', async () => {
    const ctx = await setup({ insightConfig: { themes: ACTION_THEMES } });
    const { ws, campaign } = ctx;
    await reachedAt(ctx, 10, 20, 10, { transcript: said('bulk mein chahiye') });
    await reachedAt(ctx, 15, 20, 2);

    const owed1 = await lead(ws, campaign);
    const owed2 = await lead(ws, campaign);
    await armCallback(owed1, ist('2026-09-30', 11));
    await armCallback(owed2, ist('2026-09-30', 12));
    // A resume is not a promise, and a settled row owes nothing.
    await armCallback(await lead(ws, campaign), ist('2026-09-30', 11), { armKind: 'RESUME' });
    await armCallback(await lead(ws, campaign), ist('2026-09-30', 11), { status: 'COMPLETED' });

    await prisma.doNotCall.create({ data: { campaignId: campaign.id, phone: '+919000000001' } });
    const elsewhere = await prisma.campaign.create({ data: { workspaceId: ws.id, name: 'Other' } });
    await prisma.doNotCall.create({ data: { campaignId: elsewhere.id, phone: '+919000000002' } });

    const { signals } = await insights(ws, campaign);

    expect(signals).toEqual([
      { kind: 'action_theme', themeId: 'bulk', label: 'Bulk order', count: 1 },
      { kind: 'callbacks_owed', count: 2 },
      { kind: 'do_not_call', count: 1 },
      { kind: 'retry_by_2', pct: 100 },
      // 10 of 20 at 10:00 against 12 of 40 overall: 0.5 ≥ 1.25 × 0.3.
      { kind: 'best_hour', hour: 10, avgConnectedSecs: 40, topTierRate: 0.5 },
    ]);
  });

  it('fires nothing on a campaign that has not reached anybody', async () => {
    const { owner, ws, campaign } = await setup({ insightConfig: { themes: ACTION_THEMES } });
    const cc = await lead(ws, campaign);
    await dial(ws, owner.id, cc, 1);

    expect((await insights(ws, campaign)).signals).toEqual([]);
  });

  it('names no best hour when no hour beats the rest by a quarter', async () => {
    const ctx = await setup();
    await reachedAt(ctx, 10, 20, 4);
    await reachedAt(ctx, 15, 20, 4);
    // Too few calls to judge an hour by, however good it looks.
    await reachedAt(ctx, 18, 19, 19);

    const { signals } = await insights(ctx.ws, ctx.campaign);
    expect(signals.map((s: { kind: string }) => s.kind)).toEqual(['retry_by_2']);
  });
});

describe('action lists', () => {
  it('lists owed callbacks by due time, with the last thing each lead said', async () => {
    const { owner, ws, campaign } = await setup({ insightConfig: { fields: { business: 'business', city: 'city' } } });
    const later = await lead(ws, campaign, { name: 'Later' });
    const sooner = await lead(ws, campaign, { name: 'Sooner', metadata: { business: 'Gupta Traders', city: 'Indore' } });
    await dial(ws, owner.id, sooner, 1, { bucket: 'COLD', durationSecs: 40, transcript: said('Pehle wali baat, ab purani ho gayi') });
    await dial(ws, owner.id, sooner, 2, { bucket: 'WARM', durationSecs: 60, transcript: said('Kal shaam ko call karna, abhi busy hoon') });
    // A later no-answer is not the conversation the promise came from.
    await dial(ws, owner.id, sooner, 3, { transcript: said('ignored') });
    await armCallback(later, ist('2026-09-30', 12));
    await armCallback(sooner, ist('2026-09-30', 11));

    const { actionLists } = await insights(ws, campaign);
    const phoneOf = async (id: string) =>
      (await prisma.campaignContact.findUniqueOrThrow({ where: { id }, include: { contact: true } })).contact.phone;

    expect(actionLists.callbacks).toEqual([
      {
        campaignContactId: sooner.id,
        name: 'Sooner',
        business: 'Gupta Traders',
        phone: await phoneOf(sooner.id),
        city: 'Indore',
        tier: 'WARM',
        quote: 'Kal shaam ko call karna, abhi busy hoon',
        at: ist('2026-09-30', 11).toISOString(),
      },
      {
        campaignContactId: later.id,
        name: 'Later',
        business: null,
        phone: await phoneOf(later.id),
        city: null,
        tier: null,
        quote: null,
        at: ist('2026-09-30', 12).toISOString(),
      },
    ]);
  });

  it('lists this campaign’s do-not-call rows newest first, matched to their lead', async () => {
    const { owner, ws, campaign } = await setup();
    const bySource = await lead(ws, campaign, { name: 'By source' });
    const byPhone = await lead(ws, campaign, { name: 'By phone', phone: '+919811100000' });
    await dial(ws, owner.id, bySource, 1, { bucket: 'NOT INTERESTED', durationSecs: 30, transcript: said('Mat karo call dobara, bilkul nahi') });

    await prisma.doNotCall.create({
      data: { campaignId: campaign.id, phone: '+919811199999', sourceCampaignContactId: bySource.id, createdAt: ist('2026-09-20', 10) },
    });
    await prisma.doNotCall.create({ data: { campaignId: campaign.id, phone: '+919811100000', createdAt: ist('2026-09-21', 10) } });
    // Listed by nobody we enrolled: nothing to point the operator at.
    await prisma.doNotCall.create({ data: { campaignId: campaign.id, phone: '+919811188888', createdAt: ist('2026-09-22', 10) } });

    const { actionLists } = await insights(ws, campaign);

    expect(
      actionLists.doNotCall.map((i: { campaignContactId: string; name: string; tier: string | null; quote: string | null; at: string }) => [
        i.campaignContactId,
        i.name,
        i.tier,
        i.quote,
        i.at,
      ]),
    ).toEqual([
      [byPhone.id, 'By phone', null, null, ist('2026-09-21', 10).toISOString()],
      [bySource.id, 'By source', 'NOT INTERESTED', 'Mat karo call dobara, bilkul nahi', ist('2026-09-20', 10).toISOString()],
    ]);
  });

  it('lists the leads behind each action theme, from their latest matching call', async () => {
    const { owner, ws, campaign } = await setup({ insightConfig: { themes: ACTION_THEMES } });
    const p = await lead(ws, campaign, { name: 'P' });
    const q = await lead(ws, campaign, { name: 'Q' });
    await dial(ws, owner.id, p, 1, { at: ist('2026-09-20', 10), bucket: 'COLD', durationSecs: 30, transcript: said('bulk ka rate kya hai') });
    await dial(ws, owner.id, p, 2, { at: ist('2026-09-22', 10), bucket: 'HOT', durationSecs: 60, transcript: said('bulk order pakka, 50 carton') });
    await dial(ws, owner.id, p, 3, { at: ist('2026-09-23', 10) });
    await dial(ws, owner.id, q, 1, { at: ist('2026-09-21', 10), bucket: 'WARM', durationSecs: 60, transcript: said('bulk mein sochenge') });

    const { actionLists } = await insights(ws, campaign);

    expect(actionLists.themes.map((t: { themeId: string }) => t.themeId)).toEqual(['bulk', 'dealer']);
    expect(actionLists.themes[1].items).toEqual([]);
    expect(
      actionLists.themes[0].items.map((i: { name: string; tier: string; quote: string; at: string }) => [i.name, i.tier, i.quote, i.at]),
    ).toEqual([
      ['P', 'HOT', 'bulk order pakka, 50 carton', ist('2026-09-22', 10).toISOString()],
      ['Q', 'WARM', 'bulk mein sochenge', ist('2026-09-21', 10).toISOString()],
    ]);
  });
});

describe('themes and voicemail', () => {
  it('reads themes off calls that reached somebody, never a voicemail greeting', async () => {
    const { owner, ws, campaign } = await setup({ insightConfig: { themes: ACTION_THEMES } });
    const reached = await lead(ws, campaign, { name: 'Reached' });
    const machine = await lead(ws, campaign, { name: 'Machine' });
    const later = await lead(ws, campaign, { name: 'Later' });
    await dial(ws, owner.id, reached, 1, { at: ist('2026-09-20', 10), bucket: 'COLD', durationSecs: 40, transcript: said('bulk order chahiye') });
    // A greeting arrives as the customer's turn, and it is not the customer.
    const greeting = 'Please leave a message for bulk orders after the tone';
    await dial(ws, owner.id, machine, 1, { at: ist('2026-09-20', 11), disposition: 'voicemail', durationSecs: 25, transcript: said(greeting) });
    // Reached without the keyword, then a voicemail with it: still no match.
    await dial(ws, owner.id, later, 1, { at: ist('2026-09-20', 12), bucket: 'HOT', durationSecs: 60, transcript: said('haan ji, bhejo') });
    await dial(ws, owner.id, later, 2, { at: ist('2026-09-21', 12), disposition: 'voicemail', durationSecs: 20, transcript: said(greeting) });

    const { voice, actionLists, signals } = await insights(ws, campaign);

    expect(voice.themes.find((t: { id: string }) => t.id === 'bulk')).toEqual({
      id: 'bulk', label: 'Bulk order', action: true, calls: 1, wonRate: 0,
    });
    expect(voice.quotes.map((q: { text: string }) => q.text)).not.toContain(greeting);
    const bulk = actionLists.themes.find((t: { themeId: string }) => t.themeId === 'bulk');
    expect(bulk.items.map((i: { name: string; quote: string }) => [i.name, i.quote])).toEqual([['Reached', 'bulk order chahiye']]);
    expect(signals).toContainEqual({ kind: 'action_theme', themeId: 'bulk', label: 'Bulk order', count: 1 });
  });
});

describe('freshness', () => {
  const WINDOW = { insightConfig: { uploadWindow: { startHour: 9, endHour: 11 } } };
  const at = (ws: Workspace, campaign: Campaign, now: Date) =>
    buildCampaignInsights(ws.id, campaign.id, {}, { now });

  it('is null when the campaign sets no upload window', async () => {
    const { ws, campaign } = await setup();
    expect((await insights(ws, campaign)).freshness).toBeNull();
  });

  it('is on track once something is enrolled today, counted by the local date', async () => {
    const { owner, ws, campaign } = await setup(WINDOW);
    await lead(ws, campaign, { createdAt: ist('2026-09-29', 8) });
    // 19:00 UTC on the 28th is 00:30 on the 29th in India: today, not yesterday.
    await lead(ws, campaign, { createdAt: new Date(Date.UTC(2026, 8, 28, 19, 0)) });
    // Yesterday's upload is not today's.
    await lead(ws, campaign, { createdAt: ist('2026-09-28', 10) });
    // Enrolled today, but dialled before it was enrolled here: imported
    // history is not an upload.
    const imported = await lead(ws, campaign, { createdAt: ist('2026-09-29', 9) });
    await dial(ws, owner.id, imported, 1, { at: ist('2026-09-10', 11) });

    // Past the window's close: an upload today is on track whatever the hour.
    const { freshness } = await at(ws, campaign, ist('2026-09-29', 15));
    expect(freshness).toEqual({
      status: 'on_track',
      message: '2 leads enrolled today.',
      window: 'daily 09:00–11:00 IST',
      uploadedToday: 2,
      today: '2026-09-29',
    });
  });

  it('says one lead, not one leads', async () => {
    const { ws, campaign } = await setup(WINDOW);
    await lead(ws, campaign, { createdAt: ist('2026-09-29', 10) });

    const { freshness } = await at(ws, campaign, ist('2026-09-29', 10, 30));
    expect(freshness?.message).toBe('1 lead enrolled today.');
  });

  it('is on track before the window opens, even with nothing enrolled', async () => {
    const { ws, campaign } = await setup(WINDOW);
    await lead(ws, campaign, { createdAt: ist('2026-09-28', 10) });

    const { freshness } = await at(ws, campaign, ist('2026-09-29', 8, 59));
    expect(freshness).toMatchObject({
      status: 'on_track',
      message: 'The upload window opens at 09:00.',
      uploadedToday: 0,
      today: '2026-09-29',
    });
  });

  it('is open from the start hour until the end hour', async () => {
    const { ws, campaign } = await setup(WINDOW);

    for (const now of [ist('2026-09-29', 9), ist('2026-09-29', 10, 59)]) {
      const { freshness } = await at(ws, campaign, now);
      expect(freshness).toMatchObject({
        status: 'window_open',
        message: 'Nothing uploaded yet today. Upload before 11:00 so the dialler has a full day.',
        uploadedToday: 0,
      });
    }
  });

  it('is missed from the end hour on, with nothing enrolled', async () => {
    const { ws, campaign } = await setup(WINDOW);

    const { freshness } = await at(ws, campaign, ist('2026-09-29', 11));
    expect(freshness).toMatchObject({
      status: 'missed',
      message: 'The upload window closed at 11:00 with nothing enrolled.',
      uploadedToday: 0,
    });
  });

  it('reads "today" and the hour in the campaign’s zone, and names that zone', async () => {
    const { ws, campaign } = await setup({
      timezone: 'UTC',
      insightConfig: { uploadWindow: { startHour: 0, endHour: 24 } },
    });
    // 23:00 UTC on the 29th is already the 30th in India, still the 29th here.
    await lead(ws, campaign, { createdAt: new Date(Date.UTC(2026, 8, 29, 1, 0)) });

    const { freshness } = await at(ws, campaign, new Date(Date.UTC(2026, 8, 29, 23, 0)));
    expect(freshness).toMatchObject({
      status: 'on_track',
      window: 'daily 00:00–24:00 UTC',
      uploadedToday: 1,
      today: '2026-09-29',
    });
  });
});

describe('list caps', () => {
  it('quotes at most eight won calls, the longest', async () => {
    const { owner, ws, campaign } = await setup();
    for (let i = 0; i < 9; i += 1) {
      const cc = await lead(ws, campaign);
      // Nine quotes of growing length: the shortest is the one left out.
      await dial(ws, owner.id, cc, 1, { bucket: 'HOT', durationSecs: 60, transcript: said(`Haan ji, order pakka ${'!'.repeat(i)}`) });
    }

    const { voice } = await insights(ws, campaign);
    expect(voice.quotes).toHaveLength(8);
    expect(voice.quotes[0].text).toBe(`Haan ji, order pakka ${'!'.repeat(8)}`);
    expect(voice.quotes[7].text).toBe('Haan ji, order pakka !');
  });

  it('offers the five biggest categories to scope the retry charts by', async () => {
    const { ws, campaign } = await setup({ insightConfig: { fields: { category: 'category' } } });
    const sizes: [string, number][] = [['Sweets', 6], ['Kirana', 5], ['Dairy', 4], ['Bakery', 3], ['Hardware', 2], ['Pharma', 1]];
    for (const [category, n] of sizes) {
      for (let i = 0; i < n; i += 1) await lead(ws, campaign, { metadata: { category } });
    }

    const { retry } = await insights(ws, campaign);
    expect(retry.categories).toEqual(['Sweets', 'Kirana', 'Dairy', 'Bakery', 'Hardware']);
  });

  it('lists at most fifty callbacks, the soonest, while the signal counts every one', async () => {
    const { ws, campaign } = await setup();
    for (let i = 0; i < 51; i += 1) {
      await armCallback(await lead(ws, campaign), new Date(ist('2026-09-30', 9).getTime() + i * 60_000));
    }

    const { actionLists, signals } = await insights(ws, campaign);
    expect(actionLists.callbacks).toHaveLength(50);
    expect(actionLists.callbacks[49].at).toBe(new Date(ist('2026-09-30', 9).getTime() + 49 * 60_000).toISOString());
    expect(signals).toContainEqual({ kind: 'callbacks_owed', count: 51 });
  });
});
