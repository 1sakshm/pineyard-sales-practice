import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../lib/prisma.js';
import { ApiError, asyncHandler } from '../../lib/errors.js';
import { parseBody } from '../../lib/validate.js';
import { requireStaffToken } from '../../middleware/adminToken.js';
import { STAFF_ACTOR, STAFF_ACTOR_LABEL, listPracticeAudit, recordPracticeAudit } from '../../services/practiceAudit.js';
import {
  addLead,
  addLeadsBulk,
  leadEntrySchema,
  leadView,
  listLeads,
  MAX_BULK_LEADS,
  patchLead,
  patchLeadSchema,
  purgeLead,
  removeLead,
  resendLeadInvite,
  restoreLead,
  serializeStaffLead,
} from '../../services/practiceLeads.js';
import {
  liveWorkspace,
  patchSettings,
  rescoreUnscored,
  settingsPatchSchema,
  staffBilling,
  staffHealth,
  staffLiveCalls,
  staffPersonas,
  staffView,
} from '../../services/practiceStaff.js';
import { addAgents, assertAddBudget, eraseAgent, MAX_AGENTS_PER_REQUEST } from '../../services/practiceTeam.js';

/**
 * Staff control over Sales Practice (pineyard-voice-admin; v2 spec §6): the
 * workspace's status (OFF / SETUP / LIVE) and limits, its readiness, billing,
 * health and live calls, its audit trail, and the sales leads who run it.
 * Nobody else can turn the product on or create a lead.
 *
 * New payloads are snake_case; the lead rows and the PATCH body keep the
 * camelCase they always had. Every write is in `PracticeAuditLog`.
 */
export const adminPracticeRoutes: Router = Router();
adminPracticeRoutes.use(requireStaffToken);

const ws = '/workspaces/:id/practice';
const idOf = (req: { params: Record<string, string | undefined> }) => String(req.params.id);

// ---------------------------------------------------------------------------
// Settings and the workspace view

adminPracticeRoutes.get(
  ws,
  asyncHandler(async (req, res) => {
    res.json({ success: true, data: await staffView(idOf(req)) });
  }),
);

adminPracticeRoutes.patch(
  ws,
  asyncHandler(async (req, res) => {
    await liveWorkspace(idOf(req));
    const body = parseBody(settingsPatchSchema(), req.body);
    res.json({ success: true, data: await patchSettings(idOf(req), body) });
  }),
);

adminPracticeRoutes.get(
  `${ws}/billing`,
  asyncHandler(async (req, res) => {
    res.json({ success: true, data: await staffBilling(idOf(req)) });
  }),
);

adminPracticeRoutes.get(
  `${ws}/health`,
  asyncHandler(async (req, res) => {
    res.json({ success: true, data: await staffHealth(idOf(req)) });
  }),
);

adminPracticeRoutes.post(
  `${ws}/rescore-unscored`,
  asyncHandler(async (req, res) => {
    res.json({ success: true, data: await rescoreUnscored(idOf(req)) });
  }),
);

adminPracticeRoutes.get(
  `${ws}/live-calls`,
  asyncHandler(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ success: true, data: await staffLiveCalls(idOf(req)) });
  }),
);

adminPracticeRoutes.get(
  `${ws}/personas`,
  asyncHandler(async (req, res) => {
    res.json({ success: true, data: await staffPersonas(idOf(req)) });
  }),
);

adminPracticeRoutes.get(
  `${ws}/audit`,
  asyncHandler(async (req, res) => {
    const workspace = await liveWorkspace(idOf(req));
    const q = parseBody(
      z.object({ cursor: z.string().min(1).max(64).optional(), limit: z.coerce.number().int().min(1).max(100).default(50) }),
      { cursor: req.query.cursor, limit: req.query.limit },
    );
    res.json({ success: true, data: await listPracticeAudit(workspace.id, q) });
  }),
);

// ---------------------------------------------------------------------------
// Sales leads

adminPracticeRoutes.get(
  `${ws}/leads`,
  asyncHandler(async (req, res) => {
    const workspace = await liveWorkspace(idOf(req));
    const { status } = parseBody(z.object({ status: z.enum(['active', 'removed', 'all']).default('all') }), { status: req.query.status });
    res.json({ success: true, data: await listLeads(workspace.id, status) });
  }),
);

