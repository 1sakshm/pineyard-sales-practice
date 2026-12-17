import { Router } from 'express';
import { z } from 'zod';
import { ApiError, asyncHandler } from '../lib/errors.js';
import { parseBody } from '../lib/validate.js';
import { practiceOf, practiceRead, practiceWrite } from '../middleware/practiceGate.js';
import { actorFromScope, recordPracticeAudit } from '../services/practiceAudit.js';
import { meSchema, nudgeAgents, nudgePanel, nudgeWindowOf, updateLeadMe } from '../services/practiceNudges.js';

/**
 * The "Needs a nudge" panel, the reminder action, and a lead's own
 * preferences (v2 spec §5.1 `PATCH /me`, §5.8). Lead and super admin, through
 * `practiceGate`.
 *
 * `POST /agents/nudge` is registered on this router, which `app.ts` mounts
 * ahead of the team router, so it is never read as `POST /agents/:agentId`.
 */
export const practiceNudgeRoutes: Router = Router();

const base = '/:workspaceId/practice';

practiceNudgeRoutes.get(
  `${base}/nudges`,
  ...practiceRead,
  asyncHandler(async (req, res) => {
    const { workspaceId, scope } = practiceOf(req);
    const window = nudgeWindowOf(req.query as Record<string, unknown>, scope);
    res.json({ success: true, data: await nudgePanel(workspaceId, scope, window) });
  }),
);

practiceNudgeRoutes.post(
  `${base}/agents/nudge`,
  ...practiceWrite,
  asyncHandler(async (req, res) => {
    const { workspaceId, scope, account, status } = practiceOf(req);
    const body = parseBody(z.object({ agentIds: z.array(z.string().min(1)).min(1).max(500).optional() }), req.body ?? {});
    const result = await nudgeAgents({ workspaceId, scope, sentByAccountId: account.id, agentIds: body.agentIds, status });
    if (result.queued > 0) {
      await recordPracticeAudit({
        workspaceId,
        actor: actorFromScope(account, scope),
        action: 'AGENTS_NUDGED',
        details: { queued: result.queued, skipped: result.skipped.length },
      });
    }
    res.json({ success: true, data: result });
  }),
);

practiceNudgeRoutes.patch(
  `${base}/me`,
  ...practiceWrite,
  asyncHandler(async (req, res) => {
    const { scope } = practiceOf(req);
    if (scope.kind !== 'lead') {
      throw new ApiError(403, 'FORBIDDEN', 'These preferences belong to a sales lead. Pineyard admins have none here.');
    }
    const body = parseBody(meSchema, req.body ?? {});
    res.json({ success: true, data: await updateLeadMe(scope.leadId, body) });
  }),
);
