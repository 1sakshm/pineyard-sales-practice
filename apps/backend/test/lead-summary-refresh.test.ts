import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { truncateAll } from './setup.js';
import { arrival, contactIn, dial, seedMessy, type Messy } from './fixtures/messyWorkspace.js';
import { prisma } from '../src/lib/prisma.js';
import { loadInsightCampaigns, loadTiers } from '../src/lib/campaignInsights/core.js';
import { BUCKET_FOLD_VERSION, foldBucketName } from '../src/lib/campaignBuckets.js';
import { OVERLAP_MS, runLeadSummaryRefresh, type RefreshReport } from '../src/services/leadSummary/refresh.js';

/**
 * A seam on the row write, so a test can look at what the tiers table held at
 * the moment each chunk of rows went in. Pass-through unless a test sets it.
 */
const probe = vi.hoisted(() => ({ onWriteSummaries: null as null | (() => Promise<void>) }));
vi.mock('../src/services/leadSummary/store.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/services/leadSummary/store.js')>();
  return {
    ...actual,
    writeSummaries: async (...args: Parameters<typeof actual.writeSummaries>) => {
      await probe.onWriteSummaries?.();
      return actual.writeSummaries(...args);
    },
  };
});

/**
 * The lead summary job. Each case settles the workspace with a full run, moves
 * the watermark past the setup's own writes, changes one thing, and checks the
 * next run re-read what it had to and nothing else.
 */

const FULL = { sweepBatch: 10_000, steadySweepBatch: 0 };

beforeEach(async () => {
  await truncateAll();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  probe.onWriteSummaries = null;
  vi.restoreAllMocks();
});

/** Moves the watermark past now, so nothing written so far counts as changed on the next run. */
const pastSetup = () =>
  prisma.leadSummaryState.update({ where: { id: 'singleton' }, data: { watermark: new Date(Date.now() + OVERLAP_MS) } });

/** A full first run, then the watermark moved so only what follows counts as changed. */
async function settled(): Promise<Messy> {
  const m = await seedMessy();
  const first = await runLeadSummaryRefresh(FULL);
  expect(first.cycleComplete).toBe(true);
  await pastSetup();
  return m;
}

/**
 * Rewrites the stored fingerprints as the build before `BUCKET_FOLD_VERSION`
 * wrote them: no `fold`, and both hashes over the campaign's setup alone. Byte
 * for byte the old form, so a test here sees exactly what the first run after
 * that deploy sees.
 */
async function fingerprintedUnderOldFold(): Promise<Record<string, { lead: string; tier: string }>> {
  const sha1 = (value: unknown) => createHash('sha1').update(JSON.stringify(value)).digest('hex');
  const old: Record<string, { lead: string; tier: string }> = {};
  for (const { workspaceId } of await prisma.campaign.findMany({ select: { workspaceId: true }, distinct: ['workspaceId'] })) {
    for (const c of await loadInsightCampaigns(workspaceId, { includeInboundOnly: true })) {
      old[c.id] = {
        lead: sha1([c.leadBucketKey, c.fields, c.columnFor]),
        tier: sha1([c.leadBucketKey, c.wonBuckets, c.config.bucketOrder ?? null, c.config.disqualifiedBuckets ?? null]),
      };
    }
  }
  await prisma.leadSummaryState.update({ where: { id: 'singleton' }, data: { fingerprints: old } });
  return old;
}

const bucketedCampaigns = () => prisma.campaign.findMany({ where: { leadBucketKey: { not: null } }, select: { id: true } });
const foldOf = async () =>
  Object.fromEntries(
    Object.entries(
      (await prisma.leadSummaryState.findUniqueOrThrow({ where: { id: 'singleton' } })).fingerprints as Record<string, { fold?: number }>,
    ).map(([id, f]) => [id, f.fold]),
  );
const foldLogged = () =>
  vi.mocked(console.log).mock.calls.filter((c) => (c[1] as { changed?: string })?.changed === 'bucket fold').map((c) => (c[1] as { campaignId: string }).campaignId);

