import { z } from 'zod';
import type { Prisma, PracticeAssignment } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { ApiError } from '../lib/errors.js';
import type { ManagerScope } from './practiceAccess.js';
import { personaWhereForAgent, personaWhereForScope } from './practicePersonas.js';

/**
 * Assignments (v2 spec §5.7): a lead asks agents to practise a persona, by a
 * date, to a target. The core manager loop.
 *
 * **Two audiences, two shapes.** A lead sees every target and a completion
 * that may depend on a score. An agent sees the persona, the due date, the
 * note and a CALL count — nothing about passes, scores, or a "done" flag that
 * a pass decided (`repAssignments`). Reps stay blind.
 *
 * Progress lives on `PracticeAssignmentAgent` and is recomputed from the
 * sessions themselves, never incremented: a call that is re-scored, overridden
 * or finalised twice must not count twice, and a recount is the only write
 * that cannot drift.
 */

export const MAX_ASSIGNMENT_AGENTS = 500;
const LIST_CAP = 500;
/** How long a score-only assignment stays on an agent's home after it is due (it has no call count to finish). */
const REP_GRACE_MS = 7 * 86_400_000;
/** …and one with no due date at all, after it was made. */
const REP_UNDATED_MS = 30 * 86_400_000;

const targetsSchema = {
  targetCalls: z.number().int().min(1).max(50).nullable().optional(),
  targetPasses: z.number().int().min(1).max(50).nullable().optional(),
  targetScore: z.number().int().min(0).max(100).nullable().optional(),
};

export const createAssignmentSchema = z.object({
  personaId: z.string().min(1),
  agentIds: z.array(z.string().min(1)).min(1).max(MAX_ASSIGNMENT_AGENTS),
  dueAt: z.string().datetime({ offset: true }).nullable().optional(),
  ...targetsSchema,
  criterionKey: z.string().trim().min(1).max(100).nullable().optional(),
  note: z.string().trim().max(500).nullable().optional(),
});

export const updateAssignmentSchema = z
  .object({
    dueAt: z.string().datetime({ offset: true }).nullable(),
    note: z.string().trim().max(500).nullable(),
    ...targetsSchema,
  })
  .partial()
  .refine((b) => Object.keys(b).length > 0, 'Send at least one field.');

export type AssignmentStatusFilter = 'open' | 'overdue' | 'completed' | 'cancelled' | 'all';

const WITH_ROWS = {
  persona: { select: { name: true, difficulty: true, criteria: true } },
  agents: { select: { practiceAgentId: true, completedAt: true } },
} satisfies Prisma.PracticeAssignmentInclude;

type AssignmentWithRows = Prisma.PracticeAssignmentGetPayload<{ include: typeof WITH_ROWS }>;

function criterionQuestion(criteria: unknown, key: string | null): string | null {
  if (!key || !Array.isArray(criteria)) return null;
  const hit = criteria.find((c) => c && typeof c === 'object' && (c as { key?: unknown }).key === key) as
    | { question?: unknown }
    | undefined;
  return typeof hit?.question === 'string' ? hit.question : null;
}

function isOverdue(a: Pick<PracticeAssignment, 'dueAt' | 'cancelledAt'>, completed: number, agents: number, now: Date) {
  return a.cancelledAt === null && a.dueAt !== null && a.dueAt < now && completed < agents;
}

export function serializeAssignment(a: AssignmentWithRows, now: Date = new Date()) {
  const agents = a.agents.length;
  const completed = a.agents.filter((r) => r.completedAt !== null).length;
  return {
    id: a.id,
    personaId: a.personaId,
    personaName: a.persona.name,
    difficulty: a.persona.difficulty,
    leadId: a.leadId,
    createdByEmail: a.createdByEmail,
    dueAt: a.dueAt?.toISOString() ?? null,
    targetCalls: a.targetCalls,
    targetPasses: a.targetPasses,
    targetScore: a.targetScore,
    criterionKey: a.criterionKey,
    criterionQuestion: criterionQuestion(a.persona.criteria, a.criterionKey),
    note: a.note,
    cancelledAt: a.cancelledAt?.toISOString() ?? null,
    createdAt: a.createdAt.toISOString(),
    overdue: isOverdue(a, completed, agents, now),
    agents,
    completed,
  };
}

