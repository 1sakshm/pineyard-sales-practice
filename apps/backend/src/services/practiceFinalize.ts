import { Prisma, type PracticeSession } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { ApiError } from '../lib/errors.js';
import { logger } from '../lib/logger.js';
import { readNumber, readRecord } from '../lib/upstream.js';
import { boundExtractionValues, MAX_STORED_EXTRACTION_KEYS } from '../lib/extractionCapture.js';
import { boundTranscript } from '../lib/sessionCapture.js';
import {
  agentSpoke,
  aiTotals,
  applyOverrides,
  attributeEvidence,
  CURRENT_SCORING_RULES,
  evidenceKeyFor,
  LOW_COVERAGE_PCT,
  readStoredAnswers,
  scoreCall,
  withEffectiveAnswers,
  type AnsweredCriterion,
  type Criterion,
  type ScoringRules,
} from '../lib/practiceScoring.js';
import { deliveryMetrics } from '../lib/practiceDelivery.js';
import { getSession } from '../adapter/vocobase.js';
import { recordAssignmentProgress } from './practiceAssignments.js';

/**
 * Finalising and scoring a practice call (v2 §3.4). Moved out of
 * practiceCalls.ts, which re-exports the old names.
 *
 * - The platform's completion (webhook, or the sweep's GET /sessions/:id)
 *   brings the transcript, extraction values and duration. They are bounded
 *   on the way in; a call whose content was pruned or erased is never
 *   re-filled.
 * - A call is scored with the current rules (2): an unanswered non-
 *   conditional criterion is a miss. It is scored only when the extraction
 *   answered at least one of ITS keys — an extraction that names none of
 *   them did not run for this scorecard, and reading every point as "no"
 *   would score a broken extraction 0.
 * - Evidence (`<key>__ev`) is stored per answer; a quote that is not the
 *   agent's own words is blanked (S10).
 * - Delivery metrics are computed from the transcript (no model call).
 * - Review flags (S10): OUTLIER_JUMP, SHORT_PERFECT, LOW_COVERAGE.
 * - A call the simulator reported as CONNECT_FAILED whose transcript shows
 *   the agent spoke was a real call: it is corrected to ENDED and scored, so
 *   "it never connected" cannot be used to dodge the daily limit.
 */

export const MIN_SCORED_SECS = 60;
const SCORE_WINDOW_MS = 30 * 60_000;
const OUTLIER_POINTS = 35;
const SHORT_PERFECT_SECS = 120;

export type ReviewReason = 'OUTLIER_JUMP' | 'SHORT_PERFECT' | 'LOW_COVERAGE' | 'REP_FLAG' | 'OVERRIDE_PENDING';

/** A session's scorecard snapshot, read defensively. */
export function readScorecard(raw: unknown): Criterion[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (c): c is Criterion =>
      !!c && typeof c === 'object' && typeof (c as Criterion).key === 'string' && typeof (c as Criterion).question === 'string',
  );
}

function plainRecord(raw: unknown): Record<string, unknown> | null {
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
}

/**
 * The extraction values worth keeping for a practice call: the scorecard's
 * answer and evidence keys first (a 30-point scorecard is 60 keys, past the
 * generic 50-key cap), then anything else up to that cap. Values are bounded
 * by the shared rule.
 */
export function boundPracticeExtraction(raw: unknown, criteria: Criterion[]): Prisma.JsonObject | null {
  const values = plainRecord(raw);
  if (!values) return null;
  const wanted = new Set(criteria.flatMap((c) => [c.key, evidenceKeyFor(c.key)]));
  const scorecard: Record<string, unknown> = {};
  const others: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(values)) {
    if (wanted.has(key)) scorecard[key] = value;
    else if (Object.keys(others).length < MAX_STORED_EXTRACTION_KEYS) others[key] = value;
  }
  const out: Prisma.JsonObject = {};
  const entries = Object.entries(scorecard);
  for (let i = 0; i < entries.length; i += MAX_STORED_EXTRACTION_KEYS) {
    Object.assign(out, boundExtractionValues(Object.fromEntries(entries.slice(i, i + MAX_STORED_EXTRACTION_KEYS))) ?? {});
  }
  const room = Math.max(0, MAX_STORED_EXTRACTION_KEYS * 2 - Object.keys(out).length);
  const rest = boundExtractionValues(Object.fromEntries(Object.entries(others).slice(0, room))) ?? {};
  for (const [key, value] of Object.entries(rest)) if (!(key in out)) out[key] = value;
  return out;
}

