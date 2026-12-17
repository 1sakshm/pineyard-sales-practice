import { z } from 'zod';
import { Prisma, type SalesLead } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { ApiError } from '../lib/errors.js';
import { normaliseEmail, practiceStatusOf } from './practiceAccess.js';
import { assertInviteBudget, assertInviteCooldown, initialInviteStatus, queueInvites } from './practiceInvites.js';
import { STAFF_ACTOR, STAFF_ACTOR_LABEL, recordPracticeAudit } from './practiceAudit.js';

/**
 * Sales leads, from the staff console (v2 spec §6 "Leads"): add (one or in
 * bulk), rename, change the email of a lead who has not signed in, resend the
 * invitation, remove (optionally handing the team to another lead), restore,
 * and purge a removed lead that never did anything.
 *
 * - **S30**: removing or restoring a lead clears `accountId` and `linkedAt`,
 *   so "signed in" means signed in during THIS tenure — a mailbox that changed
 *   hands never inherits the previous holder's sign-in.
 * - **S31**: the insert is the duplicate check; a P2002 from a concurrent add
 *   is the same 409 `PRACTICE_ALREADY_ADDED` as the sequential case.
 * - **S32**: agent counts are non-removed agents, and a lead added while the
 *   workspace is OFF is `HELD` — the invitation goes when staff turn it on.
 *
 * Invitations are queued (never sent in the request, S24) through
 * `practiceInvites.ts`, inside the workspace's daily invite budget (S9).
 */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DAY_MS = 86_400_000;
export const MAX_BULK_LEADS = 100;

export const leadRoleSchema = z.enum(['LEAD', 'VIEWER']);

export const leadEntrySchema = z.object({
  email: z.string().trim().min(1).max(320),
  name: z.string().trim().max(80).nullable().optional(),
  /** VIEWER = read-only, workspace-wide (no team). Default LEAD. */
  role: leadRoleSchema.optional(),
});

export type LeadStatusFilter = 'active' | 'removed' | 'all';

export interface LeadStats {
  agents: number;
  calls30d: number;
  activeAgents7d: number;
}

export function serializeStaffLead(lead: SalesLead, stats?: Partial<LeadStats>) {
  return {
    id: lead.id,
    email: lead.email,
    name: lead.name,
    role: lead.role,
    signedIn: lead.accountId !== null,
    linkedAt: lead.linkedAt,
    lastSeenAt: lead.lastSeenAt,
    inviteStatus: lead.inviteStatus,
    invitedAt: lead.invitedAt,
    createdBy: lead.createdBy,
    createdAt: lead.createdAt,
    removedAt: lead.removedAt,
    agents: stats?.agents ?? null,
    calls30d: stats?.calls30d ?? null,
    activeAgents7d: stats?.activeAgents7d ?? null,
  };
}

async function statsFor(workspaceId: string, leadIds: string[], now: Date): Promise<Map<string, LeadStats>> {
  const out = new Map<string, LeadStats>(leadIds.map((id) => [id, { agents: 0, calls30d: 0, activeAgents7d: 0 }]));
  if (!leadIds.length) return out;
  const [agents, calls, active] = await Promise.all([
    prisma.practiceAgent.groupBy({
      by: ['leadId'],
      where: { workspaceId, leadId: { in: leadIds }, status: { not: 'REMOVED' } },
      _count: { _all: true },
    }),
    prisma.practiceSession.groupBy({
      by: ['leadId'],
      where: { workspaceId, leadId: { in: leadIds }, isLeadTest: false, startedAt: { gte: new Date(now.getTime() - 30 * DAY_MS) } },
      _count: { _all: true },
    }),
    prisma.practiceSession.groupBy({
      by: ['leadId', 'practiceAgentId'],
      where: { workspaceId, leadId: { in: leadIds }, isLeadTest: false, startedAt: { gte: new Date(now.getTime() - 7 * DAY_MS) } },
    }),
  ]);
  for (const r of agents) if (r.leadId) out.get(r.leadId)!.agents = r._count._all;
  for (const r of calls) if (r.leadId) out.get(r.leadId)!.calls30d = r._count._all;
  for (const r of active) if (r.leadId) out.get(r.leadId)!.activeAgents7d += 1;
  return out;
}

/** Active leads first (B12/V6), then removed; by email within each. */
export async function listLeads(workspaceId: string, status: LeadStatusFilter, now: Date = new Date()) {
  const leads = await prisma.salesLead.findMany({
    where: {
      workspaceId,
      ...(status === 'active' ? { removedAt: null } : status === 'removed' ? { removedAt: { not: null } } : {}),
    },
    orderBy: [{ removedAt: { sort: 'asc', nulls: 'first' } }, { email: 'asc' }],
  });
  const stats = await statsFor(workspaceId, leads.map((l) => l.id), now);
  return leads.map((l) => serializeStaffLead(l, stats.get(l.id)));
}