adminPracticeRoutes.post(
  `${ws}/leads`,
  asyncHandler(async (req, res) => {
    const workspace = await liveWorkspace(idOf(req));
    const body = parseBody(leadEntrySchema, req.body);
    const { lead, restored, restoredAgents } = await addLead(workspace.id, body);
    res.status(201).json({
      success: true,
      data: { ...(await leadView(workspace.id, lead)), ...(restored ? { restoredAgents } : {}) },
    });
  }),
);

adminPracticeRoutes.post(
  `${ws}/leads/bulk`,
  asyncHandler(async (req, res) => {
    const workspace = await liveWorkspace(idOf(req));
    const { entries } = parseBody(z.object({ entries: z.array(leadEntrySchema).min(1).max(MAX_BULK_LEADS) }), req.body);
    const result = await addLeadsBulk(workspace.id, entries);
    res.status(201).json({
      success: true,
      data: {
        created: result.created.map((l) => serializeStaffLead(l)),
        restored: result.restored.map((l) => serializeStaffLead(l)),
        rejected: result.rejected,
      },
    });
  }),
);

adminPracticeRoutes.patch(
  `${ws}/leads/:leadId`,
  asyncHandler(async (req, res) => {
    const workspace = await liveWorkspace(idOf(req));
    const body = parseBody(patchLeadSchema, req.body);
    const lead = await patchLead(workspace.id, String(req.params.leadId), body);
    res.json({ success: true, data: await leadView(workspace.id, lead) });
  }),
);

adminPracticeRoutes.post(
  `${ws}/leads/:leadId/resend`,
  asyncHandler(async (req, res) => {
    const workspace = await liveWorkspace(idOf(req));
    res.json({ success: true, data: await resendLeadInvite(workspace.id, String(req.params.leadId)) });
  }),
);

adminPracticeRoutes.post(
  `${ws}/leads/:leadId/restore`,
  asyncHandler(async (req, res) => {
    const workspace = await liveWorkspace(idOf(req));
    const { lead, agents } = await restoreLead(workspace.id, String(req.params.leadId));
    res.json({ success: true, data: { lead: await leadView(workspace.id, lead), agents } });
  }),
);

/** Registered before `/leads/:leadId` so `purge` is never read as a lead id. */
adminPracticeRoutes.delete(
  `${ws}/leads/:leadId/purge`,
  asyncHandler(async (req, res) => {
    const workspace = await liveWorkspace(idOf(req));
    await purgeLead(workspace.id, String(req.params.leadId));
    res.status(204).end();
  }),
);

adminPracticeRoutes.delete(
  `${ws}/leads/:leadId`,
  asyncHandler(async (req, res) => {
    const workspace = await liveWorkspace(idOf(req));
    const { moveAgentsTo } = parseBody(z.object({ moveAgentsTo: z.string().min(1).max(64).optional() }), {
      moveAgentsTo: req.query.moveAgentsTo,
    });
    const { lead, movedAgents } = await removeLead(workspace.id, String(req.params.leadId), moveAgentsTo);
    // `lead` keeps the row's own fields at the top level too, so a v1 console reading `data.removedAt` still works.
    const view = await leadView(workspace.id, lead);
    res.json({ success: true, data: { ...view, lead: view, movedAgents } });
  }),
);

// ---------------------------------------------------------------------------
// Agents (staff)

const agentEntrySchema = z.object({ email: z.string().max(320), name: z.string().max(200).nullable().optional() });

/**
 * Every practice agent in the workspace, for the console's Agents panel and its
 * Erase action (S21): agents of removed leads included, erased rows included
 * (anonymised already). Keyset-paged by id within email order.
 */
