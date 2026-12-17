import type { Account, PracticeDifficulty, PracticeSession } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { ApiError } from '../lib/errors.js';
import {
  istDateKey,
  nextIstMidnight,
  pausedReasonOf,
  practiceStatusOf,
  startOfIstDay,
  startOfIstWeek,
  type MembershipRow,
} from './practiceAccess.js';
import { effectiveCallCapSecs, personaWhereForAgent, serializePersonaForAgent } from './practicePersonas.js';
import { repAssignments } from './practiceAssignments.js';
import { MIN_SCORED_SECS } from './practiceFinalize.js';

/**
 * What a sales agent sees in the simulator (v2 spec §4.1, §4.6–§4.8).
 *
 * **Score-free by construction** (simulator CLAUDE.md rule 1, product
 * decision §0.2): nothing here reads `score`, `passed`, `answers`, `scorecard`,
 * `extracted`, `transcript`, review state or anything derived from them, so no
 * response can carry them. A call's status is derived from its lifecycle and
 * duration only, and progress is a count of calls. `test/practice-rep-api.test.ts`
 * pins the exact key set of every response (S33).
 */

export type RepCallStatus = 'IN_PROGRESS' | 'PROCESSING' | 'COMPLETED' | 'TOO_SHORT' | 'NOT_CONNECTED';

const DIFFICULTY_ORDER: PracticeDifficulty[] = ['EASY', 'MEDIUM', 'HARD'];
const FLAG_WINDOW_MS = 24 * 60 * 60_000;
const STREAK_LOOKBACK_DAYS = 400;

/** The only columns a rep view may read. */
const REP_CALL_SELECT = {
  id: true,
  personaId: true,
  personaName: true,
  difficulty: true,
  startedAt: true,
  endedAt: true,
  durationSecs: true,
  status: true,
  scoreStatus: true,
  tooShortReason: true,
  repFlags: true,
} as const;

type RepCallRow = Pick<
  PracticeSession,
  'id' | 'personaId' | 'personaName' | 'difficulty' | 'startedAt' | 'endedAt' | 'durationSecs' | 'status' | 'scoreStatus' | 'tooShortReason' | 'repFlags'
>;

/** §4.6 mapping. Everything that is neither in flight nor too short counts, whatever its score. */
export function repCallStatus(row: Pick<RepCallRow, 'status' | 'durationSecs' | 'scoreStatus' | 'tooShortReason'>): RepCallStatus {
  if (row.status === 'LIVE') return 'IN_PROGRESS';
  if (row.status === 'FAILED' || row.tooShortReason === 'NOT_CONNECTED') return 'NOT_CONNECTED';
  if (row.scoreStatus === 'TOO_SHORT') return 'TOO_SHORT';
  if (row.durationSecs === null) return 'PROCESSING';
  return 'COMPLETED';
}

export function serializeRepCall(row: RepCallRow) {
  const status = repCallStatus(row);
  return {
    id: row.id,
    personaId: row.personaId,
    personaName: row.personaName,
    difficulty: row.difficulty,
    startedAt: row.startedAt.toISOString(),
    durationSecs: row.durationSecs,
    status,
    countsTowardProgress: status === 'COMPLETED',
  };
}

/** The after-call card (§4.7). */
export function serializeRepCallResult(row: RepCallRow, now: Date = new Date()) {
  const base = serializeRepCall(row);
  const tooShortReason =
    row.tooShortReason === 'UNDER_MIN_DURATION' || row.tooShortReason === 'AGENT_SILENT' ? row.tooShortReason : null;
  return {
    ...base,
    tooShortReason,
    minScoredSecs: MIN_SCORED_SECS,
    flagged: row.repFlags.length > 0,
    flagWindowOpen: row.status !== 'LIVE' && row.endedAt !== null && now.getTime() - row.endedAt.getTime() <= FLAG_WINDOW_MS,
  };
}

/** Calls that count toward progress, streaks and goals: ended and long enough. Score is never consulted. */
function countedWhere(practiceAgentId: string) {
  return { practiceAgentId, isLeadTest: false, status: 'ENDED' as const, scoreStatus: { not: 'TOO_SHORT' as const } };
}

/** Consecutive IST days with a counted call, ending today or yesterday. */
export function streakDays(callDays: Set<string>, now: Date = new Date()): number {
  const today = startOfIstDay(now);
  let cursor = today.getTime();
  if (!callDays.has(istDateKey(new Date(cursor)))) cursor -= 86_400_000;
  let streak = 0;
  while (callDays.has(istDateKey(new Date(cursor)))) {
    streak += 1;
    cursor -= 86_400_000;
  }
  return streak;
}

/**
 * The home for one joined membership. Personas are those visible to this
 * agent (TEAM personas only for their lead's team), published.
 */
