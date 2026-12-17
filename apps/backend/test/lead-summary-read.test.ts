import { beforeEach, describe, expect, it } from 'vitest';
import { truncateAll } from './setup.js';
import { contactIn, dial, seedMessy, whatsapp, type Messy } from './fixtures/messyWorkspace.js';
import { prisma } from '../src/lib/prisma.js';
import { makeWorkspace } from './helpers.js';
import { loadInsightCampaigns, loadTiers } from '../src/lib/campaignInsights/core.js';
import { clearLeadsCache, listLeadsFromIndex, parseLeadsQuery } from '../src/services/leads.js';
import { summariseLeads } from '../src/services/leadSummary/rollup.js';
import { storeTiers, writeSummaries } from '../src/services/leadSummary/store.js';
import { listLeadsFromSummary } from '../src/services/leadSummary/read.js';

/**
 * The page read from the stored summaries must be the page the bounded index
 * serves, for every way the page can be asked for. Both are run on the same
 * data; the index path is the reference.
 */

beforeEach(async () => {
  await truncateAll();
  clearLeadsCache();
});

/** The messy workspace, plus the text the search has to fold and escape. */
async function seeded(): Promise<Messy> {
  const m = await seedMessy();
  const devanagari = await contactIn(m.ws, m.outbound, { name: 'रमेश अग्रवाल' });
  await dial(m, devanagari, 1, { answer: ['disposition', 'WARM'], durationSecs: 44 });
  const accented = await contactIn(m.ws, m.outbound, { name: 'Émile Dubois' });
  await dial(m, accented, 1, { disposition: 'no_answer', durationSecs: 0 });
  const percent = await contactIn(m.ws, m.both, { name: 'Percent Shop' });
  await dial(m, percent, 1, { answer: ['lead_tier', 'Interested'], durationSecs: 70, variables: { business_name: '50% Off_Store' } });
  // An inbound-only campaign's caller who was also dialled: outbound too.
  await dial(m, { id: m.ids.caller, campaignId: m.inboundOnly.id }, 1, { disposition: 'no_answer', durationSecs: 0 });
  // Not dialled, enrolled in the opposite order to their ids: the tab sorts
  // by enrolment, newest first, never by id.
  for (let day = 4; day >= 1; day -= 1) {
    await contactIn(m.ws, m.outbound, { name: `Waiting ${day}`, createdAt: new Date(Date.UTC(2026, 8, day)) });
  }
  // A refused claim that still carries a session with a newer message: not a
  // placed dial, so never the lead's WhatsApp.
  const refused = await contactIn(m.ws, m.outbound, { name: 'Refused With Message' });
  await dial(m, refused, 1, { answer: ['disposition', 'HOT'], durationSecs: 30, sessionId: 'sess-placed' });
  await dial(m, refused, 2, { refused: true, disposition: null, sessionId: 'sess-refused' });
  await whatsapp('sess-placed', 'SKIPPED', 20);
  await whatsapp('sess-refused', 'SENT', 28);
  return m;
}

async function summarise(workspaceId: string): Promise<void> {
  const campaigns = await loadInsightCampaigns(workspaceId, { includeInboundOnly: true });
  const tiers = await loadTiers(campaigns);
  await storeTiers(tiers);
  const ids = (await prisma.campaignContact.findMany({ where: { campaign: { workspaceId } }, select: { id: true } })).map((c) => c.id);
  await writeSummaries(await summariseLeads(campaigns, tiers, ids), new Date());
}

async function outcome<T>(run: () => Promise<T>): Promise<T | { error: string; status: unknown }> {
  try {
    return await run();
  } catch (error) {
    return { error: (error as Error).message, status: (error as { status?: unknown }).status };
  }
}

const SEARCHES = [null, 'ramesh', 'GUPTA', 'émile', 'रमेश', '50%', 'off_', '%', '_', '9876510', '0987651', '+91 98765', 'zzz-nothing'];

