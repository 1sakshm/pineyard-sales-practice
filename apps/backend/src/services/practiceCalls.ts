import { createHash, randomBytes } from 'node:crypto';
import { Prisma, type Account, type Agent, type PracticeAgent, type PracticePersona, type PracticeSession } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { env } from '../lib/env.js';
import { ApiError } from '../lib/errors.js';
import { agentIsUsable } from '../lib/agentVisibility.js';
import { getSession } from '../adapter/vocobase.js';
import { finalizePractice } from './practiceFinalize.js';
import { endTestSession, startTestSession } from './testSession.js';
import { joinedMembership, nextIstMidnight, pausedReasonOf, startOfIstDay } from './practiceAccess.js';
import { detachRetiredScorecards, effectiveCallCapSecs, personaWhereForAgent } from './practicePersonas.js';
import { activeAssignmentFor } from './practiceAssignments.js';
import { recordPracticeAudit } from './practiceAudit.js';
import { requeueStaleInvites } from './practiceInvites.js';

/**
 * Sales Practice calls (Combined PRD, B and "Platform constraints"; v2 spec §4.4).
 *
 * A practice call is a browser test session with `source: PRACTICE` — the
 * TestSession stays the billing record (duration, credits) — plus a
 * PracticeSession row holding who practised, the scorecard snapshot and,
 * once the call ends, its transcript, extraction values and score. A lead's
 * test call from the persona editor is the same thing with `isLeadTest` and
 * no agent.
 *
 * A start meets its limits in this order (S3/S4/S5/S6/S19), and every limit
 * that depends on other calls is decided **inside the reservation
 * transaction**, so two concurrent starts cannot both pass a count:
 *
 * 1. the PRACTICE_ENABLED kill switch; the agent's joined membership; the
 *    workspace is LIVE; the persona is visible, published and usable;
 * 2. in the transaction: the agent's row locked; REMOVED; their open call
 *    (409 PRACTICE_CALL_OPEN unless `replaceOpenCall`); an earlier call of
 *    theirs the app ended but the platform has not settled (429
 *    PRACTICE_START_THROTTLED, reason PREVIOUS_CALL_CLOSING); the daily limit;
 *    the workspace's PracticeSettings row locked FOR UPDATE (S19) and its
 *    UNSETTLED practice sessions counted against `liveCallCap` (S3 — the
 *    TestSession, not the PracticeSession status, because a call the app
 *    "ended" is still on the platform until it settles); a platform-wide
 *    advisory lock and the same count against PRACTICE_MAX_CONCURRENT (S5);
 *    the owner's Account row locked and the balance net of every unsettled
 *    session's hold compared with this call's hold (S6, in testSession.ts);
 * 3. only then a slot of the global start throttle (S4), given back when
 *    the platform start fails before the platform counted it.
 *
 * **The server cannot end a call on the platform** — the partner API has no
 * end-session endpoint and `POST /sessions/webrtc` takes no duration. What
 * bounds a call server-side is the persona agent's own
 * `max_call_duration_secs = cap + 30` (be-personas keeps it in sync), billing
 * capped at cap + 60 s (testSessionOutcome.ts), and this sweep, which stops
 * counting a call as live past its cap + 5 minutes. The simulator enforces
 * the cap and hang-up; on tab close it sends a one-time end key.
 */

// Finalising and scoring live in practiceFinalize.ts (be-reports, v2 §3.4).
export { finalizePractice, scorePractice, retryPracticeScore, MIN_SCORED_SECS } from './practiceFinalize.js';
import { MIN_SCORED_SECS as MIN_SCORED } from './practiceFinalize.js';

/** The simulator gives up on "Connecting…" after this and ends with CONNECT_FAILED. */
export const CONNECT_TIMEOUT_SECS = 20;
/** CONNECT_FAILED is believed only this soon after the start; later it is stored as ERROR. */
const CONNECT_FAILED_WINDOW_MS = 45_000;
/** An unsettled session older than its cap plus this is treated as gone, by the counts and the sweep. */
const LIVE_GRACE_SECS = 5 * 60;
/** For sessions that predate the cap snapshot. */
const FALLBACK_CAP_SECS = 3600;
/** The shortest call cap a lead can set (§5.1): no live call is overdue sooner than this plus the grace. */
const MIN_CAP_SECS = 120;
const SWEEP_BATCH = 25;

