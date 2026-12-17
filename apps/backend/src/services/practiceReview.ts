import { z } from 'zod';
import type { Account, Prisma, PracticeSession } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { ApiError } from '../lib/errors.js';
import { toDisplayCredits } from '../lib/credits.js';
import {
  aiTotals,
  applyOverrides,
  isConditional,
  isOverridden,
  readStoredAnswers,
  type Answer,
  type AnsweredCriterion,
} from '../lib/practiceScoring.js';
import type { ManagerScope } from './practiceAccess.js';
import { actorFromScope, recordPracticeAudit } from './practiceAudit.js';
import { recordAssignmentProgress } from './practiceAssignments.js';
import { serializeCallRow } from './practiceReports.js';

/**
 * Lead review of a scored call (v2 spec §5.6): overriding the AI's answer on
 * one criterion, marking a call reviewed, coaching notes, and the needs-review
 * queue.
 *
 * Everything here is **lead-facing only**. Reps stay blind: nothing in this
 * file is reachable from `/api/practice/*`, notes have no "share with agent",
 * and an override changes the score a rep never sees.
 *
 * Scope is the session's `leadId` SNAPSHOT (S8): a lead acts on calls made
 * while the agent was on their team, never on whichever team they are on now.
 */

export const NOTE_MAX = 2000;
const QUEUE_LIMIT_MAX = 100;

export const overrideSchema = z.object({
  answer: z.union([z.enum(['yes', 'no', 'na']), z.number().int().min(0).max(10)]),
  note: z.string().trim().max(500).nullable().optional(),
});

export const reviewSchema = z.object({ reviewed: z.boolean() });
export const noteSchema = z.object({ body: z.string().trim().min(1).max(NOTE_MAX) });

export const REVIEW_REASONS = ['OUTLIER_JUMP', 'SHORT_PERFECT', 'LOW_COVERAGE', 'REP_FLAG', 'OVERRIDE_PENDING'] as const;

/** The call, if this manager may act on it. One 404 for "not yours" and "no such call". */
export function sessionScopeWhere(workspaceId: string, scope: ManagerScope): Prisma.PracticeSessionWhereInput {
  return { workspaceId, ...(scope.kind === 'lead' ? { leadId: scope.leadId } : {}) };
}

export async function sessionInScope(workspaceId: string, scope: ManagerScope, id: string): Promise<PracticeSession> {
  const session = await prisma.practiceSession.findFirst({ where: { id, ...sessionScopeWhere(workspaceId, scope) } });
  if (!session) throw new ApiError(404, 'NOT_FOUND', 'Practice call not found.');
  return session;
}

function validateAnswer(criterion: AnsweredCriterion, answer: Answer): void {
  if (answer === 'na') {
    if (!isConditional(criterion)) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'Only a point with an "Applies when" condition can be marked not applicable.');
    }
    return;
  }
  if (criterion.type === 'yes_no' && typeof answer === 'number') {
    throw new ApiError(400, 'VALIDATION_ERROR', 'This point is answered yes or no.');
  }
  if (criterion.type === 'scale_0_10' && typeof answer !== 'number') {
    throw new ApiError(400, 'VALIDATION_ERROR', 'This point is scored from 0 to 10.');
  }
}

/**
 * Sets (or with `answer: null`, reverts) the lead's answer on one criterion and
 * recomputes the call from every effective answer. Serialised on the session
 * row so two leads overriding two criteria at once cannot lose one another's
 * write in the shared `answers` JSON.
 */
