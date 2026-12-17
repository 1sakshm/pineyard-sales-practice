import { beforeEach, describe, expect, it } from 'vitest';
import type { Campaign, Workspace } from '@prisma/client';
import { prisma } from '../src/lib/prisma.js';
import { truncateAll } from './setup.js';
import { makeAccount, makePhoneNumber, makeWorkspace } from './helpers.js';
import {
  displayCredits,
  durationBucket,
  latestWhatsapp,
  loadInsightSnapshot,
  loadLongestCustomerTurns,
  loadThemeMatches,
  loadTopQuotes,
  localParts,
} from '../src/lib/campaignInsights/core.js';

/**
 * The shared reading behind Analytics, Calls and Leads. Seeded like the
 * Moomba campaign: a lead-bucket key whose answers are HOT / WARM / COLD /
 * NOT INTERESTED, two of them won.
 */

beforeEach(async () => {
  await truncateAll();
});

let seq = 0;

async function setup(fields: Partial<Campaign> = {}) {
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

async function lead(ws: Workspace, campaign: Campaign, fields: { createdAt?: Date; name?: string; metadata?: object } = {}) {
  seq += 1;
  const contact = await prisma.contact.create({
    data: {
      workspaceId: ws.id,
      phone: `+9198765${String(10000 + seq).padStart(5, '0')}`,
      name: fields.name,
      metadata: fields.metadata ?? {},
    },
  });
  return prisma.campaignContact.create({
    data: { campaignId: campaign.id, contactId: contact.id, ...(fields.createdAt ? { createdAt: fields.createdAt } : {}) },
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
    answeredBy?: string | null;
    bucket?: string;
    durationSecs?: number;
    refused?: boolean;
    inFlight?: boolean;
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
      status: fields.refused ? 'FAILED' : fields.inFlight ? 'RINGING' : 'COMPLETED',
      launchError: fields.refused ? 'refused' : null,
      resolvedAt: fields.inFlight ? null : at,
      disposition: fields.disposition === undefined ? 'completed' : fields.disposition,
      answeredBy: fields.answeredBy ?? null,
      durationSecs: fields.durationSecs ?? 0,
      extraction: fields.bucket ? { disposition: fields.bucket } : undefined,
      variables: fields.variables,
      transcript: fields.transcript,
      upstreamSessionId: fields.sessionId,
    },
  });
}

