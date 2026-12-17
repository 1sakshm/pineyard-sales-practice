import { createHash } from 'node:crypto';
import { Prisma, PrismaClient } from '@prisma/client';
import { prisma } from '../../lib/prisma.js';
import { BUCKET_FOLD_VERSION } from '../../lib/campaignBuckets.js';
import { loadInsightCampaigns, loadTiers, type InsightCampaign } from '../../lib/campaignInsights/core.js';
import { summariseLeads, type LeadSummaryRow } from './rollup.js';
import { storeTiers, writeSummaries } from './store.js';

/**
 * The lead summary job: keeps `CampaignLeadSummary` and `CampaignLeadTier`
 * current for the Leads page. Design: docs/plans/2026-10-05-lead-summary-table-design.md.
 *
 * Each run re-rolls, with the Analytics tab's own loaders and rollup, the leads
 * whose calls, contact or enrolment changed since the last successful run, the
 * whole of any campaign whose lead-field setup changed, and a slice of every
 * lead (the sweep: the backfill at first, the safety net after). Tiers are
 * recomputed for campaigns whose tier setup changed or that got a new answer.
 */

const STATE_ID = 'singleton';
/**
 * The run lock's key: one run at a time across every worker and instance. The
 * two-key form, whose key space does not overlap the single-key locks other
 * jobs take (the re-extraction locks `hashtext(campaignId)`).
 */
const LOCK_NAMESPACE = 'pineyard:jobs';
const LOCK_KEY = 'lead-summary-refresh';
/** `@updatedAt` is stamped by the app's clock, and a transaction can commit after it stamped. */
export const OVERLAP_MS = 2 * 60_000;
/** Leads rolled up per round trip. */
const CHUNK = 2_500;

export interface RefreshOptions {
  /** Sweep size until the first full cycle completes. */
  sweepBatch: number;
  /** Sweep size after it. */
  steadySweepBatch: number;
}

export interface RefreshReport {
  skipped?: 'locked';
  /** Leads marked changed by a write since the last run. */
  changed: number;
  /** Campaigns whose lead-field setup changed, re-rolled whole. */
  campaignsRefreshed: number;
  /** Campaigns whose tiers were recomputed. */
  tiers: number;
  /** Leads the sweep re-read. */
  swept: number;
  /** Leads summarised in all. */
  rerolled: number;
  inserted: number;
  updated: number;
  /** Swept rows that had changed though nothing marked them. */
  drift: number;
  /** Whether this run completed a sweep cycle. */
  cycleComplete: boolean;
  /** Campaigns stale only under an older bucket fold, left for a later run. */
  foldPending: number;
}

interface Fingerprint {
  /**
   * The bucket fold the row was read under (`BUCKET_FOLD_VERSION`). Absent on
   * fingerprints taken before it existed, which read as an older fold.
   */
  fold?: number;
  /** What a lead's stored row was read under: bucket key, lead fields, CSV columns. */
  lead: string;
  /** What the campaign's tiers are ranked under. */
  tier: string;
}

type Fingerprints = Record<string, Fingerprint>;

function hash(value: unknown): string {
  return createHash('sha1').update(JSON.stringify(value)).digest('hex');
}

/**
 * The fold is part of both hashes of a BUCKETED campaign: its stored rows hold
 * folded answers and its stored tiers folded keys, so a new fold makes them
 * stale at once, exactly as a changed bucket key does. A campaign with no
 * bucket key stores no answers and no tiers, so nothing of its depends on the
 * fold; its hashes stay the form the build before the version wrote, and the
 * first run after a fold change leaves its leads alone. `fold` is stamped on
 * every fingerprint either way, so `workspacesOf` visits each once.
 */
function fingerprint(c: InsightCampaign, version: number | null = BUCKET_FOLD_VERSION): Fingerprint {
  // `null` is the build before the version: no fold in either hash.
  const fold = c.leadBucketKey && version !== null ? [version] : [];
  return {
    ...(version !== null ? { fold: version } : {}),
    lead: hash([...fold, c.leadBucketKey, c.fields, c.columnFor]),
    tier: hash([...fold, c.leadBucketKey, c.wonBuckets, c.config.bucketOrder ?? null, c.config.disqualifiedBuckets ?? null]),
  };
}

