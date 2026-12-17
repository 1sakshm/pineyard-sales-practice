import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { Account, Campaign, Workspace } from '@prisma/client';

// No test may reach the real partner API. `createApp()` mounts every router,
// and a mock missing an export the app imports fails the whole file at load.
vi.mock('../src/adapter/vocobase.js', () => ({
  listCalls: vi.fn(async () => ({ calls: [] })),
  getCall: vi.fn(),
  getCallRecordingUrl: vi.fn(),
  fetchRecording: vi.fn(),
  listAgents: vi.fn(),
  listVoices: vi.fn(),
  getAgent: vi.fn(),
  getAgentDocuments: vi.fn(),
  getAgentFunctions: vi.fn(),
  getAgentTools: vi.fn(),
  listPurchasedDids: vi.fn(),
}));

const { prisma, prismaReports } = await import('../src/lib/prisma.js');
const { createApp } = await import('../src/app.js');
const { truncateAll } = await import('./setup.js');
const { addMember, as, makeAccount, makeWorkspace } = await import('./helpers.js');
const { clearLeadsCache } = await import('../src/services/leads.js');

const app = createApp();

/**
 * The Leads page: one row per campaign contact at its best-ever bucket,
 * merged across a workspace's campaigns. Two campaigns here, bucketing on
 * different keys and disagreeing about what is won, so the merge is visible.
 */

let seq = 0;

interface Fx {
  owner: Account;
  ws: Workspace;
}

async function setup(handle = 'owner'): Promise<Fx> {
  const owner = await makeAccount(handle);
  const ws = await makeWorkspace(owner, `${handle} ws`);
  return { owner, ws };
}

async function campaign(fx: Fx, fields: Partial<Campaign> = {}) {
  return prisma.campaign.create({
    data: {
      workspaceId: fx.ws.id,
      name: 'Outbound',
      status: 'RUNNING',
      timezone: 'Asia/Kolkata',
      leadBucketKey: 'disposition',
      wonBuckets: ['HOT', 'WARM'],
      ...fields,
    },
  });
}

async function lead(
  fx: Fx,
  c: Campaign,
  fields: { name?: string; metadata?: object; phone?: string; createdAt?: Date } = {},
) {
  seq += 1;
  const contact = await prisma.contact.create({
    data: {
      workspaceId: fx.ws.id,
      phone: fields.phone ?? `+9198765${String(10000 + seq).padStart(5, '0')}`,
      name: fields.name,
      metadata: fields.metadata ?? {},
    },
  });
  return prisma.campaignContact.create({
    // Enrolled before any dial below, so nothing reads as imported history.
    data: { campaignId: c.id, contactId: contact.id, createdAt: fields.createdAt ?? new Date(Date.UTC(2026, 8, 1, 0, 0, seq)) },
  });
}

async function dial(
  fx: Fx,
  cc: { id: string; campaignId: string },
  attemptNo: number,
  fields: {
    at?: Date;
    disposition?: string | null;
    answer?: [string, string];
    durationSecs?: number;
    variables?: object;
    transcript?: object[];
    extraction?: object;
    sessionId?: string;
  } = {},
) {
  const at = fields.at ?? new Date(Date.UTC(2026, 8, 20, 5, attemptNo));
  return prisma.callAttempt.create({
    data: {
      workspaceId: fx.ws.id,
      accountId: fx.owner.id,
      campaignId: cc.campaignId,
      campaignContactId: cc.id,
      attemptNo,
      startedAt: at,
      status: 'COMPLETED',
      resolvedAt: at,
      disposition: fields.disposition === undefined ? 'completed' : fields.disposition,
      durationSecs: fields.durationSecs ?? 30,
      extraction: fields.extraction ?? (fields.answer ? { [fields.answer[0]]: fields.answer[1] } : undefined),
      variables: fields.variables,
      transcript: fields.transcript,
      upstreamSessionId: fields.sessionId,
    },
  });
}

/**
 * A call this lead made to the campaign. Settled unless told otherwise: the
 * routing policy writes the row while the phone rings, and the completion
 * closes it.
 */
async function inbound(
  fx: Fx,
  cc: { id: string; campaignId: string },
  fields: { open?: boolean; answer?: [string, string]; durationSecs?: number; at?: Date; sessionId?: string } = {},
) {
  seq += 1;
  const at = fields.at ?? new Date(Date.UTC(2026, 8, 21, 6, seq % 60));
  return prisma.campaignInboundCall.create({
    data: {
      campaignId: cc.campaignId,
      campaignContactId: cc.id,
      workspaceId: fx.ws.id,
      phoneNumberId: `pn_${seq}`,
      fromNumber: `+9190000${String(seq).padStart(5, '0')}`,
      upstreamCallId: `inb_${seq}`,
      upstreamSessionId: fields.sessionId,
      arrivedAt: at,
      endedAt: fields.open ? null : new Date(at.getTime() + 60_000),
      durationSecs: fields.open ? null : (fields.durationSecs ?? 45),
      disposition: fields.open ? null : 'completed',
      extraction: fields.answer ? { [fields.answer[0]]: fields.answer[1] } : undefined,
    },
  });
}

const LIST = (wsId: string, query = '') => `/api/workspaces/${wsId}/leads${query ? `?${query}` : ''}`;
const DETAIL = (wsId: string, id: string) => `/api/workspaces/${wsId}/leads/${id}`;
const EXPORT = (wsId: string, query = '') => `/api/workspaces/${wsId}/leads/export${query ? `?${query}` : ''}`;

