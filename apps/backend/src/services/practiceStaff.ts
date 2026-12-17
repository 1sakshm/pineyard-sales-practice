import { z } from 'zod';
import { Prisma, type PracticeSettings } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { env } from '../lib/env.js';
import { ApiError } from '../lib/errors.js';
import { toDisplayCredits } from '../lib/credits.js';
import { resolveTierPricing, tiersForAccount } from '../lib/tierPricing.js';
import { practiceStatusOf, startOfIstDay, type PracticeStatus } from './practiceAccess.js';
import { releaseHeldInvites } from './practiceInvites.js';
import { syncPersonaCallCaps } from './practicePersonas.js';
import { STAFF_ACTOR, recordPracticeAudit } from './practiceAudit.js';
import { CURRENT_SCORING_RULES } from '../lib/practiceScoring.js';
import { BACKFILL_MAX_PER_REQUEST, backfillStatus, runBackfill } from './practiceBackfill.js';

/**
 * The staff console's Sales Practice section (v2 spec §6): the workspace view
 * with its readiness checklist, the settings PATCH (the ONE writer of
 * `status`/`enabled`), billing, health, live calls, the persona summary and
 * the platform card. Staff JSON is snake_case.
 *
 * Every write lands in `PracticeAuditLog` as "Pineyard staff console": the console
 * has one shared token, so there is no person to name.
 */

const DAY_MS = 86_400_000;
/** The balance must cover this much talk at the cheapest rate the owner may use to count as enough. */
const SUFFICIENT_MINUTES = 30;
/** A test session is only "holding" credit while it could still be on the line. */
const HOLD_WINDOW_MS = 2 * 60 * 60_000;

/** Status in SQL terms, matching `practiceStatusOf` (a v1 row: status OFF + enabled true reads LIVE). */
export function statusWhere(status: PracticeStatus): Prisma.PracticeSettingsWhereInput {
  if (status === 'LIVE') return { OR: [{ status: 'LIVE' }, { status: 'OFF', enabled: true }] };
  if (status === 'SETUP') return { status: 'SETUP' };
  return { status: 'OFF', enabled: false };
}

/** The staff workspaces list's `?practice=` filter. `off` includes workspaces never set up. */
export function practiceWorkspaceWhere(filter: 'on' | 'off' | 'setup' | 'live'): Prisma.WorkspaceWhereInput {
  switch (filter) {
    case 'live':
      return { practiceSettings: { is: statusWhere('LIVE') } };
    case 'setup':
      return { practiceSettings: { is: statusWhere('SETUP') } };
    case 'on':
      return { practiceSettings: { is: { OR: [statusWhere('LIVE'), statusWhere('SETUP')] } } };
    case 'off':
      return { OR: [{ practiceSettings: { is: null } }, { practiceSettings: { is: statusWhere('OFF') } }] };
  }
}

export async function liveWorkspace(id: string) {
  const workspace = await prisma.workspace.findFirst({ where: { id, deletedAt: null }, select: { id: true, ownerAccountId: true } });
  if (!workspace) throw new ApiError(404, 'NOT_FOUND', 'Workspace not found.');
  return workspace;
}

// ---------------------------------------------------------------------------
// Credits

/** The owner's balance less every hold an unsettled session still carries (S6). */
export async function ownerBalanceNet(ownerAccountId: string, now: Date = new Date()): Promise<bigint | null> {
  const [owner, holds] = await Promise.all([
    prisma.account.findUnique({ where: { id: ownerAccountId }, select: { credits: true } }),
    prisma.testSession.aggregate({
      where: {
        accountId: ownerAccountId,
        chargedAt: null,
        status: { in: ['ACTIVE', 'ENDING'] },
        startedAt: { gt: new Date(now.getTime() - HOLD_WINDOW_MS) },
      },
      _sum: { reservedCredits: true },
    }),
  ]);
  if (!owner) return null;
  return owner.credits - (holds._sum.reservedCredits ?? 0n);
}

