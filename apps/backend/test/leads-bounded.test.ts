import { beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../src/lib/prisma.js';
import { truncateAll } from './setup.js';
import { makeWorkspace } from './helpers.js';
import { seedMessy } from './fixtures/messyWorkspace.js';
import {
  buildTiers,
  loadCallFacts,
  latestWhatsapp,
  loadInsightCampaigns,
  loadInsightSnapshot,
  loadLeadContacts,
  loadLeadRollups,
  loadTiers,
  readLeadFields,
} from '../src/lib/campaignInsights/core.js';
import { LEAD_SUMMARY_KEYS, loadLeadIndex } from '../src/services/leads.js';

/**
 * The Leads page reads the same rollup as before, without holding a whole
 * workspace of dials and JSON in memory at once. Every test here compares the
 * bounded path with the whole-snapshot path it replaces, over one workspace
 * that has a bit of everything the rollup has a rule for.
 */

beforeEach(async () => {
  await truncateAll();
});

describe('loadTiers', () => {
  it('ranks and names every campaign tier exactly as buildTiers does over the full facts', async () => {
    const m = await seedMessy();
    const campaigns = await loadInsightCampaigns(m.ws.id, { includeInboundOnly: true });
    const facts = await loadCallFacts(campaigns);
    const expected = new Map(campaigns.map((c) => [c.id, buildTiers(c, facts)]));

    const tiers = await loadTiers(campaigns);

    expect(tiers).toEqual(expected);
    // The fixture is only a test if it exercises the rules: folded spellings,
    // count order after the won buckets, and an enrolment-less caller.
    expect(expected.get(m.outbound.id)!.map((t) => [t.key, t.name, t.won])).toEqual([
      ['hot', 'HOT', true],
      ['warm', 'WARM', true],
      ['cold', 'cold', false],
      ['not interested', 'NOT  INTERESTED', false],
    ]);
    // Never a tier: off a voicemail, a refused claim, a call still ringing.
    expect(expected.get(m.both.id)!.map((t) => t.key)).toEqual(['interested', 'callback']);
    expect(expected.get(m.inboundOnly.id)!.map((t) => t.key)).toEqual(['interested', 'callback']);
    expect(expected.get(m.unbucketed.id)).toEqual([]);
  });
});

describe('loadLeadContacts', () => {
  it('carries only the keys a lead column can be read from, and reads the same columns', async () => {
    const m = await seedMessy();
    const campaigns = await loadInsightCampaigns(m.ws.id, { includeInboundOnly: true });
    const outbound = campaigns.find((c) => c.id === m.outbound.id)!;

    const rows = await loadLeadContacts([outbound]);

    const readable = new Set<string>();
    for (const key of Object.values(outbound.fields)) {
      if (!key) continue;
      readable.add(key);
      const column = outbound.columnFor[key];
      if (column) readable.add(column).add(column.toLowerCase());
    }
    for (const row of rows) {
      for (const blob of [row.variables, row.metadata]) {
        if (blob && typeof blob === 'object') expect(Object.keys(blob).filter((k) => !readable.has(k))).toEqual([]);
      }
    }

    const fieldsOf = (name: string | null) => {
      const row = rows.find((r) => readLeadFields(outbound, r).name === name)!;
      return readLeadFields(outbound, row);
    };
    // Off the latest dial's variables, then the contact's CSV column.
    expect(fieldsOf('Ramesh')).toMatchObject({ business: 'Agarwal Sweets', city: 'Bhopal' });
    expect(fieldsOf('Gupta')).toMatchObject({ business: 'Gupta Traders' });
    expect(fieldsOf('Never Dialled')).toMatchObject({ city: 'Indore' });
  });
});

describe('loadLeadRollups', () => {
  it('rolls up any set of leads exactly as the whole-workspace snapshot does, a few at a time', async () => {
    const m = await seedMessy();
    const snapshot = await loadInsightSnapshot(m.ws.id, { includeInboundOnly: true });
    const campaigns = await loadInsightCampaigns(m.ws.id, { includeInboundOnly: true });
    const tiers = await loadTiers(campaigns);
    const ids = snapshot.leads.map((l) => l.id).sort();
    expect(ids.length).toBeGreaterThan(10);

    const rolled = [];
    for (let i = 0; i < ids.length; i += 3) {
      const chunk = await loadLeadRollups(campaigns, tiers, ids.slice(i, i + 3));
      for (const lead of chunk.leads) rolled.push({ lead, whatsapp: latestWhatsapp(lead, chunk.whatsapp) });
    }

    const byId = (a: { lead: { id: string } }, b: { lead: { id: string } }) => (a.lead.id < b.lead.id ? -1 : 1);
    expect(rolled.sort(byId)).toEqual(
      snapshot.leads.map((lead) => ({ lead, whatsapp: latestWhatsapp(lead, snapshot.whatsapp) })).sort(byId),
    );
    // The fixture exercises what a chunk could lose: spend, WhatsApp, inbound.
    expect(rolled.some((r) => r.lead.spendInternal > 0n)).toBe(true);
    expect(rolled.filter((r) => r.whatsapp).map((r) => r.whatsapp!.outcome).sort()).toEqual(['FAILED', 'SENT']);
    expect(rolled.some((r) => r.lead.inboundCalls > 0 && r.lead.placed > 0)).toBe(true);
  });

  it('reads nothing for a campaign that left the workspace after its campaigns were loaded', async () => {
    const m = await seedMessy();
    // Loaded, and cached, while the campaign is still here...
    const campaigns = await loadInsightCampaigns(m.ws.id, { includeInboundOnly: true });
    const tiers = await loadTiers(campaigns);
    const ids = (await prisma.campaignContact.findMany({ where: { campaignId: m.outbound.id } })).map((c) => c.id);
    // ...then transferred away, as campaignTransfer moves it.
    const other = await makeWorkspace(m.owner, 'Elsewhere');
    await prisma.campaign.update({ where: { id: m.outbound.id }, data: { workspaceId: other.id } });

    const chunk = await loadLeadRollups(campaigns, tiers, ids);

    expect(chunk.leads).toEqual([]);
    expect(chunk.whatsapp.size).toBe(0);
  });

  it('reads nothing for leads outside these campaigns', async () => {
    const m = await seedMessy();
    const campaigns = await loadInsightCampaigns(m.ws.id, { includeInboundOnly: true });
    const theirs = await prisma.campaignContact.findFirstOrThrow({ where: { campaign: { workspaceId: { not: m.ws.id } } } });

    const chunk = await loadLeadRollups(campaigns, await loadTiers(campaigns), [theirs.id]);

    expect(chunk.leads).toEqual([]);
  });
});

describe('scoped loaders', () => {
  it('read only the calls and contacts of the leads asked for', async () => {
    const m = await seedMessy();
    const campaigns = await loadInsightCampaigns(m.ws.id, { includeInboundOnly: true });
    // A lead who was dialled and also rang back, so both call tables are scoped.
    const both1 = (await prisma.campaignContact.findMany({ where: { campaignId: m.both.id }, orderBy: { createdAt: 'asc' } }))[0]!;
    const scope = { contactIds: [both1.id] };

    const [facts, contacts] = await Promise.all([loadCallFacts(campaigns, scope), loadLeadContacts(campaigns, scope)]);

    expect(contacts.map((c) => c.id)).toEqual([both1.id]);
    expect(facts.attempts.map((a) => a.campaignContactId)).toEqual([both1.id]);
    expect(facts.inbound.map((i) => i.campaignContactId)).toEqual([both1.id]);
    // An empty scope is no leads, never every lead.
    expect(await loadLeadContacts(campaigns, { contactIds: [] })).toEqual([]);
    expect(await loadCallFacts(campaigns, { contactIds: [] })).toEqual({ attempts: [], inbound: [] });
  });
});

describe('loadLeadIndex', () => {
  it('summarises every lead exactly as the snapshot rolls it up, whatever the chunk size', async () => {
    const m = await seedMessy();
    const snapshot = await loadInsightSnapshot(m.ws.id, { includeInboundOnly: true });
    const summary = (l: Record<string, unknown>) => Object.fromEntries(LEAD_SUMMARY_KEYS.map((k) => [k, l[k]]));
    const byId = (a: { id: unknown }, b: { id: unknown }) => (String(a.id) < String(b.id) ? -1 : 1);

    for (const chunk of [2, 1_000]) {
      const index = await loadLeadIndex(m.ws.id, chunk);

      expect([...index.leads].sort(byId)).toEqual(snapshot.leads.map((l) => summary(l as never)).sort(byId));
      expect(index.tiers).toEqual(snapshot.tiers);
      expect(index.campaigns.map((c) => c.id)).toEqual(snapshot.campaigns.map((c) => c.id));
    }
  });

  it('keeps nothing per lead beyond the summary', async () => {
    const m = await seedMessy();

    const index = await loadLeadIndex(m.ws.id, 2);

    for (const lead of index.leads) expect(Object.keys(lead).sort()).toEqual([...LEAD_SUMMARY_KEYS].sort());
    expect(LEAD_SUMMARY_KEYS).not.toContain('sessionIds');
    expect(LEAD_SUMMARY_KEYS).not.toContain('statusMix');
  });
});