export async function leadView(workspaceId: string, lead: SalesLead, now: Date = new Date()) {
  const stats = await statsFor(workspaceId, [lead.id], now);
  return serializeStaffLead(lead, stats.get(lead.id));
}

function validEmail(raw: string): string {
  const email = normaliseEmail(raw);
  if (!EMAIL_RE.test(email) || email.length > 255) throw new ApiError(400, 'VALIDATION_ERROR', 'Enter a valid email address.');
  return email;
}

function isUniqueViolation(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
}

const alreadyAdded = () => new ApiError(409, 'PRACTICE_ALREADY_ADDED', 'This email is already a sales lead in this workspace.');

async function workspaceStatus(workspaceId: string) {
  return practiceStatusOf(await prisma.practiceSettings.findUnique({ where: { workspaceId } }));
}

async function nonRemovedAgents(workspaceId: string, leadId: string): Promise<number> {
  return prisma.practiceAgent.count({ where: { workspaceId, leadId, status: { not: 'REMOVED' } } });
}

/**
 * A viewer owns no team. Refuses making a lead a viewer while agents, TEAM
 * personas or open assignments still point at it — move them first.
 */
async function assertNoTeam(workspaceId: string, leadId: string): Promise<void> {
  const [agents, personas, assignments] = await Promise.all([
    nonRemovedAgents(workspaceId, leadId),
    prisma.practicePersona.count({ where: { workspaceId, teamLeadId: leadId } }),
    prisma.practiceAssignment.count({ where: { workspaceId, leadId, cancelledAt: null } }),
  ]);
  if (agents || personas || assignments) {
    throw new ApiError(
      409,
      'PRACTICE_LEAD_HAS_TEAM',
      'This lead still has a team. Move their agents, team personas and assignments to another lead before making them view-only.',
      { agents, personas, assignments },
    );
  }
}

/**
 * Adds a lead, or brings a removed one back (same row: their agents and
 * history are still attached). Budget checked first so a refused add writes
 * nothing; the invitation is queued after the row commits.
 */