/** The cheapest per-minute rate among the tiers the owner may use, or null when none resolves. */
async function cheapestRate(ownerAccountId: string): Promise<bigint | null> {
  const tiers = await tiersForAccount(ownerAccountId);
  let best: bigint | null = null;
  for (const tier of tiers) {
    try {
      const { rateCreditsPerMin } = await resolveTierPricing(ownerAccountId, tier.id);
      if (best === null || rateCreditsPerMin < best) best = rateCreditsPerMin;
    } catch {
      // An unpriced tier is not a price; skip it.
    }
  }
  return best;
}

export async function creditsReadiness(ownerAccountId: string, now: Date = new Date()) {
  const [net, rate] = await Promise.all([ownerBalanceNet(ownerAccountId, now), cheapestRate(ownerAccountId)]);
  const sufficient = net !== null && net > 0n && (rate === null || net >= rate * BigInt(SUFFICIENT_MINUTES));
  return { balance: net === null ? null : toDisplayCredits(net), sufficient, net };
}

// ---------------------------------------------------------------------------
// The platform card

export async function platformState(now: Date = new Date()) {
  const [startsLastMinute, liveTotal, liveSettings, setupCount] = await Promise.all([
    prisma.testSession.count({ where: { source: 'PRACTICE', startedAt: { gt: new Date(now.getTime() - 60_000) } } }),
    prisma.practiceSession.count({ where: { status: 'LIVE' } }),
    prisma.practiceSettings.findMany({
      where: { ...statusWhere('LIVE'), workspace: { deletedAt: null } },
      select: { liveCallCap: true },
    }),
    prisma.practiceSettings.count({ where: { ...statusWhere('SETUP'), workspace: { deletedAt: null } } }),
  ]);
  return {
    kill_switch_on: !env.practiceEnabled,
    starts_per_minute: env.practiceStartsPerMinute,
    starts_last_minute: startsLastMinute,
    max_concurrent: env.practiceMaxConcurrent,
    live_total: liveTotal,
    live_call_cap_total: liveSettings.reduce((sum, s) => sum + s.liveCallCap, 0),
    workspaces: { live: liveSettings.length, setup: setupCount },
  };
}

// ---------------------------------------------------------------------------
// The workspace view

const DEFAULTS = {
  liveCallCap: 20,
  dailyLimit: 50,
  callCapSecs: 600,
  maxCallCapSecs: 1800,
  defaultPassScore: 70,
};

async function agentsAtLimitToday(workspaceId: string, dailyLimit: number, now: Date): Promise<number> {
  const rows = await prisma.practiceSession.groupBy({
    by: ['practiceAgentId'],
    where: { workspaceId, isLeadTest: false, status: { not: 'FAILED' }, startedAt: { gte: startOfIstDay(now) } },
    _count: { _all: true },
  });
  return rows.filter((r) => r._count._all >= dailyLimit).length;
}

export async function staffView(workspaceId: string, now: Date = new Date()) {
  const workspace = await liveWorkspace(workspaceId);
  const settings = await prisma.practiceSettings.findUnique({ where: { workspaceId } });
  const dailyLimit = settings?.dailyLimit ?? DEFAULTS.dailyLimit;
  const [leads, signedInLeads, agents, personas, calls, live, atLimit, credits, platform] = await Promise.all([
    prisma.salesLead.count({ where: { workspaceId, removedAt: null, role: 'LEAD' } }),
    prisma.salesLead.count({ where: { workspaceId, removedAt: null, role: 'LEAD', accountId: { not: null } } }),
    prisma.practiceAgent.count({ where: { workspaceId, status: { not: 'REMOVED' } } }),
    prisma.practicePersona.count({ where: { workspaceId, published: true } }),
    prisma.practiceSession.count({ where: { workspaceId, isLeadTest: false } }),
    prisma.practiceSession.count({ where: { workspaceId, status: 'LIVE' } }),
    agentsAtLimitToday(workspaceId, dailyLimit, now),
    creditsReadiness(workspace.ownerAccountId, now),
    platformState(now),
  ]);
  return {
    status: practiceStatusOf(settings),
    enabled: practiceStatusOf(settings) !== 'OFF',
    live_call_cap: settings?.liveCallCap ?? DEFAULTS.liveCallCap,
    /** The PATCH's ceiling for `liveCallCap` (PRACTICE_MAX_LIVE_CALL_CAP), so the console validates against it. */
    max_live_call_cap: env.practiceMaxLiveCallCap,
    daily_limit: dailyLimit,
    call_cap_secs: settings?.callCapSecs ?? DEFAULTS.callCapSecs,
    max_call_cap_secs: settings?.maxCallCapSecs ?? DEFAULTS.maxCallCapSecs,
    default_pass_score: settings?.defaultPassScore ?? DEFAULTS.defaultPassScore,
    seat_limit: settings?.seatLimit ?? null,
    weekly_goal_calls: settings?.weeklyGoalCalls ?? null,
    retention_days: settings?.retentionDays ?? null,
    leads,
    agents,
    seats_used: agents,
    published_personas: personas,
    calls,
    live_calls: live,
    agents_at_limit_today: atLimit,
    readiness: {
      active_lead: leads > 0,
      lead_signed_in: signedInLeads > 0,
      published_personas: personas,
      credits: { balance: credits.balance, sufficient: credits.sufficient },
    },
    platform,
  };
}

