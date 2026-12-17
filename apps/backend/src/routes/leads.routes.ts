import { once } from 'node:events';
import { Router } from 'express';
import { asyncHandler } from '../lib/errors.js';
import { requireAuth } from '../middleware/auth.js';
import { heavyExport, heavyRoute } from '../middleware/heavyRoute.js';
import { createRateLimiter } from '../middleware/rateLimit.js';
import { requireMembership, workspaceOf } from '../middleware/workspace.js';
import {
  exportFilename,
  leadDetail,
  listLeads,
  parseLeadsQuery,
  prepareLeadsExport,
  streamLeadsExport,
} from '../services/leads.js';

/**
 * The Leads page. See `src/services/leads.ts` for what a lead's bucket is and
 * why the tabs are ordered as they are.
 *
 * Member-level: a MEMBER runs the campaigns and is the person who works these
 * leads, and nothing on a row is sensitive to them.
 */
export const leadRoutes: Router = Router();

/**
 * A per-workspace ceiling on every leads read, keyed on the workspace rather
 * than the caller so its members cannot multiply it between them — the call
 * log's limiter, at the call log's size.
 *
 * Each read is a look at a whole-workspace snapshot (cached 30 s) and an
 * export also reads transcripts, so what this bounds is a script looping the
 * rollup. 120 a minute is far past what paging, switching tab, typing in the
 * search box and opening rows produce, for several people at once.
 * In-process, like every limiter here.
 */
export const LEADS_READ_LIMIT = 120;

const leadsLimiter = createRateLimiter({
  limit: LEADS_READ_LIMIT,
  windowMs: 60_000,
  keyOf: (req) => workspaceOf(req).id,
});

leadRoutes.get(
  '/:workspaceId/leads',
  requireAuth,
  // After membership: the limiter keys on the resolved workspace, and an
  // unauthenticated caller must not be able to spend a workspace's budget.
  requireMembership(),
  leadsLimiter,
  heavyRoute(async (req, res) => {
    const query = parseLeadsQuery(req.query as Record<string, unknown>);
    res.json({ success: true, data: await listLeads(workspaceOf(req).id, query) });
  }),
);

/**
 * The export. Registered before `/leads/:id`, or Express reads `export` as a
 * lead id.
 *
 * Every parameter is checked and the leads selected before the first byte:
 * after the header row a refusal can only be a download cut short, and a
 * mid-stream failure destroys the connection rather than ending it — ending
 * normally would hand the reader a truncated file that opens perfectly well.
 */
leadRoutes.get(
  '/:workspaceId/leads/export',
  requireAuth,
  // After membership: the limiter keys on the resolved workspace, and an
  // unauthenticated caller must not be able to spend a workspace's budget.
  requireMembership(),
  leadsLimiter,
  heavyExport(async (req, res) => {
    const query = parseLeadsQuery(req.query as Record<string, unknown>);
    const prepared = await prepareLeadsExport(workspaceOf(req).id, query);

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${exportFilename(prepared.bucket)}"`);
    // One customer's lead list, leaving through a URL a shared cache has no
    // way to scope. Nothing about it belongs in one.
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.status(200);

    try {
      await streamLeadsExport(prepared, {
        write: (chunk) => res.write(chunk),
        // Raced against `close`: a reader who shuts the tab never drains.
        drain: () => Promise.race([once(res, 'drain'), once(res, 'close')]).then(() => undefined),
        aborted: () => res.destroyed || res.writableEnded,
      });
    } catch (error) {
      res.destroy(error instanceof Error ? error : undefined);
      throw error;
    }

    res.end();
  }),
);

leadRoutes.get(
  '/:workspaceId/leads/:campaignContactId',
  requireAuth,
  // After membership: the limiter keys on the resolved workspace, and an
  // unauthenticated caller must not be able to spend a workspace's budget.
  requireMembership(),
  leadsLimiter,
  heavyRoute(async (req, res) => {
    res.json({ success: true, data: await leadDetail(workspaceOf(req).id, req.params.campaignContactId!) });
  }),
);