adminPracticeRoutes.get(
  `${ws}/agents`,
  asyncHandler(async (req, res) => {
    const workspace = await liveWorkspace(idOf(req));
    const q = parseBody(
      z.object({
        status: z.enum(['all', 'active', 'removed', 'INVITED', 'ACTIVE', 'REMOVED']).default('all'),
        leadId: z.string().min(1).max(64).optional(),
        cursor: z.string().min(1).max(64).optional(),
        limit: z.coerce.number().int().min(1).max(200).default(100),
      }),
      { status: req.query.status, leadId: req.query.leadId, cursor: req.query.cursor, limit: req.query.limit },
    );
    const status =
      q.status === 'all'
        ? {}
        : q.status === 'active'
          ? { status: { not: 'REMOVED' as const } }
          : q.status === 'removed'
            ? { status: 'REMOVED' as const }
            : { status: q.status };
    const rows = await prisma.practiceAgent.findMany({
      where: { workspaceId: workspace.id, ...status, ...(q.leadId ? { leadId: q.leadId } : {}) },
      orderBy: [{ email: 'asc' }, { id: 'asc' }],
      ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
      take: q.limit + 1,
      select: {
        id: true,
        email: true,
        name: true,
        status: true,
        leadId: true,
        inviteStatus: true,
        joinedAt: true,
        addedAt: true,
        removedAt: true,
        erasedAt: true,
      },
    });
    const page = rows.slice(0, q.limit);
    res.json({
      success: true,
      data: {
        items: page.map((a) => ({
          id: a.id,
          email: a.email,
          name: a.name,
          status: a.status,
          lead_id: a.leadId,
          invite_status: a.inviteStatus,
          joined_at: a.joinedAt?.toISOString() ?? null,
          added_at: a.addedAt.toISOString(),
          removed_at: a.removedAt?.toISOString() ?? null,
          erased_at: a.erasedAt?.toISOString() ?? null,
        })),
        next_cursor: rows.length > q.limit ? page[page.length - 1]!.id : null,
      },
    });
  }),
);

adminPracticeRoutes.post(
  `${ws}/agents`,
  asyncHandler(async (req, res) => {
    const workspace = await liveWorkspace(idOf(req));
    const body = parseBody(
      z.object({ entries: z.array(agentEntrySchema).min(1).max(MAX_AGENTS_PER_REQUEST), leadId: z.string().min(1) }),
      req.body,
    );
    const lead = await prisma.salesLead.findFirst({ where: { id: body.leadId, workspaceId: workspace.id, removedAt: null, role: 'LEAD' } });
    if (!lead) throw new ApiError(404, 'NOT_FOUND', 'Sales lead not found.');
    if (!(await prisma.practiceSettings.findUnique({ where: { workspaceId: workspace.id } }))) {
      throw new ApiError(409, 'PRACTICE_NOT_ENABLED', 'Set Sales Practice up for this workspace before adding agents.');
    }
    await assertAddBudget(workspace.id, body.entries.map((e) => e.email));
    const result = await addAgents({
      workspaceId: workspace.id,
      leadId: lead.id,
      scope: { kind: 'super_admin', leadId: null },
      entries: body.entries,
      // The console has no account; the column records who added the row, so it gets the console's label.
      addedByAccountId: STAFF_ACTOR_LABEL,
    });
    if (result.added.length || result.restored.length) {
      await recordPracticeAudit({
        workspaceId: workspace.id,
        actor: STAFF_ACTOR,
        action: 'AGENTS_ADDED',
        targetType: 'lead',
        targetId: lead.id,
        details: { added: result.added.length, restored: result.restored.length, rejected: result.rejected.length },
      });
    }
    res.status(201).json({ success: true, data: result });
  }),
);

adminPracticeRoutes.post(
  `${ws}/agents/:agentId/erase`,
  asyncHandler(async (req, res) => {
    const workspace = await liveWorkspace(idOf(req));
    const agent = await prisma.practiceAgent.findFirst({ where: { id: String(req.params.agentId), workspaceId: workspace.id } });
    if (!agent) throw new ApiError(404, 'NOT_FOUND', 'Sales agent not found.');
    const result = await eraseAgent(agent);
    await recordPracticeAudit({
      workspaceId: workspace.id,
      actor: STAFF_ACTOR,
      action: 'AGENT_ERASED',
      targetType: 'agent',
      targetId: agent.id,
      details: { sessions: result.sessions },
    });
    res.json({ success: true, data: result });
  }),
);
