import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { Router, type Request, type RequestHandler } from 'express';
import { fetchRecording, getSession } from '../adapter/vocobase.js';
import { env } from '../lib/env.js';
import { ApiError, asyncHandler } from '../lib/errors.js';
import { prisma } from '../lib/prisma.js';
import { signRecordingToken, verifyRecordingToken } from '../lib/recordingToken.js';
import { readString } from '../lib/upstream.js';
import { createRateLimiter } from '../middleware/rateLimit.js';
import { practiceOf, practiceRead } from '../middleware/practiceGate.js';
import { sessionScopeWhere } from '../services/practiceReview.js';

/**
 * Practice call recordings for leads (v2 spec §5.9, S21/S35).
 *
 * The same design as call-history playback (`calls.routes.ts`, CLAUDE.md
 * "Transcripts and recordings"), for the same reasons: an `<audio>` element
 * cannot send a header, so a gated route mints a two-minute token scoped to
 * one workspace and one practice call, and a token-only route streams the
 * audio through this service. The platform's presigned URL is minted fresh on
 * every request and never leaves the backend — it names the supplier's
 * storage, lives for days and knows nothing about who may listen.
 *
 * The token's call claim is `practice:<id>`, so a practice token can never be
 * replayed against the call-history route (whose ids are upstream call ids)
 * and the reverse.
 *
 * Reps never reach this: both routes sit under the lead API, and the mint runs
 * the full lead scope check (S8 snapshot) before anything is signed.
 */

const TOKEN_TTL_SECS = 120;
const claimOf = (callId: string) => `practice:${callId}`;

const NOT_AVAILABLE = () => new ApiError(404, 'RECORDING_NOT_AVAILABLE', 'There is no recording for this call.');

/**
 * The upstream session's recording URL for a practice call in this workspace,
 * or a refusal. `null` content (`contentPrunedAt`) is final: retention and
 * erasure (S21) take the recording with the transcript.
 */
async function freshRecordingUrl(where: { id: string; workspaceId: string; leadId?: string }): Promise<string> {
  const session = await prisma.practiceSession.findFirst({
    where,
    select: { contentPrunedAt: true, status: true, testSession: { select: { upstreamSessionId: true } } },
  });
  if (!session) throw new ApiError(404, 'NOT_FOUND', 'Practice call not found.');
  if (session.contentPrunedAt || session.status === 'LIVE' || !session.testSession.upstreamSessionId) throw NOT_AVAILABLE();
  const upstream = await getSession(session.testSession.upstreamSessionId);
  const url = upstream ? readString(upstream, ['recording_url', 'recordingUrl']) : null;
  if (!url) throw NOT_AVAILABLE();
  return url;
}

// ---------------------------------------------------------------------------
// The mint (lead / super admin, gated)

export const practiceRecordingRoutes: Router = Router();

practiceRecordingRoutes.get(
  '/:workspaceId/practice/calls/:callId/recording-token',
  ...practiceRead,
  asyncHandler(async (req, res) => {
    const { workspaceId, scope } = practiceOf(req);
    const callId = String(req.params.callId);
    const scoped = sessionScopeWhere(workspaceId, scope);
    await freshRecordingUrl({ id: callId, workspaceId, ...(typeof scoped.leadId === 'string' ? { leadId: scoped.leadId } : {}) });

    if (!env.recordingTokenSecret) {
      console.error('RECORDING_TOKEN_SECRET is not set; recording playback is disabled.');
      throw new ApiError(502, 'UPSTREAM_ERROR', 'Recording playback is not configured on this service.');
    }
    const now = Date.now();
    const token = signRecordingToken({ workspaceId, callId: claimOf(callId) }, env.recordingTokenSecret, now);
    res.setHeader('Cache-Control', 'private, no-store');
    res.json({
      success: true,
      data: {
        url: `/api/workspaces/${encodeURIComponent(workspaceId)}/practice/calls/${encodeURIComponent(callId)}/recording?token=${encodeURIComponent(token)}`,
        expiresAt: new Date(now + TOKEN_TTL_SECS * 1000).toISOString(),
      },
    });
  }),
);

// ---------------------------------------------------------------------------
// The stream (token only; mounted in app.ts ahead of every other /api/workspaces router)

export const practiceRecordingStreamRoutes: Router = Router();

/** Bursty by nature (a scrubbing player issues a run of Range requests), keyed on the path's workspace. */
const streamLimiter = createRateLimiter({
  limit: env.callRecordingRateLimitMax,
  windowMs: 60_000,
  keyOf: (req) => `practice-recording:${String(req.params.workspaceId)}`,
});

/** The token is the whole of the authentication; it names this workspace and this call or it is refused. */
function requireRecordingToken(): RequestHandler {
  return (req: Request, _res, next) => {
    void (async () => {
      const token = typeof req.query.token === 'string' ? req.query.token : '';
      const claims = token ? verifyRecordingToken(token, env.recordingTokenSecret) : null;
      if (!claims || claims.workspaceId !== req.params.workspaceId || claims.callId !== claimOf(String(req.params.callId))) {
        throw new ApiError(401, 'UNAUTHORIZED', 'This recording link is invalid or has expired.');
      }
      const workspace = await prisma.workspace.findUnique({ where: { id: claims.workspaceId }, select: { deletedAt: true } });
      if (!workspace || workspace.deletedAt) {
        throw new ApiError(401, 'UNAUTHORIZED', 'This recording link is invalid or has expired.');
      }
      next();
    })().catch(next);
  };
}

function safeContentType(upstream: string | null): string {
  return upstream && /^audio\//i.test(upstream) ? upstream : 'application/octet-stream';
}

practiceRecordingStreamRoutes.get(
  '/:workspaceId/practice/calls/:callId/recording',
  requireRecordingToken(),
  streamLimiter,
  asyncHandler(async (req, res) => {
    // Re-checked on every request: a call pruned or erased between mint and play is refused.
    const url = await freshRecordingUrl({ id: String(req.params.callId), workspaceId: String(req.params.workspaceId) });
    const range = req.headers.range;
    const upstream = await fetchRecording(url, typeof range === 'string' ? range : undefined);
    if (!upstream.ok && upstream.status !== 206) {
      console.error('Voice platform practice recording fetch failed:', upstream.status);
      throw new ApiError(502, 'UPSTREAM_ERROR', 'The voice platform could not return that recording.');
    }

    const encoded = upstream.headers.get('content-encoding') !== null;
    for (const header of ['content-length', 'content-range'] as const) {
      if (encoded && header === 'content-length') continue;
      const value = upstream.headers.get(header);
      if (value) res.setHeader(header, value);
    }
    res.setHeader('Content-Type', safeContentType(upstream.headers.get('content-type')));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader(
      'Content-Disposition',
      req.query.download === '1' ? 'attachment; filename="practice-call.wav"' : 'inline; filename="practice-call.wav"',
    );
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Accept-Ranges', 'bytes');
    res.status(upstream.status);

    if (!upstream.body) {
      res.end();
      return;
    }
    try {
      await pipeline(Readable.fromWeb(upstream.body as Parameters<typeof Readable.fromWeb>[0]), res);
    } catch {
      // Headers are gone; a destroyed connection is the only honest "the body is short".
      res.destroy();
    }
  }),
);