// ---------------------------------------------------------------------------
// The settings PATCH

export function settingsPatchSchema() {
  const step60 = (min: number, max: number) =>
    z.number().int().min(min).max(max).refine((n) => n % 60 === 0, 'Must be a whole number of minutes (a multiple of 60 seconds).');
  return z
    .object({
      status: z.enum(['OFF', 'SETUP', 'LIVE']),
      /** v1 compatibility: true → LIVE, false → OFF. */
      enabled: z.boolean(),
      liveCallCap: z.number().int().min(1).max(env.practiceMaxLiveCallCap),
      dailyLimit: z.number().int().min(1).max(500),
      callCapSecs: step60(120, 3600),
      maxCallCapSecs: step60(120, 3600),
      defaultPassScore: z.number().int().min(0).max(100),
      seatLimit: z.number().int().min(1).max(10_000).nullable(),
      retentionDays: z.number().int().min(30).max(3650).nullable(),
    })
    .strict()
    .partial()
    .refine((b) => Object.keys(b).length > 0, 'Send at least one setting.')
    .refine((b) => !(b.status !== undefined && b.enabled !== undefined), 'Send status or enabled, not both.');
}

export type SettingsPatch = z.infer<ReturnType<typeof settingsPatchSchema>>;

const SETTING_KEYS = [
  'liveCallCap',
  'dailyLimit',
  'callCapSecs',
  'maxCallCapSecs',
  'defaultPassScore',
  'seatLimit',
  'retentionDays',
] as const satisfies ReadonlyArray<keyof PracticeSettings>;

function minutes(secs: number): string {
  const m = Math.round(secs / 60);
  return `${m} minute${m === 1 ? '' : 's'}`;
}

