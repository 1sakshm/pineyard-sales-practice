import express, { Router, type Request } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../lib/errors.js';
import { parseBody } from '../lib/validate.js';
import { accountOf, requireAuth } from '../middleware/auth.js';
import {
  declineMembership,
  joinMembership,
  joinedMembership,
  resolveMembership,
  serializeMembership,
} from '../services/practiceAccess.js';
import { endPracticeCall, endPracticeCallByKey, startPracticeCall, takeAccountStart } from '../services/practiceCalls.js';
import { buildRepHome, flagRepCall, repCallHistory, repCallResult, REP_FLAG_REASONS } from '../services/practiceRep.js';

/**
 * The sales agents' API (`/api/practice`), for pineyard-agent-simulator
 * (docs/2026-11-24-sales-practice-v2.md §4). Clerk sign-in like the
 * dashboard; a JOINED PracticeAgent row is what grants access (S2).
 *
 * **No endpoint here returns a score, a pass mark, criteria, feedback, a
 * transcript or anything derived from them** — agents practise blind
 * (simulator CLAUDE.md rule 1). The brief, a score-free call history and
 * score-free stats (counts, streaks, goals) are all they see. The key set of
 * every response is pinned by test/practice-rep-api.test.ts (S33).
 */
export const practiceAgentRoutes: Router = Router();

const workspaceQuery = z.object({ workspaceId: z.string().min(1).max(64).optional() });

function workspaceIdOf(req: Request): string | undefined {
  return parseBody(workspaceQuery, { workspaceId: req.query.workspaceId }).workspaceId;
}

/**
 * Tab close. `navigator.sendBeacon` sends no Authorization header, so the
 * one-time end key from the start response is the credential. Always 204: a
 * beacon's answer is never read, and a probe learns nothing. Ends a lead's
 * test call too (same key scheme).
 */
practiceAgentRoutes.post(
  '/sessions/:sessionId/end-beacon',
  express.text({ type: '*/*', limit: '1kb' }),
  asyncHandler(async (req, res) => {
    // express.json has already parsed a JSON beacon; anything else arrives as text.
    const parsedBody = req.body && typeof req.body === 'object' ? (req.body as { key?: unknown }) : null;
    const body = typeof req.body === 'string' ? req.body : '';
    let key = typeof req.query.key === 'string' ? req.query.key : typeof parsedBody?.key === 'string' ? parsedBody.key : '';
    if (!key && body) {
      try {
        const parsed = JSON.parse(body) as { key?: unknown };
        if (typeof parsed.key === 'string') key = parsed.key;
      } catch {
        key = body.trim();
      }
    }
    await endPracticeCallByKey(String(req.params.sessionId), key).catch(() => false);
    res.status(204).end();
  }),
);

/**
 * Who am I, where may I practise, and — for one joined workspace — the home.
 * Never joins anything (S2). A paused workspace is a paused home, never a
 * no-access error (S34).
 */
practiceAgentRoutes.get(
  '/me',
  requireAuth,
  asyncHandler(async (req, res) => {
    const account = accountOf(req);
    const { memberships, chosen } = await resolveMembership(account, workspaceIdOf(req));
    res.json({
      success: true,
      data: {
        account: { email: account.email, name: account.name ?? null },
        memberships: memberships.map((m) => serializeMembership(m, account)),
        home: chosen ? await buildRepHome(account, chosen) : null,
      },
    });
  }),
);

practiceAgentRoutes.post(
  '/memberships/:practiceAgentId/join',
  requireAuth,
  asyncHandler(async (req, res) => {
    const account = accountOf(req);
    const row = await joinMembership(account, String(req.params.practiceAgentId));
    res.json({ success: true, data: serializeMembership(row, account) });
  }),
);

practiceAgentRoutes.post(
  '/memberships/:practiceAgentId/decline',
  requireAuth,
  asyncHandler(async (req, res) => {
    await declineMembership(accountOf(req), String(req.params.practiceAgentId));
    res.status(204).end();
  }),
);

/**
 * Start a call. The per-account limiter (S4) runs after auth and BELOW the
 * global practice throttle, answering PRACTICE_START_THROTTLED with
 * `retryAfterSecs` rather than the generic RATE_LIMITED the simulator would
 * not know to retry.
 */
practiceAgentRoutes.post(
  '/sessions',
  requireAuth,
  asyncHandler(async (req, res) => {
    const account = accountOf(req);
    takeAccountStart(account.id);
    const body = parseBody(
      z.object({
        workspaceId: z.string().min(1).max(64),
        personaId: z.string().min(1).max(64),
        replaceOpenCall: z.boolean().optional(),
      }),
      req.body,
    );
    const started = await startPracticeCall(account, body);
    res.status(201).json({ success: true, data: started });
  }),
);

practiceAgentRoutes.post(
  '/sessions/:sessionId/end',
  requireAuth,
  asyncHandler(async (req, res) => {
    const body = parseBody(
      z.object({ reason: z.enum(['REP', 'TIME_CAP', 'ERROR', 'CONNECT_FAILED']).default('REP') }),
      req.body ?? {},
    );
    await endPracticeCall(accountOf(req), String(req.params.sessionId), body.reason);
    res.status(204).end();
  }),
);

/** "My calls": persona, date, duration, status. Never a score. */
practiceAgentRoutes.get(
  '/me/sessions',
  requireAuth,
  asyncHandler(async (req, res) => {
    const account = accountOf(req);
    const q = parseBody(
      z.object({
        workspaceId: z.string().min(1).max(64).optional(),
        cursor: z.string().min(1).max(200).optional(),
        limit: z.coerce.number().int().min(1).max(50).default(20),
      }),
      { workspaceId: req.query.workspaceId, cursor: req.query.cursor, limit: req.query.limit },
    );
    const { agent } = await joinedMembership(account, q.workspaceId);
    res.json({ success: true, data: await repCallHistory(agent.id, { cursor: q.cursor, limit: q.limit }) });
  }),
);

/** The after-call card. The simulator polls this while the call is PROCESSING. */
practiceAgentRoutes.get(
  '/sessions/:sessionId',
  requireAuth,
  asyncHandler(async (req, res) => {
    res.json({ success: true, data: await repCallResult(accountOf(req), String(req.params.sessionId)) });
  }),
);

practiceAgentRoutes.post(
  '/sessions/:sessionId/flag',
  requireAuth,
  asyncHandler(async (req, res) => {
    const body = parseBody(
      z.object({
        reasons: z
          .array(z.enum(REP_FLAG_REASONS))
          .min(1)
          .max(4)
          .refine((r) => new Set(r).size === r.length, 'Each reason may be given once.'),
        note: z.string().max(300).optional().nullable(),
      }),
      req.body,
    );
    await flagRepCall(accountOf(req), String(req.params.sessionId), body);
    res.status(204).end();
  }),
);