/** Best-effort hook into be-features' assignment progress; never throws. */
async function assignmentProgress(sessionId: string): Promise<void> {
  try {
    await recordAssignmentProgress(sessionId);
  } catch (err) {
    logger.warn({ sessionId, code: err instanceof ApiError ? err.code : 'ASSIGNMENT_PROGRESS_FAILED' }, '[practice] assignment progress not recorded');
  }
}

/** A lead test call that connected marks its persona tested, unless the persona changed since the call began. */
async function markPersonaTested(session: PracticeSession): Promise<void> {
  await prisma.practicePersona
    .updateMany({ where: { id: session.personaId, updatedAt: { lte: session.startedAt } }, data: { testedAt: new Date() } })
    .catch(() => undefined);
}

/**
 * Apply what the platform knows about a finished call — from the
 * session.completed webhook, or from GET /sessions/:id in the sweep — and
 * score it when it can be. Idempotent: a scored call is left alone.
 */
export async function finalizePractice(testSessionId: string, source: Record<string, unknown> | null): Promise<PracticeSession | null> {
  const session = await prisma.practiceSession.findUnique({
    where: { testSessionId },
    include: { testSession: { select: { durationSecs: true, chargedAt: true, endedAt: true } } },
  });
  if (!session) return null;
  const { testSession, ...row } = session;
  const pruned = row.contentPrunedAt !== null;
  const criteria = readScorecard(row.scorecard);

  const rawTranscript = !pruned && source && Array.isArray(source.transcript) ? source.transcript : undefined;
  const transcript = rawTranscript === undefined ? undefined : boundTranscript(rawTranscript);
  const extracted = !pruned && source ? boundPracticeExtraction(readRecord(readRecord(source, ['extraction']) ?? {}, ['values']), criteria) : null;
  const upstreamDuration = source ? readNumber(source, ['duration_seconds', 'durationSeconds']) : null;
  const durationSecs =
    testSession.durationSecs ?? (upstreamDuration !== null && upstreamDuration >= 0 ? Math.round(upstreamDuration) : null) ?? row.durationSecs;

  // The simulator said it never connected, and the transcript says otherwise.
  const spoke = transcript ? agentSpoke(transcript) : false;
  const revive =
    row.status === 'FAILED' &&
    spoke &&
    (row.scoreStatus === 'PENDING' || (row.scoreStatus === 'TOO_SHORT' && row.tooShortReason === 'NOT_CONNECTED'));

  const delivery = rawTranscript !== undefined ? deliveryMetrics(rawTranscript, durationSecs) : null;

  const updated = await prisma.practiceSession.update({
    where: { id: row.id },
    data: {
      ...(row.status === 'LIVE' ? { status: 'ENDED', endReason: 'PLATFORM', endedAt: testSession.endedAt ?? new Date() } : {}),
      ...(revive ? { status: 'ENDED', scoreStatus: 'PENDING', tooShortReason: null } : {}),
      ...(durationSecs !== null && durationSecs !== undefined ? { durationSecs } : {}),
      ...(transcript ? { transcript } : {}),
      ...(extracted ? { extracted } : {}),
      ...(delivery ? { delivery: delivery as unknown as Prisma.InputJsonValue } : {}),
    },
  });

  const scored = await scorePractice(updated);

  if (scored.isLeadTest) {
    if (scored.status === 'ENDED' && (spoke || (scored.durationSecs ?? 0) > 0)) await markPersonaTested(scored);
  } else if (scored.scoreStatus !== row.scoreStatus || revive) {
    await assignmentProgress(scored.id);
  }
  return scored;
}

/** OUTLIER_JUMP: this score is ≥35 over the agent's previous five scored calls' mean. */
async function isOutlierJump(session: PracticeSession, score: number): Promise<boolean> {
  if (!session.practiceAgentId) return false;
  const previous = await prisma.practiceSession.findMany({
    where: {
      practiceAgentId: session.practiceAgentId,
      isLeadTest: false,
      scoreStatus: 'SCORED',
      score: { not: null },
      startedAt: { lt: session.startedAt },
      id: { not: session.id },
    },
    select: { score: true },
    orderBy: { startedAt: 'desc' },
    take: 5,
  });
  if (previous.length === 0) return false;
  const avg = previous.reduce((n, p) => n + (p.score ?? 0), 0) / previous.length;
  return score >= avg + OUTLIER_POINTS;
}

