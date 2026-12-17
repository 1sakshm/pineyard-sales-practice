import { prisma } from '../lib/prisma.js';
import { env } from '../lib/env.js';
import { toDisplayCredits } from '../lib/credits.js';
import { resolveTierPricing, tiersForAccount } from '../lib/tierPricing.js';
import type { PracticeRequestContext } from '../middleware/practiceGate.js';
import { serializeLead } from './practiceTeam.js';

/**
 * `GET /practice/context` (v2 spec §5.1): who the caller is here, the
 * workspace's practice status and settings, seats, credits, the setup
 * checklist and the review-queue count. One request the dashboard shell makes
 * on every page, so every figure is a count or a narrow read.
 */

/** "Low" credits: under this many minutes of practice at the cheapest entitled rate. */
const LOW_CREDIT_MINUTES = 30n;

async function cheapestRatePerMin(ownerAccountId: string): Promise<bigint | null> {
  const tiers = await tiersForAccount(ownerAccountId);
  let cheapest: bigint | null = null;
  for (const tier of tiers) {
    try {
      const { rateCreditsPerMin } = await resolveTierPricing(ownerAccountId, tier.id);
      if (cheapest === null || rateCreditsPerMin < cheapest) cheapest = rateCreditsPerMin;
    } catch {
      // An unpriced tier says nothing about what a minute costs.
    }
  }
  return cheapest;
}

export async function practiceContext(ctx: PracticeRequestContext) {
  const { workspaceId, scope, settings, account } = ctx;
  const leadId = scope.kind === 'lead' ? scope.leadId : null;
  const agentScope = { workspaceId, ...(leadId ? { leadId } : {}) };
  const since24h = new Date(Date.now() - 86_400_000);

  const workspace = await prisma.workspace.findUniqueOrThrow({
    where: { id: workspaceId },
    select: { id: true, name: true, slug: true, ownerAccountId: true },
  });

  const [
    seatsUsed,
    owner,
    held,
    refusedStarts24h,
    personaCount,
    published,
    agents,
    agentsSignedIn,
    firstCall,
    reviewQueue,
    leads,
    rate,
  ] = await Promise.all([
    prisma.practiceAgent.count({ where: { workspaceId, status: { not: 'REMOVED' } } }),
    prisma.account.findUnique({ where: { id: workspace.ownerAccountId }, select: { credits: true } }),
    prisma.testSession.aggregate({
      where: { accountId: workspace.ownerAccountId, chargedAt: null, status: { in: ['ACTIVE', 'ENDING'] }, reservedCredits: { not: null } },
      _sum: { reservedCredits: true },
    }),
    prisma.practiceAuditLog.count({ where: { workspaceId, action: 'START_REFUSED_CREDITS', createdAt: { gte: since24h } } }),
    prisma.practicePersona.count({ where: { workspaceId } }),
    prisma.practicePersona.groupBy({ by: ['difficulty'], where: { workspaceId, published: true }, _count: { _all: true } }),
    prisma.practiceAgent.count({ where: { ...agentScope, status: { not: 'REMOVED' } } }),
    prisma.practiceAgent.count({ where: { ...agentScope, status: { not: 'REMOVED' }, joinedAt: { not: null } } }),
    prisma.practiceSession.findFirst({
      where: { workspaceId, isLeadTest: false, ...(leadId ? { leadId } : {}) },
      orderBy: { startedAt: 'asc' },
      select: { startedAt: true },
    }),
    prisma.practiceSession.count({
      where: { workspaceId, isLeadTest: false, needsReview: true, reviewedAt: null, ...(leadId ? { leadId } : {}) },
    }),
    scope.kind === 'super_admin' || scope.kind === 'viewer'
      ? prisma.salesLead.findMany({
          // Teams only: a viewer row owns no agents and is no filter choice.
          where: { workspaceId, role: 'LEAD' },
          include: { _count: { select: { agents: { where: { status: { not: 'REMOVED' } } } } } },
          orderBy: [{ removedAt: { sort: 'asc', nulls: 'first' } }, { email: 'asc' }],
        })
      : Promise.resolve([]),
    cheapestRatePerMin(workspace.ownerAccountId).catch(() => null),
  ]);

  const net = owner ? owner.credits - (held._sum.reservedCredits ?? 0n) : null;
  const balance = net === null ? null : net > 0n ? net : 0n;
  const byDifficulty = { EASY: 0, MEDIUM: 0, HARD: 0 };
  for (const row of published) byDifficulty[row.difficulty] = row._count._all;

  return {
    workspace: { id: workspace.id, name: workspace.name, slug: workspace.slug },
    as: scope.kind === 'lead' ? ('LEAD' as const) : scope.kind === 'viewer' ? ('VIEWER' as const) : ('SUPER_ADMIN' as const),
    leadId,
    status: ctx.status,
    settings: {
      liveCallCap: settings.liveCallCap,
      dailyLimit: settings.dailyLimit,
      callCapSecs: settings.callCapSecs,
      maxCallCapSecs: settings.maxCallCapSecs,
      defaultPassScore: settings.defaultPassScore,
      seatLimit: settings.seatLimit,
      weeklyGoalCalls: settings.weeklyGoalCalls,
      retentionDays: settings.retentionDays,
    },
    seats: { used: seatsUsed, limit: settings.seatLimit },
    credits: {
      balance: balance === null ? null : toDisplayCredits(balance),
      low: balance !== null && rate !== null && balance < rate * LOW_CREDIT_MINUTES,
      refusedStarts24h,
    },
    platform: { practicePaused: !env.practiceEnabled },
    me:
      scope.kind === 'lead' || scope.kind === 'viewer'
        ? { email: scope.lead.email, name: scope.lead.name, digestOptOut: scope.lead.digestOptOut }
        : { email: account.email, name: account.name ?? null, digestOptOut: false },
    setup: {
      personas: personaCount,
      publishedByDifficulty: byDifficulty,
      agents,
      agentsSignedIn,
      firstCallAt: firstCall?.startedAt.toISOString() ?? null,
    },
    reviewQueue,
    practiceAppUrl: env.practiceAppUrl || null,
    leads: leads.map(serializeLead),
  };
}