const summary = (id: string) => prisma.campaignLeadSummary.findUniqueOrThrow({ where: { campaignContactId: id } });
const tierKeys = async (campaignId: string) =>
  (await prisma.campaignLeadTier.findMany({ where: { campaignId }, orderBy: { rank: 'asc' } })).map((t) => t.key);
const warned = (text: string) => vi.mocked(console.warn).mock.calls.some((c) => String(c[0]).includes(text));
const logged = (text: string) => vi.mocked(console.log).mock.calls.some((c) => String(c[0]).includes(text));

describe('the first runs (backfill)', () => {
  it('summarise every lead, store every campaign tier, and open the ready gate', async () => {
    const m = await seedMessy();

    const report = await runLeadSummaryRefresh(FULL);

    const contacts = await prisma.campaignContact.count();
    expect(await prisma.campaignLeadSummary.count()).toBe(contacts);
    expect(report).toMatchObject({ cycleComplete: true, drift: 0, inserted: contacts });
    const campaigns = await loadInsightCampaigns(m.ws.id, { includeInboundOnly: true });
    for (const [campaignId, tiers] of await loadTiers(campaigns)) {
      expect(await tierKeys(campaignId)).toEqual(tiers.map((t) => t.key));
    }
    expect((await prisma.leadSummaryState.findUniqueOrThrow({ where: { id: 'singleton' } })).fullSweepAt).not.toBeNull();
  });

  it('sweep in batches and open the gate only once the cycle completes', async () => {
    await seedMessy();
    const contacts = await prisma.campaignContact.count();
    const runs = Math.ceil((contacts + 1) / 5);

    for (let i = 1; i <= runs; i += 1) {
      const report = await runLeadSummaryRefresh({ sweepBatch: 5, steadySweepBatch: 0 });
      const state = await prisma.leadSummaryState.findUniqueOrThrow({ where: { id: 'singleton' } });
      expect(state.fullSweepAt === null).toBe(i < runs);
      expect(report.cycleComplete).toBe(i === runs);
    }
    expect(await prisma.campaignLeadSummary.count()).toBe(contacts);
  });

  it('switch to the steady sweep size after the first full cycle', async () => {
    await seedMessy();
    await runLeadSummaryRefresh({ sweepBatch: 10_000, steadySweepBatch: 3 });

    expect((await runLeadSummaryRefresh({ sweepBatch: 10_000, steadySweepBatch: 3 })).swept).toBe(3);
  });
});