describe('listLeadsFromSummary', () => {
  it('serves exactly the page the index serves, for every bucket, direction, search, page and campaign', async () => {
    const m = await seeded();
    await summarise(m.ws.id);

    const scopes = [null, m.outbound.id, m.both.id, m.inboundOnly.id, m.unbucketed.id];
    let compared = 0;
    for (const campaignId of scopes) {
      const first = await listLeadsFromIndex(m.ws.id, parseLeadsQuery(campaignId ? { campaignId } : {}));
      const buckets = [null, ...first.tabs.map((t) => t.key), 'not_dialled', 'reached_unbucketed', 't:nonsense'];
      for (const bucket of buckets) {
        for (const direction of ['all', 'outbound', 'inbound']) {
          for (const q of SEARCHES) {
            for (const page of ['1', '2']) {
              const raw: Record<string, string> = { direction, page, pageSize: '3' };
              if (campaignId) raw.campaignId = campaignId;
              if (bucket) raw.bucket = bucket;
              if (q) raw.q = q;
              const query = parseLeadsQuery(raw);

              const expected = await outcome(() => listLeadsFromIndex(m.ws.id, query));
              const actual = await outcome(() => listLeadsFromSummary(m.ws.id, query));

              expect(actual, JSON.stringify(raw)).toEqual(expected);
              compared += 1;
            }
          }
        }
      }
    }
    expect(compared).toBeGreaterThan(1_000);
  }, 120_000);

  it('serves exactly the page the index serves under every duration bound, alone and with a search', async () => {
    const m = await seeded();
    await summarise(m.ws.id);

    // 0 keeps every reached lead and drops the rest; 44 and 70 sit exactly on
    // fixture durations, so both bounds are checked inclusive.
    const ranges = [{ minDurationSecs: '0' }, { minDurationSecs: '31' }, { maxDurationSecs: '44' }, { minDurationSecs: '44', maxDurationSecs: '70' }];
    let compared = 0;
    for (const campaignId of [null, m.outbound.id, m.both.id]) {
      const first = await listLeadsFromIndex(m.ws.id, parseLeadsQuery(campaignId ? { campaignId } : {}));
      for (const bucket of [null, ...first.tabs.map((t) => t.key)]) {
        for (const direction of ['all', 'outbound', 'inbound']) {
          for (const range of ranges) {
            for (const q of [null, 'ramesh', 'zzz-nothing']) {
              for (const page of ['1', '2']) {
                const raw: Record<string, string> = { direction, page, pageSize: '3', ...range };
                if (campaignId) raw.campaignId = campaignId;
                if (bucket) raw.bucket = bucket;
                if (q) raw.q = q;
                const query = parseLeadsQuery(raw);

                const expected = await outcome(() => listLeadsFromIndex(m.ws.id, query));
                const actual = await outcome(() => listLeadsFromSummary(m.ws.id, query));

                expect(actual, JSON.stringify(raw)).toEqual(expected);
                compared += 1;
              }
            }
          }
        }
      }
    }
    expect(compared).toBeGreaterThan(500);
  }, 120_000);

  it('a duration bound narrows the total and the directions, never the tab counts', async () => {
    const m = await seeded();
    await summarise(m.ws.id);

    const all = await listLeadsFromSummary(m.ws.id, parseLeadsQuery({}));
    const long = await listLeadsFromSummary(m.ws.id, parseLeadsQuery({ minDurationSecs: '31' }));
    expect(long.tabs).toEqual(all.tabs);
    expect(long.directions.all).toBeGreaterThan(0);
    expect(long.directions.all).toBeLessThan(all.directions.all);
    // Nobody in "Not dialled" was reached, so a bound empties it.
    const idle = await listLeadsFromSummary(m.ws.id, parseLeadsQuery({ bucket: 'not_dialled', minDurationSecs: '0' }));
    expect(idle.total).toBe(0);
    expect(idle.tabs.find((t) => t.key === 'not_dialled')!.count).toBeGreaterThan(0);
  });

  it('the comparison is not vacuous: the fixture fills tabs, searches and both directions', async () => {
    const m = await seeded();
    await summarise(m.ws.id);

    const all = await listLeadsFromSummary(m.ws.id, parseLeadsQuery({}));
    expect(all.tabs.filter((t) => t.count > 0).length).toBeGreaterThanOrEqual(5);
    expect(all.directions.inbound).toBeGreaterThan(0);
    expect(all.directions.outbound).toBeGreaterThan(0);
    const hit = async (q: string) => (await listLeadsFromSummary(m.ws.id, parseLeadsQuery({ q }))).directions.all;
    expect(await hit('émile')).toBe(1);
    expect(await hit('रमेश')).toBe(1);
    expect(await hit('50%')).toBe(1);
    expect(await hit('%')).toBe(1);
    // WhatsApp on a row comes through its own calls.
    const withWhatsapp = await listLeadsFromSummary(m.ws.id, parseLeadsQuery({ bucket: 't:hot' }));
    expect(withWhatsapp.items.some((i) => i.whatsapp)).toBe(true);
  });

  it("reads a transferred campaign's leads under their new workspace on the very next request", async () => {
    const m = await seeded();
    await summarise(m.ws.id);
    const before = (await listLeadsFromSummary(m.ws.id, parseLeadsQuery({}))).directions.all;
    const moved = await prisma.campaignContact.count({ where: { campaignId: m.outbound.id } });
    const elsewhere = await makeWorkspace(m.owner, 'Elsewhere');

    await prisma.campaign.update({ where: { id: m.outbound.id }, data: { workspaceId: elsewhere.id } });

    expect((await listLeadsFromSummary(m.ws.id, parseLeadsQuery({}))).directions.all).toBe(before - moved);
    expect((await listLeadsFromSummary(elsewhere.id, parseLeadsQuery({}))).directions.all).toBe(moved);
  });

  it("never serves a row read under a contact the lead no longer points at (a transfer's remap)", async () => {
    const m = await seeded();
    await summarise(m.ws.id);
    const elsewhere = await makeWorkspace(m.owner, 'Elsewhere');
    // campaignTransfer moves the campaign and re-points each enrolment at the
    // target workspace's contact with that phone, which keeps its own name.
    const cc = await prisma.campaignContact.findUniqueOrThrow({ where: { id: m.ids.neverDialled }, include: { contact: true } });
    const theirs = await prisma.contact.create({ data: { workspaceId: elsewhere.id, phone: cc.contact.phone, name: 'Their Own Name' } });
    await prisma.campaign.update({ where: { id: m.outbound.id }, data: { workspaceId: elsewhere.id } });
    await prisma.campaignContact.update({ where: { id: cc.id }, data: { contactId: theirs.id } });

    const page = await listLeadsFromSummary(elsewhere.id, parseLeadsQuery({ bucket: 'not_dialled' }));

    expect(page.items.map((i) => i.fields.name)).not.toContain('Never Dialled');
    expect(page.items.map((i) => i.id)).not.toContain(cc.id);
  });

  it("ranks a lead's answers by its own campaign's tiers, never another campaign's", async () => {
    const m = await seeded();
    await summarise(m.ws.id);
    // The inbound-only campaign ranks the same two answers the other way round.
    await prisma.campaignLeadTier.update({ where: { campaignId_key: { campaignId: m.inboundOnly.id, key: 'callback' } }, data: { rank: -1 } });

    const page = await listLeadsFromSummary(m.ws.id, parseLeadsQuery({ bucket: 't:interested', campaignId: m.both.id }));

    expect(page.items.map((i) => i.id)).toContain(m.ids.both1);
  });

  it('puts a lead whose only answer has no stored tier yet in its state tab', async () => {
    const m = await seeded();
    await summarise(m.ws.id);
    await prisma.campaignLeadSummary.update({ where: { campaignContactId: m.ids.coldAgain }, data: { answers: ['brand new'] } });

    const page = await listLeadsFromSummary(m.ws.id, parseLeadsQuery({ bucket: 'reached_unbucketed', campaignId: m.outbound.id }));

    expect(page.items.map((i) => i.id)).toContain(m.ids.coldAgain);
  });
});