export type AssignmentView = ReturnType<typeof serializeAssignment>;

/** A lead's own team's assignments; a super admin's, every team's. */
function scopeWhere(workspaceId: string, scope: ManagerScope): Prisma.PracticeAssignmentWhereInput {
  return { workspaceId, ...(scope.kind === 'lead' ? { leadId: scope.leadId } : {}) };
}

function statusMatches(view: AssignmentView, status: AssignmentStatusFilter): boolean {
  const cancelled = view.cancelledAt !== null;
  const done = view.agents > 0 && view.completed >= view.agents;
  switch (status) {
    case 'all':
      return true;
    case 'cancelled':
      return cancelled;
    case 'completed':
      return !cancelled && done;
    case 'overdue':
      return view.overdue;
    case 'open':
    default:
      return !cancelled && !done;
  }
}

export async function listAssignments(
  workspaceId: string,
  scope: ManagerScope,
  q: { status: AssignmentStatusFilter; agentId?: string; personaId?: string },
  now: Date = new Date(),
): Promise<AssignmentView[]> {
  const rows = await prisma.practiceAssignment.findMany({
    where: {
      ...scopeWhere(workspaceId, scope),
      ...(q.personaId ? { personaId: q.personaId } : {}),
      ...(q.agentId ? { agents: { some: { practiceAgentId: q.agentId } } } : {}),
      ...(q.status === 'cancelled' ? { cancelledAt: { not: null } } : q.status === 'all' ? {} : { cancelledAt: null }),
    },
    include: WITH_ROWS,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: LIST_CAP,
  });
  const views = rows.map((r) => serializeAssignment(r, now)).filter((v) => statusMatches(v, q.status));
  // Open work first by due date (undated last); everything else newest first.
  if (q.status === 'open' || q.status === 'overdue') {
    views.sort((a, b) => {
      if (a.dueAt === b.dueAt) return b.createdAt.localeCompare(a.createdAt);
      if (a.dueAt === null) return 1;
      if (b.dueAt === null) return -1;
      return a.dueAt.localeCompare(b.dueAt);
    });
  }
  return views;
}

/** `{ open, overdue }` for the Overview tile. */
export async function assignmentCounts(workspaceId: string, scope: ManagerScope, now: Date = new Date()) {
  const open = await listAssignments(workspaceId, scope, { status: 'open' }, now);
  return { open: open.length, overdue: open.filter((a) => a.overdue).length };
}

export async function assignmentInScope(workspaceId: string, scope: ManagerScope, id: string) {
  const row = await prisma.practiceAssignment.findFirst({ where: { id, ...scopeWhere(workspaceId, scope) }, include: WITH_ROWS });
  if (!row) throw new ApiError(404, 'NOT_FOUND', 'Assignment not found.');
  return row;
}

export async function assignmentDetail(workspaceId: string, scope: ManagerScope, id: string, now: Date = new Date()) {
  const row = await assignmentInScope(workspaceId, scope, id);
  const progress = await prisma.practiceAssignmentAgent.findMany({
    where: { assignmentId: row.id },
    include: { agent: { select: { id: true, email: true, name: true } } },
    orderBy: [{ completedAt: { sort: 'asc', nulls: 'last' } }, { practiceAgentId: 'asc' }],
  });
  return {
    ...serializeAssignment(row, now),
    progress: progress.map((p) => ({
      agentId: p.practiceAgentId,
      agent: p.agent,
      callsDone: p.callsDone,
      passesDone: p.passesDone,
      bestScore: p.bestScore,
      completedAt: p.completedAt?.toISOString() ?? null,
    })),
  };
}

function normaliseTargets<T extends { targetCalls?: number | null; targetPasses?: number | null; targetScore?: number | null }>(t: T) {
  return {
    targetCalls: t.targetCalls ?? null,
    targetPasses: t.targetPasses ?? null,
    targetScore: t.targetScore ?? null,
  };
}

