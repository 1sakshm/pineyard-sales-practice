import { Router } from 'express';
import { CampaignStatus } from '@prisma/client';
import { z } from 'zod';
import { requireApiKey } from '../middleware/apiKey.js';
import { workspaceOf } from '../middleware/workspace.js';
import { ApiError, asyncHandler, fail } from '../lib/errors.js';
import { prisma } from '../lib/prisma.js';
import { parseBody } from '../lib/validate.js';
import { apiWriteLimiter } from '../lib/writeLimiter.js';
import {
  campaignForIntake,
  ingestLeads,
  recordLeadDelivery,
  refusalAlreadyLogged,
} from '../services/leadIntake.js';

/**
 * The public API, for a customer's own integrations: authenticated by a
 * workspace API key rather than a Clerk session, and scoped to the key's
 * workspace by `requireApiKey` exactly as a member's routes are scoped by
 * membership.
 */
export const publicApiRoutes: Router = Router();

// Once, for the whole router, rather than per route: an endpoint added below
// is authenticated whether or not its author remembered to ask.
publicApiRoutes.use(requireApiKey());

const listQuery = z.object({ status: z.enum(CampaignStatus).optional() });

/**
 * Deliberately narrow, and an allow-list: an integration needs a campaign's id
 * and whether it is live, not its dialing configuration — and a field added
 * to the dashboard's projection must not reach a third party by default.
 */
publicApiRoutes.get(
  '/campaigns',
  asyncHandler(async (req, res) => {
    const { status } = parseBody(listQuery, req.query);
    const rows = await prisma.campaign.findMany({
      where: { workspaceId: workspaceOf(req).id, ...(status ? { status } : {}) },
      select: { id: true, name: true, status: true, type: true, totalContacts: true, createdAt: true },
      // The id breaks ties, so two campaigns made in one millisecond keep one order.
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    res.json({ success: true, data: { campaigns: rows } });
  }),
);

/**
 * Pushes up to a thousand leads onto one campaign's queue.
 *
 * The keyed door to `ingestLeads`, which owns everything after the campaign
 * is found — the refusals, the parse, the writes and the auto-resume — so this
 * route and the secret intake URL take a lead by one rule.
 */
publicApiRoutes.post(
  '/campaigns/:campaignId/leads',
  // After the router's key check, so an unauthenticated caller cannot spend
  // a workspace's write budget — the API's own, not the dashboard's.
  apiWriteLimiter,
  asyncHandler(async (req, res) => {
    const campaign = await campaignForIntake(workspaceOf(req).id, req.params.campaignId!);
    try {
      const data = await ingestLeads({ campaign, body: req.body, via: 'KEY' });
      res.json({ success: true, data });
    } catch (error) {
      // The integration is still told no, but the refusal is logged on the
      // campaign as well: whoever is asked "why did my leads not arrive" is
      // looking at the campaign page, not at the integration's error log.
      if (error instanceof ApiError && !refusalAlreadyLogged(error)) {
        await recordLeadDelivery({ campaignId: campaign.id, via: 'KEY', firstReason: error.code });
      }
      throw error;
    }
  }),
);

// Last, and terminal: a path no route above claims ends here. Without this a
// request the key check admitted — carrying a workspace and no account —
// would fall out of the router and on into `clerkMiddleware()` and the `/api`
// mounts behind it, to end in Express's HTML 404. Nothing a key authenticated
// may reach the session side, and an integration reads JSON, not a page.
publicApiRoutes.use((_req, res) => {
  fail(res, 404, 'NOT_FOUND', 'No such endpoint.');
});
