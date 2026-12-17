import { Router, type Request } from 'express';
import { z } from 'zod';
import { ApiError, asyncHandler } from '../lib/errors.js';
import { parseBody } from '../lib/validate.js';
import { requireAuth } from '../middleware/auth.js';
import { createRateLimiter } from '../middleware/rateLimit.js';
import { practiceGate, practiceHeavy, practiceOf, practiceRead, practiceWrite } from '../middleware/practiceGate.js';
import type { ManagerScope } from '../services/practiceAccess.js';
import { actorFromScope } from '../services/practiceAudit.js';
import { retryPracticeScore } from '../services/practiceFinalize.js';
import { backfillStatus, requeueFailed, runBackfill } from '../services/practiceBackfill.js';
import {
  agentForReport,
  agentReport,
  agreementReport,
  bestExamples,
  callDetail,
  callNeighbors,
  callsList,
  CALLS_PAGE_MAX,
  callStatus,
  exportCsv,
  gapsReport,
  leaderboardReport,
  overviewReport,
  scorecardChanges,
  sessionForManager,
  type CallQuery,
  type ReportFilters,
} from '../services/practiceReports.js';

/**
 * Sales Practice reports and calls for leads and super admins (v2 §5.4–5.5),
 * under `/api/workspaces/:workspaceId/practice/*`. Every route is behind the
 * practice gate and a limiter keyed on the caller AND the workspace (S12/S23).
 *
 * The call view's polling has its own budget (S23): `GET /calls/:id/status`
 * is a few columns and is limited separately, so a page left open polling
 * cannot spend the caller's read budget for every other report.
 */
export const practiceReportsRoutes: Router = Router();

const base = '/:workspaceId/practice';
const DEFAULT_WINDOW_DAYS = 30;
const MAX_WINDOW_DAYS = 366;

const pollLimiter = createRateLimiter({
  limit: 120,
  windowMs: 60_000,
  keyOf: (req) => `practice:poll:${req.account?.id ?? req.ip}:${String(req.params.workspaceId)}`,
});
const practicePoll = [requireAuth, practiceGate({ allowViewer: true }), pollLimiter];

const flag = z.enum(['true', 'false']).optional();

const filterSchema = z.object({
  from: z.string().datetime({ offset: true }).optional(),
  to: z.string().datetime({ offset: true }).optional(),
  personaId: z.string().min(1).max(64).optional(),
  difficulty: z.enum(['EASY', 'MEDIUM', 'HARD']).optional(),
  agentId: z.string().min(1).max(64).optional(),
  leadId: z.string().min(1).max(64).optional(),
  versions: z.enum(['all', 'latest']).optional(),
});

/** Report filters; a lead is always pinned to their own team whatever `leadId` they send. */
export function reportFilters(query: unknown, scope: Pick<ManagerScope, 'kind' | 'leadId'>, now: Date = new Date()): ReportFilters {
  const q = parseBody(filterSchema, query);
  const to = q.to ? new Date(q.to) : now;
  const from = q.from ? new Date(q.from) : new Date(to.getTime() - DEFAULT_WINDOW_DAYS * 86_400_000);
  if (from >= to) throw new ApiError(400, 'VALIDATION_ERROR', 'from must be before to.');
  if (to.getTime() - from.getTime() > MAX_WINDOW_DAYS * 86_400_000) {
    throw new ApiError(400, 'VALIDATION_ERROR', `The date range may be at most ${MAX_WINDOW_DAYS} days.`);
  }
  return {
    from,
    to,
    personaId: q.personaId,
    difficulty: q.difficulty,
    agentId: q.agentId,
    leadId: scope.kind === 'lead' ? scope.leadId : (q.leadId ?? null),
    versions: q.versions,
  };
}

const callQuerySchema = z.object({
  scoreStatus: z.enum(['PENDING', 'SCORED', 'TOO_SHORT', 'FAILED']).optional(),
  missed: z
    .string()
    .max(200)
    .regex(/^[^:]+:.+$/, 'missed must be <personaId>:<key>')
    .optional(),
  result: z.enum(['passed', 'not_passed', 'must_pass_missed']).optional(),
  minScore: z.coerce.number().int().min(0).max(100).optional(),
  maxScore: z.coerce.number().int().min(0).max(100).optional(),
  minDurationSecs: z.coerce.number().int().min(0).max(86_400).optional(),
  sort: z.enum(['startedAt', '-startedAt', 'score', '-score', 'duration', '-duration']).optional(),
  needsReview: flag,
  reviewed: flag,
  flagged: flag,
  hideTooShort: flag,
  assignmentId: z.string().min(1).max(64).optional(),
});