function hasTarget(t: { targetCalls: number | null; targetPasses: number | null; targetScore: number | null }) {
  return t.targetCalls !== null || t.targetPasses !== null || t.targetScore !== null;
}

export async function createAssignment(input: {
  workspaceId: string;
  scope: ManagerScope;
  account: { id: string; email: string };
  body: z.infer<typeof createAssignmentSchema>;
  now?: Date;
}): Promise<AssignmentView> {
  const { workspaceId, scope, body } = input;
  const now = input.now ?? new Date();

  const persona = await prisma.practicePersona.findFirst({
    where: { AND: [{ id: body.personaId }, personaWhereForScope(workspaceId, scope)] },
    select: { id: true, criteria: true, audience: true, teamLeadId: true },
  });
  if (!persona) throw new ApiError(404, 'NOT_FOUND', 'Persona not found.');

  if (body.criterionKey && criterionQuestion(persona.criteria, body.criterionKey) === null) {
    throw new ApiError(400, 'VALIDATION_ERROR', "That scorecard point isn't on this persona's scorecard.");
  }

  const dueAt = body.dueAt ? new Date(body.dueAt) : null;
  if (dueAt && dueAt <= now) throw new ApiError(400, 'VALIDATION_ERROR', 'The due date must be in the future.');

  let targets = normaliseTargets(body);
  if (!hasTarget(targets)) targets = { ...targets, targetCalls: 1 };

  const agentIds = [...new Set(body.agentIds)];
  const agents = await prisma.practiceAgent.findMany({
    where: {
      id: { in: agentIds },
      workspaceId,
      status: { not: 'REMOVED' },
      erasedAt: null,
      ...(scope.kind === 'lead' ? { leadId: scope.leadId } : {}),
    },
    select: { id: true, leadId: true },
  });
  // One answer for "not yours", "removed" and "no such id", as everywhere in scope checks.
  if (agents.length !== agentIds.length) throw new ApiError(404, 'NOT_FOUND', 'Sales agent not found.');

  let leadId: string | null = scope.leadId;
  if (scope.kind === 'super_admin') {
    const leads = new Set(agents.map((a) => a.leadId));
    if (leads.size > 1) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'Assign agents from one team at a time.');
    }
    leadId = agents[0]?.leadId ?? null;
  }
  // A TEAM persona is only startable by its own team's agents: assigned to
  // anyone else it sat on their home for ever, unstartable and "overdue".
  if (persona.audience === 'TEAM' && (leadId === null || persona.teamLeadId !== leadId)) {
    throw new ApiError(400, 'VALIDATION_ERROR', "This persona is for another team. Pick one these agents can practise with.");
  }

  const created = await prisma.$transaction(async (tx) => {
    const row = await tx.practiceAssignment.create({
      data: {
        workspaceId,
        personaId: persona.id,
        leadId,
        createdByAccountId: input.account.id,
        createdByEmail: input.account.email,
        dueAt,
        ...targets,
        criterionKey: body.criterionKey ?? null,
        note: body.note || null,
      },
    });
    await tx.practiceAssignmentAgent.createMany({
      data: agentIds.map((practiceAgentId) => ({ assignmentId: row.id, practiceAgentId })),
    });
    return row;
  });

  return serializeAssignment(await prisma.practiceAssignment.findUniqueOrThrow({ where: { id: created.id }, include: WITH_ROWS }), now);
}

