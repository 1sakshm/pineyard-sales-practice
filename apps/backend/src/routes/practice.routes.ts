import { Router, type Request } from 'express';
import { z } from 'zod';
import type { Account } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { ApiError, asyncHandler } from '../lib/errors.js';
import { parseBody } from '../lib/validate.js';
import { practiceOf, practiceRead, practiceWrite } from '../middleware/practiceGate.js';
import { practiceContext } from '../services/practiceContext.js';
import type { ManagerScope } from '../services/practiceAccess.js';
import {
  addAgents,
  agentInScope,
  agentsBasic,
  assertAddBudget,
  eraseAgent,
  MAX_AGENTS_PER_REQUEST,
  moveAgents,
  removeAgent,
  renameAgent,
  resendAgentInvite,
  restoreAgent,
  serializeAgent,
} from '../services/practiceTeam.js';
import { actorFromScope, recordPracticeAudit } from '../services/practiceAudit.js';
import { agentsReport, type ReportFilters } from '../services/practiceReports.js';

/**
 * Sales Practice in the dashboard (`/api/workspaces/:workspaceId/practice/*`)
 * — for sales leads and Pineyard super admins, NOT for workspace members as such
 * (Combined PRD, "Users, roles and permissions"). A lead sees and acts on
 * their own team; a super admin on every team, and may filter by `leadId`.
 *
 * Membership middleware is deliberately absent: a sales lead usually holds no
 * workspace role at all. `practiceGate` resolves the caller instead.
 */
export const practiceRoutes: Router = Router();

const base = '/:workspaceId/practice';
const DEFAULT_WINDOW_DAYS = 30;
const MAX_WINDOW_DAYS = 366;

interface Gate {
  account: Account;
  workspaceId: string;
  scope: ManagerScope;
}

/**
 * The caller's gate context. The gate itself is the `practiceGate()`
 * middleware in `read` / `write` (S12/S23: authorization BEFORE the limiter,
 * which is keyed on account + workspace; S14: super-admin writes audited).
 * Kept as a function so the route bodies read as they always did.
 */
async function practiceGate(req: Request): Promise<Gate> {
  const { account, workspaceId, scope } = practiceOf(req);
  return { account, workspaceId, scope };
}

const read = practiceRead;
const write = practiceWrite;

const filterSchema = z.object({
  from: z.string().datetime({ offset: true }).optional(),
  to: z.string().datetime({ offset: true }).optional(),
  personaId: z.string().min(1).optional(),
  difficulty: z.enum(['EASY', 'MEDIUM', 'HARD']).optional(),
  agentId: z.string().min(1).optional(),
  leadId: z.string().min(1).optional(),
});

/** Filters; a lead is always pinned to their own team whatever `leadId` they send. */
export function filtersFor(query: unknown, scope: ManagerScope, now: Date = new Date()): ReportFilters {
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
    leadId: scope.kind === 'lead' ? scope.leadId : q.leadId ?? null,
  };
}

// ---------------------------------------------------------------------------
// Who am I here, and the settings (read-only: limits are set by Pineyard staff).

practiceRoutes.get(
  `${base}/context`,
  ...read,
  asyncHandler(async (req, res) => {
    res.json({ success: true, data: await practiceContext(practiceOf(req)) });
  }),
);

// ---------------------------------------------------------------------------
// Personas, voices, the library, scorecard templates, lead test calls and
// PATCH /settings live in practicePersonas.routes.ts (be-personas).

// ---------------------------------------------------------------------------
// Sales agents (C2)

/** Totals for an agent with no calls in the window (or none the report returned). */
const EMPTY_TOTALS = {
  testCalls: 0,
  scoredCalls: 0,
  practiceSecs: 0,
  averageScore: null,
  bestScore: null,
  passRate: null,
  trend: null,
  lastActiveAt: null,
  credits: null,
};

const agentListQuery = z.object({
  fields: z.enum(['basic']).optional(),
  includeRemoved: z.enum(['true', 'false']).optional(),
  leadId: z.string().min(1).optional(),
});

/**
 * The team (§5.3). `?fields=basic` is the picker list (no stats, B16).
 * Without it, each agent with its totals in the filter window: the totals come
 * from the reports service (SQL aggregates, be-reports); the rows are read
 * here so they carry every invite / join / erase field. REMOVED agents are
 * left out unless `includeRemoved=true`.
 */