/**
 * The lock lives on a connection of its own: an advisory lock belongs to the
 * session that took it, and through the shared pool the unlock would land on a
 * connection that never held it — leaving every later run refused until the
 * process exits. Same reason as `reextraction.service.ts`.
 *
 * That connection sits idle while the run works on others, and the engine
 * closes a connection idle for `max_idle_connection_lifetime` (300 s by
 * default), which would end the session and drop the lock mid-run. So the
 * limit is raised for this one connection, and the run pings it between
 * steps (`keepAlive`).
 *
 * One client for the life of the process, not one per run: each new client
 * is a new query-engine instance whose native memory `$disconnect` does not
 * return (measured: a client per run took RSS 73 → 234 MB over a day's 2,880
 * runs, one kept client stayed flat) — in the process this job exists to keep
 * under its memory limit. A client whose query failed is dropped and the next
 * acquisition opens a fresh one.
 */
const LOCK_APPLICATION_NAME = 'pineyard-lead-summary-lock';
let lockSession: PrismaClient | null = null;
/** Advisory locks are re-entrant per session, so two runs in this process must not share it at once. */
let inFlight = false;

function openLockSession(): PrismaClient {
  const url = process.env.DATABASE_URL;
  if (!url) return new PrismaClient();
  const parsed = new URL(url);
  parsed.searchParams.set('connection_limit', '1');
  parsed.searchParams.set('max_idle_connection_lifetime', '3600');
  parsed.searchParams.set('application_name', LOCK_APPLICATION_NAME);
  return new PrismaClient({ datasourceUrl: parsed.toString() });
}

async function dropLockSession(): Promise<void> {
  const session = lockSession;
  lockSession = null;
  await session?.$disconnect().catch(() => undefined);
}

/** The kept lock session and whether the lock was taken; a dead connection is replaced once. */
async function acquireLock(): Promise<{ session: PrismaClient; locked: boolean }> {
  for (let attempt = 0; ; attempt += 1) {
    lockSession ??= openLockSession();
    const session = lockSession;
    try {
      const [{ locked }] = await session.$queryRaw<{ locked: boolean }[]>`
        SELECT pg_try_advisory_lock(hashtext(${LOCK_NAMESPACE}), hashtext(${LOCK_KEY})) AS locked`;
      return { session, locked };
    } catch (error) {
      await dropLockSession();
      if (attempt > 0) throw error;
    }
  }
}

export async function runLeadSummaryRefresh(options: RefreshOptions): Promise<RefreshReport> {
  if (inFlight) return { ...emptyReport(), skipped: 'locked' };
  inFlight = true;
  try {
    const { session, locked } = await acquireLock();
    if (!locked) return { ...emptyReport(), skipped: 'locked' };
    try {
      return await runLocked(options, async () => {
        await session.$queryRaw`SELECT 1`;
      });
    } finally {
      // An unlock that fails means the session is gone, and the lock with it:
      // drop the client so the next run starts on a fresh connection.
      await session.$queryRaw`SELECT pg_advisory_unlock(hashtext(${LOCK_NAMESPACE}), hashtext(${LOCK_KEY}))`
        .catch(() => dropLockSession());
    }
  } finally {
    inFlight = false;
  }
}

/** Closes the kept lock connection: shutdown and tests. */
export async function closeLeadSummaryLockSession(): Promise<void> {
  await dropLockSession();
}

function emptyReport(): RefreshReport {
  return { changed: 0, campaignsRefreshed: 0, tiers: 0, swept: 0, rerolled: 0, inserted: 0, updated: 0, drift: 0, cycleComplete: false, foldPending: 0 };
}