function get(fx: Fx, path: string) {
  return request(app).get(path).set(...as(fx.owner.clerkUserId, fx.owner.email));
}

/**
 * Campaign A buckets on `disposition` and wins HOT and WARM; campaign B
 * buckets on `interest`, wins only Hot, and ranks COLD first by config.
 */
async function twoCampaigns(fx: Fx) {
  const a = await campaign(fx, { name: 'Alpha' });
  const b = await campaign(fx, {
    name: 'Beta',
    leadBucketKey: 'interest',
    wonBuckets: ['Hot'],
    insightConfig: { bucketOrder: ['cold'] },
  });

  const hotA = await lead(fx, a, { name: 'Hot A' });
  await dial(fx, hotA, 1, { answer: ['disposition', 'HOT'], at: new Date('2026-09-20T05:00:00Z') });
  const warmA = await lead(fx, a, { name: 'Warm A' });
  await dial(fx, warmA, 1, { answer: ['disposition', 'WARM'] });
  const coldA = await lead(fx, a, { name: 'Cold A' });
  await dial(fx, coldA, 1, { answer: ['disposition', 'COLD'] });
  const unbucketed = await lead(fx, a, { name: 'Talked' });
  await dial(fx, unbucketed, 1);
  const silent = await lead(fx, a, { name: 'Silent' });
  await dial(fx, silent, 1, { disposition: 'no_answer' });
  const fresh = await lead(fx, a, { name: 'Fresh' });

  const hotB = await lead(fx, b, { name: 'Hot B' });
  await dial(fx, hotB, 1, { answer: ['interest', 'hot'], at: new Date('2026-09-22T05:00:00Z') });
  const warmB = await lead(fx, b, { name: 'Warm B' });
  await dial(fx, warmB, 1, { answer: ['interest', 'warm'] });
  const coldB = await lead(fx, b, { name: 'Cold B' });
  await dial(fx, coldB, 1, { answer: ['interest', 'cold'] });

  return { a, b, hotA, warmA, coldA, unbucketed, silent, fresh, hotB, warmB, coldB };
}

beforeEach(async () => {
  await truncateAll();
  clearLeadsCache();
});

