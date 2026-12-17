import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../lib/errors.js';
import { parseBody } from '../../lib/validate.js';
import { requireStaffToken } from '../../middleware/adminToken.js';
import { platformState, staffRescoreBackfill } from '../../services/practiceStaff.js';

/**
 * Platform-wide Sales Practice for the staff console (v2 spec §6): the kill
 * switch and start throttle beside the "on" pill, the console overview card,
 * and the Sales Practice row on /concurrency (`live_call_cap_total` against
 * `max_concurrent` is the overcommit staff are looking for). Also the
 * scoring-rules backfill, for one workspace or every workspace with calls left
 * on the old rules.
 */
export const adminPracticePlatformRoutes: Router = Router();
adminPracticePlatformRoutes.use(requireStaffToken);

adminPracticePlatformRoutes.get(
  '/practice/platform',
  asyncHandler(async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ success: true, data: await platformState() });
  }),
);

adminPracticePlatformRoutes.post(
  '/practice/rescore-backfill',
  asyncHandler(async (req, res) => {
    const body = parseBody(
      z.object({ workspaceId: z.string().min(1).max(64).optional(), upgradePersonas: z.boolean().optional() }).strict(),
      req.body ?? {},
    );
    res.json({ success: true, data: await staffRescoreBackfill(body) });
  }),
);