async function runLocked(options: RefreshOptions, keepAlive: () => Promise<void>): Promise<RefreshReport> {
  const report = emptyReport();
  const state = await prisma.leadSummaryState.findUnique({ where: { id: STATE_ID } });
  const [{ now: runStart }] = await prisma.$queryRaw<{ now: Date }[]>`SELECT (now() AT TIME ZONE 'UTC')::timestamp(3) AS now`;
  const since = state?.watermark ? new Date(state.watermark.getTime() - OVERLAP_MS) : null;
  const known: Fingerprints = { ...((state?.fingerprints as Fingerprints | null) ?? {}) };

  // 1. Leads a write touched, and campaigns with a newly answered call.
  const changed = since ? await changedSince(since) : { leads: new Set<string>(), campaigns: new Set<string>(), answered: new Set<string>() };
  report.changed = changed.leads.size;

  // 2. Campaigns to fingerprint: those the changes touched, plus any never seen.
  const workspaces = await workspacesOf([...changed.campaigns], since);
  const campaignsByWorkspace = new Map<string, InsightCampaign[]>();
  const loadWorkspace = async (ws: string) => {
    let list = campaignsByWorkspace.get(ws);
    if (!list) {
      list = await loadInsightCampaigns(ws, { includeInboundOnly: true });
      campaignsByWorkspace.set(ws, list);
    }
    return list;
  };

  const wholeCampaigns = new Set<string>();
  const tierCampaigns = new Set<string>(changed.answered);
  /** Campaigns whose setup is as it was and only the fold moved: re-rolled paced. */
  const foldStale = new Map<string, Fingerprint>();
  for (const ws of workspaces) {
    for (const c of await loadWorkspace(ws)) {
      const now = fingerprint(c);
      const before = known[c.id];
      if (before && before.lead !== now.lead && before.fold !== now.fold && fingerprint(c, before.fold ?? null).lead === before.lead) {
        foldStale.set(c.id, now);
        continue;
      }
      if (before && before.lead !== now.lead) {
        wholeCampaigns.add(c.id);
        console.log('[lead-summary] campaign refresh', { campaignId: c.id, changed: 'lead fields, CSV columns or bucket key' });
      }
      if (!before || before.tier !== now.tier || before.lead !== now.lead) tierCampaigns.add(c.id);
      known[c.id] = now;
    }
  }

  // A fold change makes every bucketed campaign stale at once. Taken in one run
  // that is every bucketed lead under one lock, and a failure repeats it all on
  // the next tick. So whole campaigns are taken, in id order, until the run has
  // `sweepBatch` leads (the backfill's pace; always at least one campaign). The
  // rest keep their old fingerprint, rows and tiers, for the next tick to find.
  const foldTaken = new Set<string>();
  if (foldStale.size) {
    const ids = [...foldStale.keys()].sort();
    const sizes = new Map(
      (await prisma.campaignContact.groupBy({ by: ['campaignId'], where: { campaignId: { in: ids } }, _count: true }))
        .map((r) => [r.campaignId, r._count]),
    );
    let leads = 0;
    for (const id of ids) {
      if (foldTaken.size > 0 && leads >= options.sweepBatch) break;
      foldTaken.add(id);
      leads += sizes.get(id) ?? 0;
      wholeCampaigns.add(id);
      tierCampaigns.add(id);
      known[id] = foldStale.get(id)!;
      console.log('[lead-summary] campaign refresh', { campaignId: id, changed: 'bucket fold' });
    }
  }
  report.foldPending = foldStale.size - foldTaken.size;
  report.campaignsRefreshed = wholeCampaigns.size;

  // 3. The sweep's slice, in id order across every workspace.
  const batch = state?.fullSweepAt ? options.steadySweepBatch : options.sweepBatch;
  const slice = batch > 0
    ? await prisma.$queryRaw<{ id: string }[]>`
        SELECT id FROM "CampaignContact"
        WHERE ${state?.sweepCursor ? Prisma.sql`id > ${state.sweepCursor}` : Prisma.sql`true`}
        ORDER BY id
        LIMIT ${batch}`
    : [];
  const swept = new Set(slice.map((r) => r.id));
  report.swept = swept.size;
  report.cycleComplete = batch > 0 && slice.length < batch;
  const cursor = report.cycleComplete ? null : slice.at(-1)?.id ?? state?.sweepCursor ?? null;

  // A completed cycle re-ranks every campaign: the safety net for tiers.
  if (report.cycleComplete) {
    for (const ws of await allWorkspaces()) for (const c of await loadWorkspace(ws)) tierCampaigns.add(c.id);
  }

  // A fold re-roll stores its tiers before its rows as well as after: the
  // Leads page matches a row's answers to the stored tier keys, so new-fold
  // rows over old-fold tiers (`hot` under a lone `hot lead` tier) would drop
  // those leads out of every tier tab until step 5.
  if (foldTaken.size) {
    for (const [ws, ids] of await groupCampaigns([...foldTaken])) {
      await keepAlive();
      await storeTiers(await loadTiers((await loadWorkspace(ws)).filter((c) => ids.has(c.id))));
    }
  }

  // 4. Re-roll: what changed, whole campaigns, and the sweep. A stored row
  // carries its answers, not its tier — the page ranks them against
  // `CampaignLeadTier` when it reads — so rows need no tiers to be written.
  const marked = new Set([...changed.leads, ...(await contactsOf([...wholeCampaigns]))]);
  const all = new Set([...marked, ...swept]);
  for (const [ws, ids] of await groupContacts([...all])) {
    const campaigns = await loadWorkspace(ws);
    for (let i = 0; i < ids.length; i += CHUNK) {
      await keepAlive();
      const chunk = ids.slice(i, i + CHUNK);
      const rows = await summariseLeads(campaigns, new Map(), chunk);
      report.rerolled += rows.length;
      report.drift += await logDrift(rows.filter((r) => !marked.has(r.campaignContactId)));
      const written = await writeSummaries(rows, runStart);
      report.inserted += written.inserted.length;
      report.updated += written.updated.length;
      const campaignOf = new Map(rows.map((r) => [r.campaignContactId, r.campaignId]));
      for (const id of written.answersChanged) tierCampaigns.add(campaignOf.get(id)!);
    }
  }

  // 5. Tiers, for the campaigns where a rank can have moved: a lead's answers
  // changed (a rank counts leads per answer), a caller nobody enrolled
  // answered, the campaign's tier setup changed, or a cycle completed. Not for
  // every campaign with a changed call — while a campaign dials that is every
  // run, and each recompute reads the campaign's whole call history. A tier's
  // display name (its most common spelling) can therefore lag until the cycle.
  // A campaign still waiting for its fold turn keeps its old tiers with its old rows.
  for (const id of foldStale.keys()) if (!foldTaken.has(id)) tierCampaigns.delete(id);
  if (tierCampaigns.size) {
    const byWorkspace = await groupCampaigns([...tierCampaigns]);
    for (const [ws, ids] of byWorkspace) {
      await keepAlive();
      const campaigns = (await loadWorkspace(ws)).filter((c) => ids.has(c.id));
      await storeTiers(await loadTiers(campaigns));
    }
    report.tiers = tierCampaigns.size;
  }

  // 6. Only a run that got here moves the watermark: a failed one is re-run whole.
  if (report.cycleComplete) {
    const live = new Set((await prisma.campaign.findMany({ select: { id: true } })).map((c) => c.id));
    for (const id of Object.keys(known)) if (!live.has(id)) delete known[id];
  }
  await prisma.leadSummaryState.upsert({
    where: { id: STATE_ID },
    create: {
      id: STATE_ID,
      watermark: runStart,
      sweepCursor: cursor,
      fullSweepAt: report.cycleComplete ? runStart : null,
      fingerprints: known as unknown as Prisma.InputJsonValue,
    },
    update: {
      watermark: runStart,
      sweepCursor: cursor,
      ...(report.cycleComplete && !state?.fullSweepAt ? { fullSweepAt: runStart } : {}),
      fingerprints: known as unknown as Prisma.InputJsonValue,
    },
  });
  return report;
}