export function callQuery(query: unknown): CallQuery {
  const q = parseBody(callQuerySchema, query);
  if (q.minScore !== undefined && q.maxScore !== undefined && q.minScore > q.maxScore) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'minScore must not be above maxScore.');
  }
  const at = q.missed?.indexOf(':') ?? -1;
  return {
    scoreStatus: q.scoreStatus,
    missed: q.missed ? { personaId: q.missed.slice(0, at), key: q.missed.slice(at + 1) } : undefined,
    result: q.result,
    minScore: q.minScore,
    maxScore: q.maxScore,
    minDurationSecs: q.minDurationSecs,
    sort: q.sort,
    needsReview: q.needsReview === 'true' || undefined,
    reviewed: q.reviewed === undefined ? undefined : q.reviewed === 'true',
    flagged: q.flagged === 'true' || undefined,
    hideTooShort: q.hideTooShort === 'true' || undefined,
    assignmentId: q.assignmentId,
  };
}

const pageSchema = z.object({
  page: z.coerce.number().int().min(1).max(CALLS_PAGE_MAX).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

const callIdOf = (req: Request) => String(req.params.callId);

// ---------------------------------------------------------------------------
// Reports (C3-C9)

practiceReportsRoutes.get(
  `${base}/overview`,
  ...practiceRead,
  asyncHandler(async (req, res) => {
    const { workspaceId, scope } = practiceOf(req);
    res.json({ success: true, data: await overviewReport(workspaceId, reportFilters(req.query, scope), scope) });
  }),
);

practiceReportsRoutes.get(
  `${base}/leaderboard`,
  ...practiceRead,
  asyncHandler(async (req, res) => {
    const { workspaceId, scope } = practiceOf(req);
    res.json({ success: true, data: await leaderboardReport(workspaceId, reportFilters(req.query, scope)) });
  }),
);

practiceReportsRoutes.get(
  `${base}/gaps`,
  ...practiceRead,
  asyncHandler(async (req, res) => {
    const { workspaceId, scope } = practiceOf(req);
    const { groupBy } = parseBody(z.object({ groupBy: z.enum(['persona', 'question']).default('persona') }), { groupBy: req.query.groupBy });
    res.json({ success: true, data: await gapsReport(workspaceId, reportFilters(req.query, scope), groupBy) });
  }),
);

practiceReportsRoutes.get(
  `${base}/scorecard-changes`,
  ...practiceRead,
  asyncHandler(async (req, res) => {
    const { workspaceId, scope } = practiceOf(req);
    res.json({ success: true, data: await scorecardChanges(workspaceId, reportFilters(req.query, scope)) });
  }),
);

practiceReportsRoutes.get(
  `${base}/agreement`,
  ...practiceRead,
  asyncHandler(async (req, res) => {
    const { workspaceId, scope } = practiceOf(req);
    res.json({ success: true, data: await agreementReport(workspaceId, reportFilters(req.query, scope)) });
  }),
);

practiceReportsRoutes.get(
  `${base}/agents/:agentId`,
  ...practiceRead,
  asyncHandler(async (req, res) => {
    const { workspaceId, scope } = practiceOf(req);
    const agent = await agentForReport(workspaceId, String(req.params.agentId), scope);
    res.json({ success: true, data: await agentReport(workspaceId, agent, reportFilters(req.query, scope), scope) });
  }),
);

// Learn from the best: lead-facing only (reps stay blind; this is never on /api/practice).
practiceReportsRoutes.get(
  `${base}/personas/:personaId/best-examples`,
  ...practiceRead,
  asyncHandler(async (req, res) => {
    const { workspaceId, scope } = practiceOf(req);
    res.json({ success: true, data: await bestExamples(workspaceId, String(req.params.personaId), scope) });
  }),
);

// ---------------------------------------------------------------------------
// Calls

practiceReportsRoutes.get(
  `${base}/calls`,
  ...practiceRead,
  asyncHandler(async (req, res) => {
    const { workspaceId, scope } = practiceOf(req);
    const { page, limit } = parseBody(pageSchema, { page: req.query.page, limit: req.query.limit });
    const data = await callsList(workspaceId, reportFilters(req.query, scope), { ...callQuery(req.query), page, limit });
    res.json({ success: true, data });
  }),
);

practiceReportsRoutes.post(
  `${base}/calls/rescore`,
  ...practiceHeavy,
  asyncHandler(async (req, res) => {
    const { workspaceId, scope } = practiceOf(req);
    const body = parseBody(z.object({ callIds: z.array(z.string().min(1).max(64)).min(1).max(200).optional() }), req.body ?? {});
    const where = { workspaceId, isLeadTest: false, ...(scope.leadId ? { leadId: scope.leadId } : {}) };
    res.json({ success: true, data: await requeueFailed(where, body.callIds ? [...new Set(body.callIds)] : undefined) });
  }),
);

practiceReportsRoutes.get(
  `${base}/calls/:callId`,
  ...practiceRead,
  asyncHandler(async (req, res) => {
    const { workspaceId, scope } = practiceOf(req);
    const detail = await callDetail(workspaceId, callIdOf(req), scope);
    if (!detail) throw new ApiError(404, 'NOT_FOUND', 'Practice call not found.');
    res.json({ success: true, data: detail });
  }),
);

practiceReportsRoutes.get(
  `${base}/calls/:callId/status`,
  ...practicePoll,
  asyncHandler(async (req, res) => {
    const { workspaceId, scope } = practiceOf(req);
    const status = await callStatus(workspaceId, callIdOf(req), scope);
    if (!status) throw new ApiError(404, 'NOT_FOUND', 'Practice call not found.');
    res.setHeader('Cache-Control', 'private, no-store');
    res.json({ success: true, data: status });
  }),
);

practiceReportsRoutes.get(
  `${base}/calls/:callId/neighbors`,
  ...practiceRead,
  asyncHandler(async (req, res) => {
    const { workspaceId, scope } = practiceOf(req);
    await sessionForManager(workspaceId, callIdOf(req), scope);
    const data = await callNeighbors(workspaceId, reportFilters(req.query, scope), callQuery(req.query), callIdOf(req));
    res.json({ success: true, data });
  }),
);

practiceReportsRoutes.post(
  `${base}/calls/:callId/rescore`,
  ...practiceWrite,
  asyncHandler(async (req, res) => {
    const { workspaceId, scope } = practiceOf(req);
    const session = await sessionForManager(workspaceId, callIdOf(req), scope);
    await retryPracticeScore(session);
    res.json({ success: true, data: await callDetail(workspaceId, session.id, scope) });
  }),
);

// ---------------------------------------------------------------------------
// Re-score backfill (rules 1 → 2; workspace-wide)

practiceReportsRoutes.get(
  `${base}/rescore-backfill`,
  ...practiceRead,
  asyncHandler(async (req, res) => {
    const { workspaceId } = practiceOf(req);
    res.json({ success: true, data: await backfillStatus(workspaceId) });
  }),
);

practiceReportsRoutes.post(
  `${base}/rescore-backfill`,
  ...practiceHeavy,
  asyncHandler(async (req, res) => {
    const { workspaceId, scope, account } = practiceOf(req);
    const body = parseBody(z.object({ upgradePersonas: z.boolean().optional() }), req.body ?? {});
    const result = await runBackfill(workspaceId, { upgradePersonas: body.upgradePersonas, actor: actorFromScope(account, scope) });
    res.json({ success: true, data: { rescored: result.rescored, skipped: result.skipped, remaining: result.remaining } });
  }),
);

// ---------------------------------------------------------------------------
// Export (heavy). An unknown kind is a 400, never a 500 (S22).

const exportSchema = z.object({
  kind: z.enum(['leaderboard', 'agents', 'calls', 'gaps', 'agent']).default('leaderboard'),
  groupBy: z.enum(['persona', 'question']).optional(),
});

practiceReportsRoutes.get(
  `${base}/export`,
  ...practiceHeavy,
  asyncHandler(async (req, res) => {
    const { workspaceId, scope } = practiceOf(req);
    const { kind, groupBy } = parseBody(exportSchema, { kind: req.query.kind, groupBy: req.query.groupBy });
    const filters = reportFilters(req.query, scope);
    if (kind === 'agent') {
      if (!filters.agentId) throw new ApiError(400, 'VALIDATION_ERROR', 'agentId is required for kind=agent.');
      await agentForReport(workspaceId, filters.agentId, scope);
    }
    const { csv, truncated } = await exportCsv(workspaceId, kind, filters, { ...callQuery(req.query), groupBy });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="sales-practice-${kind}.csv"`);
    res.setHeader('Cache-Control', 'private, no-store');
    // Cross-origin (dashboard → API): the browser hides a header it was not told it may read.
    res.setHeader('Access-Control-Expose-Headers', 'X-Truncated, Content-Disposition');
    if (truncated) res.setHeader('X-Truncated', 'true');
    res.send(csv);
  }),
);