describe('GET /leads', () => {
  it('merges tier tabs across campaigns: won first, then rank, then the fixed tabs', async () => {
    const fx = await setup();
    await twoCampaigns(fx);

    const res = await get(fx, LIST(fx.ws.id));
    expect(res.status).toBe(200);
    expect(res.body.data.tabs).toEqual([
      // Tied one spelling each; the capitalised form wins, as on the chips.
      { key: 't:hot', name: 'HOT', won: true, count: 2 },
      // Won in Alpha though not in Beta.
      { key: 't:warm', name: 'WARM', won: true, count: 2 },
      // Ranked first by Beta's config, but never won anywhere.
      { key: 't:cold', name: 'COLD', won: false, count: 2 },
      { key: 'reached_unbucketed', name: 'Reached, no bucket', won: false, count: 1 },
      { key: 'not_connected', name: 'Not connected', won: false, count: 1 },
      { key: 'not_dialled', name: 'Not dialled', won: false, count: 1 },
    ]);
  });

  /**
   * One campaign's agent writes `HOT`, another's `HOT Lead`: one tier, so one
   * tab — they were two, side by side, before a trailing "lead" folded away.
   */
  it('draws one tab for a tier one campaign spells HOT and another HOT Lead', async () => {
    const fx = await setup();
    const a = await campaign(fx, { name: 'Alpha' });
    const b = await campaign(fx, { name: 'Beta', wonBuckets: ['HOT Lead'] });
    await dial(fx, await lead(fx, a), 1, { answer: ['disposition', 'HOT'] });
    await dial(fx, await lead(fx, b), 1, { answer: ['disposition', 'HOT Lead'] });
    await dial(fx, await lead(fx, b), 1, { answer: ['disposition', 'hot_leads'] });
    await dial(fx, await lead(fx, b), 1, { answer: ['disposition', 'WARM Lead'] });

    const res = await get(fx, LIST(fx.ws.id));

    const tiers = res.body.data.tabs.filter((t: { key: string }) => t.key.startsWith('t:'));
    expect(tiers).toEqual([
      { key: 't:hot', name: expect.any(String), won: true, count: 3 },
      // Beta's own won list names only HOT Lead, which is HOT.
      { key: 't:warm', name: 'WARM Lead', won: false, count: 1 },
    ]);
    const hot = await get(fx, LIST(fx.ws.id, 'bucket=t:hot'));
    expect(hot.body.data.items).toHaveLength(3);
  });

  it('serves the first tab with leads by default, newest dial first', async () => {
    const fx = await setup();
    const { hotA, hotB, b } = await twoCampaigns(fx);

    const res = await get(fx, LIST(fx.ws.id));
    expect(res.body.data).toMatchObject({ bucket: 't:hot', page: 1, pageSize: 50, total: 2, totalPages: 1 });
    expect(res.body.data.items.map((r: { id: string }) => r.id)).toEqual([hotB.id, hotA.id]);
    expect(res.body.data.items[0]).toMatchObject({
      id: hotB.id,
      campaign: { id: b.id, name: 'Beta' },
      fields: { name: 'Hot B' },
      attempts: 1,
      longestCallSecs: 30,
      tier: { key: 'hot', name: 'hot', won: true },
      whatsapp: null,
      importedHistory: false,
    });
    expect(typeof res.body.data.items[0].enrolledAt).toBe('string');
  });

  it("shows a row's latest WhatsApp message across all of its calls", async () => {
    const fx = await setup();
    const c = await campaign(fx);
    const cc = await lead(fx, c);
    await dial(fx, cc, 1, { answer: ['disposition', 'HOT'], sessionId: 'wa-list-1' });
    await dial(fx, cc, 2, { answer: ['disposition', 'HOT'], sessionId: 'wa-list-2' });
    await prisma.whatsappMessage.createMany({
      data: [
        { dedupeKey: 'wl1', upstreamSessionId: 'wa-list-1', toNumber: '+91', outcome: 'SENT', eventAt: new Date(Date.UTC(2026, 8, 20)) },
        { dedupeKey: 'wl2', upstreamSessionId: 'wa-list-2', toNumber: '+91', outcome: 'FAILED', eventAt: new Date(Date.UTC(2026, 8, 22)) },
        { dedupeKey: 'wl3', upstreamSessionId: 'wa-list-1', toNumber: '+91', outcome: 'SKIPPED', eventAt: new Date(Date.UTC(2026, 8, 21)) },
      ],
    });

    const res = await get(fx, LIST(fx.ws.id));
    expect(res.body.data.items[0].whatsapp).toEqual({ status: 'failed', at: '2026-09-22T00:00:00.000Z' });
  });

  it('falls back to the first tab when nothing has leads, and omits an empty reached tab', async () => {
    const fx = await setup();
    const c = await campaign(fx);
    await lead(fx, c);

    const res = await get(fx, LIST(fx.ws.id));
    expect(res.body.data.tabs.map((t: { key: string }) => t.key)).toEqual(['not_connected', 'not_dialled']);
    expect(res.body.data.bucket).toBe('not_dialled');
    expect(res.body.data.total).toBe(1);
  });

  it('filters by q without changing the tab counts', async () => {
    const fx = await setup();
    const c = await campaign(fx, { variableMap: { 'Shop Name': 'business_name' } });
    const agarwal = await lead(fx, c);
    await dial(fx, agarwal, 1, { answer: ['disposition', 'HOT'], variables: { contact_name: 'Ramesh', business_name: 'Agarwal Sweets' } });
    const other = await lead(fx, c, { name: 'Suresh' });
    await dial(fx, other, 1, { answer: ['disposition', 'HOT'] });

    const res = await get(fx, LIST(fx.ws.id, 'bucket=t:hot&q=agarwal'));
    expect(res.body.data.items.map((r: { id: string }) => r.id)).toEqual([agarwal.id]);
    expect(res.body.data.items[0].fields).toMatchObject({ name: 'Ramesh', business: 'Agarwal Sweets' });
    expect(res.body.data.total).toBe(1);
    expect(res.body.data.tabs[0]).toMatchObject({ key: 't:hot', count: 2 });
  });

  it('finds a lead by phone however it is written: trunk zero, spaces, a spaced +CC', async () => {
    const fx = await setup();
    const c = await campaign(fx);
    const sunita = await lead(fx, c, { name: 'Sunita', phone: '+919822222222' });
    await dial(fx, sunita, 1, { answer: ['disposition', 'HOT'] });
    const mohan = await lead(fx, c, { name: 'Mohan', phone: '+919811111111' });
    await dial(fx, mohan, 1, { answer: ['disposition', 'HOT'] });

    const ids = async (q: string) =>
      (await get(fx, LIST(fx.ws.id, `bucket=t:hot&q=${encodeURIComponent(q)}`))).body.data.items.map(
        (r: { id: string }) => r.id,
      );

    expect(await ids('09822222222')).toEqual([sunita.id]);
    expect(await ids('98222 22222')).toEqual([sunita.id]);
    expect(await ids('+91 98222 22222')).toEqual([sunita.id]);
    expect(await ids('+919822222222')).toEqual([sunita.id]);
    // A number on nobody's row finds nobody.
    expect(await ids('09833333333')).toEqual([]);
    expect(await ids('+1 982 222 2222')).toEqual([]);
    // Text search is untouched.
    expect(await ids('SUNI')).toEqual([sunita.id]);
  });

  it('narrows to one campaign, and 404s for another workspace’s', async () => {
    const fx = await setup('mine');
    const { a } = await twoCampaigns(fx);
    const theirs = await setup('theirs');
    const foreign = await campaign(theirs);

    const res = await get(fx, LIST(fx.ws.id, `campaignId=${a.id}&bucket=t:hot`));
    expect(res.body.data.tabs[0]).toMatchObject({ key: 't:hot', count: 1 });
    expect(res.body.data.total).toBe(1);
    expect((await get(fx, LIST(fx.ws.id, `campaignId=${foreign.id}`))).status).toBe(404);
  });

  it('refuses an unknown bucket and a malformed page', async () => {
    const fx = await setup();
    await twoCampaigns(fx);
    expect((await get(fx, LIST(fx.ws.id, 'bucket=t:lukewarm'))).status).toBe(400);
    expect((await get(fx, LIST(fx.ws.id, 'bucket=bogus'))).status).toBe(400);
    expect((await get(fx, LIST(fx.ws.id, 'page=0'))).status).toBe(400);
    expect((await get(fx, LIST(fx.ws.id, 'pageSize=900'))).body.data.pageSize).toBe(200);
  });

  it('pages a tab', async () => {
    const fx = await setup();
    const c = await campaign(fx);
    for (let n = 0; n < 3; n += 1) await lead(fx, c);

    const res = await get(fx, LIST(fx.ws.id, 'bucket=not_dialled&pageSize=2&page=2'));
    expect(res.body.data).toMatchObject({ total: 3, totalPages: 2, page: 2 });
    expect(res.body.data.items).toHaveLength(1);
  });

  it('refuses a non-member and never lists another workspace’s leads', async () => {
    const fx = await setup('mine');
    const theirs = await setup('theirs');
    await twoCampaigns(theirs);

    expect((await get(fx, LIST(theirs.ws.id))).status).toBe(403);
    const res = await get(fx, LIST(fx.ws.id));
    expect(res.body.data.tabs.every((t: { count: number }) => t.count === 0)).toBe(true);
  });

  it('is open to a MEMBER', async () => {
    const fx = await setup();
    const member = await makeAccount('member');
    await addMember(fx.ws, member, 'MEMBER');
    expect((await request(app).get(LIST(fx.ws.id)).set(...as(member.clerkUserId, member.email))).status).toBe(200);
  });
});

