import { beforeEach, describe, expect, it } from 'vitest';
import { truncateAll } from './setup.js';
import { seedMessy } from './fixtures/messyWorkspace.js';
import { prisma } from '../src/lib/prisma.js';
import { loadInsightCampaigns, loadTiers } from '../src/lib/campaignInsights/core.js';
import { LEAD_SUMMARY_KEYS, loadLeadIndex } from '../src/services/leads.js';
import { summariseLeads } from '../src/services/leadSummary/rollup.js';

/**
 * A stored summary is the bounded index's summary of the same lead, plus what
 * the index never needed: every answer the lead gave, so the read path can rank
 * them against the campaign's current tiers.
 */

beforeEach(async () => {
  await truncateAll();
});

describe('summariseLeads', () => {
  it("carries every summary field exactly as the Leads index computes it", async () => {
    const m = await seedMessy();
    const campaigns = await loadInsightCampaigns(m.ws.id, { includeInboundOnly: true });
    const ids = (await prisma.campaignContact.findMany({ where: { campaign: { workspaceId: m.ws.id } }, select: { id: true } })).map((c) => c.id);
    const index = await loadLeadIndex(m.ws.id);

    const rows = await summariseLeads(campaigns, await loadTiers(campaigns), ids);

    expect(rows).toHaveLength(index.leads.length);
    const byId = new Map(rows.map((r) => [r.campaignContactId, r]));
    for (const lead of index.leads) {
      const row = byId.get(lead.id)!;
      expect(row).toMatchObject({
        campaignId: lead.campaignId,
        phone: lead.phone,
        ...lead.fields,
        placed: lead.placed,
        inboundCalls: lead.inboundCalls,
        reached: lead.state === 'tier' || lead.state === 'reached_unbucketed',
        lastPlacedAt: lead.lastPlacedAt,
        lastInboundAt: lead.lastInboundAt,
        enrolledAt: lead.enrolledAt,
        longestReachedSecs: lead.longestReachedSecs,
        importedHistory: lead.importedHistory,
      });
      const later = [lead.lastPlacedAt, lead.lastInboundAt].filter((d): d is Date => !!d).sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
      expect(row.lastCallAt).toEqual(later);
      // Search reads these, lower-cased by JS so it folds case exactly as the
      // in-memory filter does, whatever the database's locale.
      expect(row.searchText).toEqual(
        [lead.fields.name, lead.fields.business, lead.fields.city, lead.fields.category, lead.fields.volume]
          .filter((v): v is string => !!v)
          .map((v) => v.toLowerCase()),
      );
      // A lead has a tier exactly when it gave an answer.
      expect(row.answers.length > 0).toBe(lead.state === 'tier');
    }
    expect(LEAD_SUMMARY_KEYS).toContain('fields');
  });

  it('keeps every answer a lead gave on a reached dial or settled inbound call, folded and sorted', async () => {
    const m = await seedMessy();
    const campaigns = await loadInsightCampaigns(m.ws.id, { includeInboundOnly: true });

    const rows = await summariseLeads(campaigns, await loadTiers(campaigns), Object.values(m.ids));
    const answers = Object.fromEntries(Object.entries(m.ids).map(([name, id]) => [name, rows.find((r) => r.campaignContactId === id)!.answers]));

    expect(answers).toEqual({
      ramesh: ['cold', 'hot'],
      // Off a voicemail, a refused claim, a call still ringing: never answers.
      voicemail: [],
      refusedThenSilent: [],
      both3: [],
      coldAgain: ['cold'],
      both1: ['callback', 'interested'],
      caller: ['interested'],
      neverDialled: [],
    });
  });
});