practiceRoutes.get(
  `${base}/agents`,
  ...read,
  asyncHandler(async (req, res) => {
    const { workspaceId, scope } = await practiceGate(req);
    const q = parseBody(agentListQuery, req.query);
    const includeRemoved = q.includeRemoved === 'true';
    const leadId = scope.kind === 'lead' ? scope.leadId : q.leadId ?? null;
    if (q.fields === 'basic') {
      res.json({ success: true, data: await agentsBasic(workspaceId, leadId, includeRemoved) });
      return;
    }
    const [report, agents] = await Promise.all([
      agentsReport(workspaceId, filtersFor(req.query, scope)),
      prisma.practiceAgent.findMany({
        where: { workspaceId, ...(leadId ? { leadId } : {}), ...(includeRemoved ? {} : { status: { not: 'REMOVED' } }) },
        include: { lead: { select: { email: true } } },
        orderBy: [{ addedAt: 'desc' }, { id: 'asc' }],
      }),
    ]);
    const totals = new Map((report as Array<{ id: string; totals: unknown }>).map((r) => [r.id, r.totals]));
    res.json({
      success: true,
      data: agents.map((a) => ({ ...serializeAgent(a, a.lead?.email ?? null), totals: totals.get(a.id) ?? EMPTY_TOTALS })),
    });
  }),
);

const addAgentsSchema = z
  .object({
    entries: z
      .array(z.object({ email: z.string().max(320), name: z.string().max(200).optional().nullable() }))
      .max(MAX_AGENTS_PER_REQUEST)
      .optional(),
    /** v1 shape, still accepted. */
    emails: z.array(z.string().max(320)).max(MAX_AGENTS_PER_REQUEST).optional(),
    leadId: z.string().min(1).optional(),
  })
  .refine((b) => (b.entries?.length ?? 0) + (b.emails?.length ?? 0) > 0, 'Add at least one email.')
  .refine(
    (b) => (b.entries?.length ?? 0) + (b.emails?.length ?? 0) <= MAX_AGENTS_PER_REQUEST,
    `At most ${MAX_AGENTS_PER_REQUEST} at a time.`,
  );

/**
 * Add agents. Rows commit first, inside the seat check (S9); invitations are
 * queued, never sent in the request (S24). A row on another lead's team is
 * NOT_AVAILABLE, never ALREADY_ADDED (S15).
 */
practiceRoutes.post(
  `${base}/agents`,
  ...write,
  asyncHandler(async (req, res) => {
    const { workspaceId, scope, account } = await practiceGate(req);
    const body = parseBody(addAgentsSchema, req.body);
    let leadId: string | null = scope.leadId;
    if (scope.kind === 'super_admin') {
      if (!body.leadId) throw new ApiError(400, 'VALIDATION_ERROR', 'Choose the sales lead these agents report to.');
      const lead = await prisma.salesLead.findFirst({ where: { id: body.leadId, workspaceId, removedAt: null, role: 'LEAD' } });
      if (!lead) throw new ApiError(404, 'NOT_FOUND', 'Sales lead not found.');
      leadId = lead.id;
    }
    const entries = [...(body.entries ?? []), ...(body.emails ?? []).map((email) => ({ email }))];
    await assertAddBudget(workspaceId, entries.map((e) => e.email));
    const result = await addAgents({ workspaceId, leadId, scope, entries, addedByAccountId: account.id });
    if (result.added.length || result.restored.length) {
      await recordPracticeAudit({
        workspaceId,
        actor: actorFromScope(account, scope),
        action: 'AGENTS_ADDED',
        targetType: 'LEAD',
        ...(leadId ? { targetId: leadId } : {}),
        details: { added: result.added.length, restored: result.restored.length, rejected: result.rejected.length },
      });
    }
    res.status(201).json({ success: true, data: result });
  }),
);

// GET /agents/:agentId (the agent report) lives in practiceReports.routes.ts (be-reports).

practiceRoutes.post(
  `${base}/agents/:agentId/resend`,
  ...write,
  asyncHandler(async (req, res) => {
    const { workspaceId, scope } = await practiceGate(req);
    const agent = await agentInScope(workspaceId, String(req.params.agentId), scope.leadId);
    res.json({ success: true, data: await resendAgentInvite(agent) });
  }),
);