/**
 * Three campaigns, one of each type, so every way a lead can be outbound,
 * inbound or both is on the page:
 *
 * - Out (OUTBOUND): a lead dialled to HOT, and one nobody has dialled yet.
 * - Both (BOTH): a lead dialled (no answer) who then called in and said WARM,
 *   and a lead on the list who called in before any dial and said HOT.
 * - Help (INBOUND): a caller who said HOT, one whose only call is still open,
 *   and one who talked without an answer to the bucket key.
 */
async function threeDirections(fx: Fx) {
  const out = await campaign(fx, { name: 'Out' });
  const both = await campaign(fx, { name: 'Both', type: 'BOTH' });
  const help = await campaign(fx, { name: 'Help', type: 'INBOUND' });

  const outHot = await lead(fx, out, { name: 'Out Hot' });
  await dial(fx, outHot, 1, { answer: ['disposition', 'HOT'], at: new Date('2026-09-20T05:00:00Z') });
  const outFresh = await lead(fx, out, { name: 'Out Fresh' });

  const bothDialled = await lead(fx, both, { name: 'Both Dialled' });
  await dial(fx, bothDialled, 1, { disposition: 'no_answer', at: new Date('2026-09-19T05:00:00Z') });
  await inbound(fx, bothDialled, { answer: ['disposition', 'WARM'], at: new Date('2026-09-19T09:00:00Z') });
  const bothCaller = await lead(fx, both, { name: 'Both Caller' });
  await inbound(fx, bothCaller, { answer: ['disposition', 'HOT'], at: new Date('2026-09-22T05:00:00Z') });

  const helpHot = await lead(fx, help, { name: 'Help Hot' });
  await inbound(fx, helpHot, { answer: ['disposition', 'HOT'], durationSecs: 75, at: new Date('2026-09-23T05:00:00Z') });
  const helpRinging = await lead(fx, help, { name: 'Help Ringing' });
  await inbound(fx, helpRinging, { open: true });
  const helpTalked = await lead(fx, help, { name: 'Help Talked' });
  await inbound(fx, helpTalked);

  return { out, both, help, outHot, outFresh, bothDialled, bothCaller, helpHot, helpRinging, helpTalked };
}

const ids = (res: { body: { data: { items: { id: string }[] } } }) => res.body.data.items.map((r) => r.id);
const counts = (res: { body: { data: { tabs: { key: string; count: number }[] } } }) =>
  Object.fromEntries(res.body.data.tabs.map((t) => [t.key, t.count]));

describe('GET /leads — inbound callers', () => {
  it('lists an inbound-only campaign’s callers, tiered by what their settled call extracted', async () => {
    const fx = await setup();
    const { help, helpHot, bothCaller, outHot } = await threeDirections(fx);

    const res = await get(fx, LIST(fx.ws.id, 'bucket=t:hot'));
    expect(res.status).toBe(200);
    // Latest call first, whichever way the phone rang.
    expect(ids(res)).toEqual([helpHot.id, bothCaller.id, outHot.id]);
    expect(res.body.data.items[0]).toMatchObject({
      id: helpHot.id,
      campaign: { id: help.id, name: 'Help' },
      fields: { name: 'Help Hot' },
      attempts: 0,
      inboundCalls: 1,
      longestCallSecs: 75,
      tier: { key: 'hot', won: true },
    });
    expect(res.body.data.items[2]).toMatchObject({ id: outHot.id, attempts: 1, inboundCalls: 0 });
  });

  it('narrows to an inbound-only campaign like any other', async () => {
    const fx = await setup();
    const { help } = await threeDirections(fx);

    const res = await get(fx, LIST(fx.ws.id, `campaignId=${help.id}`));
    expect(res.status).toBe(200);
    expect(counts(res)).toEqual({ 't:hot': 1, reached_unbucketed: 1, not_connected: 1, not_dialled: 0 });
    expect(res.body.data.directions).toEqual({ all: 3, outbound: 0, inbound: 3 });
  });

  it('puts a caller whose only call is still open under Not connected, never Not dialled', async () => {
    const fx = await setup();
    const { helpRinging, outFresh } = await threeDirections(fx);

    // Nobody was ever going to dial them, and nobody has spoken to them yet.
    expect(ids(await get(fx, LIST(fx.ws.id, 'bucket=not_dialled')))).toEqual([outFresh.id]);
    expect(ids(await get(fx, LIST(fx.ws.id, 'bucket=not_connected')))).toEqual([helpRinging.id]);
  });

  it('exports inbound callers with every other lead', async () => {
    const fx = await setup();
    await threeDirections(fx);

    const res = await get(fx, EXPORT(fx.ws.id, 'bucket=all'));
    expect(res.status).toBe(200);
    const lines = res.text.slice(1).split('\r\n').filter(Boolean);
    expect(lines).toHaveLength(8);
    expect(lines.find((l) => l.includes('Help Hot'))).toMatch(/^Help,Help Hot,.*,HOT,0,1,75,/);
  });
});

