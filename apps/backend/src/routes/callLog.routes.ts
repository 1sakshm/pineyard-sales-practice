import { Router } from 'express';
import { asyncHandler } from '../lib/errors.js';
import { requireAuth } from '../middleware/auth.js';
import { heavyRoute } from '../middleware/heavyRoute.js';
import { createRateLimiter } from '../middleware/rateLimit.js';
import { requireMembership, workspaceOf } from '../middleware/workspace.js';
import { assertCallLogFilters, callLogDetail, listCallLog, parseCallLogQuery } from '../services/callLog.js';

/**
 * The Calls log, read from this service's own tables. See
 * `src/services/callLog.ts` for what is listed and why.
 *
 * Member-level, like every other read of a workspace's own calls: nothing on a
 * row is sensitive to a MEMBER that an ADMIN should see instead.
 */
export const callLogRoutes: Router = Router();

/**
 * A per-workspace ceiling, keyed on the workspace rather than the caller so
 * its members cannot multiply it between them.
 *
 * Sized for the page's own behaviour: page 1 polls every 12 s — five a minute
 * per open tab — and each expanded row is one detail read. 120 a minute leaves
 * several people room to watch and open calls at once while still bounding a
 * script looping the COUNT. In-process, like every limiter here.
 */
const callLogLimiter = createRateLimiter({
  limit: 120,
  windowMs: 60_000,
  keyOf: (req) => workspaceOf(req).id,
});

callLogRoutes.get(
  '/:workspaceId/call-log',
  requireAuth,
  // After membership: the limiter keys on the resolved workspace, and an
  // unauthenticated caller must not be able to spend a workspace's budget.
  requireMembership(),
  callLogLimiter,
  heavyRoute(async (req, res) => {
    const workspace = workspaceOf(req);
    const query = parseCallLogQuery(req.query as Record<string, unknown>);
    await assertCallLogFilters(workspace.id, query);

    res.json({ success: true, data: await listCallLog(workspace.id, query) });
  }),
);

callLogRoutes.get(
  '/:workspaceId/call-log/:id',
  requireAuth,
  requireMembership(),
  callLogLimiter,
  heavyRoute(async (req, res) => {
    res.json({ success: true, data: await callLogDetail(workspaceOf(req).id, req.params.id!) });
  }),
);