practiceRoutes.patch(
  `${base}/agents/:agentId`,
  ...write,
  asyncHandler(async (req, res) => {
    const { workspaceId, scope } = await practiceGate(req);
    const body = parseBody(z.object({ name: z.string().max(80).nullable() }), req.body);
    const agent = await agentInScope(workspaceId, String(req.params.agentId), scope.leadId);
    res.json({ success: true, data: serializeAgent(await renameAgent(agent, body.name)) });
  }),
);

/** Ends the agent's live call too (§4.5). */
practiceRoutes.post(
  `${base}/agents/:agentId/remove`,
  ...write,
  asyncHandler(async (req, res) => {
    const { workspaceId, scope, account } = await practiceGate(req);
    const agent = await agentInScope(workspaceId, String(req.params.agentId), scope.leadId);
    const removed = await removeAgent(agent);
    if (agent.status !== 'REMOVED') {
      await recordPracticeAudit({
        workspaceId,
        actor: actorFromScope(account, scope),
        action: 'AGENT_REMOVED',
        targetType: 'AGENT',
        targetId: agent.id,
      });
    }
    res.json({ success: true, data: serializeAgent(removed) });
  }),
);

/**
 * REMOVED → back on the team (INVITED, or ACTIVE if they had joined). A lead
 * may restore their own or an unowned row; another lead's is 404 (S8/S15).
 */
practiceRoutes.post(
  `${base}/agents/:agentId/restore`,
  ...write,
  asyncHandler(async (req, res) => {
    const { workspaceId, scope, account } = await practiceGate(req);
    const agent = await prisma.practiceAgent.findFirst({
      where: {
        id: String(req.params.agentId),
        workspaceId,
        ...(scope.kind === 'lead' ? { OR: [{ leadId: scope.leadId }, { leadId: null }] } : {}),
      },
    });
    if (!agent) throw new ApiError(404, 'NOT_FOUND', 'Sales agent not found.');
    const restored = await restoreAgent(agent, scope);
    if (agent.status === 'REMOVED') {
      await recordPracticeAudit({
        workspaceId,
        actor: actorFromScope(account, scope),
        action: 'AGENT_RESTORED',
        targetType: 'AGENT',
        targetId: agent.id,
      });
    }
    res.json({ success: true, data: serializeAgent(restored) });
  }),
);

/** S21: wipe a removed agent's personal data; scores stay. */
practiceRoutes.post(
  `${base}/agents/:agentId/erase`,
  ...write,
  asyncHandler(async (req, res) => {
    const { workspaceId, scope, account } = await practiceGate(req);
    const agent = await agentInScope(workspaceId, String(req.params.agentId), scope.leadId);
    const result = await eraseAgent(agent);
    await recordPracticeAudit({
      workspaceId,
      actor: actorFromScope(account, scope),
      action: 'AGENT_ERASED',
      targetType: 'AGENT',
      targetId: agent.id,
      details: { sessions: result.sessions },
    });
    res.json({ success: true, data: result });
  }),
);

practiceRoutes.post(
  `${base}/agents/move`,
  ...write,
  asyncHandler(async (req, res) => {
    const { workspaceId, scope, account } = await practiceGate(req);
    if (scope.kind !== 'super_admin') throw new ApiError(403, 'FORBIDDEN', 'Only Pineyard admins can move agents between leads.');
    const body = parseBody(z.object({ agentIds: z.array(z.string().min(1)).min(1).max(500), leadId: z.string().min(1) }), req.body);
    const moved = await moveAgents(workspaceId, body.agentIds, body.leadId);
    await recordPracticeAudit({
      workspaceId,
      actor: actorFromScope(account, scope),
      action: 'AGENTS_MOVED',
      targetType: 'LEAD',
      targetId: body.leadId,
      details: { moved },
    });
    res.json({ success: true, data: { moved } });
  }),
);

// ---------------------------------------------------------------------------
// Reports and calls (/overview /leaderboard /gaps /calls* /export /rescore-backfill ...)
// live in practiceReports.routes.ts (be-reports, v2 §5.4-5.5).
