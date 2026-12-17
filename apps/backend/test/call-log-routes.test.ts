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

const { prisma } = await import('../src/lib/prisma.js');
const { createApp } = await import('../src/app.js');
const { truncateAll } = await import('./setup.js');
const { addMember, as, makeAccount, makeAgent, makeWorkspace } = await import('./helpers.js');
const { clearCallLogCache } = await import('../src/services/callLog.js');

const app = createApp();

/**
 * The Calls log: campaign dials and inbound calls from this service's own
 * tables, paginated with an exact total. Seeded like the campaign-insights
 * core test — a lead-bucket key whose answers are HOT / WARM / COLD, two won.
 */

let seq = 0;

interface Fx {
  owner: Account;
  ws: Workspace;
  campaign: Campaign;
}

async function setup(handle = 'owner', fields: Partial<Campaign> = {}): Promise<Fx> {
  const owner = await makeAccount(handle);
  const ws = await makeWorkspace(owner, `${handle} ws`);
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

async function lead(ws: Workspace, campaign: Campaign, fields: { name?: string; metadata?: object; phone?: string } = {}) {
  seq += 1;
  const contact = await prisma.contact.create({
    data: {
      workspaceId: ws.id,
      phone: fields.phone ?? `+9198765${String(10000 + seq).padStart(5, '0')}`,
      name: fields.name,
      metadata: fields.metadata ?? {},
    },
  });
  return prisma.campaignContact.create({ data: { campaignId: campaign.id, contactId: contact.id } });
}

async function dial(
  fx: Fx,
  cc: { id: string; campaignId: string },
  attemptNo: number,
  fields: {
    at?: Date;
    disposition?: string | null;
    bucket?: string;
    durationSecs?: number;
    refused?: boolean;
    inFlight?: boolean;
    variables?: object;
    transcript?: object[];
    extraction?: object;
    sessionId?: string;
    callId?: string;
    recording?: boolean;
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
      status: fields.refused ? 'FAILED' : fields.inFlight ? 'RINGING' : 'COMPLETED',
      launchError: fields.refused ? 'refused' : null,
      resolvedAt: fields.inFlight ? null : at,
      disposition: fields.disposition === undefined ? 'completed' : fields.disposition,
      durationSecs: fields.durationSecs ?? (fields.inFlight ? null : 30),
      extraction: fields.extraction ?? (fields.bucket ? { disposition: fields.bucket } : undefined),
      variables: fields.variables,
      transcript: fields.transcript,
      upstreamSessionId: fields.sessionId,
      upstreamCallId: fields.callId,
      recordingAvailable: fields.recording,
    },
  });
}

async function inbound(
  fx: Fx,
  fields: { at?: Date; from?: string; ccId?: string; extraction?: object; transcript?: object[]; phoneCallId?: string; sessionId?: string; open?: boolean } = {},
) {
  const arrivedAt = fields.at ?? new Date(Date.UTC(2026, 8, 21, 5, 0));
  return prisma.campaignInboundCall.create({
    data: {
      campaignId: fx.campaign.id,
      workspaceId: fx.ws.id,
      campaignContactId: fields.ccId,
      phoneNumberId: 'did-1',
      fromNumber: fields.from ?? '+919000000001',
      arrivedAt,
      // Settled unless the test says otherwise: the routing policy writes the
      // row while the phone rings, and only the completion stamps endedAt.
      endedAt: fields.open ? null : new Date(arrivedAt.getTime() + 45_000),
      durationSecs: fields.open ? null : 45,
      // The settle writes the disposition, so an open row has none.
      disposition: fields.open ? null : 'completed',
      extraction: fields.extraction,
      transcript: fields.transcript,
      upstreamPhoneCallId: fields.phoneCallId,
      upstreamSessionId: fields.sessionId,
      recordingAvailable: true,
    },
  });
}

const LIST = (wsId: string, query = '') => `/api/workspaces/${wsId}/call-log${query ? `?${query}` : ''}`;
const DETAIL = (wsId: string, id: string) => `/api/workspaces/${wsId}/call-log/${id}`;

function get(fx: Fx, path: string) {
  return request(app).get(path).set(...as(fx.owner.clerkUserId, fx.owner.email));
}

