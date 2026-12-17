import { Router } from 'express';
import { ApiError, asyncHandler } from '../lib/errors.js';
import { requireAuth } from '../middleware/auth.js';
import { heavyRoute } from '../middleware/heavyRoute.js';
import { createRateLimiter } from '../middleware/rateLimit.js';
import { requireMembership, workspaceOf } from '../middleware/workspace.js';
import { buildCampaignInsights, type InsightsQuery } from '../services/campaignInsights.js';

/**
 * The campaign Analytics tab's report.
 *
 * Any member, following the other analytics reads: a MEMBER running the
 * campaign is exactly the person who needs to know how it is going, and
 * nothing in an aggregate over the workspace's own calls is ADMIN-only.
 *
 * Contract: docs/plans/2026-09-29-campaign-insights-design.md §3.1.
 */
export const campaignInsightsRoutes: Router = Router();

const MAX_QUERY_LENGTH = 120;

/**
 * A per-workspace ceiling, keyed on the workspace rather than the caller so
 * its members cannot multiply it between them.
 *
 * Sized for the tab's own behaviour: it polls every 30 s — two reads a minute
 * per open tab — plus a read per segment or category picked. 120 a minute
 * leaves dozens of viewers room while still bounding a script looping it:
 * the cache already caps rebuilds at one per campaign a minute, and this caps
 * what is left. In-process, like every limiter here.
 */
const insightsLimiter = createRateLimiter({
  limit: 120,
  windowMs: 60_000,
  keyOf: (req) => workspaceOf(req).id,
});

/**
 * The three optional parameters, lightly checked. Each names a field or a
 * value — free text the report only ever compares against — so the one rule
 * is that it is a single string of bounded length. A blank value is absent.
 */
function parseQuery(raw: Record<string, unknown>): InsightsQuery {
  const out: InsightsQuery = {};
  for (const name of ['segmentA', 'segmentB', 'category'] as const) {
    const value = raw[name];
    if (value === undefined) continue;
    if (typeof value !== 'string') {
      throw new ApiError(400, 'VALIDATION_ERROR', `${name} must be given at most once.`);
    }
    const trimmed = value.trim();
    if (trimmed.length > MAX_QUERY_LENGTH) {
      throw new ApiError(400, 'VALIDATION_ERROR', `${name} must be ${MAX_QUERY_LENGTH} characters or fewer.`);
    }
    if (trimmed) out[name] = trimmed;
  }
  return out;
}

campaignInsightsRoutes.get(
  '/:workspaceId/campaigns/:campaignId/insights',
  requireAuth,
  // After membership: the limiter keys on the resolved workspace, and an
  // unauthenticated caller must not be able to spend a workspace's budget.
  requireMembership(),
  insightsLimiter,
  heavyRoute(async (req, res) => {
    const workspace = workspaceOf(req);
    const query = parseQuery(req.query as Record<string, unknown>);

    const data = await buildCampaignInsights(workspace.id, req.params.campaignId, query);

    res.json({ success: true, data });
  }),
);