describe('a run after a change', () => {
  it('re-reads a lead whose dial changed, and nobody else', async () => {
    const m = await settled();
    await dial(m, { id: m.ids.neverDialled, campaignId: m.outbound.id }, 1, { answer: ['disposition', 'HOT'], durationSecs: 61 });

    const report = await runLeadSummaryRefresh(FULL);

    expect(report).toMatchObject({ changed: 1, rerolled: 1, updated: 1, swept: 0 });
    expect(await summary(m.ids.neverDialled)).toMatchObject({ placed: 1, reached: true, answers: ['hot'] });
  });

  it('re-reads a lead whose inbound call settled, and re-ranks its campaign', async () => {
    const m = await settled();
    const ringing = await prisma.campaignInboundCall.findFirstOrThrow({ where: { campaignContactId: m.ids.both3 } });
    await prisma.campaignInboundCall.update({ where: { id: ringing.id }, data: { endedAt: new Date(), durationSecs: 30 } });

    await runLeadSummaryRefresh(FULL);

    expect(await summary(m.ids.both3)).toMatchObject({ reached: true, answers: ['pending'] });
    expect(await tierKeys(m.both.id)).toContain('pending');
  });

  it("re-reads a lead whose contact's name or CSV row changed", async () => {
    const m = await settled();
    const cc = await prisma.campaignContact.findUniqueOrThrow({ where: { id: m.ids.neverDialled } });
    await prisma.contact.update({ where: { id: cc.contactId }, data: { name: 'Renamed', metadata: { 'Shop City': 'Pune' } } });

    await runLeadSummaryRefresh(FULL);

    expect(await summary(m.ids.neverDialled)).toMatchObject({ name: 'Renamed', city: 'Pune' });
  });

  it('adds a lead enrolled since', async () => {
    const m = await settled();
    const fresh = await contactIn(m.ws, m.outbound, { name: 'Just Enrolled' });

    await runLeadSummaryRefresh(FULL);

    expect(await summary(fresh.id)).toMatchObject({ name: 'Just Enrolled', placed: 0 });
  });

  it('adds an existing contact enrolled into another campaign, its contact row untouched', async () => {
    const m = await settled();
    const ramesh = await prisma.campaignContact.findUniqueOrThrow({ where: { id: m.ids.ramesh } });
    const enrolled = await prisma.campaignContact.create({ data: { campaignId: m.unbucketed.id, contactId: ramesh.contactId } });

    await runLeadSummaryRefresh(FULL);

    expect(await summary(enrolled.id)).toMatchObject({ campaignId: m.unbucketed.id, placed: 0 });
  });

  it('re-reads a whole campaign whose lead fields changed, and says so', async () => {
    const m = await settled();
    await prisma.campaign.update({ where: { id: m.outbound.id }, data: { variableMap: { 'Shop City': 'customer_city' } } });

    const report = await runLeadSummaryRefresh(FULL);

    expect(report.campaignsRefreshed).toBe(1);
    expect(report.rerolled).toBe(await prisma.campaignContact.count({ where: { campaignId: m.outbound.id } }));
    expect(logged('[lead-summary] campaign refresh')).toBe(true);
    // 'Business Name' is no longer a CSV column of this campaign.
    expect((await summary(m.ids.ramesh)).business).toBe('Agarwal Sweets');
  });

  it('re-reads a campaign whose bucket key changed, as a change and not as drift', async () => {
    const m = await settled();
    await prisma.campaign.update({ where: { id: m.outbound.id }, data: { leadBucketKey: 'something_else' } });

    const report = await runLeadSummaryRefresh({ sweepBatch: 10_000, steadySweepBatch: 10_000 });

    expect((await summary(m.ids.ramesh)).answers).toEqual([]);
    expect(await tierKeys(m.outbound.id)).toEqual([]);
    expect(report.drift).toBe(0);
    expect(warned('drift')).toBe(false);
  });

  it("re-ranks a campaign when a caller nobody enrolled gives a new answer", async () => {
    const m = await settled();
    await arrival(m, m.inboundOnly, null, { settled: true, durationSecs: 40, answer: ['lead_tier', 'Brand New'] });

    expect((await runLeadSummaryRefresh(FULL)).rerolled).toBe(0);

    expect(await tierKeys(m.inboundOnly.id)).toContain('brand new');
  });

  it('re-ranks a campaign when answers disappear, as when a re-extraction clears them', async () => {
    const m = await settled();
    expect(await tierKeys(m.outbound.id)).toEqual(['hot', 'warm', 'cold', 'not interested']);
    // Two of the three leads that answered "cold" lose the answer.
    await prisma.callAttempt.updateMany({
      where: { campaignContactId: { in: [m.ids.coldAgain, m.ids.ramesh] }, extraction: { path: ['disposition'], string_contains: 'old' } },
      data: { extraction: {} },
    });

    await runLeadSummaryRefresh(FULL);

    expect(await tierKeys(m.outbound.id)).toEqual(['hot', 'warm', 'not interested', 'cold']);
  });

  it('re-ranks a campaign whose won buckets changed', async () => {
    const m = await settled();
    await prisma.campaign.update({ where: { id: m.outbound.id }, data: { wonBuckets: ['Cold'] } });

    await runLeadSummaryRefresh(FULL);

    const tiers = await prisma.campaignLeadTier.findMany({ where: { campaignId: m.outbound.id, won: true } });
    expect(tiers.map((t) => t.key)).toEqual(['cold']);
  });

  it("does not re-rank a campaign whose changed call left every lead's answers as they were", async () => {
    const m = await settled();
    // A dialing campaign's calls change all day: a settle, a re-extraction that
    // writes the same answer, a longer duration. None moves a tier's rank.
    await prisma.callAttempt.updateMany({ where: { campaignContactId: m.ids.ramesh }, data: { durationSecs: { increment: 5 } } });

    const report = await runLeadSummaryRefresh(FULL);

    expect(report).toMatchObject({ changed: 1, updated: 1, tiers: 0 });
    expect(await tierKeys(m.outbound.id)).toEqual(['hot', 'warm', 'cold', 'not interested']);
  });

  it('does not re-rank a campaign for a lead enrolled with no answer yet', async () => {
    const m = await settled();
    await contactIn(m.ws, m.outbound, { name: 'Just Enrolled' });

    expect(await runLeadSummaryRefresh(FULL)).toMatchObject({ inserted: 1, tiers: 0 });
  });

  /**
   * A deploy that changes `foldBucketName` leaves every stored row and tier
   * folded the old way, in workspaces nothing has touched since. Fingerprints
   * taken under another fold version re-read those campaigns whole on the
   * next run — not lead by lead as the sweep happens past.
   */
  it('re-reads every bucketed campaign fingerprinted under an older bucket fold, touched or not', async () => {
    const m = await settled();
    // As a pre-version run left things: no `fold` on any fingerprint, and a
    // stored row and tier holding a spelling the new fold merges.
    await fingerprintedUnderOldFold();
    await prisma.campaignLeadSummary.update({ where: { campaignContactId: m.ids.ramesh }, data: { answers: ['hot lead', 'cold'] } });

    const report = await runLeadSummaryRefresh(FULL);

    expect(report.changed).toBe(0);
    expect(report.campaignsRefreshed).toBe((await bucketedCampaigns()).length);
    expect(report.drift).toBe(0);
    expect((await summary(m.ids.ramesh)).answers).toEqual(expect.arrayContaining(['hot', 'cold']));
    expect((await summary(m.ids.ramesh)).answers).not.toContain('hot lead');
    expect(foldLogged()).toContain(m.outbound.id);
    // And once caught up, the next run leaves them alone.
    expect((await runLeadSummaryRefresh(FULL)).campaignsRefreshed).toBe(0);
  });

  /**
   * Only `answers` depends on the fold, and a campaign with no bucket key
   * stores none: its rows cannot be stale, so a fold change must not re-read
   * it. On the first run after the deploy that is the difference between
   * re-summarising the bucketed campaigns and re-summarising every lead there is.
   */
  it('leaves a campaign with no bucket key alone on a fold change, and stamps it at the new fold', async () => {
    const m = await settled();
    await fingerprintedUnderOldFold();
    const bucketedLeads = await prisma.campaignContact.count({ where: { campaign: { leadBucketKey: { not: null } } } });
    const plain = await prisma.campaignContact.findFirstOrThrow({ where: { campaignId: m.unbucketed.id } });
    const plainBefore = await summary(plain.id);

    const report = await runLeadSummaryRefresh(FULL);

    expect(report.campaignsRefreshed).toBe((await bucketedCampaigns()).length);
    expect(report.rerolled).toBe(bucketedLeads);
    expect(foldLogged()).not.toContain(m.unbucketed.id);
    expect(await summary(plain.id)).toEqual(plainBefore);
    // Stamped anyway, so the next run does not come back for it.
    expect((await foldOf())[m.unbucketed.id]).toBe(BUCKET_FOLD_VERSION);
    expect((await runLeadSummaryRefresh(FULL)).campaignsRefreshed).toBe(0);
    expect(foldLogged()).toHaveLength((await bucketedCampaigns()).length);
  });

  /**
   * A fold change makes every bucketed campaign stale at once, and a
   * campaign's rows are re-read whole. Taken all in one run, that is every
   * lead of every bucketed campaign under one lock with no pacing, and a
   * failure anywhere repeats the whole thing on the next tick. So a run takes
   * whole campaigns only until it has taken `sweepBatch` leads — the pace of
   * the original backfill — and leaves the rest fingerprinted as they were,
   * for the next tick to find. A campaign left for later keeps its old tiers
   * too: new-fold tiers over old-fold rows would drop its leads out of every
   * tier tab until its turn.
   */
  it('paces a fold re-roll by the sweep batch, whole campaigns at a time, and finishes over later runs', async () => {
    await settled();
    await fingerprintedUnderOldFold();
    const bucketed = (await bucketedCampaigns()).map((c) => c.id);
    // Each bucketed campaign gets one stored tier key the new fold would spell
    // differently, so a refreshed tier set is told from an untouched one.
    const renamed = new Map<string, string>();
    for (const campaignId of bucketed) {
      const first = await prisma.campaignLeadTier.findFirstOrThrow({ where: { campaignId }, orderBy: { rank: 'asc' } });
      await prisma.campaignLeadTier.update({ where: { campaignId_key: { campaignId, key: first.key } }, data: { key: `${first.key} lead` } });
      renamed.set(campaignId, `${first.key} lead`);
    }
    const perCampaign = await prisma.campaignContact.groupBy({ by: ['campaignId'], where: { campaignId: { in: bucketed } }, _count: true });
    const largest = Math.max(...perCampaign.map((r) => r._count));
    const paced = { sweepBatch: 1, steadySweepBatch: 0 };

    const runs: RefreshReport[] = [];
    do {
      runs.push(await runLeadSummaryRefresh(paced));
      const folds = await foldOf();
      for (const campaignId of bucketed) {
        const keys = await tierKeys(campaignId);
        if (folds[campaignId] === BUCKET_FOLD_VERSION) expect(keys).not.toContain(renamed.get(campaignId));
        else expect(keys).toContain(renamed.get(campaignId));
      }
      await pastSetup();
    } while (runs.at(-1)!.campaignsRefreshed > 0 && runs.length <= bucketed.length + 1);

    const working = runs.slice(0, -1);
    expect(working.length).toBeGreaterThan(1);
    for (const r of working) {
      expect(r.campaignsRefreshed).toBeGreaterThanOrEqual(1);
      expect(r.rerolled).toBeLessThanOrEqual(largest);
      expect(r.drift).toBe(0);
    }
    expect(working.reduce((n, r) => n + r.campaignsRefreshed, 0)).toBe(bucketed.length);
    expect(working[0]!.foldPending).toBeGreaterThan(0);
    expect(working.at(-1)!.foldPending).toBe(0);
    expect(runs.at(-1)!).toMatchObject({ campaignsRefreshed: 0, foldPending: 0 });
    expect(Object.values(await foldOf()).every((f) => f === BUCKET_FOLD_VERSION)).toBe(true);
    expect(foldLogged()).toHaveLength(bucketed.length);
  });

  /**
   * The Leads page matches a row's answers to its campaign's tier keys as
   * stored. A fold re-roll rewrites both, and rows first would leave a lead
   * holding `hot` under a campaign whose only tier was `hot lead` — out of
   * every tier tab — until the tiers followed. So a fold re-roll stores the
   * campaign's tiers before its first row is rewritten.
   */
  it('stores a fold-rerolled campaign\'s tiers before it rewrites its rows', async () => {
    const m = await settled();
    await fingerprintedUnderOldFold();
    await prisma.campaignLeadTier.update({ where: { campaignId_key: { campaignId: m.outbound.id, key: 'hot' } }, data: { key: 'hot lead' } });
    await prisma.campaignLeadSummary.update({ where: { campaignContactId: m.ids.ramesh }, data: { answers: ['cold', 'hot lead'] } });
    const seen: string[][] = [];
    probe.onWriteSummaries = async () => {
      seen.push(await tierKeys(m.outbound.id));
    };

    await runLeadSummaryRefresh(FULL);

    expect(seen.length).toBeGreaterThan(0);
    for (const keys of seen) {
      expect(keys).toContain('hot');
      expect(keys).not.toContain('hot lead');
    }
    expect((await summary(m.ids.ramesh)).answers).toContain('hot');
    expect(await tierKeys(m.outbound.id)).toEqual(['hot', 'warm', 'cold', 'not interested']);
    expect(foldBucketName('hot lead')).toBe('hot');
  });

  it('writes nothing when nothing changed', async () => {
    await settled();

    expect(await runLeadSummaryRefresh(FULL)).toMatchObject({ changed: 0, rerolled: 0, inserted: 0, updated: 0, tiers: 0 });
  });
});