export async function buildRepHome(account: Account, row: MembershipRow, now: Date = new Date()) {
  const { agent, workspace, settings } = row;
  const pausedReason = pausedReasonOf(settings);
  const dayStart = startOfIstDay(now);

  const [personas, today, open, perPersona, recentDays, callsThisWeek, assignments] = await Promise.all([
    prisma.practicePersona.findMany({
      where: { AND: [{ workspaceId: workspace.id, published: true }, personaWhereForAgent(agent)] },
      orderBy: [{ difficulty: 'asc' }, { name: 'asc' }],
    }),
    prisma.practiceSession.count({
      where: { practiceAgentId: agent.id, isLeadTest: false, startedAt: { gte: dayStart }, status: { not: 'FAILED' } },
    }),
    prisma.practiceSession.findFirst({
      where: { practiceAgentId: agent.id, status: 'LIVE' },
      orderBy: { startedAt: 'desc' },
      select: { id: true, personaId: true, personaName: true, startedAt: true },
    }),
    prisma.practiceSession.groupBy({
      by: ['personaId', 'difficulty'],
      where: countedWhere(agent.id),
      _count: { _all: true },
      _max: { startedAt: true },
    }),
    prisma.practiceSession.findMany({
      where: { ...countedWhere(agent.id), startedAt: { gte: new Date(dayStart.getTime() - STREAK_LOOKBACK_DAYS * 86_400_000) } },
      select: { startedAt: true },
    }),
    prisma.practiceSession.count({ where: { ...countedWhere(agent.id), startedAt: { gte: startOfIstWeek(now) } } }),
    repAssignments(agent, now),
  ]);

  const practised = new Map<string, { count: number; last: Date | null }>();
  const byDifficulty = new Map<PracticeDifficulty, number>();
  let totalCalls = 0;
  for (const g of perPersona) {
    const prev = practised.get(g.personaId);
    const count = (prev?.count ?? 0) + g._count._all;
    const last = [prev?.last, g._max.startedAt].filter((d): d is Date => d instanceof Date).sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
    practised.set(g.personaId, { count, last });
    byDifficulty.set(g.difficulty, (byDifficulty.get(g.difficulty) ?? 0) + g._count._all);
    totalCalls += g._count._all;
  }

  const personaViews = personas.map((p) => {
    const stats = practised.get(p.id);
    const practisedCount = stats?.count ?? 0;
    const lastPractisedAt = stats?.last?.toISOString() ?? null;
    return {
      ...serializePersonaForAgent(p, { practisedCount, lastPractisedAt, settings }),
      callCapSecs: effectiveCallCapSecs(p, settings),
      practisedCount,
      lastPractisedAt,
    };
  });

  return {
    agent: { id: agent.id, email: agent.email, name: agent.name },
    workspace: { id: workspace.id, name: workspace.name },
    practiceStatus: practiceStatusOf(settings),
    personas: personaViews,
    assignments,
    today: { count: today, limit: settings.dailyLimit, resetsAt: nextIstMidnight(now).toISOString() },
    callCapSecs: settings.callCapSecs,
    practicePaused: pausedReason !== null,
    pausedReason,
    openCall: open
      ? { id: open.id, personaId: open.personaId, personaName: open.personaName, startedAt: open.startedAt.toISOString() }
      : null,
    stats: {
      streakDays: streakDays(new Set(recentDays.map((d) => istDateKey(d.startedAt))), now),
      callsThisWeek,
      weeklyGoal: settings.weeklyGoalCalls,
      totalCalls,
      practisedPersonas: personas.filter((p) => practised.has(p.id)).length,
      suggestedPersonaId: suggestPersona(personas, practised, byDifficulty),
    },
  };
}

/**
 * The least-practised published persona one difficulty above the agent's
 * most-practised difficulty; else the least-practised overall. Ties go to the
 * picker's order (difficulty, then name).
 */
export function suggestPersona(
  personas: Array<{ id: string; difficulty: PracticeDifficulty }>,
  practised: Map<string, { count: number }>,
  byDifficulty: Map<PracticeDifficulty, number>,
): string | null {
  if (!personas.length) return null;
  const leastOf = (list: typeof personas) =>
    list.reduce<(typeof personas)[number] | null>((best, p) => {
      if (!best) return p;
      return (practised.get(p.id)?.count ?? 0) < (practised.get(best.id)?.count ?? 0) ? p : best;
    }, null);

  let top: PracticeDifficulty | null = null;
  for (const d of DIFFICULTY_ORDER) {
    const n = byDifficulty.get(d) ?? 0;
    if (n > 0 && (top === null || n >= (byDifficulty.get(top) ?? 0))) top = d;
  }
  if (top !== null) {
    const next = DIFFICULTY_ORDER[DIFFICULTY_ORDER.indexOf(top) + 1];
    const above = next ? personas.filter((p) => p.difficulty === next) : [];
    const pick = leastOf(above);
    if (pick) return pick.id;
  }
  return leastOf(personas)?.id ?? null;
}

// ---------------------------------------------------------------------------
// History, the after-call card, the flag