describe('loadInsightSnapshot', () => {
  it('ranks a lead at its best-ever bucket, not its latest', async () => {
    const { owner, ws, campaign } = await setup();
    const cc = await lead(ws, campaign);
    await dial(ws, owner.id, cc, 1, { bucket: 'HOT', durationSecs: 90 });
    await dial(ws, owner.id, cc, 2, { bucket: 'cold', durationSecs: 40 });

    const snap = await loadInsightSnapshot(ws.id);
    const [l] = snap.leads;

    expect(l.tier?.key).toBe('hot');
    expect(l.tier?.won).toBe(true);
    expect(l.state).toBe('tier');
    expect(snap.tiers.get(campaign.id)!.map((t) => t.key)).toEqual(['hot', 'cold']);
  });

  it('ignores an answer extracted off a voicemail', async () => {
    const { owner, ws, campaign } = await setup();
    const cc = await lead(ws, campaign);
    await dial(ws, owner.id, cc, 1, { disposition: 'voicemail', bucket: 'HOT' });

    const [l] = (await loadInsightSnapshot(ws.id)).leads;
    expect(l.tier).toBeNull();
    expect(l.state).toBe('not_connected');
  });

  it('counts only placed dials: a refused claim is not an attempt and in-flight is not yet one', async () => {
    const { owner, ws, campaign } = await setup();
    const cc = await lead(ws, campaign);
    await dial(ws, owner.id, cc, 1, { refused: true, disposition: null });
    await dial(ws, owner.id, cc, 2, { disposition: 'no_answer' });
    await dial(ws, owner.id, cc, 3, { bucket: 'WARM', durationSecs: 61 });
    await dial(ws, owner.id, cc, 4, { inFlight: true, disposition: null });

    const snap = await loadInsightSnapshot(ws.id);
    expect(snap.facts.attempts.map((a) => [a.attemptNo, a.ordinal])).toEqual([
      [2, 1],
      [3, 2],
    ]);
    expect(snap.leads[0].placed).toBe(2);
  });

  it('separates reached-without-bucket, not connected and not dialled', async () => {
    const { owner, ws, campaign } = await setup();
    const reached = await lead(ws, campaign);
    const silent = await lead(ws, campaign);
    await lead(ws, campaign);
    await dial(ws, owner.id, reached, 1, { durationSecs: 20 });
    await dial(ws, owner.id, silent, 1, { disposition: 'no_answer' });

    const states = Object.fromEntries((await loadInsightSnapshot(ws.id)).leads.map((l) => [l.id, l.state]));
    expect(states[reached.id]).toBe('reached_unbucketed');
    expect(states[silent.id]).toBe('not_connected');
    expect(Object.values(states).filter((s) => s === 'not_dialled')).toHaveLength(1);
  });

  it('counts an inbound call as a conversation only once it has settled', async () => {
    const { ws, campaign } = await setup();
    const open = await lead(ws, campaign);
    const settled = await lead(ws, campaign);
    const did = await makePhoneNumber(ws, '+9180000');
    const arrival = (cc: { id: string }, fields: { endedAt?: Date; durationSecs?: number; disposition?: string; extraction?: object }) =>
      prisma.campaignInboundCall.create({
        data: {
          campaignId: campaign.id,
          campaignContactId: cc.id,
          workspaceId: ws.id,
          phoneNumberId: did.id,
          fromNumber: `+9199999${String(Math.floor(Math.random() * 1e5)).padStart(5, '0')}`,
          arrivedAt: new Date(Date.UTC(2026, 8, 20, 5)),
          ...fields,
        },
      });
    // Written by the routing policy as the phone rings: not yet a conversation.
    const ringing = await arrival(open, {});
    const done = await arrival(settled, {
      endedAt: new Date(Date.UTC(2026, 8, 20, 5, 2)),
      durationSecs: 120,
      disposition: 'answered',
      extraction: { disposition: 'HOT' },
    });

    const snap = await loadInsightSnapshot(ws.id);
    const byId = new Map(snap.leads.map((l) => [l.id, l]));
    expect(byId.get(open.id)).toMatchObject({
      reached: false,
      // Never ours to dial, so not "not dialled"; nobody has spoken to them
      // yet, so not a reach either. A call that has not connected.
      state: 'not_connected',
      inboundCalls: 1,
      longestReachedSecs: null,
      representativeCall: null,
    });
    expect(byId.get(settled.id)).toMatchObject({
      reached: true,
      state: 'tier',
      inboundCalls: 1,
      longestReachedSecs: 120,
      representativeCall: { kind: 'inbound', id: done.id },
    });
    expect(snap.facts.inbound.map((i) => [i.id, i.reached])).toEqual(
      expect.arrayContaining([
        [ringing.id, false],
        [done.id, true],
      ]),
    );
  });

  it('marks history that predates enrollment as imported', async () => {
    const { owner, ws, campaign } = await setup();
    const cc = await lead(ws, campaign, { createdAt: new Date(Date.UTC(2026, 8, 25)) });
    await dial(ws, owner.id, cc, 1, { at: new Date(Date.UTC(2026, 7, 1)) });

    expect((await loadInsightSnapshot(ws.id)).leads[0].importedHistory).toBe(true);
  });

  it('reads lead columns from the latest dial variables, then the contact', async () => {
    const { owner, ws, campaign } = await setup({ variableMap: { 'Shop City': 'customer_city' } });
    const cc = await lead(ws, campaign, { name: 'Fallback Name', metadata: { 'shop city': 'Bhopal' } });
    await dial(ws, owner.id, cc, 1, { variables: { contact_name: 'Old', business_name: 'Agarwal Sweets' } });
    await dial(ws, owner.id, cc, 2, { variables: { contact_name: 'Ramesh', business_name: 'Agarwal Sweets' } });

    const [l] = (await loadInsightSnapshot(ws.id)).leads;
    expect(l.fields.name).toBe('Ramesh');
    expect(l.fields.business).toBe('Agarwal Sweets');
    // Not on the dial: read back out of the contact's CSV column.
    expect(l.fields.city).toBe('Bhopal');
  });

  it('sums spend from the ledger and never from costCredits', async () => {
    const { owner, ws, campaign } = await setup();
    const cc = await lead(ws, campaign);
    const a = await dial(ws, owner.id, cc, 1, { durationSecs: 60 });
    await prisma.callAttempt.update({ where: { id: a.id }, data: { costCredits: 999_999n } });
    await prisma.creditTransaction.create({
      data: { accountId: owner.id, workspaceId: ws.id, callAttemptId: a.id, amount: -12_500n, type: 'CALL_USAGE', reference: a.id },
    });

    const [l] = (await loadInsightSnapshot(ws.id)).leads;
    expect(displayCredits(l.spendInternal)).toBe(1.25);
  });

  it('never reads another workspace', async () => {
    const { ws } = await setup();
    const other = await makeAccount('other');
    const ows = await makeWorkspace(other, 'Other');
    const oc = await prisma.campaign.create({ data: { workspaceId: ows.id, name: 'X' } });
    await lead(ows, oc);

    expect((await loadInsightSnapshot(ws.id)).leads).toHaveLength(0);
  });

  it('picks up WhatsApp messages through the call session', async () => {
    const { owner, ws, campaign } = await setup();
    const cc = await lead(ws, campaign);
    await dial(ws, owner.id, cc, 1, { sessionId: 'sess-1' });
    await prisma.whatsappMessage.create({
      data: { dedupeKey: 'm1', upstreamSessionId: 'sess-1', toNumber: '+91', outcome: 'SKIPPED', eventAt: new Date(Date.UTC(2026, 8, 20)) },
    });
    await prisma.whatsappMessage.create({
      data: { dedupeKey: 'm2', upstreamSessionId: 'sess-1', toNumber: '+91', outcome: 'SENT', eventAt: new Date(Date.UTC(2026, 8, 21)) },
    });

    const snap = await loadInsightSnapshot(ws.id);
    expect(latestWhatsapp(snap.leads[0], snap.whatsapp)?.outcome).toBe('SENT');
  });
});