// ---------------------------------------------------------------------------
// Start throttle (S4): in-process, like every limiter here (one API instance
// today). The partner key allows 10 starts a minute for every customer;
// practice takes at most PRACTICE_STARTS_PER_MINUTE of them.

const startTimes: number[] = [];

/** Takes a slot, or answers how many seconds until one frees. The slot's time is `now`. */
export function takeStartSlot(now: number = Date.now()): number | null {
  while (startTimes.length && startTimes[0]! <= now - 60_000) startTimes.shift();
  if (startTimes.length >= env.practiceStartsPerMinute) {
    return Math.max(1, Math.ceil((startTimes[0]! + 60_000 - now) / 1000));
  }
  startTimes.push(now);
  return null;
}

/** Gives back the slot taken at `at` (a start that never reached the platform). */
export function giveBackStartSlot(at: number): void {
  const i = startTimes.lastIndexOf(at);
  if (i >= 0) startTimes.splice(i, 1);
}

/** Test seam. */
export function resetStartThrottle(): void {
  startTimes.length = 0;
  accountStarts.clear();
}

/**
 * The per-account start limiter (S4), deliberately BELOW the global throttle
 * so one rep retrying cannot take every practice start on the platform. Counts
 * every attempt, accepted or refused. Answers PRACTICE_START_THROTTLED with
 * `retryAfterSecs`, which the simulator already retries quietly.
 */
const accountStarts = new Map<string, number[]>();

export function accountStartLimit(): number {
  return Math.max(1, Math.min(6, env.practiceStartsPerMinute - 1));
}

export function takeAccountStart(accountId: string, now: number = Date.now()): void {
  const times = (accountStarts.get(accountId) ?? []).filter((t) => t > now - 60_000);
  if (times.length >= accountStartLimit()) {
    accountStarts.set(accountId, times);
    const retryAfterSecs = Math.max(1, Math.ceil((times[0]! + 60_000 - now) / 1000));
    throw new ApiError(429, 'PRACTICE_START_THROTTLED', 'Connecting is busy. Retrying…', { retryAfterSecs });
  }
  times.push(now);
  accountStarts.set(accountId, times);
  if (accountStarts.size > 10_000) {
    for (const [key, value] of accountStarts) if (!value.some((t) => t > now - 60_000)) accountStarts.delete(key);
  }
}

function hashKey(key: string): string {
  return createHash('sha256').update(key).digest('hex');
}

function throttled(retryAfterSecs: number): ApiError {
  return new ApiError(429, 'PRACTICE_START_THROTTLED', 'Connecting is busy. Retrying…', { retryAfterSecs });
}

export interface StartedPracticeCall {
  id: string;
  room_url: string;
  token: string;
  max_duration_secs: number;
  /** Sent back on tab close (sendBeacon cannot carry the Clerk token). */
  end_key: string;
  connect_timeout_secs: number;
  min_scored_secs: number;
}

export interface PracticeStartInput {
  workspace: { id: string; ownerAccountId: string };
  persona: PracticePersona & { agent: Agent };
  account: Account;
  /** null ⇒ a lead's test call. */
  agent: PracticeAgent | null;
  leadId: string | null;
  /** effectiveCallCapSecs(persona, settings). */
  capSecs: number;
  replaceOpenCall?: boolean;
  assignmentId?: string | null;
}

/**
 * Unsettled practice sessions — still on the platform as far as anyone knows —
 * in one workspace, or platform-wide with `workspaceId` null. A session older
 * than its own cap + 5 minutes is not counted (the platform's own agent cap
 * has ended it; the reaper settles it).
 *
 * `startedAt` is a naive timestamp holding UTC, so it is compared with
 * `now() AT TIME ZONE 'UTC'`: a bare `now()` would read the column in the
 * connection's TimeZone and, on a server set to IST, drop every fresh session
 * out of the count — the cap would never bind.
 */