async function writeOverride(input: {
  workspaceId: string;
  scope: ManagerScope;
  account: Pick<Account, 'id' | 'email'>;
  sessionId: string;
  key: string;
  answer: Answer | null;
  note: string | null;
}): Promise<{ changed: boolean; aiAnswer: Answer; before: Answer }> {
  const { workspaceId, scope, account, key } = input;
  const result = await prisma.$transaction(async (tx) => {
    const base = await tx.practiceSession.findFirst({
      where: { id: input.sessionId, ...sessionScopeWhere(workspaceId, scope) },
      select: { id: true },
    });
    if (!base) throw new ApiError(404, 'NOT_FOUND', 'Practice call not found.');
    await tx.$queryRaw`SELECT id FROM "PracticeSession" WHERE id = ${base.id} FOR UPDATE`;
    const session = await tx.practiceSession.findUniqueOrThrow({ where: { id: base.id } });
    if (session.scoreStatus !== 'SCORED') {
      throw new ApiError(409, 'PRACTICE_NOT_SCORED', 'Only a scored call can be changed.');
    }
    const answers = readStoredAnswers(session.answers);
    const index = answers.findIndex((a) => a.key === key);
    if (index < 0) throw new ApiError(404, 'NOT_FOUND', 'That point is not on this call’s scorecard.');
    const criterion = answers[index]!;
    const before = criterion.answer;

    if (input.answer === null) {
      if (!criterion.override) return { changed: false, aiAnswer: criterion.aiAnswer, before };
      answers[index] = { ...criterion, override: null, answer: criterion.aiAnswer };
    } else {
      validateAnswer(criterion, input.answer);
      answers[index] = {
        ...criterion,
        override: { answer: input.answer, note: input.note, byEmail: account.email, at: new Date().toISOString() },
        answer: input.answer,
      };
    }

    const totals = applyOverrides(answers, session.passScore);
    // Rows scored before v2 carry no aiScore; fill it once from the AI's answers.
    const ai = session.aiScore === null ? aiTotals(answers, session.passScore) : null;
    const now = new Date();
    await tx.practiceSession.update({
      where: { id: session.id },
      data: {
        answers: answers as unknown as Prisma.InputJsonValue,
        // A recompute that finds no applicable weight keeps the call scored at 0 rather than unscoring it.
        score: totals.score ?? 0,
        passed: totals.passed ?? false,
        fatalFailed: totals.fatalFailed,
        coveragePct: totals.coveragePct,
        ...(ai ? { aiScore: ai.score, aiPassed: ai.passed } : {}),
        reviewedAt: now,
        reviewedByAccountId: account.id,
        reviewedByEmail: account.email,
      },
    });
    await tx.practiceScoreOverride.create({
      data: {
        sessionId: session.id,
        workspaceId,
        criterionKey: key,
        aiAnswer: criterion.aiAnswer as Prisma.InputJsonValue,
        ...(input.answer === null ? {} : { answer: input.answer as Prisma.InputJsonValue }),
        note: input.note,
        byAccountId: account.id,
        byEmail: account.email,
      },
    });
    return { changed: true, aiAnswer: criterion.aiAnswer, before };
  });

  if (result.changed) {
    await recordAssignmentProgress(input.sessionId);
    await recordPracticeAudit({
      workspaceId,
      actor: actorFromScope(account, scope),
      action: input.answer === null ? 'OVERRIDE_REVERTED' : 'SCORE_OVERRIDDEN',
      targetType: 'call',
      targetId: input.sessionId,
      details: { criterionKey: key, aiAnswer: result.aiAnswer, from: result.before, to: input.answer ?? result.aiAnswer },
    });
  }
  return result;
}

export function overrideCriterion(input: {
  workspaceId: string;
  scope: ManagerScope;
  account: Pick<Account, 'id' | 'email'>;
  sessionId: string;
  key: string;
  body: z.infer<typeof overrideSchema>;
}) {
  return writeOverride({ ...input, answer: input.body.answer, note: input.body.note || null });
}

export function revertOverride(input: {
  workspaceId: string;
  scope: ManagerScope;
  account: Pick<Account, 'id' | 'email'>;
  sessionId: string;
  key: string;
}) {
  return writeOverride({ ...input, answer: null, note: null });
}

/** Reviewed takes the call out of the queue; un-reviewing puts it back only if it still has a reason to be there. */
export async function setReviewed(input: {
  workspaceId: string;
  scope: ManagerScope;
  account: Pick<Account, 'id' | 'email'>;
  sessionId: string;
  reviewed: boolean;
}): Promise<void> {
  const session = await sessionInScope(input.workspaceId, input.scope, input.sessionId);
  await prisma.practiceSession.update({
    where: { id: session.id },
    data: input.reviewed
      ? { needsReview: false, reviewedAt: new Date(), reviewedByAccountId: input.account.id, reviewedByEmail: input.account.email }
      : { needsReview: session.reviewReasons.length > 0, reviewedAt: null, reviewedByAccountId: null, reviewedByEmail: null },
  });
  await recordPracticeAudit({
    workspaceId: input.workspaceId,
    actor: actorFromScope(input.account, input.scope),
    action: 'CALL_REVIEWED',
    targetType: 'call',
    targetId: session.id,
    details: { reviewed: input.reviewed },
  });
}

// ---------------------------------------------------------------------------
// Coaching notes (lead-facing only)

export interface CallNoteView {
  id: string;
  body: string;
  authorEmail: string;
  createdAt: string;
  updatedAt: string;
  canEdit: boolean;
}

function noteOut(
  n: { id: string; body: string; authorEmail: string; authorAccountId: string; createdAt: Date; updatedAt: Date },
  account: Pick<Account, 'id'>,
  scope: ManagerScope,
): CallNoteView {
  return {
    id: n.id,
    body: n.body,
    authorEmail: n.authorEmail,
    createdAt: n.createdAt.toISOString(),
    updatedAt: n.updatedAt.toISOString(),
    canEdit: scope.kind === 'super_admin' || n.authorAccountId === account.id,
  };
}

