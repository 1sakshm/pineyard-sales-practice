import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { truncateAll } from './setup.js';
import { seedMessy } from './fixtures/messyWorkspace.js';
import { prisma } from '../src/lib/prisma.js';
import { env } from '../src/lib/env.js';
import { loadInsightCampaigns, loadTiers } from '../src/lib/campaignInsights/core.js';
import { clearLeadsCache, listLeads, parseLeadsQuery } from '../src/services/leads.js';
import { summariseLeads } from '../src/services/leadSummary/rollup.js';
import { storeTiers, writeSummaries } from '../src/services/leadSummary/store.js';

/**
 * The page reads the stored summaries only once the job has swept every lead
 * at least once, and never while the kill switch is off. Each case proves
 * which path served it by planting a value only the table holds.
 */

const previous = env.leadsFromSummary;

beforeEach(async () => {
  await truncateAll();
  clearLeadsCache();
  env.leadsFromSummary = true;
});

afterEach(() => {
  env.leadsFromSummary = previous;
});

async function summarisedWithMarker() {
  const m = await seedMessy();
  const campaigns = await loadInsightCampaigns(m.ws.id, { includeInboundOnly: true });
  const tiers = await loadTiers(campaigns);
  await storeTiers(tiers);
  await writeSummaries(await summariseLeads(campaigns, tiers, Object.values(m.ids)), new Date());
  // Only the table says this; the index reads the contact.
  await prisma.campaignLeadSummary.update({ where: { campaignContactId: m.ids.neverDialled }, data: { name: 'From The Table' } });
  return m;
}

const names = async (workspaceId: string) =>
  (await listLeads(workspaceId, parseLeadsQuery({ bucket: 'not_dialled' }))).items.map((i) => i.fields.name);

describe('listLeads', () => {
  it('serves the in-memory index until the first full sweep has completed', async () => {
    const m = await summarisedWithMarker();

    expect(await names(m.ws.id)).toContain('Never Dialled');
    expect(await names(m.ws.id)).not.toContain('From The Table');
  });

  it('keeps serving the index while the first sweep is still under way', async () => {
    const m = await summarisedWithMarker();
    await prisma.leadSummaryState.create({ data: { watermark: new Date(), sweepCursor: m.ids.ramesh } });

    expect(await names(m.ws.id)).not.toContain('From The Table');
  });

  it('serves the stored summaries once the first full sweep has completed', async () => {
    const m = await summarisedWithMarker();
    await prisma.leadSummaryState.create({ data: { fullSweepAt: new Date(), watermark: new Date() } });

    expect(await names(m.ws.id)).toContain('From The Table');
  });

  it('serves the in-memory index while the job has not completed a run for too long', async () => {
    const m = await summarisedWithMarker();
    await prisma.leadSummaryState.create({
      data: { fullSweepAt: new Date(), watermark: new Date(Date.now() - env.leadSummaryMaxStalenessMs - 60_000) },
    });

    expect(await names(m.ws.id)).not.toContain('From The Table');
  });

  it('serves the in-memory index whenever LEADS_FROM_SUMMARY is off', async () => {
    const m = await summarisedWithMarker();
    await prisma.leadSummaryState.create({ data: { fullSweepAt: new Date() } });
    env.leadsFromSummary = false;

    expect(await names(m.ws.id)).not.toContain('From The Table');
  });
});