describe('transcript reads', () => {
  it('matches themes on the customer side only, as whole words', async () => {
    const { owner, ws, campaign } = await setup();
    const cc = await lead(ws, campaign);
    const bot = await dial(ws, owner.id, cc, 1, {
      transcript: [{ role: 'assistant', content: 'Shall I send the rate list?' }, { role: 'user', content: 'haan' }],
    });
    const cust = await dial(ws, owner.id, cc, 2, {
      transcript: [{ role: 'user', content: 'Bhai RATE   list bhej do, distributorship bhi chahiye' }],
    });

    const matches = await loadThemeMatches(campaign.id, [
      { id: 'catalogue', label: 'Catalogue', keywords: ['rate list'], action: false },
      { id: 'bulk', label: 'Bulk', keywords: ['distributor'], action: true },
    ]);

    expect(matches.get(bot.id)).toBeUndefined();
    // "distributorship" is not the whole word "distributor".
    expect(matches.get(cust.id)).toEqual(['catalogue']);
  });

  it('reports every theme a call raised, across different turns, in the configured order', async () => {
    const { owner, ws, campaign } = await setup();
    const cc = await lead(ws, campaign);
    const a = await dial(ws, owner.id, cc, 1, {
      transcript: [
        { role: 'user', content: 'dealer banna hai' },
        { role: 'assistant', content: 'rate list bhejta hoon' },
        { role: 'caller', content: 'haan, rate list bhi' },
      ],
    });

    const matches = await loadThemeMatches(campaign.id, [
      { id: 'catalogue', label: 'Catalogue', keywords: ['rate list'], action: false },
      { id: 'quiet', label: 'Quiet', keywords: ['never said'], action: false },
      { id: 'dealer', label: 'Dealer', keywords: ['dealer', 'distributor'], action: true },
    ]);

    expect(matches.get(a.id)).toEqual(['catalogue', 'dealer']);
  });

  it('reads past a transcript that is not an array, and turns that are not objects', async () => {
    const { owner, ws, campaign } = await setup();
    const cc = await lead(ws, campaign);
    const odd = await dial(ws, owner.id, cc, 1, {});
    await prisma.callAttempt.update({ where: { id: odd.id }, data: { transcript: { role: 'user', content: 'rate list' } } });
    const scalar = await dial(ws, owner.id, cc, 2, {});
    await prisma.callAttempt.update({ where: { id: scalar.id }, data: { transcript: 'rate list' } });
    const mixed = await dial(ws, owner.id, cc, 3, {
      transcript: ['rate list', null, 7, { role: 'user', content: 'rate list please' }] as unknown as object[],
    });
    const themes = [{ id: 'catalogue', label: 'Catalogue', keywords: ['rate list'], action: false }];

    const matches = await loadThemeMatches(campaign.id, themes);
    expect([...matches.keys()]).toEqual([mixed.id]);

    const turns = await loadLongestCustomerTurns([odd.id, scalar.id, mixed.id]);
    expect([...turns.entries()]).toEqual([[mixed.id, 'rate list please']]);
  });

  it('quotes the longest customer turn, verbatim', async () => {
    const { owner, ws, campaign } = await setup();
    const cc = await lead(ws, campaign);
    const a = await dial(ws, owner.id, cc, 1, {
      transcript: [
        { role: 'assistant', content: 'A very long agent line that must never be quoted back as the customer' },
        { role: 'user', content: 'haan' },
        { role: 'customer', content: 'Rate list WhatsApp pe bhej do' },
      ],
    });

    expect((await loadLongestCustomerTurns([a.id])).get(a.id)).toBe('Rate list WhatsApp pe bhej do');
  });
});