beforeEach(async () => {
  await truncateAll();
  clearCallLogCache();
});

describe('GET /call-log', () => {
  it('pages newest first with an exact total', async () => {
    const fx = await setup();
    const cc = await lead(fx.ws, fx.campaign);
    for (let n = 1; n <= 5; n += 1) await dial(fx, cc, n);

    const first = await get(fx, LIST(fx.ws.id, 'pageSize=2'));
    expect(first.status).toBe(200);
    expect(first.body.data).toMatchObject({ page: 1, pageSize: 2, total: 5, totalPages: 3 });
    expect(first.body.data.items.map((r: { attemptOrdinal: number }) => r.attemptOrdinal)).toEqual([5, 4]);

    const last = await get(fx, LIST(fx.ws.id, 'pageSize=2&page=3'));
    expect(last.body.data.items.map((r: { attemptOrdinal: number }) => r.attemptOrdinal)).toEqual([1]);
    expect(last.body.data.total).toBe(5);
  });

  it('defaults to 50 a page, clamps at 100 and refuses a malformed page', async () => {
    const fx = await setup();
    expect((await get(fx, LIST(fx.ws.id))).body.data.pageSize).toBe(50);
    expect((await get(fx, LIST(fx.ws.id, 'pageSize=500'))).body.data.pageSize).toBe(100);
    expect((await get(fx, LIST(fx.ws.id, 'page=0'))).status).toBe(400);
    expect((await get(fx, LIST(fx.ws.id, 'page=abc'))).status).toBe(400);
    expect((await get(fx, LIST(fx.ws.id, 'pageSize=-1'))).status).toBe(400);
    expect((await get(fx, LIST(fx.ws.id, 'from=yesterday'))).status).toBe(400);
    expect((await get(fx, LIST(fx.ws.id, `q=${'x'.repeat(81)}`))).status).toBe(400);
  });

  it('shows a row with everything the table draws', async () => {
    const agent = await makeAgent(null, 'Priya');
    const fx = await setup('rowowner', { variableMap: { 'Shop Name': 'business_name' } });
    await prisma.agent.update({ where: { id: agent.id }, data: { workspaceId: fx.ws.id } });
    await prisma.campaign.update({ where: { id: fx.campaign.id }, data: { agentId: agent.id } });
    const cc = await lead(fx.ws, fx.campaign, { name: 'Ramesh', phone: '+919811111111' });
    const a = await dial(fx, cc, 1, {
      bucket: 'Hot',
      durationSecs: 95,
      variables: { contact_name: 'Ramesh Kumar', business_name: 'Agarwal Sweets', city: 'Bhopal' },
      callId: 'up-call-1',
      recording: true,
    });

    const res = await get(fx, LIST(fx.ws.id));
    expect(res.body.data.items).toEqual([
      {
        id: a.id,
        direction: 'outbound',
        startedAt: a.startedAt.toISOString(),
        campaign: { id: fx.campaign.id, name: 'Outbound' },
        agent: { id: agent.id, name: 'Priya' },
        phone: '+919811111111',
        fields: { name: 'Ramesh Kumar', business: 'Agarwal Sweets', city: 'Bhopal', category: null, volume: null },
        attemptOrdinal: 1,
        durationSecs: 95,
        status: 'completed',
        disposition: 'completed',
        tier: { key: 'hot', name: 'Hot', won: true },
        whatsapp: null,
        hasRecording: true,
        upstreamCallId: 'up-call-1',
      },
    ]);
  });

  it('includes an in-flight dial with no ordinal, and excludes a refused claim from rows and ordinals', async () => {
    const fx = await setup();
    const cc = await lead(fx.ws, fx.campaign);
    await dial(fx, cc, 1, { refused: true, disposition: null });
    const second = await dial(fx, cc, 2, { disposition: 'no_answer' });
    const third = await dial(fx, cc, 3, { inFlight: true, disposition: null });

    const items = (await get(fx, LIST(fx.ws.id))).body.data.items;
    expect(items.map((r: { id: string }) => r.id)).toEqual([third.id, second.id]);
    expect(items[0]).toMatchObject({ status: 'ringing', attemptOrdinal: null, durationSecs: null });
    // The refused claim was attemptNo 1; the first dial that rang is ordinal 1.
    expect(items[1].attemptOrdinal).toBe(1);
  });

  it('gives a call its own tier, never one off a voicemail', async () => {
    const fx = await setup();
    const cc = await lead(fx.ws, fx.campaign);
    const vm = await dial(fx, cc, 1, { disposition: 'voicemail', bucket: 'HOT' });
    const cold = await dial(fx, cc, 2, { bucket: 'COLD' });

    const byId = Object.fromEntries(
      (await get(fx, LIST(fx.ws.id))).body.data.items.map((r: { id: string; tier: unknown }) => [r.id, r.tier]),
    );
    expect(byId[vm.id]).toBeNull();
    expect(byId[cold.id]).toEqual({ key: 'cold', name: 'COLD', won: false });
  });

  it('merges inbound calls into the log', async () => {
    const fx = await setup('inowner', { type: 'BOTH' });
    const cc = await lead(fx.ws, fx.campaign, { name: 'Known Caller' });
    await dial(fx, cc, 1, { at: new Date(Date.UTC(2026, 8, 20, 5, 0)) });
    const call = await inbound(fx, { ccId: cc.id, from: '+919000000002', extraction: { disposition: 'warm' }, phoneCallId: 'vb-call-9' });

    const items = (await get(fx, LIST(fx.ws.id))).body.data.items;
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      id: `in_${call.id}`,
      direction: 'inbound',
      phone: '+919000000002',
      attemptOrdinal: null,
      status: 'completed',
      durationSecs: 45,
      tier: { key: 'warm', name: 'warm', won: true },
      hasRecording: true,
      upstreamCallId: 'vb-call-9',
    });
    expect(items[0].fields.name).toBe('Known Caller');
  });

  it('shows the WhatsApp outcome of the call session', async () => {
    const fx = await setup();
    const cc = await lead(fx.ws, fx.campaign);
    await dial(fx, cc, 1, { sessionId: 'sess-wa' });
    await prisma.whatsappMessage.create({
      data: { dedupeKey: 'w1', upstreamSessionId: 'sess-wa', toNumber: '+91', outcome: 'SENT', eventAt: new Date(Date.UTC(2026, 8, 20)) },
    });
    await prisma.whatsappMessage.create({
      data: { dedupeKey: 'w2', upstreamSessionId: 'sess-wa', toNumber: '+91', outcome: 'FAILED', eventAt: new Date(Date.UTC(2026, 8, 21)) },
    });

    expect((await get(fx, LIST(fx.ws.id))).body.data.items[0].whatsapp).toBe('failed');
  });

  describe('search', () => {
    it('matches name, phone, disposition and any value the dial was sent', async () => {
      const fx = await setup();
      const a = await lead(fx.ws, fx.campaign, { name: 'Sunita', phone: '+919822222222' });
      const b = await lead(fx.ws, fx.campaign, { name: 'Mohan' });
      const onA = await dial(fx, a, 1, { disposition: 'busy' });
      const onB = await dial(fx, b, 1, { variables: { shop: 'Gupta Kirana Store' } });

      const ids = async (q: string) =>
        (await get(fx, LIST(fx.ws.id, `q=${encodeURIComponent(q)}`))).body.data.items.map((r: { id: string }) => r.id);

      expect(await ids('suni')).toEqual([onA.id]);
      expect(await ids('98222')).toEqual([onA.id]);
      expect(await ids('BUSY')).toEqual([onA.id]);
      expect(await ids('kirana')).toEqual([onB.id]);
      expect((await get(fx, LIST(fx.ws.id, 'q=kirana'))).body.data.total).toBe(1);
    });

    it('finds a phone however it is written: trunk zero, spaces, a spaced +CC', async () => {
      const fx = await setup('phones', { type: 'BOTH' });
      const a = await lead(fx.ws, fx.campaign, { name: 'Sunita', phone: '+919822222222' });
      const b = await lead(fx.ws, fx.campaign, { name: 'Mohan', phone: '+919811111111' });
      const onA = await dial(fx, a, 1);
      await dial(fx, b, 1);
      const call = await inbound(fx, { from: '+919822222222' });

      const ids = async (q: string) =>
        ((await get(fx, LIST(fx.ws.id, `q=${encodeURIComponent(q)}`))).body.data.items as { id: string }[])
          .map((r) => r.id)
          .sort();
      const both = [onA.id, `in_${call.id}`].sort();

      expect(await ids('09822222222')).toEqual(both);
      expect(await ids('98222 22222')).toEqual(both);
      expect(await ids('+91 98222 22222')).toEqual(both);
      expect(await ids('+919822222222')).toEqual(both);
      expect((await get(fx, LIST(fx.ws.id, `q=${encodeURIComponent('+91 98222 22222')}`))).body.data.total).toBe(2);
      // A number that is on nobody's row finds nobody.
      expect(await ids('09833333333')).toEqual([]);
      expect(await ids('+1 982 222 2222')).toEqual([]);
      // Text search is untouched.
      expect(await ids('suni')).toEqual([onA.id]);
    });

    it('treats % and _ as text, not wildcards', async () => {
      const fx = await setup();
      const a = await lead(fx.ws, fx.campaign, { name: '100% Pure' });
      const b = await lead(fx.ws, fx.campaign, { name: 'Plain' });
      const onA = await dial(fx, a, 1);
      await dial(fx, b, 1);

      const res = await get(fx, LIST(fx.ws.id, `q=${encodeURIComponent('%')}`));
      expect(res.body.data.items.map((r: { id: string }) => r.id)).toEqual([onA.id]);
      expect((await get(fx, LIST(fx.ws.id, 'q=_'))).body.data.total).toBe(0);
    });
  });

  describe('filters', () => {
    it('narrows by campaign, agent, range and status', async () => {
      const agent = await makeAgent(null, 'Asha');
      const fx = await setup();
      await prisma.agent.update({ where: { id: agent.id }, data: { workspaceId: fx.ws.id } });
      const other = await prisma.campaign.create({
        data: { workspaceId: fx.ws.id, name: 'Second', agentId: agent.id },
      });
      const cc1 = await lead(fx.ws, fx.campaign);
      const cc2 = await lead(fx.ws, other);
      const early = await dial(fx, cc1, 1, { at: new Date('2026-09-01T10:00:00Z'), disposition: 'no_answer' });
      const late = await dial(fx, cc2, 1, { at: new Date('2026-09-10T10:00:00Z') });

      const ids = async (query: string) =>
        (await get(fx, LIST(fx.ws.id, query))).body.data.items.map((r: { id: string }) => r.id);

      expect(await ids(`campaignId=${other.id}`)).toEqual([late.id]);
      expect(await ids(`agentId=${agent.id}`)).toEqual([late.id]);
      expect(await ids('from=2026-09-05T00:00:00Z')).toEqual([late.id]);
      expect(await ids('to=2026-09-05T00:00:00Z')).toEqual([early.id]);
      expect(await ids('status=no_answer')).toEqual([early.id]);
      // Status matches the dial's own status as well as its disposition.
      expect(await ids('status=COMPLETED')).toEqual([late.id, early.id]);
    });

    it('narrows by duration on both directions, inclusive, leaving out a call still in flight', async () => {
      const fx = await setup();
      const cc = await lead(fx.ws, fx.campaign);
      const short = await dial(fx, cc, 1, { durationSecs: 10 });
      const long = await dial(fx, cc, 2, { durationSecs: 120 });
      await dial(fx, cc, 3, { inFlight: true });
      const call = await inbound(fx); // 45 seconds

      const ids = async (query: string) => {
        const res = await get(fx, LIST(fx.ws.id, query));
        return { ids: res.body.data.items.map((r: { id: string }) => r.id).sort(), total: res.body.data.total };
      };
      const sorted = (...xs: string[]) => [...xs].sort();

      expect(await ids('minDurationSecs=30')).toEqual({ ids: sorted(long.id, `in_${call.id}`), total: 2 });
      expect(await ids('maxDurationSecs=45')).toEqual({ ids: sorted(short.id, `in_${call.id}`), total: 2 });
      expect(await ids('minDurationSecs=10&maxDurationSecs=10')).toEqual({ ids: [short.id], total: 1 });
      expect((await ids('minDurationSecs=0')).total).toBe(3);
      expect((await ids('')).total).toBe(4);
    });

    it('refuses a malformed or inverted duration range', async () => {
      const fx = await setup();
      for (const query of ['minDurationSecs=-1', 'minDurationSecs=1.5', 'maxDurationSecs=abc', 'maxDurationSecs=86401', 'minDurationSecs=60&maxDurationSecs=30']) {
        const res = await get(fx, LIST(fx.ws.id, query));
        expect(res.status, query).toBe(400);
        expect(res.body.error.code).toBe('VALIDATION_ERROR');
      }
    });

    it('answers 404, never an empty list, for another workspace’s campaign or agent', async () => {
      const fx = await setup('mine');
      const theirs = await setup('theirs');
      const theirAgent = await makeAgent(theirs.ws, 'Theirs');

      expect((await get(fx, LIST(fx.ws.id, `campaignId=${theirs.campaign.id}`))).status).toBe(404);
      expect((await get(fx, LIST(fx.ws.id, `agentId=${theirAgent.id}`))).status).toBe(404);
      expect((await get(fx, LIST(fx.ws.id, 'campaignId=nonsense'))).status).toBe(404);
    });
  });

  describe('isolation', () => {
    it('refuses a non-member and never lists another workspace’s calls', async () => {
      const fx = await setup('mine');
      const theirs = await setup('theirs');
      const cc = await lead(theirs.ws, theirs.campaign);
      await dial(theirs, cc, 1);

      expect((await get(fx, LIST(theirs.ws.id))).status).toBe(403);
      expect((await get(fx, LIST(fx.ws.id))).body.data.total).toBe(0);
    });

    it('is open to a MEMBER', async () => {
      const fx = await setup();
      const member = await makeAccount('member');
      await addMember(fx.ws, member, 'MEMBER');
      const res = await request(app).get(LIST(fx.ws.id)).set(...as(member.clerkUserId, member.email));
      expect(res.status).toBe(200);
    });
  });
});