async function unsettledPracticeCount(tx: Prisma.TransactionClient, workspaceId: string | null): Promise<number> {
  const rows = await tx.$queryRaw<Array<{ n: number }>>`
    SELECT count(*)::int AS n
      FROM "TestSession" t
      LEFT JOIN "PracticeSession" p ON p."testSessionId" = t.id
     WHERE t.source = 'PRACTICE'
       AND t.status IN ('ACTIVE', 'ENDING')
       AND t."chargedAt" IS NULL
       AND t."startedAt" > (now() AT TIME ZONE 'UTC') - make_interval(secs => COALESCE(p."callCapSecs", ${FALLBACK_CAP_SECS}) + ${LIVE_GRACE_SECS})
       AND (${workspaceId}::text IS NULL OR t."workspaceId" = ${workspaceId})`;
  return rows[0]?.n ?? 0;
}

/** How soon the simulator retries a start refused because the last call is still closing. */
const CLOSING_RETRY_SECS = 5;

/**
 * S3: does this agent have a call the app no longer calls LIVE (ended in the
 * app, or replaced) whose platform session has not settled? The same window
 * as the counts: older than its cap + grace it is gone, and the reaper
 * reconciles an ENDING session within about a minute of a lost completion.
 */
async function agentHasClosingCall(tx: Prisma.TransactionClient, practiceAgentId: string, exclude: string[]): Promise<boolean> {
  const excludeIds = exclude.length ? exclude : ['-'];
  const rows = await tx.$queryRaw<Array<{ n: number }>>`
    SELECT count(*)::int AS n
      FROM "PracticeSession" p
      JOIN "TestSession" t ON t.id = p."testSessionId"
     WHERE p."practiceAgentId" = ${practiceAgentId}
       AND p.status <> 'LIVE'
       AND t.source = 'PRACTICE'
       AND t.status IN ('ACTIVE', 'ENDING')
       AND t."chargedAt" IS NULL
       AND t."startedAt" > (now() AT TIME ZONE 'UTC') - make_interval(secs => COALESCE(p."callCapSecs", ${FALLBACK_CAP_SECS}) + ${LIVE_GRACE_SECS})
       AND t.id <> ALL(${excludeIds}::text[])`;
  return (rows[0]?.n ?? 0) > 0;
}

/**
 * Reserves and starts one practice call (rep or lead test). The shared core
 * behind `POST /api/practice/sessions` and the persona editor's test call.
 */