describe('GET /leads — direction', () => {
  it('counts each direction over every bucket, a BOTH lead in both', async () => {
    const fx = await setup();
    await threeDirections(fx);

    const res = await get(fx, LIST(fx.ws.id));
    // Outbound: both of Out's leads, and both of Both's — one on the dial list
    // who has only called in is still on the dial list. Inbound: everyone who
    // called, open call or not. Both Dialled and Both Caller are in both.
    expect(res.body.data.directions).toEqual({ all: 7, outbound: 4, inbound: 5 });
    expect(counts(res)).toEqual({
      't:hot': 3,
      't:warm': 1,
      reached_unbucketed: 1,
      not_connected: 1,
      not_dialled: 1,
    });
  });

  it('counts the bucket tabs inside the direction, and lists only its leads', async () => {
    const fx = await setup();
    const { bothCaller, helpHot, outHot, bothDialled, outFresh } = await threeDirections(fx);

    const inb = await get(fx, LIST(fx.ws.id, 'direction=inbound&bucket=t:hot'));
    expect(inb.status).toBe(200);
    expect(ids(inb)).toEqual([helpHot.id, bothCaller.id]);
    expect(counts(inb)).toEqual({ 't:hot': 2, 't:warm': 1, reached_unbucketed: 1, not_connected: 1, not_dialled: 0 });
    // The direction counts do not move with the direction they are counting.
    expect(inb.body.data.directions).toEqual({ all: 7, outbound: 4, inbound: 5 });

    const out = await get(fx, LIST(fx.ws.id, 'direction=outbound&bucket=t:hot'));
    expect(ids(out)).toEqual([bothCaller.id, outHot.id]);
    // Reached-no-bucket is empty here but the scope has it, so the tab set
    // does not change under the reader when they switch direction.
    expect(counts(out)).toEqual({ 't:hot': 2, 't:warm': 1, reached_unbucketed: 0, not_connected: 0, not_dialled: 1 });
    expect(ids(await get(fx, LIST(fx.ws.id, 'direction=outbound&bucket=t:warm')))).toEqual([bothDialled.id]);
    expect(ids(await get(fx, LIST(fx.ws.id, 'direction=outbound&bucket=not_dialled')))).toEqual([outFresh.id]);

    const all = await get(fx, LIST(fx.ws.id, 'direction=all&bucket=t:hot'));
    expect(ids(all)).toHaveLength(3);
  });

  it('counts the directions inside the search and the campaign', async () => {
    const fx = await setup();
    const { both } = await threeDirections(fx);

    const searched = await get(fx, LIST(fx.ws.id, 'q=help'));
    expect(searched.body.data.directions).toEqual({ all: 3, outbound: 0, inbound: 3 });
    // The bucket tabs still ignore the search.
    expect(counts(searched)['t:hot']).toBe(3);

    const narrowed = await get(fx, LIST(fx.ws.id, `campaignId=${both.id}`));
    expect(narrowed.body.data.directions).toEqual({ all: 2, outbound: 2, inbound: 2 });
  });

  it('serves the first tab with leads inside the direction when no bucket is named', async () => {
    const fx = await setup();
    const c = await campaign(fx, { name: 'Help', type: 'INBOUND' });
    await inbound(fx, await lead(fx, c), { open: true });
    await lead(fx, await campaign(fx, { name: 'Out' }));

    expect((await get(fx, LIST(fx.ws.id, 'direction=inbound'))).body.data.bucket).toBe('not_connected');
    expect((await get(fx, LIST(fx.ws.id, 'direction=outbound'))).body.data.bucket).toBe('not_dialled');
  });

  it('refuses an unknown or repeated direction', async () => {
    const fx = await setup();
    await threeDirections(fx);

    for (const query of ['direction=sideways', 'direction=INBOUND', 'direction=inbound&direction=outbound']) {
      const res = await get(fx, LIST(fx.ws.id, query));
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
      expect(res.body.error.message).toMatch(/direction/);
    }
  });

  it('exports only the direction asked for, and refuses a bad one before writing anything', async () => {
    const fx = await setup();
    await threeDirections(fx);

    const inb = await get(fx, EXPORT(fx.ws.id, 'bucket=all&direction=inbound'));
    expect(inb.status).toBe(200);
    const text: string = inb.text;
    for (const name of ['Both Dialled', 'Both Caller', 'Help Hot', 'Help Ringing', 'Help Talked']) {
      expect(text).toContain(name);
    }
    expect(text).not.toContain('Out Hot');
    expect(text).not.toContain('Out Fresh');

    const out = await get(fx, EXPORT(fx.ws.id, 'bucket=t:hot&direction=outbound'));
    expect(out.text).toContain('Out Hot');
    expect(out.text).toContain('Both Caller');
    expect(out.text).not.toContain('Help Hot');

    const bad = await get(fx, EXPORT(fx.ws.id, 'bucket=all&direction=nope'));
    expect(bad.status).toBe(400);
    expect(bad.headers['content-type']).toMatch(/application\/json/);
  });
});