/**
 * Leads whose rows a write since `since` may have changed, and the bucketed
 * campaigns where a caller nobody enrolled has a changed call. That caller is
 * a lead of its own in the tiers but has no stored row, so no row's answers
 * changing can report it; an enrolled lead's call reaches the tiers through
 * its re-rolled row instead (`answersChanged`).
 */
async function changedSince(since: Date): Promise<{ leads: Set<string>; campaigns: Set<string>; answered: Set<string> }> {
  const bucketed = Prisma.sql`k."leadBucketKey" IS NOT NULL`;

  const [attempts, inbound, enrolments, contacts] = await Promise.all([
    prisma.$queryRaw<{ lead: string | null; campaign: string }[]>`
      SELECT DISTINCT a."campaignContactId" AS lead, a."campaignId" AS campaign
      FROM "CallAttempt" a
      WHERE a."updatedAt" > ${since}`,
    prisma.$queryRaw<{ lead: string | null; campaign: string; answered: boolean }[]>`
      SELECT i."campaignContactId" AS lead, i."campaignId" AS campaign,
             bool_or(i."campaignContactId" IS NULL AND ${bucketed}) AS answered
      FROM "CampaignInboundCall" i JOIN "Campaign" k ON k.id = i."campaignId"
      WHERE i."updatedAt" > ${since}
      GROUP BY 1, 2`,
    prisma.$queryRaw<{ lead: string; campaign: string }[]>`
      SELECT cc.id AS lead, cc."campaignId" AS campaign FROM "CampaignContact" cc WHERE cc."updatedAt" > ${since}`,
    prisma.$queryRaw<{ lead: string; campaign: string }[]>`
      SELECT cc.id AS lead, cc."campaignId" AS campaign
      FROM "Contact" c JOIN "CampaignContact" cc ON cc."contactId" = c.id
      WHERE c."updatedAt" > ${since}`,
  ]);

  const leads = new Set<string>();
  const campaigns = new Set<string>();
  const answered = new Set<string>();
  for (const r of [...attempts, ...inbound, ...enrolments, ...contacts]) {
    if (r.lead) leads.add(r.lead);
    campaigns.add(r.campaign);
    if ('answered' in r && r.answered) answered.add(r.campaign);
  }
  return { leads, campaigns, answered };
}