describe('quote length', () => {
  it('keeps the longest turn even past 400 characters, cut on a word boundary with an ellipsis', async () => {
    const { owner, ws, campaign } = await setup();
    const cc = await lead(ws, campaign);
    // 27 words of 14 characters, 404 in all: the 400th character is mid-word.
    const long = Array.from({ length: 27 }, (_, i) => `word${String(i).padStart(2, '0')}abcdefgh`).join(' ');
    const a = await dial(ws, owner.id, cc, 1, {
      transcript: [
        { role: 'user', content: 'Rate list WhatsApp pe bhej do' },
        { role: 'user', content: long },
      ],
    });

    const quote = (await loadLongestCustomerTurns([a.id])).get(a.id)!;
    expect(long.length).toBeGreaterThan(400);
    expect(quote.length).toBeLessThanOrEqual(400);
    expect(quote.endsWith('…')).toBe(true);
    const kept = quote.slice(0, -1);
    // Whole words only, and as many as fit.
    expect(long.startsWith(kept)).toBe(true);
    expect(long[kept.length]).toBe(' ');
    // As many whole words as fit beside the ellipsis.
    expect(kept).toBe(long.slice(0, long.lastIndexOf(' ', 399)));
    expect(kept.length).toBe(389);
  });

  it('hard-cuts a turn with no word boundary to fit', async () => {
    const { owner, ws, campaign } = await setup();
    const cc = await lead(ws, campaign);
    const a = await dial(ws, owner.id, cc, 1, { transcript: [{ role: 'user', content: 'x'.repeat(450) }] });

    expect((await loadLongestCustomerTurns([a.id])).get(a.id)).toBe(`${'x'.repeat(399)}…`);
  });

  it('hard-cuts rather than keep a sliver when the only boundary is near the start', async () => {
    const { owner, ws, campaign } = await setup();
    const cc = await lead(ws, campaign);
    const a = await dial(ws, owner.id, cc, 1, { transcript: [{ role: 'user', content: `ok ${'x'.repeat(450)}` }] });

    expect((await loadLongestCustomerTurns([a.id])).get(a.id)).toBe(`ok ${'x'.repeat(396)}…`);
  });

  it('leaves a turn of exactly 400 characters whole', async () => {
    const { owner, ws, campaign } = await setup();
    const cc = await lead(ws, campaign);
    const text = `${'haan ji '.repeat(50).slice(0, 399)}!`;
    const a = await dial(ws, owner.id, cc, 1, { transcript: [{ role: 'user', content: text }] });

    expect(text).toHaveLength(400);
    expect((await loadLongestCustomerTurns([a.id])).get(a.id)).toBe(text);
  });

  it('breaks a tie between equally long turns by the earlier turn', async () => {
    const { owner, ws, campaign } = await setup();
    const cc = await lead(ws, campaign);
    const turns = ['bbbb pehli baat', 'aaaa dusri baat', 'cccc tisri baat'].map((content) => ({ role: 'user', content }));
    const a = await dial(ws, owner.id, cc, 1, { transcript: turns });

    expect((await loadLongestCustomerTurns([a.id])).get(a.id)).toBe('bbbb pehli baat');
  });
});

