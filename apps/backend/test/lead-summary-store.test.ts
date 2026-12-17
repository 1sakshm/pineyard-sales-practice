import { beforeEach, describe, expect, it } from 'vitest';
import { truncateAll } from './setup.js';
import { seedMessy } from './fixtures/messyWorkspace.js';
import { prisma } from '../src/lib/prisma.js';
import { loadInsightCampaigns, loadTiers } from '../src/lib/campaignInsights/core.js';
import { summariseLeads } from '../src/services/leadSummary/rollup.js';
import { storeTiers, writeSummaries } from '../src/services/leadSummary/store.js';

beforeEach(async () => {
  await truncateAll();
});

async function messySummaries() {
  const m = await seedMessy();
  const campaigns = await loadInsightCampaigns(m.ws.id, { includeInboundOnly: true });
  const tiers = await loadTiers(campaigns);
  const ids = (await prisma.campaignContact.findMany({ where: { campaign: { workspaceId: m.ws.id } }, select: { id: true } })).map((c) => c.id);
  return { m, campaigns, tiers, rows: await summariseLeads(campaigns, tiers, ids) };
}

describe('writeSummaries', () => {
  it('stores every row as given', async () => {
    const { rows } = await messySummaries();

    const result = await writeSummaries(rows, new Date('2026-10-05T10:00:00Z'));

    expect(result.inserted.sort()).toEqual(rows.map((r) => r.campaignContactId).sort());
    expect(result.updated).toEqual([]);
    const stored = await prisma.campaignLeadSummary.findMany();
    const byId = new Map(stored.map((s) => [s.campaignContactId, s]));
    for (const row of rows) {
      const { refreshedAt, ...rest } = byId.get(row.campaignContactId)!;
      expect(rest).toEqual(row);
      expect(refreshedAt).toEqual(new Date('2026-10-05T10:00:00Z'));
    }
  });

  it('rewrites only rows whose content changed, and says which', async () => {
    const { rows } = await messySummaries();
    await writeSummaries(rows, new Date('2026-10-05T10:00:00Z'));
    const changed = { ...rows[0]!, placed: rows[0]!.placed + 1, answers: ['zzz'] };

    const result = await writeSummaries([changed, ...rows.slice(1)], new Date('2026-10-05T11:00:00Z'));

    expect(result).toEqual({ inserted: [], updated: [changed.campaignContactId], answersChanged: [changed.campaignContactId] });
    const stored = await prisma.campaignLeadSummary.findUniqueOrThrow({ where: { campaignContactId: changed.campaignContactId } });
    expect(stored).toMatchObject({ placed: changed.placed, answers: ['zzz'], refreshedAt: new Date('2026-10-05T11:00:00Z') });
    const untouched = await prisma.campaignLeadSummary.findUniqueOrThrow({ where: { campaignContactId: rows[1]!.campaignContactId } });
    expect(untouched.refreshedAt).toEqual(new Date('2026-10-05T10:00:00Z'));
  });

  it('skips a row whose contact was removed before the write', async () => {
    const { rows } = await messySummaries();
    await prisma.campaignContact.delete({ where: { id: rows[0]!.campaignContactId } });

    const result = await writeSummaries(rows, new Date());

    expect(result.inserted).not.toContain(rows[0]!.campaignContactId);
    expect(await prisma.campaignLeadSummary.count()).toBe(rows.length - 1);
  });

  it('writes nothing for no rows', async () => {
    expect(await writeSummaries([], new Date())).toEqual({ inserted: [], updated: [], answersChanged: [] });
  });

  it('reports answers changed only where they differ from what was stored, a new row counting from none', async () => {
    const { rows } = await messySummaries();
    const answered = rows.filter((r) => r.answers.length > 0).map((r) => r.campaignContactId);
    expect(answered.length).toBeGreaterThan(0);
    expect(answered.length).toBeLessThan(rows.length);

    expect((await writeSummaries(rows, new Date())).answersChanged.sort()).toEqual(answered.sort());

    const [first, second, ...rest] = rows;
    const moved = { ...first!, placed: first!.placed + 1 };
    const reanswered = { ...second!, answers: [...second!.answers, 'zzz'] };
    const result = await writeSummaries([moved, reanswered, ...rest], new Date());
    expect(result.updated.sort()).toEqual([moved.campaignContactId, reanswered.campaignContactId].sort());
    expect(result.answersChanged).toEqual([reanswered.campaignContactId]);
  });
});

describe('storeTiers', () => {
  it("stores each campaign's tiers exactly as loadTiers builds them, replacing what was there", async () => {
    const { m, tiers } = await messySummaries();
    await prisma.campaignLeadTier.create({
      data: { campaignId: m.outbound.id, key: 'gone', name: 'Gone', won: false, disqualified: false, rank: 9 },
    });

    await storeTiers(tiers);

    for (const [campaignId, list] of tiers) {
      const stored = await prisma.campaignLeadTier.findMany({ where: { campaignId }, orderBy: { rank: 'asc' } });
      expect(stored.map(({ campaignId: _c, ...t }) => t)).toEqual(list);
    }
    expect(await prisma.campaignLeadTier.findFirst({ where: { key: 'gone' } })).toBeNull();
  });

  it('leaves campaigns it was not given alone', async () => {
    const { m, tiers } = await messySummaries();
    await storeTiers(tiers);

    await storeTiers(new Map([[m.outbound.id, []]]));

    expect(await prisma.campaignLeadTier.count({ where: { campaignId: m.outbound.id } })).toBe(0);
    expect(await prisma.campaignLeadTier.count({ where: { campaignId: m.both.id } })).toBe(tiers.get(m.both.id)!.length);
  });
});