export async function addLead(
  workspaceId: string,
  entry: z.infer<typeof leadEntrySchema>,
  opts: { budgetChecked?: boolean } = {},
): Promise<{ lead: SalesLead; restored: boolean; restoredAgents: number }> {
  const email = validEmail(entry.email);
  const status = await workspaceStatus(workspaceId);
  const inviteStatus = initialInviteStatus('lead', status);
  if (!opts.budgetChecked && inviteStatus === 'QUEUED') await assertInviteBudget(workspaceId, 1);

  const existing = await prisma.salesLead.findUnique({ where: { workspaceId_email: { workspaceId, email } } });
  if (existing && existing.removedAt === null) throw alreadyAdded();
  if (existing && entry.role === 'VIEWER' && existing.role !== 'VIEWER') await assertNoTeam(workspaceId, existing.id);

  let lead: SalesLead;
  let restored = false;
  if (existing) {
    // Conditional on still being removed, so two staff restoring at once restore once.
    const { count } = await prisma.salesLead.updateMany({
      where: { id: existing.id, removedAt: { not: null } },
      data: {
        removedAt: null,
        accountId: null,
        linkedAt: null,
        lastSeenAt: null,
        createdBy: STAFF_ACTOR_LABEL,
        createdAt: new Date(),
        ...(entry.name ? { name: entry.name } : {}),
        ...(entry.role ? { role: entry.role } : {}),
        inviteStatus,
        invitedAt: null,
        lastInviteError: null,
      },
    });
    if (count === 0) throw alreadyAdded();
    lead = await prisma.salesLead.findUniqueOrThrow({ where: { id: existing.id } });
    restored = true;
  } else {
    try {
      lead = await prisma.salesLead.create({
        data: { workspaceId, email, name: entry.name || null, role: entry.role ?? 'LEAD', createdBy: STAFF_ACTOR_LABEL, inviteStatus },
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw alreadyAdded();
      throw err;
    }
  }

  if (inviteStatus === 'QUEUED') await queueInvites('lead', [lead.id]);
  const restoredAgents = restored ? await nonRemovedAgents(workspaceId, lead.id) : 0;
  await recordPracticeAudit({
    workspaceId,
    actor: STAFF_ACTOR,
    action: restored ? 'LEAD_RESTORED' : 'LEAD_ADDED',
    targetType: 'lead',
    targetId: lead.id,
    details: { email, role: lead.role, inviteStatus, ...(restored ? { restoredAgents } : {}) },
  });
  return { lead, restored, restoredAgents };
}

export async function addLeadsBulk(workspaceId: string, entries: Array<z.infer<typeof leadEntrySchema>>) {
  const result = {
    created: [] as SalesLead[],
    restored: [] as SalesLead[],
    rejected: [] as Array<{ email: string; reason: 'INVALID_EMAIL' | 'DUPLICATE' | 'ALREADY_ADDED' }>,
  };
  const seen = new Set<string>();
  const valid: Array<z.infer<typeof leadEntrySchema>> = [];
  for (const entry of entries) {
    const email = normaliseEmail(entry.email);
    if (!EMAIL_RE.test(email) || email.length > 255) result.rejected.push({ email: entry.email.trim(), reason: 'INVALID_EMAIL' });
    else if (seen.has(email)) result.rejected.push({ email, reason: 'DUPLICATE' });
    else {
      seen.add(email);
      valid.push({ ...entry, email });
    }
  }
  if (initialInviteStatus('lead', await workspaceStatus(workspaceId)) === 'QUEUED') {
    await assertInviteBudget(workspaceId, valid.length);
  }
  for (const entry of valid) {
    try {
      const { lead, restored } = await addLead(workspaceId, entry, { budgetChecked: true });
      (restored ? result.restored : result.created).push(lead);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'PRACTICE_ALREADY_ADDED') result.rejected.push({ email: entry.email, reason: 'ALREADY_ADDED' });
      else throw err;
    }
  }
  return result;
}

export async function leadInWorkspace(workspaceId: string, leadId: string): Promise<SalesLead> {
  const lead = await prisma.salesLead.findFirst({ where: { id: leadId, workspaceId } });
  if (!lead) throw new ApiError(404, 'NOT_FOUND', 'Sales lead not found.');
  return lead;
}

export const patchLeadSchema = z
  .object({
    email: z.string().trim().min(1).max(320),
    name: z.string().trim().max(80).nullable(),
    role: leadRoleSchema,
  })
  .partial()
  .refine((b) => Object.keys(b).length > 0, 'Send at least one field.');

/**
 * Renames a lead, or corrects the address of one who has not signed in yet
 * (409 `PRACTICE_LEAD_SIGNED_IN` once they have: that address is now how they
 * sign in). A corrected address gets a fresh invitation.
 */
export async function patchLead(workspaceId: string, leadId: string, body: z.infer<typeof patchLeadSchema>) {
  const lead = await leadInWorkspace(workspaceId, leadId);
  const data: Prisma.SalesLeadUpdateInput = {};
  let emailChange: { from: string; to: string } | null = null;

  if (body.name !== undefined) data.name = body.name || null;
  let roleChange: { from: string; to: string } | null = null;
  if (body.role !== undefined && body.role !== lead.role) {
    if (body.role === 'VIEWER') await assertNoTeam(workspaceId, lead.id);
    data.role = body.role;
    roleChange = { from: lead.role, to: body.role };
  }
  if (body.email !== undefined) {
    const email = validEmail(body.email);
    if (email !== lead.email) {
      if (lead.removedAt) throw new ApiError(409, 'PRACTICE_LEAD_REMOVED', 'Restore this lead before changing their email.');
      if (lead.accountId) {
        throw new ApiError(409, 'PRACTICE_LEAD_SIGNED_IN', 'This lead has signed in, so their email can no longer be changed. Remove them and add the new address instead.');
      }
      const status = initialInviteStatus('lead', await workspaceStatus(workspaceId));
      if (status === 'QUEUED') await assertInviteBudget(workspaceId, 1);
      Object.assign(data, { email, inviteStatus: status, invitedAt: null, lastInviteError: null });
      emailChange = { from: lead.email, to: email };
    }
  }

  let updated: SalesLead;
  try {
    // Conditional on still not being signed in, so a sign-in racing the edit wins.
    if (emailChange) {
      const { count } = await prisma.salesLead.updateMany({
        where: { id: lead.id, accountId: null },
        data: data as Prisma.SalesLeadUpdateManyMutationInput,
      });
      if (count === 0) throw new ApiError(409, 'PRACTICE_LEAD_SIGNED_IN', 'This lead has just signed in, so their email can no longer be changed.');
      updated = await prisma.salesLead.findUniqueOrThrow({ where: { id: lead.id } });
    } else {
      updated = await prisma.salesLead.update({ where: { id: lead.id }, data });
    }
  } catch (err) {
    if (isUniqueViolation(err)) throw alreadyAdded();
    throw err;
  }

  if (emailChange && updated.inviteStatus === 'QUEUED') await queueInvites('lead', [updated.id]);
  await recordPracticeAudit({
    workspaceId,
    actor: STAFF_ACTOR,
    action: emailChange ? 'LEAD_EMAIL_CHANGED' : 'LEAD_UPDATED',
    targetType: 'lead',
    targetId: lead.id,
    details: { ...(emailChange ?? { name: updated.name }), ...(roleChange ? { role: roleChange } : {}) },
  });
  return updated;
}

export async function resendLeadInvite(workspaceId: string, leadId: string, now: Date = new Date()) {
  const lead = await leadInWorkspace(workspaceId, leadId);
  if (lead.removedAt) throw new ApiError(409, 'PRACTICE_LEAD_REMOVED', 'This lead was removed. Restore them first.');
  if (lead.accountId) throw new ApiError(409, 'PRACTICE_LEAD_SIGNED_IN', 'This lead has already signed in.');
  assertInviteCooldown(lead, now);
  const inviteStatus = initialInviteStatus('lead', await workspaceStatus(workspaceId));
  if (inviteStatus === 'QUEUED') await assertInviteBudget(workspaceId, 1, now);
  const updated = await prisma.salesLead.update({ where: { id: lead.id }, data: { inviteStatus, lastInviteError: null } });
  if (inviteStatus === 'QUEUED') await queueInvites('lead', [lead.id]);
  await recordPracticeAudit({ workspaceId, actor: STAFF_ACTOR, action: 'LEAD_INVITE_RESENT', targetType: 'lead', targetId: lead.id, details: { inviteStatus } });
  return { inviteStatus: updated.inviteStatus };
}

/**
 * Removes a lead. With `moveAgentsTo`, their team — agents, team personas and
 * open assignments — moves to that live lead in the same transaction, so the
 * team never sits without a lead. Without it the team stays pointing at the
 * removed lead until a super admin moves it, as before. Past calls keep their
 * `leadId` snapshot either way (S8).
 */
export async function removeLead(workspaceId: string, leadId: string, moveAgentsTo?: string) {
  const lead = await leadInWorkspace(workspaceId, leadId);
  if (moveAgentsTo !== undefined) {
    if (moveAgentsTo === lead.id) throw new ApiError(400, 'VALIDATION_ERROR', "Choose a different lead to take this lead's agents.");
    const target = await prisma.salesLead.findFirst({ where: { id: moveAgentsTo, workspaceId, removedAt: null, role: 'LEAD' } });
    if (!target) throw new ApiError(404, 'NOT_FOUND', 'The lead to move the agents to was not found.');
  }
  const { updated, movedAgents } = await prisma.$transaction(async (tx) => {
    const updated = lead.removedAt
      ? lead
      : await tx.salesLead.update({ where: { id: lead.id }, data: { removedAt: new Date(), accountId: null, linkedAt: null } });
    let movedAgents = 0;
    if (moveAgentsTo) {
      ({ count: movedAgents } = await tx.practiceAgent.updateMany({ where: { workspaceId, leadId: lead.id }, data: { leadId: moveAgentsTo } }));
      await tx.practicePersona.updateMany({ where: { workspaceId, teamLeadId: lead.id }, data: { teamLeadId: moveAgentsTo } });
      await tx.practiceAssignment.updateMany({ where: { workspaceId, leadId: lead.id, cancelledAt: null }, data: { leadId: moveAgentsTo } });
    }
    return { updated, movedAgents };
  });
  if (!lead.removedAt || movedAgents) {
    await recordPracticeAudit({
      workspaceId,
      actor: STAFF_ACTOR,
      action: lead.removedAt ? 'AGENTS_MOVED' : 'LEAD_REMOVED',
      targetType: 'lead',
      targetId: lead.id,
      details: { movedAgents, ...(moveAgentsTo ? { movedTo: moveAgentsTo } : {}) },
    });
  }
  return { lead: updated, movedAgents };
}

export async function restoreLead(workspaceId: string, leadId: string) {
  const lead = await leadInWorkspace(workspaceId, leadId);
  if (!lead.removedAt) return { lead, agents: await nonRemovedAgents(workspaceId, lead.id) };
  const { lead: restored, restoredAgents } = await addLead(workspaceId, { email: lead.email, name: lead.name });
  return { lead: restored, agents: restoredAgents };
}

/** Hard-deletes a removed lead who never had a team or a call. Anything else is history and stays. */
export async function purgeLead(workspaceId: string, leadId: string) {
  const lead = await leadInWorkspace(workspaceId, leadId);
  if (!lead.removedAt) throw new ApiError(409, 'PRACTICE_LEAD_NOT_REMOVED', 'Remove this lead before deleting them.');
  const [agents, sessions] = await Promise.all([
    prisma.practiceAgent.count({ where: { leadId: lead.id } }),
    prisma.practiceSession.count({ where: { leadId: lead.id } }),
  ]);
  if (agents || sessions) {
    throw new ApiError(409, 'PRACTICE_LEAD_HAS_HISTORY', 'This lead has agents or calls on record, so they are kept.', { agents, sessions });
  }
  await prisma.salesLead.delete({ where: { id: lead.id } });
  await recordPracticeAudit({ workspaceId, actor: STAFF_ACTOR, action: 'LEAD_PURGED', targetType: 'lead', targetId: lead.id, details: { email: lead.email } });
}