/**
 * Workspaces holding these campaigns, those with a campaign edited since, and
 * any campaign never fingerprinted or fingerprinted under another bucket fold.
 * The last is what carries a new fold to a workspace nothing has touched:
 * without it a campaign whose stored rows hold the old fold is only corrected
 * lead by lead as the sweep happens past, and the Leads page draws a tab per
 * spelling until it has.
 */
async function workspacesOf(campaignIds: string[], since: Date | null): Promise<Set<string>> {
  const rows = await prisma.$queryRaw<{ ws: string }[]>`
    SELECT DISTINCT k."workspaceId" AS ws FROM "Campaign" k
    WHERE k.id = ANY(${campaignIds}::text[])
       OR ${since ? Prisma.sql`k."updatedAt" > ${since}` : Prisma.sql`true`}
       OR NOT EXISTS (
         SELECT 1 FROM "LeadSummaryState" st
         WHERE (st.fingerprints -> k.id ->> 'fold') = ${String(BUCKET_FOLD_VERSION)}
       )`;
  return new Set(rows.map((r) => r.ws));
}

async function allWorkspaces(): Promise<string[]> {
  const rows = await prisma.$queryRaw<{ ws: string }[]>`SELECT DISTINCT "workspaceId" AS ws FROM "Campaign"`;
  return rows.map((r) => r.ws);
}

async function groupCampaigns(ids: string[]): Promise<Map<string, Set<string>>> {
  const rows = await prisma.campaign.findMany({ where: { id: { in: ids } }, select: { id: true, workspaceId: true } });
  const out = new Map<string, Set<string>>();
  for (const r of rows) out.set(r.workspaceId, (out.get(r.workspaceId) ?? new Set()).add(r.id));
  return out;
}

async function contactsOf(campaignIds: string[]): Promise<string[]> {
  if (campaignIds.length === 0) return [];
  const rows = await prisma.campaignContact.findMany({ where: { campaignId: { in: campaignIds } }, select: { id: true } });
  return rows.map((r) => r.id);
}

async function groupContacts(ids: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  for (let i = 0; i < ids.length; i += 10_000) {
    const rows = await prisma.$queryRaw<{ id: string; ws: string }[]>`
      SELECT cc.id, k."workspaceId" AS ws
      FROM "CampaignContact" cc JOIN "Campaign" k ON k.id = cc."campaignId"
      WHERE cc.id = ANY(${ids.slice(i, i + 10_000)}::text[])
      ORDER BY cc.id`;
    for (const r of rows) {
      const list = out.get(r.ws);
      if (list) list.push(r.id);
      else out.set(r.ws, [r.id]);
    }
  }
  return out;
}

const COMPARED = [
  'campaignId', 'contactId', 'phone', 'name', 'business', 'city', 'category', 'volume', 'placed', 'inboundCalls', 'reached',
  'lastPlacedAt', 'lastInboundAt', 'lastCallAt', 'enrolledAt', 'longestReachedSecs', 'importedHistory', 'answers', 'searchText',
] as const satisfies readonly (keyof LeadSummaryRow)[];

/**
 * Logs each swept row that differs from what is stored though no write marked
 * its lead: a writer that changed it without `updatedAt`, a deleted call, a
 * call moved between leads. A row not stored yet is the backfill, not drift.
 */
async function logDrift(rows: LeadSummaryRow[]): Promise<number> {
  if (rows.length === 0) return 0;
  const stored = new Map(
    (await prisma.campaignLeadSummary.findMany({ where: { campaignContactId: { in: rows.map((r) => r.campaignContactId) } } }))
      .map((s) => [s.campaignContactId, s]),
  );
  let drift = 0;
  for (const row of rows) {
    const before = stored.get(row.campaignContactId);
    if (!before) continue;
    const columns = COMPARED.filter((k) => JSON.stringify(before[k]) !== JSON.stringify(row[k]));
    if (columns.length) {
      drift += 1;
      console.warn('[lead-summary] drift', { campaignContactId: row.campaignContactId, columns });
    }
  }
  return drift;
}