describe('the sweep after the first cycle', () => {
  it('heals a row changed behind its back and logs the drift', async () => {
    const m = await settled();
    await prisma.campaignLeadSummary.update({ where: { campaignContactId: m.ids.ramesh }, data: { placed: 99 } });

    const report = await runLeadSummaryRefresh({ sweepBatch: 10_000, steadySweepBatch: 10_000 });

    expect(report.drift).toBe(1);
    expect(warned('[lead-summary] drift')).toBe(true);
    expect((await summary(m.ids.ramesh)).placed).toBe(2);
  });
});

describe('one run at a time', () => {
  it('returns at once, writing nothing, while another run holds the lock', async () => {
    await seedMessy();
    const url = new URL(process.env.DATABASE_URL!);
    url.searchParams.set('connection_limit', '1');
    const other = new PrismaClient({ datasourceUrl: url.toString() });
    try {
      await other.$executeRaw`SELECT pg_advisory_lock(hashtext('pineyard:jobs'), hashtext('lead-summary-refresh'))`;

      const report = await runLeadSummaryRefresh(FULL);

      expect(report.skipped).toBe('locked');
      expect(await prisma.campaignLeadSummary.count()).toBe(0);
      expect(await prisma.leadSummaryState.count()).toBe(0);
    } finally {
      await other.$queryRaw`SELECT pg_advisory_unlock(hashtext('pineyard:jobs'), hashtext('lead-summary-refresh'))`;
      await other.$disconnect();
    }

    expect((await runLeadSummaryRefresh(FULL)).skipped).toBeUndefined();
  });

  /** The lock connection's backends, by the application name it connects under. */
  const lockBackends = () => prisma.$queryRaw<{ pid: number }[]>`
    SELECT pid FROM pg_stat_activity
    WHERE datname = current_database() AND application_name = 'pineyard-lead-summary-lock'`;

  it('keeps one lock connection across runs instead of a new client per run, and releases the lock after each', async () => {
    await seedMessy();

    await runLeadSummaryRefresh(FULL);
    const first = await lockBackends();
    await runLeadSummaryRefresh(FULL);
    const second = await lockBackends();

    expect(first).toHaveLength(1);
    expect(second).toEqual(first);
    const [{ free }] = await prisma.$queryRaw<{ free: boolean }[]>`
      SELECT pg_try_advisory_lock(hashtext('pineyard:jobs'), hashtext('lead-summary-refresh')) AS free`;
    expect(free).toBe(true);
    await prisma.$queryRaw`SELECT pg_advisory_unlock(hashtext('pineyard:jobs'), hashtext('lead-summary-refresh'))`;
  });

  it('runs one at a time inside a process too, where the kept session would let both take the lock', async () => {
    await seedMessy();

    const reports = await Promise.all([runLeadSummaryRefresh(FULL), runLeadSummaryRefresh(FULL)]);

    expect(reports.map((r) => r.skipped ?? 'ran').sort()).toEqual(['locked', 'ran']);
  });

  it('opens a fresh lock connection when the kept one was closed under it', async () => {
    await seedMessy();
    await runLeadSummaryRefresh(FULL);
    const [kept] = await lockBackends();
    expect(kept).toBeDefined();
    await prisma.$queryRaw`SELECT pg_terminate_backend(${kept!.pid}::int)`;

    const report = await runLeadSummaryRefresh(FULL);

    expect(report.skipped).toBeUndefined();
    expect((await lockBackends()).map((b) => b.pid)).not.toContain(kept!.pid);
  });

  it("is not blocked by another job's single-key lock that happens to hash alike", async () => {
    await seedMessy();
    const url = new URL(process.env.DATABASE_URL!);
    url.searchParams.set('connection_limit', '1');
    const other = new PrismaClient({ datasourceUrl: url.toString() });
    try {
      // The re-extraction locks a campaign with pg_advisory_lock(hashtext(id)).
      await other.$executeRaw`SELECT pg_advisory_lock(hashtext('lead-summary-refresh'))`;

      expect((await runLeadSummaryRefresh(FULL)).skipped).toBeUndefined();
    } finally {
      await other.$queryRaw`SELECT pg_advisory_unlock(hashtext('lead-summary-refresh'))`;
      await other.$disconnect();
    }
  });
});