describe('loadTopQuotes', () => {
  it('returns only the longest few, longest first, ties in the order the calls were given', async () => {
    const { owner, ws, campaign } = await setup();
    const cc = await lead(ws, campaign);
    const said = (content: string) => [{ role: 'user', content }];
    const short = await dial(ws, owner.id, cc, 1, { transcript: said('haan ji') });
    const mid = await dial(ws, owner.id, cc, 2, { transcript: said('rate list bhej do please') });
    const tieA = await dial(ws, owner.id, cc, 3, { transcript: said('order pakka hai, kal bhejo maal') });
    const tieB = await dial(ws, owner.id, cc, 4, { transcript: said('order pakka hai, aaj bhejo maal') });
    const longest = await dial(ws, owner.id, cc, 5, { transcript: said('sabse lambi baat jo is customer ne boli, pakka') });
    const silent = await dial(ws, owner.id, cc, 6, { transcript: [] });

    const ids = [short.id, tieB.id, mid.id, silent.id, longest.id, tieA.id];
    expect(await loadTopQuotes(ids, { minChars: 20, limit: 3 })).toEqual([
      { id: longest.id, quote: 'sabse lambi baat jo is customer ne boli, pakka' },
      { id: tieB.id, quote: 'order pakka hai, aaj bhejo maal' },
      { id: tieA.id, quote: 'order pakka hai, kal bhejo maal' },
    ]);
    // Too short to be a quote, however few there are.
    expect((await loadTopQuotes(ids, { minChars: 20, limit: 10 })).map((q) => q.id)).toEqual([longest.id, tieB.id, tieA.id, mid.id]);
    expect(await loadTopQuotes([], { minChars: 20, limit: 3 })).toEqual([]);
  });
});

describe('helpers', () => {
  it('reads local dates and hours in the campaign zone', () => {
    // 20:00 UTC is 01:30 the next day in India.
    expect(localParts(new Date(Date.UTC(2026, 8, 20, 20, 0)), 'Asia/Kolkata')).toEqual({ date: '2026-09-21', hour: 1 });
  });

  it('buckets connected-call length', () => {
    expect([0, 30, 31, 60, 61, 120, 180, 181].map(durationBucket)).toEqual([null, 0, 1, 1, 2, 2, 3, 4]);
  });
});