export async function reviewReasonsFor(
  session: PracticeSession,
  result: { score: number | null; coveragePct: number | null },
): Promise<ReviewReason[]> {
  if (session.isLeadTest || result.score === null) return [];
  const reasons: ReviewReason[] = [];
  if (await isOutlierJump(session, result.score)) reasons.push('OUTLIER_JUMP');
  if (result.score === 100 && session.durationSecs !== null && session.durationSecs < SHORT_PERFECT_SECS) reasons.push('SHORT_PERFECT');
  if (result.coveragePct !== null && result.coveragePct < LOW_COVERAGE_PCT) reasons.push('LOW_COVERAGE');
  return reasons;
}

function union(existing: string[], added: string[]): string[] {
  return [...new Set([...existing, ...added])];
}

/** One conditional write: only a call still PENDING moves, so a webhook and the sweep cannot both score it. */
async function settle(session: PracticeSession, data: Prisma.PracticeSessionUpdateManyMutationInput): Promise<PracticeSession> {
  await prisma.practiceSession.updateMany({ where: { id: session.id, scoreStatus: 'PENDING' }, data });
  return prisma.practiceSession.findUniqueOrThrow({ where: { id: session.id } });
}

/** Score a finished call from what is stored, or decide it cannot be scored (yet). */
export async function scorePractice(session: PracticeSession, now: Date = new Date()): Promise<PracticeSession> {
  if (session.scoreStatus !== 'PENDING' || session.status === 'LIVE') return session;

  if (session.status === 'FAILED') {
    return settle(session, { scoreStatus: 'TOO_SHORT', tooShortReason: 'NOT_CONNECTED' });
  }
  if (session.durationSecs !== null && session.durationSecs < MIN_SCORED_SECS) {
    return settle(session, { scoreStatus: 'TOO_SHORT', tooShortReason: 'UNDER_MIN_DURATION' });
  }
  if (session.transcript !== null && !agentSpoke(session.transcript)) {
    return settle(session, { scoreStatus: 'TOO_SHORT', tooShortReason: 'AGENT_SILENT' });
  }

  const extracted = plainRecord(session.extracted);
  const criteria = readScorecard(session.scorecard);
  const answeredAny = extracted !== null && criteria.some((c) => Object.prototype.hasOwnProperty.call(extracted, c.key));
  if (extracted && answeredAny && session.durationSecs !== null) {
    const result = scoreCall(criteria, extracted, session.passScore, { rules: CURRENT_SCORING_RULES });
    if (result.score !== null) {
      const answers = result.answers.map((a) => ({ ...a, evidence: attributeEvidence(a.evidence, session.transcript) }));
      const reasons = await reviewReasonsFor(session, result);
      const reviewReasons = union(session.reviewReasons, reasons);
      return settle(session, {
        scoreStatus: 'SCORED',
        score: result.score,
        passed: result.passed,
        fatalFailed: result.fatalFailed,
        coveragePct: result.coveragePct,
        aiScore: result.score,
        aiPassed: result.passed,
        scoringRulesVersion: CURRENT_SCORING_RULES,
        answers: answers as unknown as Prisma.InputJsonValue,
        scoredAt: now,
        ...(reasons.length ? { needsReview: true, reviewReasons } : {}),
      });
    }
  }

  const deadline = session.scoreDeadline ?? new Date((session.endedAt ?? now).getTime() + SCORE_WINDOW_MS);
  if (now >= deadline) {
    return settle(session, { scoreStatus: 'FAILED', scoreDeadline: deadline });
  }
  if (!session.scoreDeadline) {
    return prisma.practiceSession.update({ where: { id: session.id }, data: { scoreDeadline: deadline } });
  }
  return session;
}