export async function updateAssignment(
  workspaceId: string,
  scope: ManagerScope,
  id: string,
  body: z.infer<typeof updateAssignmentSchema>,
  now: Date = new Date(),
): Promise<{ before: AssignmentView; after: AssignmentView }> {
  const row = await assignmentInScope(workspaceId, scope, id);
  if (row.cancelledAt) throw new ApiError(409, 'PRACTICE_ASSIGNMENT_CANCELLED', 'This assignment was cancelled.');

  const merged = {
    targetCalls: body.targetCalls !== undefined ? body.targetCalls : row.targetCalls,
    targetPasses: body.targetPasses !== undefined ? body.targetPasses : row.targetPasses,
    targetScore: body.targetScore !== undefined ? body.targetScore : row.targetScore,
  };
  if (!hasTarget(merged)) throw new ApiError(400, 'VALIDATION_ERROR', 'Keep at least one target.');

  let dueAt: Date | null | undefined;
  if (body.dueAt !== undefined) {
    dueAt = body.dueAt === null ? null : new Date(body.dueAt);
    if (dueAt && dueAt <= now) throw new ApiError(400, 'VALIDATION_ERROR', 'The due date must be in the future.');
  }

  await prisma.practiceAssignment.update({
    where: { id: row.id },
    data: {
      ...merged,
      ...(dueAt !== undefined ? { dueAt, remindedAt: null } : {}),
      ...(body.note !== undefined ? { note: body.note || null } : {}),
    },
  });
  // Targets moved, so who has finished may have too.
  await recountAssignment(row.id);
  const fresh = await prisma.practiceAssignment.findUniqueOrThrow({ where: { id: row.id }, include: WITH_ROWS });
  return { before: serializeAssignment(row, now), after: serializeAssignment(fresh, now) };
}

/** Cancelling is idempotent and keeps the row: its calls still point at it. */
export async function cancelAssignment(workspaceId: string, scope: ManagerScope, id: string, now: Date = new Date()) {
  const row = await assignmentInScope(workspaceId, scope, id);
  if (row.cancelledAt) return { changed: false, row };
  await prisma.practiceAssignment.update({ where: { id: row.id }, data: { cancelledAt: now } });
  return { changed: true, row };
}

// ---------------------------------------------------------------------------
// Progress

/** A call that counts toward an assignment: finished, long enough, an agent's, on the persona, after it was set. */
function countedWhere(a: Pick<PracticeAssignment, 'personaId' | 'createdAt'>, practiceAgentId: string): Prisma.PracticeSessionWhereInput {
  return {
    practiceAgentId,
    personaId: a.personaId,
    isLeadTest: false,
    status: 'ENDED',
    scoreStatus: { not: 'TOO_SHORT' },
    startedAt: { gte: a.createdAt },
  };
}

async function recountOne(
  a: Pick<PracticeAssignment, 'id' | 'personaId' | 'createdAt' | 'targetCalls' | 'targetPasses' | 'targetScore'>,
  practiceAgentId: string,
  now: Date,
): Promise<void> {
  const where = countedWhere(a, practiceAgentId);
  const [callsDone, passesDone, best] = await Promise.all([
    prisma.practiceSession.count({ where }),
    prisma.practiceSession.count({ where: { ...where, scoreStatus: 'SCORED', passed: true } }),
    prisma.practiceSession.aggregate({ where: { ...where, scoreStatus: 'SCORED' }, _max: { score: true } }),
  ]);
  const bestScore = best._max.score ?? null;
  const met =
    (a.targetCalls === null || callsDone >= a.targetCalls) &&
    (a.targetPasses === null || passesDone >= a.targetPasses) &&
    (a.targetScore === null || (bestScore !== null && bestScore >= a.targetScore));

  const current = await prisma.practiceAssignmentAgent.findUnique({
    where: { assignmentId_practiceAgentId: { assignmentId: a.id, practiceAgentId } },
    select: { completedAt: true },
  });
  if (!current) return;
  await prisma.practiceAssignmentAgent.update({
    where: { assignmentId_practiceAgentId: { assignmentId: a.id, practiceAgentId } },
    data: {
      callsDone,
      passesDone,
      bestScore,
      // Kept when already set and still met (it records WHEN); cleared when an
      // override or a target change takes it back.
      completedAt: met ? (current.completedAt ?? now) : null,
    },
  });
}

export async function recountAssignment(assignmentId: string, now: Date = new Date()): Promise<void> {
  const a = await prisma.practiceAssignment.findUnique({ where: { id: assignmentId }, include: { agents: { select: { practiceAgentId: true } } } });
  if (!a) return;
  for (const row of a.agents) await recountOne(a, row.practiceAgentId, now);
}

