import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { ApiError } from '../lib/errors.js';
import { logger } from '../lib/logger.js';
import { CURRENT_SCORING_RULES } from '../lib/practiceScoring.js';
import { rescoreSession } from './practiceFinalize.js';
import { backfillPendingWhere } from './practiceReports.js';
import * as personas from './practicePersonas.js';
import { recordPracticeAudit, type PracticeActor } from './practiceAudit.js';

/**
 * The re-score backfill (v2 §3.6, audit #1): calls scored under rules 1 —
 * where a point the agent never addressed was "not applicable" — re-scored
 * under the current rules from what is stored (extraction + scorecard
 * snapshot). No upstream call per session; lead overrides survive.
 *
 * Optionally upgrades personas still on v1 extraction wording
 * (`upgradePersonaExtraction`, be-personas): a new extraction set with the
 * v2 wording and evidence keys, so future calls are judged the v2 way.
 *
 * One backfill per workspace at a time (in-process, like the rate limiters:
 * one API instance today) → 409 PRACTICE_BACKFILL_IN_PROGRESS.
 */

export const BACKFILL_MAX_PER_REQUEST = 2000;
const BATCH = 200;

const running = new Set<string>();

export interface BackfillStatus {
  pending: number;
  currentRulesVersion: number;
  personasToUpgrade: number;
}

export interface BackfillResult {
  rescored: number;
  skipped: number;
  remaining: number;
}

/** Calls on old rules whose content was pruned: counted as skipped, never re-scorable. */
function prunedWhere(workspaceId: string): Prisma.PracticeSessionWhereInput {
  return {
    workspaceId,
    scoringRulesVersion: { lt: CURRENT_SCORING_RULES },
    scoreStatus: 'SCORED',
    OR: [{ contentPrunedAt: { not: null } }, { extracted: { equals: Prisma.AnyNull } }],
  };
}

export async function backfillStatus(workspaceId: string): Promise<BackfillStatus> {
  const [pending, personasToUpgrade] = await Promise.all([
    prisma.practiceSession.count({ where: backfillPendingWhere(workspaceId) }),
    prisma.practicePersona.count({ where: { workspaceId, extractionRulesVersion: { lt: 2 } } }),
  ]);
  return { pending, currentRulesVersion: CURRENT_SCORING_RULES, personasToUpgrade };
}

type Upgrader = (persona: Awaited<ReturnType<typeof prisma.practicePersona.findFirstOrThrow>>) => Promise<unknown>;

async function upgradePersonas(workspaceId: string): Promise<number> {
  const upgrade = (personas as unknown as { upgradePersonaExtraction?: Upgrader }).upgradePersonaExtraction;
  if (typeof upgrade !== 'function') return 0;
  const rows = await prisma.practicePersona.findMany({ where: { workspaceId, extractionRulesVersion: { lt: 2 } } });
  let upgraded = 0;
  for (const persona of rows) {
    try {
      await upgrade(persona);
      upgraded += 1;
    } catch (err) {
      logger.warn(
        { workspaceId, personaId: persona.id, code: err instanceof ApiError ? err.code : 'UPGRADE_FAILED' },
        '[practice] persona extraction upgrade failed',
      );
    }
  }
  return upgraded;
}

export async function runBackfill(
  workspaceId: string,
  opts: { upgradePersonas?: boolean; actor?: PracticeActor; limit?: number } = {},
): Promise<BackfillResult & { personasUpgraded: number }> {
  if (running.has(workspaceId)) {
    throw new ApiError(409, 'PRACTICE_BACKFILL_IN_PROGRESS', 'A re-score is already running for this workspace. Try again in a minute.');
  }
  running.add(workspaceId);
  try {
    const limit = Math.min(opts.limit ?? BACKFILL_MAX_PER_REQUEST, BACKFILL_MAX_PER_REQUEST);
    const personasUpgraded = opts.upgradePersonas ? await upgradePersonas(workspaceId) : 0;
    let rescored = 0;
    let skipped = await prisma.practiceSession.count({ where: prunedWhere(workspaceId) });
    let seen = 0;
    let cursor: string | undefined;
    while (seen < limit) {
      const batch = await prisma.practiceSession.findMany({
        where: { ...backfillPendingWhere(workspaceId), ...(cursor ? { id: { gt: cursor } } : {}) },
        orderBy: { id: 'asc' },
        take: Math.min(BATCH, limit - seen),
      });
      if (batch.length === 0) break;
      for (const session of batch) {
        seen += 1;
        cursor = session.id;
        try {
          if (await rescoreSession(session, { rules: CURRENT_SCORING_RULES })) rescored += 1;
          else skipped += 1;
        } catch (err) {
          skipped += 1;
          logger.warn({ sessionId: session.id, code: err instanceof ApiError ? err.code : 'RESCORE_FAILED' }, '[practice] re-score failed');
        }
      }
    }
    const remaining = await prisma.practiceSession.count({ where: backfillPendingWhere(workspaceId) });
    if (opts.actor && (rescored > 0 || personasUpgraded > 0)) {
      await recordPracticeAudit({
        workspaceId,
        actor: opts.actor,
        action: 'RESCORE_BACKFILL',
        details: { rescored, skipped, remaining, personasUpgraded, rules: CURRENT_SCORING_RULES },
      });
    }
    return { rescored, skipped, remaining, personasUpgraded };
  } finally {
    running.delete(workspaceId);
  }
}

/**
 * Re-queue FAILED calls for scoring (POST /calls/rescore): each goes back to
 * PENDING with a fresh 30-minute window, and the sweep fetches its extraction
 * again. Nothing upstream in the request.
 */
export async function requeueFailed(where: Prisma.PracticeSessionWhereInput, callIds: string[] | undefined, cap = 200) {
  const candidates = await prisma.practiceSession.findMany({
    where: { ...where, ...(callIds ? { id: { in: callIds } } : {}), scoreStatus: 'FAILED' },
    select: { id: true },
    orderBy: { startedAt: 'desc' },
    take: cap,
  });
  const ids = candidates.map((c) => c.id);
  const { count } = ids.length
    ? await prisma.practiceSession.updateMany({
        where: { id: { in: ids }, scoreStatus: 'FAILED' },
        data: { scoreStatus: 'PENDING', scoreDeadline: new Date(Date.now() + 30 * 60_000) },
      })
    : { count: 0 };
  const skipped = callIds ? callIds.length - count : 0;
  return { queued: count, skipped: Math.max(0, skipped) };
}