export async function patchSettings(workspaceId: string, body: SettingsPatch, now: Date = new Date()) {
  await liveWorkspace(workspaceId);
  const warnings: string[] = [];

  // One transaction with the settings row locked, the lock a lead's
  // PATCH /settings takes too (practiceLeadSettings.ts). Read without it, a
  // lead's callCapSecs or defaultPassScore change landing between this read
  // and the write was silently put back — so the write also names only the
  // keys this request sent, plus a callCapSecs the new maximum clamped.
  const { current, next, fromStatus, toStatus } = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "workspaceId" FROM "PracticeSettings" WHERE "workspaceId" = ${workspaceId} FOR UPDATE`;
    const before = await tx.practiceSettings.findUnique({ where: { workspaceId } });
    const fromStatus = practiceStatusOf(before);
    const toStatus: PracticeStatus = body.status ?? (body.enabled === undefined ? fromStatus : body.enabled ? 'LIVE' : 'OFF');

    const current = {
      liveCallCap: before?.liveCallCap ?? DEFAULTS.liveCallCap,
      dailyLimit: before?.dailyLimit ?? DEFAULTS.dailyLimit,
      callCapSecs: before?.callCapSecs ?? DEFAULTS.callCapSecs,
      maxCallCapSecs: before?.maxCallCapSecs ?? DEFAULTS.maxCallCapSecs,
      defaultPassScore: before?.defaultPassScore ?? DEFAULTS.defaultPassScore,
      seatLimit: before?.seatLimit ?? null,
      retentionDays: before?.retentionDays ?? null,
    };
    const next = { ...current };
    const update: Record<string, unknown> = {};
    for (const key of SETTING_KEYS) {
      if (body[key] !== undefined) {
        (next as Record<string, unknown>)[key] = body[key];
        update[key] = body[key];
      }
    }

    if (body.callCapSecs !== undefined && body.callCapSecs > next.maxCallCapSecs) {
      throw new ApiError(400, 'VALIDATION_ERROR', `The call length can be at most ${minutes(next.maxCallCapSecs)} (the maximum).`);
    }
    if (next.callCapSecs > next.maxCallCapSecs) {
      next.callCapSecs = next.maxCallCapSecs;
      update.callCapSecs = next.maxCallCapSecs;
      warnings.push(`The call length was lowered to ${minutes(next.maxCallCapSecs)} to fit the new maximum.`);
    }
    if (body.status !== undefined || body.enabled !== undefined) {
      update.status = toStatus;
      update.enabled = toStatus !== 'OFF';
    }

    await tx.practiceSettings.upsert({
      where: { workspaceId },
      create: { workspaceId, ...next, status: toStatus, enabled: toStatus !== 'OFF' },
      update: update as Prisma.PracticeSettingsUpdateInput,
    });
    return { current, next, fromStatus, toStatus };
  });

  const [liveCalls, seatsUsed, publishedPersonas, activeLeads] = await Promise.all([
    prisma.practiceSession.count({ where: { workspaceId, status: 'LIVE' } }),
    prisma.practiceAgent.count({ where: { workspaceId, status: { not: 'REMOVED' } } }),
    prisma.practicePersona.count({ where: { workspaceId, published: true } }),
    prisma.salesLead.count({ where: { workspaceId, removedAt: null, role: 'LEAD' } }),
  ]);
  if (body.liveCallCap !== undefined && liveCalls > next.liveCallCap) {
    warnings.push(`${liveCalls} calls are live; the new cap of ${next.liveCallCap} applies to new calls.`);
  }
  if (toStatus !== 'LIVE' && fromStatus === 'LIVE' && liveCalls > 0) {
    warnings.push(`${liveCalls} call${liveCalls === 1 ? ' is' : 's are'} live and will run to the end; no new calls can start.`);
  }
  if (next.seatLimit !== null && seatsUsed > next.seatLimit) {
    warnings.push(`${seatsUsed} agents already have a seat; the limit of ${next.seatLimit} stops new additions until some are removed.`);
  }
  if (toStatus === 'LIVE' && fromStatus !== 'LIVE') {
    if (activeLeads === 0) warnings.push('There is no sales lead yet, so nobody can add agents or build personas.');
    if (publishedPersonas === 0) warnings.push('No persona is published yet, so agents have nobody to practise with.');
  }

  if (toStatus !== fromStatus) {
    await recordPracticeAudit({ workspaceId, actor: STAFF_ACTOR, action: 'STATUS_CHANGED', details: { from: fromStatus, to: toStatus } });
  }
  const changed = SETTING_KEYS.filter((k) => current[k] !== next[k]);
  if (changed.length) {
    await recordPracticeAudit({
      workspaceId,
      actor: STAFF_ACTOR,
      action: 'SETTINGS_UPDATED',
      details: {
        before: Object.fromEntries(changed.map((k) => [k, current[k]])),
        after: Object.fromEntries(changed.map((k) => [k, next[k]])),
      },
    });
  }

  // Leaving OFF sends leads' held invitations; going LIVE sends agents' too.
  if (toStatus !== fromStatus && toStatus !== 'OFF') {
    const released = await releaseHeldInvites(workspaceId).catch(() => 0);
    if (released) warnings.push(`${released} held invitation${released === 1 ? ' is' : 's are'} being sent now.`);
  }
  if (current.callCapSecs !== next.callCapSecs || current.maxCallCapSecs !== next.maxCallCapSecs) {
    await syncPersonaCallCaps(workspaceId).catch((err: unknown) => {
      console.error('[practice] persona call cap sync failed', { workspaceId, code: err instanceof Error ? err.name : 'unknown' });
      warnings.push('Persona call lengths could not all be updated on the voice platform yet; they are retried on the next change.');
    });
  }

  return { ...(await staffView(workspaceId, now)), warnings };
}

// ---------------------------------------------------------------------------
// Billing, health, live calls, personas

async function usageSince(workspaceId: string, since: Date) {
  const agg = await prisma.testSession.aggregate({
    where: { workspaceId, source: 'PRACTICE', startedAt: { gte: since } },
    _count: { _all: true },
    _sum: { billedSecs: true },
  });
  const charged = await prisma.testSession.aggregate({
    where: { workspaceId, source: 'PRACTICE', startedAt: { gte: since }, shortfall: false, chargedAt: { not: null } },
    _sum: { costCredits: true },
  });
  return {
    calls: agg._count._all,
    minutes: Math.round((agg._sum.billedSecs ?? 0) / 60),
    credits: toDisplayCredits(charged._sum.costCredits ?? 0n),
  };
}

export async function staffBilling(workspaceId: string, now: Date = new Date()) {
  const workspace = await liveWorkspace(workspaceId);
  const [settings, d1, d7, d30, credits] = await Promise.all([
    prisma.practiceSettings.findUnique({ where: { workspaceId } }),
    usageSince(workspaceId, new Date(now.getTime() - DAY_MS)),
    usageSince(workspaceId, new Date(now.getTime() - 7 * DAY_MS)),
    usageSince(workspaceId, new Date(now.getTime() - 30 * DAY_MS)),
    creditsReadiness(workspace.ownerAccountId, now),
  ]);
  const status = practiceStatusOf(settings);
  const paused_reason = !env.practiceEnabled
    ? ('KILL_SWITCH' as const)
    : status === 'OFF'
      ? ('STAFF_OFF' as const)
      : status === 'SETUP'
        ? ('SETUP' as const)
        : credits.net === null || credits.net <= 0n
          ? ('OUT_OF_CREDITS' as const)
          : null;
  return { windows: { d1, d7, d30 }, owner_balance: credits.balance, paused_reason };
}

export async function staffHealth(workspaceId: string, now: Date = new Date()) {
  await liveWorkspace(workspaceId);
  const since24h = new Date(now.getTime() - DAY_MS);
  const since7d = new Date(now.getTime() - 7 * DAY_MS);
  const [failed, refused, dropped, unscored, median] = await Promise.all([
    prisma.practiceSession.count({ where: { workspaceId, status: 'FAILED', startedAt: { gte: since24h } } }),
    prisma.practiceAuditLog.count({ where: { workspaceId, action: 'START_REFUSED_CREDITS', createdAt: { gte: since24h } } }),
    prisma.practiceSession.count({ where: { workspaceId, status: 'ENDED', endReason: 'ERROR', startedAt: { gte: since24h } } }),
    prisma.practiceSession.count({ where: { workspaceId, scoreStatus: 'FAILED' } }),
    prisma.$queryRaw<Array<{ median: number | null }>>(Prisma.sql`
      SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM ("scoredAt" - "endedAt")))::float8 AS median
      FROM "PracticeSession"
      WHERE "workspaceId" = ${workspaceId}
        AND "scoreStatus" = 'SCORED'
        AND "scoredAt" >= ${since7d}
        AND "endedAt" IS NOT NULL
        AND "scoredAt" >= "endedAt"`),
  ]);
  const m = median[0]?.median;
  return {
    failed_starts_24h: failed,
    refused_starts_24h: refused,
    dropped_24h: dropped,
    unscored,
    median_secs_to_score_7d: m === null || m === undefined ? null : Math.round(m),
  };
}

const SCORE_WINDOW_MS = 30 * 60_000;
const RESCORE_CAP = 500;

/**
 * Every call whose scoring gave up goes back to PENDING with a fresh window;
 * the practice sweep (every 30 s) fetches its extraction and scores it. No
 * upstream call in the request, so the button answers at once whatever the
 * backlog.
 */
export async function rescoreUnscored(workspaceId: string, now: Date = new Date()) {
  await liveWorkspace(workspaceId);
  const rows = await prisma.practiceSession.findMany({
    where: { workspaceId, scoreStatus: 'FAILED', status: { not: 'LIVE' } },
    select: { id: true },
    orderBy: { startedAt: 'desc' },
    take: RESCORE_CAP,
  });
  if (!rows.length) return { queued: 0 };
  const { count } = await prisma.practiceSession.updateMany({
    where: { id: { in: rows.map((r) => r.id) }, scoreStatus: 'FAILED' },
    data: { scoreStatus: 'PENDING', scoreDeadline: new Date(now.getTime() + SCORE_WINDOW_MS) },
  });
  await recordPracticeAudit({ workspaceId, actor: STAFF_ACTOR, action: 'RESCORE_UNSCORED', details: { queued: count } });
  return { queued: count };
}

/**
 * The rules-v2 re-score from the console (§6): one workspace, or — with none
 * named — every workspace that still has calls on old rules, until the
 * request's budget of {@link BACKFILL_MAX_PER_REQUEST} sessions is spent.
 * `remaining` is platform-wide in the second form, so the console can press
 * again until it reads 0.
 */
export async function staffRescoreBackfill(input: { workspaceId?: string; upgradePersonas?: boolean }) {
  if (input.workspaceId) {
    await liveWorkspace(input.workspaceId);
    const r = await runBackfill(input.workspaceId, { upgradePersonas: input.upgradePersonas, actor: STAFF_ACTOR });
    return { rescored: r.rescored, skipped: r.skipped, remaining: r.remaining };
  }
  const pending = await prisma.practiceSession.groupBy({
    by: ['workspaceId'],
    where: { scoringRulesVersion: { lt: CURRENT_SCORING_RULES }, workspace: { deletedAt: null } },
  });
  let budget = BACKFILL_MAX_PER_REQUEST;
  let rescored = 0;
  let skipped = 0;
  for (const { workspaceId } of pending) {
    if (budget <= 0) break;
    try {
      const r = await runBackfill(workspaceId, { upgradePersonas: input.upgradePersonas, actor: STAFF_ACTOR, limit: budget });
      rescored += r.rescored;
      skipped += r.skipped;
      budget -= r.rescored + r.skipped;
    } catch (err) {
      // One workspace already running its own backfill must not stop the rest.
      if (!(err instanceof ApiError && err.code === 'PRACTICE_BACKFILL_IN_PROGRESS')) throw err;
    }
  }
  const status = await Promise.all(pending.map((p) => backfillStatus(p.workspaceId)));
  return { rescored, skipped, remaining: status.reduce((sum, s) => sum + s.pending, 0) };
}

export async function staffLiveCalls(workspaceId: string, now: Date = new Date()) {
  await liveWorkspace(workspaceId);
  const rows = await prisma.practiceSession.findMany({
    where: { workspaceId, status: 'LIVE' },
    include: { agent: { select: { email: true, name: true } } },
    orderBy: [{ startedAt: 'asc' }, { id: 'asc' }],
    take: 500,
  });
  return rows.map((r) => ({
    id: r.id,
    agent: r.agent ? { email: r.agent.email, name: r.agent.name } : null,
    is_lead_test: r.isLeadTest,
    persona_name: r.personaName,
    started_at: r.startedAt.toISOString(),
    elapsed_secs: Math.max(0, Math.round((now.getTime() - r.startedAt.getTime()) / 1000)),
    call_cap_secs: r.callCapSecs,
  }));
}

export async function staffPersonas(workspaceId: string, now: Date = new Date()) {
  await liveWorkspace(workspaceId);
  const [personas, calls] = await Promise.all([
    prisma.practicePersona.findMany({
      where: { workspaceId },
      select: { id: true, name: true, difficulty: true, passScore: true, published: true },
      orderBy: [{ published: 'desc' }, { name: 'asc' }],
    }),
    prisma.practiceSession.groupBy({
      by: ['personaId'],
      where: { workspaceId, isLeadTest: false, startedAt: { gte: new Date(now.getTime() - 30 * DAY_MS) } },
      _count: { _all: true },
    }),
  ]);
  const byPersona = new Map(calls.map((c) => [c.personaId, c._count._all]));
  return personas.map((p) => ({
    id: p.id,
    name: p.name,
    difficulty: p.difficulty,
    pass_score: p.passScore,
    published: p.published,
    calls_30d: byPersona.get(p.id) ?? 0,
  }));
}