/**
 * Called by finalize and by every override (be-reports, be-features). Re-counts
 * every non-cancelled assignment this call could count toward. Never throws:
 * a progress write must not fail a score.
 */
export async function recordAssignmentProgress(sessionId: string): Promise<void> {
  try {
    const session = await prisma.practiceSession.findUnique({
      where: { id: sessionId },
      select: { practiceAgentId: true, personaId: true, startedAt: true, isLeadTest: true },
    });
    if (!session?.practiceAgentId || session.isLeadTest) return;
    const rows = await prisma.practiceAssignmentAgent.findMany({
      where: {
        practiceAgentId: session.practiceAgentId,
        assignment: { personaId: session.personaId, cancelledAt: null, createdAt: { lte: session.startedAt } },
      },
      include: { assignment: true },
    });
    const now = new Date();
    for (const row of rows) await recountOne(row.assignment, session.practiceAgentId, now);
  } catch (err) {
    console.error('[practice] assignment progress failed', { sessionId, code: err instanceof Error ? err.name : 'unknown' });
  }
}

/**
 * The assignment a new call should be tagged with (be-security, at start): the
 * oldest open one for this agent and persona that the agent has not finished.
 */
export async function activeAssignmentFor(practiceAgentId: string, personaId: string): Promise<{ id: string } | null> {
  const row = await prisma.practiceAssignmentAgent.findFirst({
    where: { practiceAgentId, completedAt: null, assignment: { personaId, cancelledAt: null } },
    orderBy: { assignment: { createdAt: 'asc' } },
    select: { assignmentId: true },
  });
  return row ? { id: row.assignmentId } : null;
}

// ---------------------------------------------------------------------------
// The rep's view (score-free by construction)

export interface RepAssignment {
  id: string;
  personaId: string;
  personaName: string;
  dueAt: string | null;
  note: string | null;
  /** Null when the lead set only score targets — the rep never learns those. */
  targetCalls: number | null;
  callsDone: number;
  overdue: boolean;
}

/**
 * What an agent's home shows (§4.1). Built from call counts and dates alone:
 * `completedAt`, `passesDone`, `bestScore`, `targetPasses` and `targetScore`
 * are never read, so nothing on it can move because of a score. An assignment
 * leaves the list when its call target is met, or — with no call target —
 * a week after it was due (a month after it was made, undated).
 */
export async function repAssignments(
  agent: { id: string; workspaceId: string; leadId: string | null },
  now: Date = new Date(),
): Promise<RepAssignment[]> {
  const rows = await prisma.practiceAssignmentAgent.findMany({
    where: {
      practiceAgentId: agent.id,
      // Only personas this agent can actually start: an agent moved to another
      // lead keeps the old team's assignments, which must not show.
      assignment: { cancelledAt: null, persona: { AND: [{ published: true }, personaWhereForAgent(agent)] } },
    },
    select: {
      callsDone: true,
      assignment: {
        select: { id: true, personaId: true, dueAt: true, note: true, targetCalls: true, createdAt: true, persona: { select: { name: true } } },
      },
    },
  });
  const out: RepAssignment[] = [];
  for (const r of rows) {
    const a = r.assignment;
    if (a.targetCalls !== null) {
      if (r.callsDone >= a.targetCalls) continue;
    } else if (a.dueAt ? now.getTime() > a.dueAt.getTime() + REP_GRACE_MS : now.getTime() > a.createdAt.getTime() + REP_UNDATED_MS) {
      continue;
    }
    out.push({
      id: a.id,
      personaId: a.personaId,
      personaName: a.persona.name,
      dueAt: a.dueAt?.toISOString() ?? null,
      note: a.note,
      targetCalls: a.targetCalls,
      callsDone: r.callsDone,
      overdue: a.dueAt !== null && a.dueAt < now,
    });
  }
  out.sort((x, y) => {
    if (x.dueAt === y.dueAt) return x.personaName.localeCompare(y.personaName);
    if (x.dueAt === null) return 1;
    if (y.dueAt === null) return -1;
    return x.dueAt.localeCompare(y.dueAt);
  });
  return out;
}
