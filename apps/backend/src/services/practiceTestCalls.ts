import type { PracticePersona } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { ApiError } from '../lib/errors.js';
import { toDisplayCredits } from '../lib/credits.js';
import { agentIsUsable } from '../lib/agentVisibility.js';
import { isOverridden, readStoredAnswers } from '../lib/practiceScoring.js';
import { endPracticeSession, reservePracticeStart } from './practiceCalls.js';
import { effectiveCallCapSecs, personaAgent, type PersonaActor } from './practicePersonas.js';

/**
 * A lead's test call from the persona editor (Top-10 #9, PRD A11, S35).
 *
 * The same start as an agent's call — workspace live cap, platform ceiling,
 * credit hold and throttle all apply, and it is billed — but with no agent:
 * `isLeadTest`, `practiceAgentId` null. It is in no report, list, leaderboard,
 * limit or stat (every report `where` carries `isLeadTest: false`), and it
 * works on an unpublished persona, which is the point: hear it before the team
 * does. One open test call per lead account; a new one ends the last
 * (`reservePracticeStart`).
 */

export const TEST_CALL_HISTORY = 5;

export async function startLeadTestCall(actor: PersonaActor, persona: PracticePersona) {
  const agent = await personaAgent(persona);
  if (!agentIsUsable(agent, actor.workspaceId)) {
    throw new ApiError(404, 'PRACTICE_PERSONA_UNAVAILABLE', 'This persona is not available right now.');
  }
  const workspace = await prisma.workspace.findUniqueOrThrow({ where: { id: actor.workspaceId }, select: { id: true, ownerAccountId: true } });
  const account = await prisma.account.findUniqueOrThrow({ where: { id: actor.account.id } });
  const started = await reservePracticeStart({
    workspace,
    persona: { ...persona, agent },
    account,
    agent: null,
    leadId: actor.scope.leadId,
    capSecs: effectiveCallCapSecs(persona, actor.settings),
  });
  return {
    id: started.id,
    room_url: started.room_url,
    token: started.token,
    max_duration_secs: started.max_duration_secs,
    end_key: started.end_key,
    connect_timeout_secs: started.connect_timeout_secs,
  };
}

/** A lead ends their own test call; a super admin any in the workspace. Anything else is 404. */
export async function endLeadTestCall(actor: PersonaActor, callId: string, reason: string): Promise<void> {
  const session = await prisma.practiceSession.findFirst({
    where: {
      id: callId,
      workspaceId: actor.workspaceId,
      isLeadTest: true,
      ...(actor.scope.kind === 'lead' ? { startedByAccountId: actor.account.id } : {}),
    },
    select: { id: true },
  });
  if (!session) throw new ApiError(404, 'NOT_FOUND', 'Test call not found.');
  await endPracticeSession(session.id, reason);
}

/** The persona editor's last few test calls, CallRow-shaped (v2 §5.2), in the caller's scope. */
export async function listLeadTestCalls(actor: PersonaActor, persona: Pick<PracticePersona, 'id'>) {
  const rows = await prisma.practiceSession.findMany({
    where: {
      workspaceId: actor.workspaceId,
      personaId: persona.id,
      isLeadTest: true,
      ...(actor.scope.kind === 'lead' ? { leadId: actor.scope.leadId } : {}),
    },
    orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
    take: TEST_CALL_HISTORY,
    select: {
      id: true,
      personaId: true,
      personaName: true,
      difficulty: true,
      status: true,
      scoreStatus: true,
      score: true,
      passed: true,
      fatalFailed: true,
      durationSecs: true,
      startedAt: true,
      endReason: true,
      scorecardVersion: true,
      tooShortReason: true,
      needsReview: true,
      reviewedAt: true,
      repFlags: true,
      answers: true,
      testSession: { select: { costCredits: true } },
    },
  });
  return rows.map((r) => ({
    id: r.id,
    agentId: null,
    agent: null,
    personaId: r.personaId,
    personaName: r.personaName,
    difficulty: r.difficulty,
    status: r.status,
    scoreStatus: r.scoreStatus,
    score: r.score,
    passed: r.passed,
    fatalFailed: r.fatalFailed,
    durationSecs: r.durationSecs,
    startedAt: r.startedAt.toISOString(),
    endReason: r.endReason,
    needsReview: r.needsReview,
    reviewed: r.reviewedAt !== null,
    overridden: isOverridden(readStoredAnswers(r.answers)),
    repFlagged: r.repFlags.length > 0,
    credits: r.testSession.costCredits === null ? null : toDisplayCredits(r.testSession.costCredits),
    scorecardVersion: r.scorecardVersion,
    isLeadTest: true as const,
    tooShortReason: r.tooShortReason,
    missed: null,
  }));
}