/** A lead's Retry on a call that was not scored: another 30-minute window. */
export async function retryPracticeScore(session: PracticeSession): Promise<PracticeSession> {
  if (session.scoreStatus !== 'FAILED') {
    throw new ApiError(409, 'PRACTICE_NOT_SCORED', 'Only a call whose scoring failed can be retried.');
  }
  const reset = await prisma.practiceSession.update({
    where: { id: session.id },
    data: { scoreStatus: 'PENDING', scoreDeadline: new Date(Date.now() + SCORE_WINDOW_MS) },
  });
  const ts = await prisma.testSession.findUnique({ where: { id: session.testSessionId }, select: { upstreamSessionId: true } });
  const upstream = ts?.upstreamSessionId ? await getSession(ts.upstreamSessionId).catch(() => null) : null;
  return (await finalizePractice(session.testSessionId, upstream)) ?? reset;
}

/**
 * The fields a recomputed score writes, from answers that may carry lead
 * overrides. For be-features' override routes (inside their transaction)
 * and the backfill. `aiScore`/`aiPassed` are what the AI alone produced.
 */
export function scoreUpdateFromAnswers(answers: AnsweredCriterion[], passScore: number) {
  const effective = withEffectiveAnswers(answers);
  const totals = applyOverrides(effective, passScore);
  const ai = aiTotals(effective, passScore);
  return {
    answers: effective as unknown as Prisma.InputJsonValue,
    score: totals.score,
    passed: totals.passed,
    fatalFailed: totals.fatalFailed,
    coveragePct: totals.coveragePct,
    aiScore: ai.score,
    aiPassed: ai.passed,
  } satisfies Prisma.PracticeSessionUpdateManyMutationInput;
}

export type RescoreOutcome = 'RESCORED' | 'SKIPPED';

/**
 * Re-score one stored call under a rule set (v2 §3.6) from its stored
 * extraction and scorecard snapshot — no upstream call. Lead overrides are
 * kept (and recomputed over); evidence already stored is kept where the
 * stored extraction has none. Optimistic: a call changed meanwhile (an
 * override, a review) is left for the next pass. Null = skipped.
 */
export async function rescoreSession(session: PracticeSession, opts: { rules: ScoringRules }): Promise<PracticeSession | null> {
  const extracted = plainRecord(session.extracted);
  const criteria = readScorecard(session.scorecard);
  if (!extracted || session.contentPrunedAt || criteria.length === 0) return null;
  if (session.status !== 'ENDED' || !['SCORED', 'FAILED'].includes(session.scoreStatus)) return null;
  if (session.durationSecs === null || session.durationSecs < MIN_SCORED_SECS) return null;

  const answeredAny = criteria.some((c) => Object.prototype.hasOwnProperty.call(extracted, c.key));
  const result = answeredAny ? scoreCall(criteria, extracted, session.passScore, { rules: opts.rules }) : null;
  const now = new Date();

  if (!result || result.score === null) {
    // Still unscoreable under these rules: a FAILED call records that it was judged by them, nothing else moves.
    if (session.scoreStatus !== 'FAILED') return null;
    const { count } = await prisma.practiceSession.updateMany({
      where: { id: session.id, updatedAt: session.updatedAt },
      data: { scoringRulesVersion: opts.rules },
    });
    return count ? prisma.practiceSession.findUnique({ where: { id: session.id } }) : null;
  }

  const previous = new Map(readStoredAnswers(session.answers).map((a) => [a.key, a]));
  const answers: AnsweredCriterion[] = result.answers.map((a) => {
    const before = previous.get(a.key);
    return {
      ...a,
      evidence: attributeEvidence(a.evidence, session.transcript) ?? before?.evidence ?? null,
      override: before?.override ?? null,
    };
  });
  const update = scoreUpdateFromAnswers(answers, session.passScore);
  const lowCoverage = update.coveragePct !== null && update.coveragePct < LOW_COVERAGE_PCT && !session.isLeadTest;

  const { count } = await prisma.practiceSession.updateMany({
    where: { id: session.id, updatedAt: session.updatedAt },
    data: {
      ...update,
      scoreStatus: 'SCORED',
      scoringRulesVersion: opts.rules,
      rescoredAt: now,
      scoredAt: session.scoredAt ?? now,
      ...(lowCoverage ? { needsReview: session.reviewedAt ? session.needsReview : true, reviewReasons: union(session.reviewReasons, ['LOW_COVERAGE']) } : {}),
    },
  });
  if (!count) return null;
  if (!session.isLeadTest) await assignmentProgress(session.id);
  return prisma.practiceSession.findUnique({ where: { id: session.id } });
}