export async function reservePracticeStart(input: PracticeStartInput): Promise<StartedPracticeCall> {
  if (!env.practiceEnabled) {
    throw new ApiError(503, 'PRACTICE_NOT_ENABLED', 'Practice is paused right now. Try again later.', { reason: 'PLATFORM_PAUSED' });
  }
  const { workspace, persona, account, agent } = input;
  if (!agentIsUsable(persona.agent, workspace.id)) {
    throw new ApiError(404, 'PRACTICE_PERSONA_UNAVAILABLE', 'This customer is not available right now. Pick another one.');
  }

  const endKey = randomBytes(24).toString('base64url');
  let practiceId: string | null = null;
  const replacedTestSessions: string[] = [];
  let slotAt: number | null = null;

  try {
    const started = await startTestSession({
      workspace,
      agent: persona.agent,
      startedByAccountId: account.id,
      practice: {
        maxDurationSecs: input.capSecs,
        beforeReserve: async (tx) => {
          const now = new Date();
          let openCalls: PracticeSession[];
          if (agent) {
            // Serialise this agent's starts: two tabs or a double click wait here.
            await tx.$queryRaw`SELECT id FROM "PracticeAgent" WHERE id = ${agent.id} FOR UPDATE`;
            const current = await tx.practiceAgent.findUniqueOrThrow({ where: { id: agent.id } });
            if (current.status === 'REMOVED' || current.declinedAt || current.erasedAt) {
              throw new ApiError(403, 'PRACTICE_NO_ACCESS', "This email doesn't have access. Ask your manager.");
            }
            openCalls = await tx.practiceSession.findMany({ where: { practiceAgentId: agent.id, status: 'LIVE' }, orderBy: { startedAt: 'desc' } });
            // B21: never silently replace a call open in another tab.
            if (openCalls.length && !input.replaceOpenCall) {
              const open = openCalls[0]!;
              throw new ApiError(409, 'PRACTICE_CALL_OPEN', 'You already have a practice call open.', {
                openCallId: open.id,
                personaName: open.personaName,
                startedAt: open.startedAt.toISOString(),
              });
            }
          } else {
            // One open test call per lead account: a new one ends the last.
            openCalls = await tx.practiceSession.findMany({
              where: { workspaceId: workspace.id, isLeadTest: true, startedByAccountId: account.id, status: 'LIVE' },
            });
          }
          if (openCalls.length) {
            await tx.practiceSession.updateMany({
              where: { id: { in: openCalls.map((s) => s.id) }, status: 'LIVE' },
              data: { status: 'ENDED', endReason: 'REPLACED', endedAt: now },
            });
            replacedTestSessions.push(...openCalls.map((s) => s.testSessionId));
          }

          // S19: starts within a workspace are serialised on its settings row.
          await tx.$queryRaw`SELECT "workspaceId" FROM "PracticeSettings" WHERE "workspaceId" = ${workspace.id} FOR UPDATE`;
          const settings = await tx.practiceSettings.findUniqueOrThrow({ where: { workspaceId: workspace.id } });

          if (agent) {
            const today = await tx.practiceSession.count({
              where: { practiceAgentId: agent.id, isLeadTest: false, startedAt: { gte: startOfIstDay(now) }, status: { not: 'FAILED' } },
            });
            if (today >= settings.dailyLimit) {
              throw new ApiError(429, 'PRACTICE_DAILY_LIMIT', `You've had ${settings.dailyLimit} conversations today. Come back after midnight.`, {
                resetsAt: nextIstMidnight(now).toISOString(),
              });
            }
            // S3: a call the app has ended may still be running on the
            // platform until it settles — ended in one tab and held open, or
            // replaced a moment ago. One platform session per agent at a time.
            // After the daily limit, so a rep who is done for the day is told
            // so rather than retried quietly. The simulator retries this one.
            // The call this request just replaced is not "closing" here (it was
            // LIVE a moment ago, and replacing it was asked for); it still
            // counts against both caps below until it settles.
            if (await agentHasClosingCall(tx, agent.id, replacedTestSessions)) {
              throw new ApiError(429, 'PRACTICE_START_THROTTLED', 'Your last call is still closing. Retrying…', {
                retryAfterSecs: CLOSING_RETRY_SECS,
                reason: 'PREVIOUS_CALL_CLOSING',
              });
            }
          }

          // S3: live load is what the platform is still running for us. A
          // replaced call counts until it settles: the server cannot end it
          // upstream, so it holds a line exactly like any other.
          if ((await unsettledPracticeCount(tx, workspace.id)) >= settings.liveCallCap) {
            throw new ApiError(409, 'PRACTICE_LINES_BUSY', 'All practice lines are busy. Try again in a minute.');
          }
          // S5: the platform-wide ceiling, one start at a time across workspaces.
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('practice-start'))`;
          if ((await unsettledPracticeCount(tx, null)) >= env.practiceMaxConcurrent) {
            throw new ApiError(409, 'PRACTICE_PLATFORM_BUSY', 'Practice is very busy right now. Try again in a minute.');
          }
        },
        onReserved: async (tx, testSession) => {
          try {
            const row = await tx.practiceSession.create({
              data: {
                workspaceId: workspace.id,
                practiceAgentId: agent?.id ?? null,
                isLeadTest: agent === null,
                leadId: input.leadId,
                personaId: persona.id,
                personaName: persona.name,
                difficulty: persona.difficulty,
                testSessionId: testSession.id,
                endKeyHash: hashKey(endKey),
                scorecard: persona.criteria as Prisma.InputJsonValue,
                scorecardVersion: persona.scorecardVersion,
                passScore: persona.passScore,
                callCapSecs: input.capSecs,
                startedByAccountId: account.id,
                assignmentId: input.assignmentId ?? null,
              },
            });
            practiceId = row.id;
          } catch (err) {
            if (err instanceof Prisma.PrismaClientKnownRequestError) {
              // The one-LIVE-per-agent index: a concurrent start won.
              if (err.code === 'P2002') throw new ApiError(409, 'PRACTICE_CALL_OPEN', 'You already have a practice call open.');
              // The persona was deleted under us (FK RESTRICT, S28).
              if (err.code === 'P2003') throw new ApiError(409, 'PRACTICE_AGENT_IN_USE', 'This customer is not available right now. Pick another one.');
            }
            throw err;
          }
        },
        afterReserve: () => {
          const now = Date.now();
          const retryAfter = takeStartSlot(now);
          if (retryAfter !== null) throw throttled(retryAfter);
          slotAt = now;
        },
        onStartFailed: (err) => {
          // A refusal the platform counted (it answered, or rate limited us)
          // keeps the slot; anything that never reached it gives it back.
          const reachedPlatform = err instanceof ApiError && err.code.startsWith('UPSTREAM');
          if (!reachedPlatform && slotAt !== null) giveBackStartSlot(slotAt);
        },
      },
    });

    for (const id of replacedTestSessions) await endTestSession(workspace.id, id).catch(() => undefined);

    return {
      id: practiceId!,
      room_url: started.roomUrl,
      token: started.token,
      max_duration_secs: started.maxDurationSecs,
      end_key: endKey,
      connect_timeout_secs: CONNECT_TIMEOUT_SECS,
      min_scored_secs: MIN_SCORED,
    };
  } catch (err) {
    if (practiceId) {
      await prisma.practiceSession
        .update({
          where: { id: practiceId },
          data: { status: 'FAILED', endReason: 'ERROR', endedAt: new Date(), scoreStatus: 'TOO_SHORT', tooShortReason: 'NOT_CONNECTED' },
        })
        .catch(() => undefined);
    }
    if (err instanceof ApiError && err.code === 'INSUFFICIENT_CREDITS') {
      // Awaited: the helper never throws, and a refusal is rare enough that
      // the row landing before the 402 matters more than the write's latency.
      await recordPracticeAudit({
        workspaceId: workspace.id,
        actor: {
          type: agent ? 'AGENT' : account.isSuperAdmin ? 'SUPER_ADMIN' : 'LEAD',
          accountId: account.id,
          email: account.email,
        },
        action: 'START_REFUSED_CREDITS',
        targetType: 'PERSONA',
        targetId: persona.id,
      });
      // A rep is not a workspace member and never sees billing: the owner's
      // balance and the per-call hold stay on the lead's test call (§1.1).
      if (agent) throw new ApiError(402, 'INSUFFICIENT_CREDITS', 'Practice is paused. Ask your manager.');
    }
    if (err instanceof ApiError && err.code === 'UPSTREAM_RATE_LIMITED') throw throttled(15);
    throw err;
  }
}

/** A rep's start: `POST /api/practice/sessions`. */
export async function startPracticeCall(
  account: Account,
  body: { workspaceId: string; personaId: string; replaceOpenCall?: boolean },
): Promise<StartedPracticeCall> {
  if (!env.practiceEnabled) {
    throw new ApiError(503, 'PRACTICE_NOT_ENABLED', 'Practice is paused right now. Try again later.', { reason: 'PLATFORM_PAUSED' });
  }
  const membership = await joinedMembership(account, body.workspaceId);
  const { agent, workspace, settings } = membership;
  const paused = pausedReasonOf(settings);
  if (paused) {
    throw new ApiError(403, 'PRACTICE_NOT_ENABLED', 'Practice is paused for your team right now.', { reason: paused });
  }

  const persona = await prisma.practicePersona.findFirst({
    where: { AND: [{ id: body.personaId, workspaceId: workspace.id, published: true }, personaWhereForAgent(agent)] },
    include: { agent: true },
  });
  if (!persona || !agentIsUsable(persona.agent, workspace.id)) {
    throw new ApiError(404, 'PRACTICE_PERSONA_UNAVAILABLE', 'This customer is not available right now. Pick another one.');
  }

  const assignment = await activeAssignmentFor(agent.id, persona.id).catch(() => null);
  const started = await reservePracticeStart({
    workspace: { id: workspace.id, ownerAccountId: workspace.ownerAccountId },
    persona,
    account,
    agent,
    leadId: agent.leadId,
    capSecs: effectiveCallCapSecs(persona, settings),
    replaceOpenCall: body.replaceOpenCall === true,
    assignmentId: assignment?.id ?? null,
  });
  void prisma.practiceAgent.update({ where: { id: agent.id }, data: { lastActiveAt: new Date() } }).catch(() => undefined);
  return started;
}

export type EndReason = 'REP' | 'TIME_CAP' | 'ERROR' | 'CONNECT_FAILED' | 'TAB_CLOSED' | 'REMOVED' | 'REPLACED' | 'PLATFORM';

/**
 * Closes a LIVE call and releases its browser session. Never charges; the
 * platform's completion does.
 *
 * CONNECT_FAILED (B4, Top-10 #3) is believed only within 45 s of the start:
 * the call is FAILED / TOO_SHORT / NOT_CONNECTED and so does not count toward
 * the daily limit. Finalize revives it if the transcript shows the agent
 * spoke, so it cannot be used to dodge the limit. Later than that it is ERROR.
 */
async function closeCall(session: PracticeSession, reason: EndReason, now: Date = new Date()): Promise<boolean> {
  const connectFailed = reason === 'CONNECT_FAILED' && now.getTime() - session.startedAt.getTime() <= CONNECT_FAILED_WINDOW_MS;
  const data: Prisma.PracticeSessionUpdateManyMutationInput = connectFailed
    ? { status: 'FAILED', endReason: 'CONNECT_FAILED', endedAt: now, scoreStatus: 'TOO_SHORT', tooShortReason: 'NOT_CONNECTED' }
    : { status: 'ENDED', endReason: reason === 'CONNECT_FAILED' ? 'ERROR' : reason, endedAt: now };
  const { count } = await prisma.practiceSession.updateMany({ where: { id: session.id, status: 'LIVE' }, data });
  if (count > 0) await endTestSession(session.workspaceId, session.testSessionId).catch(() => undefined);
  return count > 0;
}

/** Ends any practice call by id (agent removal, a lead's test call, the beacon). */
export async function endPracticeSession(sessionId: string, reason: string): Promise<void> {
  const session = await prisma.practiceSession.findUnique({ where: { id: sessionId } });
  if (!session) return;
  await closeCall(session, reason as EndReason);
}

/** The agent hung up, the cap ran out, the call dropped, or it never connected. Own calls only. */
export async function endPracticeCall(account: Account, id: string, reason: 'REP' | 'TIME_CAP' | 'ERROR' | 'CONNECT_FAILED'): Promise<void> {
  const session = await prisma.practiceSession.findFirst({
    where: { id, isLeadTest: false, agent: { accountId: account.id } },
  });
  if (!session) throw new ApiError(404, 'NOT_FOUND', 'Practice call not found.');
  await closeCall(session, reason);
}

/** Tab closed: `navigator.sendBeacon` cannot send the Clerk token, so the one-time key is the credential. */
export async function endPracticeCallByKey(id: string, key: string): Promise<boolean> {
  const session = await prisma.practiceSession.findUnique({ where: { id } });
  if (!session?.endKeyHash || !key) return false;
  const given = Buffer.from(hashKey(key));
  const wanted = Buffer.from(session.endKeyHash);
  if (given.length !== wanted.length || !given.equals(wanted)) return false;
  await closeCall(session, 'TAB_CLOSED');
  await prisma.practiceSession.update({ where: { id }, data: { endKeyHash: null } }).catch(() => undefined);
  return true;
}

/**
 * Every 30 s (maintenance job `practice-sweep`).
 *
 * Two separate takes, waiting-for-a-score FIRST: one stuck LIVE call (or 25 of
 * them) used to fill the batch and block every score behind it. A live call is
 * judged against the cap it STARTED with (B17), never the current setting, so
 * lowering the cap does not cut calls already running short.
 *
 * Also: detaches scorecard extraction sets nothing is waiting on any more
 * (S25, be-personas), and re-queues invitations whose job was lost.
 */
export async function sweepPracticeCalls(now: Date = new Date()): Promise<{ closed: number; scored: number }> {
  let closed = 0;
  let scored = 0;

  const waiting = await prisma.practiceSession.findMany({
    where: { status: { in: ['ENDED', 'FAILED'] }, scoreStatus: 'PENDING' },
    include: { testSession: { select: { upstreamSessionId: true } } },
    orderBy: { startedAt: 'asc' },
    take: SWEEP_BATCH,
  });
  for (const session of waiting) {
    try {
      const upstreamId = session.testSession.upstreamSessionId;
      const upstream = upstreamId ? await getSession(upstreamId).catch(() => null) : null;
      const next = await finalizePractice(session.testSessionId, upstream);
      if (next?.scoreStatus === 'SCORED') scored += 1;
    } catch (err) {
      console.error(`[practice] sweep failed for ${session.id}:`, err instanceof Error ? err.message : err);
    }
  }

  const live = await prisma.practiceSession.findMany({
    where: {
      status: 'LIVE',
      // Settled on the platform already, or old enough that even the shortest
      // cap could be over; the call's own snapshot decides below (B17).
      OR: [
        { testSession: { chargedAt: { not: null } } },
        { startedAt: { lte: new Date(now.getTime() - (MIN_CAP_SECS + LIVE_GRACE_SECS) * 1000) } },
      ],
    },
    include: { testSession: { select: { upstreamSessionId: true, chargedAt: true } } },
    orderBy: { startedAt: 'asc' },
    take: SWEEP_BATCH,
  });
  for (const session of live) {
    try {
      const upstreamId = session.testSession.upstreamSessionId;
      const upstream = upstreamId ? await getSession(upstreamId).catch(() => null) : null;
      const status = typeof upstream?.status === 'string' ? upstream.status.toLowerCase() : null;
      const finished = session.testSession.chargedAt !== null || status === 'completed' || status === 'failed';

      if (!finished) {
        // Still on the platform. Past its own cap + grace something is wrong: stop calling it live.
        let cap = session.callCapSecs;
        if (cap === null) {
          const settings = await prisma.practiceSettings.findUnique({ where: { workspaceId: session.workspaceId } });
          cap = settings?.callCapSecs ?? 600;
        }
        if (now.getTime() - session.startedAt.getTime() > (cap + LIVE_GRACE_SECS) * 1000) {
          if (await closeCall(session, 'PLATFORM', now)) closed += 1;
        }
        continue;
      }

      const next = await finalizePractice(session.testSessionId, upstream);
      closed += 1;
      if (next?.scoreStatus === 'SCORED') scored += 1;
    } catch (err) {
      console.error(`[practice] sweep failed for ${session.id}:`, err instanceof Error ? err.message : err);
    }
  }

  await detachRetiredScorecards().catch((err: unknown) => {
    console.error('[practice] detaching retired scorecards failed:', err instanceof Error ? err.message : err);
  });
  await requeueStaleInvites(now).catch((err: unknown) => {
    console.error('[practice] re-queueing invites failed:', err instanceof Error ? err.message : err);
  });

  return { closed, scored };
}