describe('GET /call-log/:id', () => {
  it('prefers an extracted summary, and reads the transcript and themes', async () => {
    const fx = await setup('detail', {
      insightConfig: {
        themes: [
          { id: 'catalogue', label: 'Catalogue', keywords: ['rate list'], action: false },
          { id: 'bulk', label: 'Bulk', keywords: ['distributor'], action: true },
        ],
      },
    });
    const cc = await lead(fx.ws, fx.campaign);
    const a = await dial(fx, cc, 1, {
      extraction: {
        disposition: 'HOT',
        call_summary: 'Wants the rate list on WhatsApp.',
        call_outcome_reason_vocobaseplatform: 'Interested',
      },
      transcript: [
        { role: 'assistant', content: 'Are you a distributor?' },
        { role: 'user', content: 'Rate list bhej do' },
      ],
      callId: 'up-1',
      recording: true,
    });

    const res = await get(fx, DETAIL(fx.ws.id, a.id));
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      id: a.id,
      summary: { source: 'extraction', text: 'Wants the rate list on WhatsApp.' },
      // "distributor" is only on the agent's side of the call.
      themes: ['Catalogue'],
      recordingAvailable: true,
      upstreamCallId: 'up-1',
    });
    expect(res.body.data.transcript.kind).toBe('turns');
    expect(res.body.data.transcript.turns).toHaveLength(2);
    expect(res.body.data.extraction.disposition).toBe('HOT');
  });

  it('falls back to the call note, then to nothing', async () => {
    const fx = await setup();
    const cc = await lead(fx.ws, fx.campaign);
    const both = await dial(fx, cc, 1, {
      extraction: {
        summary: '   ',
        call_outcome_reason_vocobaseplatform: 'Busy at the shop',
        next_call_instructions_vocobaseplatform: 'Call after 6pm',
      },
    });
    const one = await dial(fx, cc, 2, { extraction: { next_call_instructions_vocobaseplatform: 'Send catalogue' } });
    const none = await dial(fx, cc, 3);

    expect((await get(fx, DETAIL(fx.ws.id, both.id))).body.data.summary).toEqual({
      source: 'call_note',
      text: 'Busy at the shop. Call after 6pm',
    });
    expect((await get(fx, DETAIL(fx.ws.id, one.id))).body.data.summary).toEqual({ source: 'call_note', text: 'Send catalogue' });
    const empty = (await get(fx, DETAIL(fx.ws.id, none.id))).body.data;
    expect(empty.summary).toBeNull();
    expect(empty.transcript).toEqual({ kind: 'unavailable', reason: null });
    expect(empty.themes).toEqual([]);
  });

  it('reports an inbound call that has not settled as in progress, not completed', async () => {
    const fx = await setup('inopen', { type: 'BOTH' });
    const open = await inbound(fx, { open: true, from: '+919000000003', at: new Date(Date.now() - 5 * 60_000) });
    const settled = await inbound(fx, { at: new Date(Date.UTC(2026, 8, 20, 5, 0)) });

    const items = (await get(fx, LIST(fx.ws.id))).body.data.items;
    const byId = Object.fromEntries(items.map((r: { id: string; status: string }) => [r.id, r.status]));
    expect(byId[`in_${open.id}`]).toBe('in_progress');
    expect(byId[`in_${settled.id}`]).toBe('completed');

    const live = (await get(fx, LIST(fx.ws.id, 'status=in_progress'))).body.data.items;
    expect(live.map((r: { id: string }) => r.id)).toEqual([`in_${open.id}`]);
  });

  it('reports an open inbound call past the settle window as abandoned, never in progress', async () => {
    const fx = await setup('instale', { type: 'BOTH' });
    const fresh = await inbound(fx, { open: true, from: '+919000000004', at: new Date(Date.now() - 23 * 3_600_000) });
    const stale = await inbound(fx, { open: true, from: '+919000000005', at: new Date(Date.now() - 25 * 3_600_000) });

    const items = (await get(fx, LIST(fx.ws.id))).body.data.items;
    const byId = Object.fromEntries(items.map((r: { id: string; status: string }) => [r.id, r.status]));
    expect(byId[`in_${fresh.id}`]).toBe('in_progress');
    expect(byId[`in_${stale.id}`]).toBe('abandoned');

    const live = (await get(fx, LIST(fx.ws.id, 'status=in_progress'))).body.data;
    expect(live.items.map((r: { id: string }) => r.id)).toEqual([`in_${fresh.id}`]);
    expect(live.total).toBe(1);

    const gone = (await get(fx, LIST(fx.ws.id, 'status=abandoned'))).body.data;
    expect(gone.items.map((r: { id: string }) => r.id)).toEqual([`in_${stale.id}`]);
    expect(gone.total).toBe(1);

    // Searching the status reads the same rule.
    expect((await get(fx, LIST(fx.ws.id, 'q=abandon'))).body.data.total).toBe(1);
  });

  it('reads an inbound call by its prefixed id', async () => {
    const fx = await setup('indetail', { type: 'BOTH' });
    const call = await inbound(fx, {
      extraction: { summary: 'Asked for the price.' },
      transcript: [{ role: 'user', content: 'Price kya hai?' }],
      phoneCallId: 'vb-7',
    });

    const res = await get(fx, DETAIL(fx.ws.id, `in_${call.id}`));
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      id: `in_${call.id}`,
      summary: { source: 'extraction', text: 'Asked for the price.' },
      themes: [],
      upstreamCallId: 'vb-7',
    });
  });

  it('answers 404 for another workspace’s call and for nonsense', async () => {
    const fx = await setup('mine');
    const theirs = await setup('theirs', { type: 'BOTH' });
    const cc = await lead(theirs.ws, theirs.campaign);
    const a = await dial(theirs, cc, 1);
    const call = await inbound(theirs);

    expect((await get(fx, DETAIL(fx.ws.id, a.id))).status).toBe(404);
    expect((await get(fx, DETAIL(fx.ws.id, `in_${call.id}`))).status).toBe(404);
    expect((await get(fx, DETAIL(fx.ws.id, 'in_not-a-uuid'))).status).toBe(404);
    expect((await get(fx, DETAIL(fx.ws.id, 'nonsense'))).status).toBe(404);
    expect((await get(fx, DETAIL(theirs.ws.id, a.id))).status).toBe(403);
  });

  it('answers 404 for a refused claim, which is not a row of the log', async () => {
    const fx = await setup();
    const cc = await lead(fx.ws, fx.campaign);
    const refused = await dial(fx, cc, 1, { refused: true, disposition: null });

    expect((await get(fx, DETAIL(fx.ws.id, refused.id))).status).toBe(404);
  });
});