describe('GET /leads — duration', () => {
  /** Three reached leads at 20s, 60s (its longest of two) and 180s; one nobody reached; one never dialled. */
  async function durations(fx: Fx) {
    const c = await campaign(fx);
    const brief = await lead(fx, c, { name: 'Brief Talk' });
    await dial(fx, brief, 1, { answer: ['disposition', 'HOT'], durationSecs: 20 });
    const minute = await lead(fx, c, { name: 'Minute Talk' });
    await dial(fx, minute, 1, { answer: ['disposition', 'HOT'], durationSecs: 15 });
    await dial(fx, minute, 2, { answer: ['disposition', 'HOT'], durationSecs: 60 });
    const long = await lead(fx, c, { name: 'Long Talk' });
    await dial(fx, long, 1, { answer: ['disposition', 'HOT'], durationSecs: 180 });
    const missed = await lead(fx, c, { name: 'Never Picked' });
    await dial(fx, missed, 1, { disposition: 'no_answer', durationSecs: 0 });
    await lead(fx, c, { name: 'Not Rung' });
    return { c, brief, minute, long };
  }

  it('narrows on the longest answered call, inclusive, without moving the tab counts', async () => {
    const fx = await setup();
    const { brief, minute, long } = await durations(fx);

    const atLeastMinute = await get(fx, LIST(fx.ws.id, 'bucket=t:hot&minDurationSecs=60'));
    expect(ids(atLeastMinute).sort()).toEqual([minute.id, long.id].sort());
    expect(atLeastMinute.body.data.total).toBe(2);
    expect(atLeastMinute.body.data.directions.all).toBe(2);
    expect(counts(atLeastMinute)).toMatchObject({ 't:hot': 3 });

    const underHalf = await get(fx, LIST(fx.ws.id, 'bucket=t:hot&maxDurationSecs=29'));
    expect(ids(underHalf)).toEqual([brief.id]);

    // A bound is about a conversation: the unreached and the undialled have none.
    for (const bucket of ['not_connected', 'not_dialled']) {
      const res = await get(fx, LIST(fx.ws.id, `bucket=${bucket}&minDurationSecs=0`));
      expect(res.body.data.total, bucket).toBe(0);
    }
  });

  it('refuses a malformed or inverted range', async () => {
    const fx = await setup();
    for (const query of ['minDurationSecs=-5', 'maxDurationSecs=1e3', 'minDurationSecs=90&maxDurationSecs=60']) {
      const res = await get(fx, LIST(fx.ws.id, query));
      expect(res.status, query).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_ERROR');
    }
  });

  it('exports under the same bounds, and refuses a bad one before writing anything', async () => {
    const fx = await setup();
    await durations(fx);

    const res = await get(fx, EXPORT(fx.ws.id, 'bucket=all&minDurationSecs=60'));
    expect(res.status).toBe(200);
    expect(res.text).toContain('Minute Talk');
    expect(res.text).toContain('Long Talk');
    expect(res.text).not.toContain('Brief Talk');
    expect(res.text).not.toContain('Never Picked');

    const bad = await get(fx, EXPORT(fx.ws.id, 'bucket=all&maxDurationSecs=x'));
    expect(bad.status).toBe(400);
    expect(bad.headers['content-type']).toMatch(/application\/json/);
  });
});

describe('GET /leads/:id', () => {
  it('is a 404 once the campaign has moved to another workspace, cached index or not', async () => {
    const fx = await setup();
    const c = await campaign(fx);
    // Never dialled: no call whose own read would refuse it on the way.
    const cc = await lead(fx, c, { name: 'Moved Away' });
    expect((await get(fx, LIST(fx.ws.id))).body.data.total).toBe(1);
    const elsewhere = await makeWorkspace(fx.owner, 'Elsewhere');
    await prisma.campaign.update({ where: { id: c.id }, data: { workspaceId: elsewhere.id } });

    const res = await get(fx, DETAIL(fx.ws.id, cc.id));
    expect(res.status).toBe(404);
  });

  it('returns the status mix, ledger cost, the best call and every WhatsApp message', async () => {
    const fx = await setup();
    const c = await campaign(fx);
    const cc = await lead(fx, c);
    await dial(fx, cc, 1, { disposition: 'no_answer', sessionId: 's1' });
    const best = await dial(fx, cc, 2, {
      answer: ['disposition', 'HOT'],
      durationSecs: 90,
      sessionId: 's2',
      extraction: { disposition: 'HOT', summary: 'Wants 20 cartons.' },
    });
    await dial(fx, cc, 3, { disposition: 'no_answer' });
    await prisma.creditTransaction.create({
      data: { accountId: fx.owner.id, workspaceId: fx.ws.id, callAttemptId: best.id, amount: -15_000n, type: 'CALL_USAGE', reference: best.id },
    });
    await prisma.whatsappMessage.createMany({
      data: [
        { dedupeKey: 'w1', upstreamSessionId: 's1', toNumber: '+91', outcome: 'SKIPPED', eventAt: new Date('2026-09-20T06:00:00Z') },
        { dedupeKey: 'w2', upstreamSessionId: 's2', toNumber: '+91', outcome: 'SENT', templateRef: 'rate_list', eventAt: new Date('2026-09-21T06:00:00Z') },
      ],
    });

    const res = await get(fx, DETAIL(fx.ws.id, cc.id));
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      id: cc.id,
      statusMix: [
        { label: 'no_answer', count: 2 },
        { label: 'completed', count: 1 },
      ],
      costCredits: 1.5,
      representativeCall: { id: best.id, summary: { source: 'extraction', text: 'Wants 20 cartons.' } },
      whatsapp: [
        { status: 'sent', at: '2026-09-21T06:00:00.000Z', template: 'rate_list' },
        { status: 'skipped', at: '2026-09-20T06:00:00.000Z', template: null },
      ],
    });
  });

  it('has no representative call for a lead nobody dialled', async () => {
    const fx = await setup();
    const c = await campaign(fx);
    const cc = await lead(fx, c);
    const res = await get(fx, DETAIL(fx.ws.id, cc.id));
    expect(res.body.data).toMatchObject({ statusMix: [], costCredits: 0, representativeCall: null, whatsapp: [] });
  });

  it('404s for another workspace’s lead', async () => {
    const fx = await setup('mine');
    const theirs = await setup('theirs');
    const cc = await lead(theirs, await campaign(theirs));
    expect((await get(fx, DETAIL(fx.ws.id, cc.id))).status).toBe(404);
    expect((await get(fx, DETAIL(fx.ws.id, 'nonsense'))).status).toBe(404);
  });
});