function encodeCursor(row: { startedAt: Date; id: string }): string {
  return Buffer.from(`${row.startedAt.toISOString()}|${row.id}`).toString('base64url');
}

function decodeCursor(raw: string): { startedAt: Date; id: string } {
  const text = Buffer.from(raw, 'base64url').toString('utf8');
  const [at, id] = text.split('|');
  const startedAt = at ? new Date(at) : new Date(NaN);
  if (!id || Number.isNaN(startedAt.getTime())) throw new ApiError(400, 'VALIDATION_ERROR', 'That page link is not valid any more.');
  return { startedAt, id };
}

/** "My calls" (§4.6, B10): newest first, keyset on (startedAt, id). */
export async function repCallHistory(practiceAgentId: string, opts: { cursor?: string; limit: number }) {
  const after = opts.cursor ? decodeCursor(opts.cursor) : null;
  const rows = await prisma.practiceSession.findMany({
    where: {
      practiceAgentId,
      isLeadTest: false,
      ...(after
        ? { OR: [{ startedAt: { lt: after.startedAt } }, { startedAt: after.startedAt, id: { lt: after.id } }] }
        : {}),
    },
    select: REP_CALL_SELECT,
    orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
    take: opts.limit + 1,
  });
  const page = rows.slice(0, opts.limit);
  return {
    items: page.map(serializeRepCall),
    nextCursor: rows.length > opts.limit && page.length ? encodeCursor(page[page.length - 1]!) : null,
  };
}

/** One of the caller's own calls, or a 404 (another agent's, a lead's test call, nonexistent). */
async function ownCall(account: Account, id: string): Promise<RepCallRow> {
  const row = await prisma.practiceSession.findFirst({
    where: { id, isLeadTest: false, agent: { accountId: account.id, joinedAt: { not: null } } },
    select: REP_CALL_SELECT,
  });
  if (!row) throw new ApiError(404, 'NOT_FOUND', 'Practice call not found.');
  return row;
}

export async function repCallResult(account: Account, id: string, now: Date = new Date()) {
  return serializeRepCallResult(await ownCall(account, id), now);
}

export const REP_FLAG_REASONS = ['AUDIO', 'BROKE_CHARACTER', 'CUT_OFF', 'OTHER'] as const;
export type RepFlagReason = (typeof REP_FLAG_REASONS)[number];

/**
 * "Something went wrong" (§4.8, PRD B15). Own ended call, within 24 h of its
 * end. Overwrites an earlier flag, and puts the call back in the lead's review
 * queue (`REP_FLAG`).
 */
export async function flagRepCall(account: Account, id: string, input: { reasons: RepFlagReason[]; note?: string | null }, now: Date = new Date()): Promise<void> {
  const row = await ownCall(account, id);
  if (row.status === 'LIVE' || !row.endedAt) {
    throw new ApiError(409, 'PRACTICE_FLAG_WINDOW_CLOSED', 'You can report a problem once the call has ended.');
  }
  if (now.getTime() - row.endedAt.getTime() > FLAG_WINDOW_MS) {
    throw new ApiError(409, 'PRACTICE_FLAG_WINDOW_CLOSED', 'Problems can be reported up to a day after the call.');
  }
  const current = await prisma.practiceSession.findUniqueOrThrow({
    where: { id },
    select: { reviewReasons: true, repFlags: true, repFlaggedAt: true, reviewedAt: true },
  });
  const note = input.note?.trim() ? input.note.trim().slice(0, 300) : null;
  const reasons = [...new Set(input.reasons)];

  // A flag the lead has already reviewed is not re-opened by sending it again:
  // that let a rep put the call back in the queue on every click and erase who
  // reviewed it. After a review, reasons are merged and only a reason not
  // flagged before re-opens the review — at most once per reason kind.
  const reviewedSinceFlag =
    current.repFlaggedAt !== null && current.reviewedAt !== null && current.reviewedAt >= current.repFlaggedAt;
  if (reviewedSinceFlag) {
    const merged = [...new Set([...current.repFlags, ...reasons])];
    const isNew = merged.length > current.repFlags.length;
    await prisma.practiceSession.update({
      where: { id },
      data: isNew
        ? {
            repFlags: merged,
            repFlagNote: note,
            repFlaggedAt: now,
            needsReview: true,
            reviewReasons: [...new Set([...current.reviewReasons, 'REP_FLAG'])],
            reviewedAt: null,
            reviewedByAccountId: null,
            reviewedByEmail: null,
          }
        : { repFlagNote: note ?? undefined },
    });
    return;
  }

  // First flag (new information: back into the queue), or one still waiting
  // for the lead (already in it): overwrite (§4.8).
  await prisma.practiceSession.update({
    where: { id },
    data: {
      repFlags: reasons,
      repFlagNote: note,
      repFlaggedAt: now,
      needsReview: true,
      reviewReasons: [...new Set([...current.reviewReasons, 'REP_FLAG'])],
      reviewedAt: null,
      reviewedByAccountId: null,
      reviewedByEmail: null,
    },
  });
}
