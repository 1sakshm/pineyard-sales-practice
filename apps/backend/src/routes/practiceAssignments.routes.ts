import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../lib/errors.js';
import { parseBody } from '../lib/validate.js';
import { practiceOf, practiceRead, practiceWrite } from '../middleware/practiceGate.js';
import { actorFromScope, recordPracticeAudit } from '../services/practiceAudit.js';
import {
  assignmentDetail,
  cancelAssignment,
  createAssignment,
  createAssignmentSchema,
  listAssignments,
  updateAssignment,
  updateAssignmentSchema,
} from '../services/practiceAssignments.js';

/**
 * Assignments (v2 spec §5.7), for leads and super admins. Mounted on
 * `/api/workspaces`; every route goes through `practiceGate` (auth, scope,
 * OFF → 404) and the account-keyed limiter before the handler.
 */
export const practiceAssignmentRoutes: Router = Router();

const base = '/:workspaceId/practice/assignments';

const listQuery = z.object({
  status: z.enum(['open', 'overdue', 'completed', 'cancelled', 'all']).default('open'),
  agentId: z.string().min(1).optional(),
  personaId: z.string().min(1).optional(),
});

practiceAssignmentRoutes.get(
  base,
  ...practiceRead,
  asyncHandler(async (req, res) => {
    const { workspaceId, scope } = practiceOf(req);
    const q = parseBody(listQuery, { status: req.query.status, agentId: req.query.agentId, personaId: req.query.personaId });
    res.json({ success: true, data: await listAssignments(workspaceId, scope, q) });
  }),
);

practiceAssignmentRoutes.post(
  base,
  ...practiceWrite,
  asyncHandler(async (req, res) => {
    const { workspaceId, scope, account } = practiceOf(req);
    const body = parseBody(createAssignmentSchema, req.body);
    const created = await createAssignment({ workspaceId, scope, account, body });
    await recordPracticeAudit({
      workspaceId,
      actor: actorFromScope(account, scope),
      action: 'ASSIGNMENT_CREATED',
      targetType: 'assignment',
      targetId: created.id,
      details: { personaId: created.personaId, agents: created.agents, dueAt: created.dueAt },
    });
    res.status(201).json({ success: true, data: created });
  }),
);

practiceAssignmentRoutes.get(
  `${base}/:assignmentId`,
  ...practiceRead,
  asyncHandler(async (req, res) => {
    const { workspaceId, scope } = practiceOf(req);
    res.json({ success: true, data: await assignmentDetail(workspaceId, scope, String(req.params.assignmentId)) });
  }),
);

practiceAssignmentRoutes.patch(
  `${base}/:assignmentId`,
  ...practiceWrite,
  asyncHandler(async (req, res) => {
    const { workspaceId, scope, account } = practiceOf(req);
    const body = parseBody(updateAssignmentSchema, req.body);
    const id = String(req.params.assignmentId);
    const { before, after } = await updateAssignment(workspaceId, scope, id, body);
    await recordPracticeAudit({
      workspaceId,
      actor: actorFromScope(account, scope),
      action: 'ASSIGNMENT_UPDATED',
      targetType: 'assignment',
      targetId: id,
      details: {
        before: { dueAt: before.dueAt, targetCalls: before.targetCalls, targetPasses: before.targetPasses, targetScore: before.targetScore },
        after: { dueAt: after.dueAt, targetCalls: after.targetCalls, targetPasses: after.targetPasses, targetScore: after.targetScore },
      },
    });
    res.json({ success: true, data: await assignmentDetail(workspaceId, scope, id) });
  }),
);

practiceAssignmentRoutes.delete(
  `${base}/:assignmentId`,
  ...practiceWrite,
  asyncHandler(async (req, res) => {
    const { workspaceId, scope, account } = practiceOf(req);
    const id = String(req.params.assignmentId);
    const { changed } = await cancelAssignment(workspaceId, scope, id);
    if (changed) {
      await recordPracticeAudit({
        workspaceId,
        actor: actorFromScope(account, scope),
        action: 'ASSIGNMENT_CANCELLED',
        targetType: 'assignment',
        targetId: id,
      });
    }
    res.status(204).end();
  }),
);