describe('GET /leads/export', () => {
  const HEADER =
    'campaign,name,business,city,category,volume,phone,bucket,attempts,inbound_calls,longest_call_secs,cost_credits,status_mix,enrolled_at,imported_history,whatsapp,whatsapp_at,summary,transcript';

  it('streams a CSV with the exact header, escaped cells and the best call', async () => {
    const fx = await setup();
    const c = await campaign(fx, { name: 'Alpha' });
    const cc = await lead(fx, c, { name: '=HYPERLINK("x")', phone: '+919811111111' });
    await dial(fx, cc, 1, {
      answer: ['disposition', 'HOT'],
      extraction: { disposition: 'HOT', call_outcome_reason_vocobaseplatform: 'Interested' },
      transcript: [
        { role: 'assistant', content: 'Namaste' },
        { role: 'user', content: 'Haan bolo' },
      ],
    });
    await lead(fx, c, { name: 'Nobody' });

    const res = await get(fx, EXPORT(fx.ws.id, 'bucket=t:hot'));
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('text/csv; charset=utf-8');
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.headers['content-disposition']).toMatch(/^attachment; filename="leads-t-hot-\d{4}-\d{2}-\d{2}\.csv"$/);

    const text: string = res.text;
    expect(text.startsWith('﻿')).toBe(true);
    const [header, ...rest] = text.slice(1).split('\r\n');
    expect(header).toBe(HEADER);
    const row = rest.join('\r\n');
    expect(row).toContain(`Alpha,"'=HYPERLINK(""x"")"`);
    expect(row).toContain(`'+919811111111`);
    expect(row).toContain(',HOT,1,0,30,0,completed: 1,');
    expect(row).toContain(',Interested,"Agent: Namaste\nCustomer: Haan bolo"');
    expect(row).not.toContain('Nobody');
  });

  it("writes each lead's latest WhatsApp message across its calls", async () => {
    const fx = await setup();
    const c = await campaign(fx, { name: 'Alpha' });
    const cc = await lead(fx, c, { name: 'Messaged' });
    await dial(fx, cc, 1, { answer: ['disposition', 'HOT'], sessionId: 'wa-exp-1' });
    await dial(fx, cc, 2, { answer: ['disposition', 'HOT'], sessionId: 'wa-exp-2' });
    await prisma.whatsappMessage.createMany({
      data: [
        { dedupeKey: 'we1', upstreamSessionId: 'wa-exp-1', toNumber: '+91', outcome: 'FAILED', eventAt: new Date(Date.UTC(2026, 8, 23)) },
        { dedupeKey: 'we2', upstreamSessionId: 'wa-exp-2', toNumber: '+91', outcome: 'SENT', eventAt: new Date(Date.UTC(2026, 8, 21)) },
      ],
    });

    const res = await get(fx, EXPORT(fx.ws.id, 'bucket=t:hot'));
    const row = res.text.slice(1).split('\r\n')[1]!;
    expect(row).toContain(',failed,2026-09-23T00:00:00.000Z,');
  });

  it('writes the bucket a lead was listed under, even if a call landed since', async () => {
    const fx = await setup();
    const c = await campaign(fx);
    const cc = await lead(fx, c, { name: 'Late Answer' });
    await dial(fx, cc, 1, { disposition: 'no_answer', durationSecs: 0 });
    // The page builds and caches its index here...
    expect((await get(fx, LIST(fx.ws.id, 'bucket=not_connected'))).body.data.total).toBe(1);
    // ...and a conversation with a brand-new answer lands before the export.
    await dial(fx, cc, 2, { answer: ['disposition', 'Brand New'], durationSecs: 50 });

    const res = await get(fx, EXPORT(fx.ws.id, 'bucket=not_connected'));
    const row = res.text.slice(1).split('\r\n')[1]!;
    expect(row).toContain('Late Answer');
    expect(row).toContain(',Not connected,');
  });

  it('exports every lead with bucket=all and names the file for it', async () => {
    const fx = await setup();
    const c = await campaign(fx);
    await lead(fx, c, { name: 'One' });
    await lead(fx, c, { name: 'Two' });

    const res = await get(fx, EXPORT(fx.ws.id, 'bucket=all'));
    expect(res.headers['content-disposition']).toMatch(/filename="leads-all-/);
    const lines = res.text.slice(1).split('\r\n').filter(Boolean);
    expect(lines).toHaveLength(3);
    expect(lines[1]).toContain('Not dialled');
  });

  it('reads the representative calls 200 at a time, never the whole list at once', async () => {
    const fx = await setup();
    const c = await campaign(fx);
    const n = 201;
    const at = new Date('2026-09-20T05:00:00Z');
    await prisma.contact.createMany({
      data: Array.from({ length: n }, (_, i) => ({
        id: `ct-${i}`,
        workspaceId: fx.ws.id,
        phone: `+9197000${String(i).padStart(5, '0')}`,
        name: `Lead ${i}`,
      })),
    });
    await prisma.campaignContact.createMany({
      data: Array.from({ length: n }, (_, i) => ({
        id: `cc-${i}`,
        campaignId: c.id,
        contactId: `ct-${i}`,
        createdAt: new Date('2026-09-01T00:00:00Z'),
      })),
    });
    await prisma.callAttempt.createMany({
      data: Array.from({ length: n }, (_, i) => ({
        workspaceId: fx.ws.id,
        accountId: fx.owner.id,
        campaignId: c.id,
        campaignContactId: `cc-${i}`,
        attemptNo: 1,
        startedAt: at,
        resolvedAt: at,
        status: 'COMPLETED' as const,
        disposition: 'completed',
        durationSecs: 30,
        transcript: [{ role: 'user', content: `turn ${i}` }],
      })),
    });

    // The export is a heavy route, so it reads through the reports client.
    const spy = vi.spyOn(prismaReports.callAttempt, 'findMany');
    try {
      const res = await get(fx, EXPORT(fx.ws.id, 'bucket=all'));
      expect(res.status).toBe(200);
      expect(res.text.slice(1).split('\r\n').filter(Boolean)).toHaveLength(n + 1);
      expect(res.text).toContain('Customer: turn 200');

      const heavyReads = spy.mock.calls
        .map(([args]) => args as { select?: { transcript?: boolean }; where?: { id?: { in?: string[] } } })
        .filter((args) => args?.select?.transcript === true);
      expect(heavyReads.map((args) => args.where?.id?.in?.length)).toEqual([200, 1]);
    } finally {
      spy.mockRestore();
    }
  });

  it('never reads a transcript that left the workspace inside the cache window', async () => {
    // The snapshot is cached for 30 s. A campaign transferred to another
    // workspace in that window is still in the cached leads, so the heavy read
    // must scope by the campaign's CURRENT workspace, not trust the ids.
    const fx = await setup('mine');
    const other = await setup('theirs');
    const c = await campaign(fx, { name: 'Alpha' });
    const cc = await lead(fx, c, { name: 'Moved' });
    await dial(fx, cc, 1, {
      answer: ['disposition', 'HOT'],
      extraction: { disposition: 'HOT', call_outcome_reason_vocobaseplatform: 'Private reason' },
      transcript: [{ role: 'user', content: 'Private words' }],
    });

    expect((await get(fx, LIST(fx.ws.id))).status).toBe(200);
    await prisma.campaign.update({ where: { id: c.id }, data: { workspaceId: other.ws.id } });

    const res = await get(fx, EXPORT(fx.ws.id, 'bucket=all'));
    expect(res.status).toBe(200);
    expect(res.text).toContain('Moved');
    expect(res.text).not.toContain('Private words');
    expect(res.text).not.toContain('Private reason');
  });

  it('exports a best call that came in, and never once its campaign has left', async () => {
    const fx = await setup('mine');
    const other = await setup('theirs');
    const c = await campaign(fx, { name: 'Both', type: 'BOTH' });
    const cc = await lead(fx, c, { name: 'Rang Back' });
    await dial(fx, cc, 1, { disposition: 'no_answer' });
    const call = await inbound(fx, cc, { answer: ['disposition', 'HOT'] });
    await prisma.campaignInboundCall.update({
      where: { id: call.id },
      data: {
        extraction: { disposition: 'HOT', summary: 'Called back for the rate list.' },
        transcript: [{ role: 'user', content: 'Rate list bhejo' }],
      },
    });

    const res = await get(fx, EXPORT(fx.ws.id, 'bucket=all'));
    expect(res.status).toBe(200);
    expect(res.text).toContain(',Called back for the rate list.,Customer: Rate list bhejo');

    await prisma.campaign.update({ where: { id: c.id }, data: { workspaceId: other.ws.id } });
    const moved = await get(fx, EXPORT(fx.ws.id, 'bucket=all'));
    expect(moved.status).toBe(200);
    expect(moved.text).toContain('Rang Back');
    expect(moved.text).not.toContain('Rate list bhejo');
  });

  it('refuses a bad bucket or a foreign campaign before writing anything', async () => {
    const fx = await setup('mine');
    const theirs = await setup('theirs');
    const foreign = await campaign(theirs);

    const bad = await get(fx, EXPORT(fx.ws.id, 'bucket=t:nope'));
    expect(bad.status).toBe(400);
    expect(bad.headers['content-type']).toMatch(/application\/json/);
    expect((await get(fx, EXPORT(fx.ws.id, `bucket=all&campaignId=${foreign.id}`))).status).toBe(404);
    expect((await get(fx, EXPORT(theirs.ws.id, 'bucket=all'))).status).toBe(403);
  });
});

describe('the read limiter', () => {
  it('refuses a workspace past its per-minute budget, across every leads route, and no other', async () => {
    const fx = await setup('mine');
    const other = await setup('theirs');
    const { LEADS_READ_LIMIT } = await import('../src/routes/leads.routes.js');
    const detail = DETAIL(fx.ws.id, 'nope');

    // Detail 404s are the cheapest read, and count like any other.
    for (let i = 0; i < LEADS_READ_LIMIT; i += 1) expect((await get(fx, detail)).status).toBe(404);

    const list = await get(fx, LIST(fx.ws.id));
    expect(list.status).toBe(429);
    expect(list.body.error.code).toBe('RATE_LIMITED');
    expect(list.headers['retry-after']).toBeDefined();
    expect((await get(fx, EXPORT(fx.ws.id, 'bucket=all'))).status).toBe(429);
    expect((await get(other, LIST(other.ws.id))).status).toBe(200);
  });
});