export async function listNotes(workspaceId: string, scope: ManagerScope, account: Pick<Account, 'id'>, sessionId: string) {
  const session = await sessionInScope(workspaceId, scope, sessionId);
  const notes = await prisma.practiceCallNote.findMany({
    where: { sessionId: session.id },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  return notes.map((n) => noteOut(n, account, scope));
}

export async function addNote(workspaceId: string, scope: ManagerScope, account: Pick<Account, 'id' | 'email'>, sessionId: string, body: string) {
  const session = await sessionInScope(workspaceId, scope, sessionId);
  const note = await prisma.practiceCallNote.create({
    data: { sessionId: session.id, workspaceId, authorAccountId: account.id, authorEmail: account.email, body },
  });
  return noteOut(note, account, scope);
}

/** The author or a super admin; anyone else gets the 404 a missing note gets. */
async function editableNote(workspaceId: string, scope: ManagerScope, account: Pick<Account, 'id'>, sessionId: string, noteId: string) {
  const session = await sessionInScope(workspaceId, scope, sessionId);
  const note = await prisma.practiceCallNote.findFirst({ where: { id: noteId, sessionId: session.id } });
  if (!note || (scope.kind !== 'super_admin' && note.authorAccountId !== account.id)) {
    throw new ApiError(404, 'NOT_FOUND', 'Note not found.');
  }
  return note;
}

export async function updateNote(workspaceId: string, scope: ManagerScope, account: Pick<Account, 'id'>, sessionId: string, noteId: string, body: string) {
  const note = await editableNote(workspaceId, scope, account, sessionId, noteId);
  const updated = await prisma.practiceCallNote.update({ where: { id: note.id }, data: { body } });
  return noteOut(updated, account, scope);
}

export async function deleteNote(workspaceId: string, scope: ManagerScope, account: Pick<Account, 'id'>, sessionId: string, noteId: string) {
  const note = await editableNote(workspaceId, scope, account, sessionId, noteId);
  await prisma.practiceCallNote.delete({ where: { id: note.id } });
}

// ---------------------------------------------------------------------------
// The needs-review queue

const ROW_INCLUDE = {
  agent: { select: { id: true, email: true, name: true } },
  testSession: { select: { costCredits: true } },
} satisfies Prisma.PracticeSessionInclude;

type QueueRow = Prisma.PracticeSessionGetPayload<{ include: typeof ROW_INCLUDE }>;

/** A CallRow (§5.5) plus why the call is in the queue. */
export function reviewRow(s: QueueRow) {
  const answers = readStoredAnswers(s.answers);
  return {
    ...serializeCallRow(s),
    agent: s.agent,
    fatalFailed: s.fatalFailed,
    needsReview: s.needsReview,
    reviewed: s.reviewedAt !== null,
    overridden: isOverridden(answers),
    repFlagged: s.repFlags.length > 0,
    credits: s.testSession.costCredits === null ? null : toDisplayCredits(s.testSession.costCredits),
    scorecardVersion: s.scorecardVersion,
    isLeadTest: s.isLeadTest,
    tooShortReason: s.tooShortReason,
    reviewReasons: s.reviewReasons,
  };
}

export function reviewQueueWhere(workspaceId: string, scope: ManagerScope): Prisma.PracticeSessionWhereInput {
  return { ...sessionScopeWhere(workspaceId, scope), isLeadTest: false, needsReview: true, reviewedAt: null };
}

export async function reviewQueueCount(workspaceId: string, scope: ManagerScope): Promise<number> {
  return prisma.practiceSession.count({ where: reviewQueueWhere(workspaceId, scope) });
}

export const reviewQueueQuery = z.object({
  page: z.coerce.number().int().min(1).max(200).default(1),
  limit: z.coerce.number().int().min(1).max(QUEUE_LIMIT_MAX).default(50),
  reason: z.enum(REVIEW_REASONS).optional(),
});

export async function reviewQueue(workspaceId: string, scope: ManagerScope, q: z.infer<typeof reviewQueueQuery>) {
  const where: Prisma.PracticeSessionWhereInput = {
    ...reviewQueueWhere(workspaceId, scope),
    ...(q.reason ? { reviewReasons: { has: q.reason } } : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.practiceSession.findMany({
      where,
      include: ROW_INCLUDE,
      orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
      skip: (q.page - 1) * q.limit,
      take: q.limit,
    }),
    prisma.practiceSession.count({ where }),
  ]);
  return { items: rows.map(reviewRow), total, page: q.page, limit: q.limit };
}
