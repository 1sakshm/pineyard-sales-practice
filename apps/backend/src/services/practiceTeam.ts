import { Prisma, type PracticeAgent, type PracticeInviteStatus, type SalesLead } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { ApiError } from '../lib/errors.js';
import { normaliseEmail, practiceStatusOf, type ManagerScope } from './practiceAccess.js';
import { assertInviteBudget, assertInviteCooldown, initialInviteStatus, queueInvites } from './practiceInvites.js';

/**
 * Sales Practice teams: sales leads (created by Pineyard staff) and the sales agents
 * on each lead's team (added by the lead or a super admin).
 *
 * v2 (docs/2026-11-24-sales-practice-v2.md §5.3):
 * - the seat limit is checked inside the add transaction with the settings row
 *   locked, so two concurrent adds cannot both fit into the last seat (S9);
 * - invitations are queued, never sent inside the request (S24);
 * - a lead never learns whether an email is on ANOTHER lead's team (S15): such
 *   a row is `NOT_AVAILABLE`, the same answer as a REMOVED row another lead
 *   owns (S8). Only the caller's own team is `ALREADY_ADDED`, with its invite
 *   status so a retry is informative.
 */

export const MAX_AGENTS_PER_REQUEST = 500;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const NAME_MAX = 80;

export type RejectReason = 'INVALID_EMAIL' | 'DUPLICATE' | 'ALREADY_ADDED' | 'NOT_AVAILABLE';

export interface AddedAgent {
  id: string;
  email: string;
  name: string | null;
  inviteStatus: PracticeInviteStatus | null;
}

export interface AddAgentsResult {
  added: AddedAgent[];
  restored: AddedAgent[];
  rejected: Array<{ email: string; reason: RejectReason; inviteStatus?: PracticeInviteStatus | null }>;
  seats: { used: number; limit: number | null };
}

export interface AgentEntry {
  email: string;
  name?: string | null;
}

function cleanName(raw: string | null | undefined): string | null {
  const name = (raw ?? '').trim().replace(/\s+/g, ' ');
  return name ? name.slice(0, NAME_MAX) : null;
}

function added(row: PracticeAgent): AddedAgent {
  return { id: row.id, email: row.email, name: row.name, inviteStatus: row.inviteStatus };
}

/** Non-removed agents in the workspace: what a seat is. */
export function seatsUsed(workspaceId: string, tx: Prisma.TransactionClient = prisma): Promise<number> {
  return tx.practiceAgent.count({ where: { workspaceId, status: { not: 'REMOVED' } } });
}

function seatLimitError(limit: number, used: number, requested: number): ApiError {
  const seatsLeft = Math.max(0, limit - used);
  return new ApiError(
    409,
    'PRACTICE_SEAT_LIMIT',
    seatsLeft === 0
      ? `Every seat is taken (${limit}). Remove an agent or ask Pineyard for more seats.`
      : `Only ${seatsLeft} of ${limit} seats are left; this would add ${requested}.`,
    { seatsLeft, requested, limit },
  );
}

/**
 * Add many people to a lead's team. A removed agent of this team (or of no
 * team) is added back; anything else already in the workspace is refused.
 */
export async function addAgents(input: {
  workspaceId: string;
  leadId: string | null;
  scope: ManagerScope;
  entries: AgentEntry[];
  addedByAccountId: string;
}): Promise<AddAgentsResult> {
  const rejected: AddAgentsResult['rejected'] = [];
  const seen = new Set<string>();
  const wanted: Array<{ email: string; name: string | null }> = [];
  for (const entry of input.entries) {
    const email = normaliseEmail(entry.email);
    if (!email) continue;
    if (!EMAIL_RE.test(email) || email.length > 255) rejected.push({ email: entry.email.trim(), reason: 'INVALID_EMAIL' });
    else if (seen.has(email)) rejected.push({ email, reason: 'DUPLICATE' });
    else {
      seen.add(email);
      wanted.push({ email, name: cleanName(entry.name) });
    }
  }

  const settings = await prisma.practiceSettings.findUniqueOrThrow({ where: { workspaceId: input.workspaceId } });
  const status = practiceStatusOf(settings);
  const fresh: PracticeInviteStatus = initialInviteStatus('agent', status);
  const isSuperAdmin = input.scope.kind === 'super_admin';

  const outcome = await prisma.$transaction(async (tx) => {
    // S9: serialise every seat-taking write in this workspace on the settings row.
    await tx.$queryRaw`SELECT "workspaceId" FROM "PracticeSettings" WHERE "workspaceId" = ${input.workspaceId} FOR UPDATE`;
    const locked = await tx.practiceSettings.findUniqueOrThrow({ where: { workspaceId: input.workspaceId } });

    const existing = await tx.practiceAgent.findMany({
      where: { workspaceId: input.workspaceId, email: { in: wanted.map((w) => w.email) } },
    });
    const byEmail = new Map(existing.map((a) => [a.email, a]));
    const toCreate: Array<{ email: string; name: string | null }> = [];
    const toRestore: Array<{ row: PracticeAgent; name: string | null }> = [];
    const refused: AddAgentsResult['rejected'] = [];

    for (const w of wanted) {
      const row = byEmail.get(w.email);
      if (!row) {
        toCreate.push(w);
        continue;
      }
      const ownTeam = isSuperAdmin || row.leadId === input.leadId;
      if (row.status === 'REMOVED') {
        // S8/S15: a removed row another lead owns is theirs to bring back.
        if (ownTeam || row.leadId === null) toRestore.push({ row, name: w.name });
        else refused.push({ email: w.email, reason: 'NOT_AVAILABLE' });
      } else if (ownTeam) {
        refused.push({ email: w.email, reason: 'ALREADY_ADDED', inviteStatus: row.inviteStatus });
      } else {
        refused.push({ email: w.email, reason: 'NOT_AVAILABLE' });
      }
    }

    const requested = toCreate.length + toRestore.length;
    const used = await seatsUsed(input.workspaceId, tx);
    if (locked.seatLimit !== null && requested > 0 && used + requested > locked.seatLimit) {
      throw seatLimitError(locked.seatLimit, used, requested);
    }

    const created = toCreate.length
      ? await tx.practiceAgent.createManyAndReturn({
          data: toCreate.map((w) => ({
            workspaceId: input.workspaceId,
            email: w.email,
            name: w.name,
            leadId: input.leadId,
            addedByAccountId: input.addedByAccountId,
            inviteStatus: fresh,
          })),
          // A concurrent add of the same email loses here rather than 500ing (S31).
          skipDuplicates: true,
        })
      : [];
    const createdEmails = new Set(created.map((c) => c.email));
    for (const w of toCreate) {
      if (!createdEmails.has(w.email)) refused.push({ email: w.email, reason: isSuperAdmin ? 'ALREADY_ADDED' : 'NOT_AVAILABLE' });
    }

    const restored: PracticeAgent[] = [];
    for (const { row, name } of toRestore) {
      const joined = row.joinedAt !== null && row.accountId !== null;
      restored.push(
        await tx.practiceAgent.update({
          where: { id: row.id },
          data: {
            status: joined ? 'ACTIVE' : 'INVITED',
            removedAt: null,
            leadId: input.leadId,
            addedAt: new Date(),
            addedByAccountId: input.addedByAccountId,
            declinedAt: null,
            ...(name ? { name } : {}),
            // A joined agent signs straight back in; only the others are invited again.
            ...(joined ? {} : { inviteStatus: fresh, lastInviteError: null }),
          },
        }),
      );
    }
    return { created, restored, refused, used: used + created.length + restored.length, limit: locked.seatLimit };
  });

  const toQueue = [...outcome.created, ...outcome.restored].filter((r) => r.inviteStatus === 'QUEUED').map((r) => r.id);
  await queueInvites('agent', toQueue);

  return {
    added: outcome.created.map(added),
    restored: outcome.restored.map(added),
    rejected: [...rejected, ...outcome.refused],
    seats: { used: outcome.used, limit: outcome.limit },
  };
}

/**
 * Budget check before an add: the invitations it can queue must fit the
 * workspace's daily cap. Counted on the emails that are new to the workspace,
 * which is an upper bound on what will be queued.
 */
export async function assertAddBudget(workspaceId: string, emails: string[]): Promise<void> {
  const settings = await prisma.practiceSettings.findUnique({ where: { workspaceId } });
  if (practiceStatusOf(settings) !== 'LIVE') return; // HELD invites send nothing yet
  const normalised = [...new Set(emails.map(normaliseEmail).filter((e) => EMAIL_RE.test(e)))];
  const known = await prisma.practiceAgent.count({ where: { workspaceId, email: { in: normalised }, status: { not: 'REMOVED' } } });
  await assertInviteBudget(workspaceId, normalised.length - known);
}

/** An agent this manager may act on: on their team, or any in the workspace for a super admin. */
export async function agentInScope(workspaceId: string, agentId: string, leadId: string | null): Promise<PracticeAgent> {
  const agent = await prisma.practiceAgent.findFirst({
    where: { id: agentId, workspaceId, ...(leadId ? { leadId } : {}) },
  });
  if (!agent) throw new ApiError(404, 'NOT_FOUND', 'Sales agent not found.');
  return agent;
}

/** Re-send an invitation: once an hour per agent (S9), inside the workspace's daily cap. */
export async function resendAgentInvite(agent: PracticeAgent): Promise<{ inviteStatus: PracticeInviteStatus | null }> {
  if (agent.status === 'REMOVED' || agent.erasedAt) {
    throw new ApiError(409, 'PRACTICE_NO_ACCESS', 'This agent was removed. Add them again first.');
  }
  if (agent.inviteStatus === 'QUEUED') return { inviteStatus: 'QUEUED' };
  assertInviteCooldown(agent);
  const settings = await prisma.practiceSettings.findUnique({ where: { workspaceId: agent.workspaceId } });
  const next = initialInviteStatus('agent', practiceStatusOf(settings));
  if (next === 'QUEUED') await assertInviteBudget(agent.workspaceId, 1);
  const { count } = await prisma.practiceAgent.updateMany({
    where: { id: agent.id, status: { not: 'REMOVED' } },
    data: { inviteStatus: next, lastInviteError: null, declinedAt: null },
  });
  if (count && next === 'QUEUED') await queueInvites('agent', [agent.id]);
  return { inviteStatus: next };
}

/**
 * Removing blocks the agent's next call and ends the one they are on (§4.5):
 * the LIVE row is closed `REMOVED` and the browser session is released. Past
 * calls and scores stay.
 */
export async function removeAgent(agent: PracticeAgent): Promise<PracticeAgent> {
  if (agent.status === 'REMOVED') return agent;
  const updated = await prisma.practiceAgent.update({ where: { id: agent.id }, data: { status: 'REMOVED', removedAt: new Date() } });
  const live = await prisma.practiceSession.findMany({ where: { practiceAgentId: agent.id, status: 'LIVE' }, select: { id: true } });
  const { endPracticeSession } = await import('./practiceCalls.js');
  for (const s of live) await endPracticeSession(s.id, 'REMOVED').catch(() => undefined);
  return updated;
}

/** REMOVED → back on a team. A lead may restore only their own or an unowned row; seats are checked. */
export async function restoreAgent(agent: PracticeAgent, scope: ManagerScope): Promise<PracticeAgent> {
  if (agent.status !== 'REMOVED') return agent;
  if (agent.erasedAt) throw new ApiError(409, 'PRACTICE_NO_ACCESS', "This agent's data was erased. Add them again by email.");
  if (scope.kind === 'lead' && agent.leadId !== null && agent.leadId !== scope.leadId) {
    throw new ApiError(404, 'NOT_FOUND', 'Sales agent not found.');
  }
  const settings = await prisma.practiceSettings.findUniqueOrThrow({ where: { workspaceId: agent.workspaceId } });
  const fresh = initialInviteStatus('agent', practiceStatusOf(settings));
  const restored = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "workspaceId" FROM "PracticeSettings" WHERE "workspaceId" = ${agent.workspaceId} FOR UPDATE`;
    const locked = await tx.practiceSettings.findUniqueOrThrow({ where: { workspaceId: agent.workspaceId } });
    const used = await seatsUsed(agent.workspaceId, tx);
    if (locked.seatLimit !== null && used + 1 > locked.seatLimit) throw seatLimitError(locked.seatLimit, used, 1);
    const joined = agent.joinedAt !== null && agent.accountId !== null;
    return tx.practiceAgent.update({
      where: { id: agent.id },
      data: {
        status: joined ? 'ACTIVE' : 'INVITED',
        removedAt: null,
        declinedAt: null,
        addedAt: new Date(),
        ...(scope.kind === 'lead' ? { leadId: scope.leadId } : {}),
        ...(joined ? {} : { inviteStatus: fresh, lastInviteError: null }),
      },
    });
  });
  if (restored.inviteStatus === 'QUEUED' && !(restored.joinedAt && restored.accountId)) await queueInvites('agent', [restored.id]);
  return restored;
}

export async function renameAgent(agent: PracticeAgent, name: string | null): Promise<PracticeAgent> {
  return prisma.practiceAgent.update({ where: { id: agent.id }, data: { name: cleanName(name) } });
}

/** Super admins only: move agents to another live lead in the same workspace. Old calls keep their lead snapshot (S8). */
export async function moveAgents(workspaceId: string, agentIds: string[], toLeadId: string): Promise<number> {
  const lead = await prisma.salesLead.findFirst({ where: { id: toLeadId, workspaceId, removedAt: null, role: 'LEAD' } });
  if (!lead) throw new ApiError(404, 'NOT_FOUND', 'Sales lead not found.');
  const { count } = await prisma.practiceAgent.updateMany({
    where: { workspaceId, id: { in: agentIds } },
    data: { leadId: lead.id },
  });
  return count;
}

/**
 * S21: erase a REMOVED agent's personal data. The row stays (scores stay, and
 * reports keep counting the calls), but the email becomes
 * `erased+<id>@invalid.pineyard`, the name and account link go, and every call's
 * transcript, extraction values, evidence quotes and flag note are wiped.
 * Coaching notes on those calls are deleted.
 */
export async function eraseAgent(agent: PracticeAgent): Promise<{ erased: true; sessions: number }> {
  if (agent.status !== 'REMOVED') {
    throw new ApiError(409, 'PRACTICE_AGENT_NOT_REMOVED', 'Remove this agent before erasing their data.');
  }
  const { pruneSessionContent } = await import('./practiceRetention.js');
  const now = new Date();
  const sessions = await prisma.practiceSession.findMany({ where: { practiceAgentId: agent.id }, select: { id: true } });
  await prisma.$transaction(async (tx) => {
    await tx.practiceAgent.update({
      where: { id: agent.id },
      data: {
        email: `erased+${agent.id}@invalid.pineyard`,
        name: null,
        accountId: null,
        joinedAt: null,
        erasedAt: now,
        inviteStatus: null,
        lastInviteError: null,
      },
    });
    await tx.practiceCallNote.deleteMany({ where: { sessionId: { in: sessions.map((s) => s.id) } } });
  });
  await pruneSessionContent(sessions.map((s) => s.id), now);
  return { erased: true, sessions: sessions.length };
}

/** For pickers: id, email, name, status, lead. REMOVED left out unless asked for (B16). */
export async function agentsBasic(workspaceId: string, leadId: string | null, includeRemoved: boolean) {
  const rows = await prisma.practiceAgent.findMany({
    where: { workspaceId, ...(leadId ? { leadId } : {}), ...(includeRemoved ? {} : { status: { not: 'REMOVED' } }) },
    select: { id: true, email: true, name: true, status: true, leadId: true },
    orderBy: [{ name: 'asc' }, { email: 'asc' }],
  });
  return rows;
}

// ---------------------------------------------------------------------------
// Sales leads (Pineyard staff, from the staff console)

/**
 * Add a lead, or bring a removed one back. S31: the insert races are a 409,
 * not a 500. S30: a restored lead starts unlinked (it has not signed in since).
 * S32: the invitation is HELD while practice is OFF.
 */
export async function createLead(
  workspaceId: string,
  rawEmail: string,
  createdBy: string,
  opts: { name?: string | null } = {},
): Promise<{ lead: SalesLead; invited: boolean; restored: boolean }> {
  const email = normaliseEmail(rawEmail);
  if (!EMAIL_RE.test(email)) throw new ApiError(400, 'VALIDATION_ERROR', 'Enter a valid email address.');
  const settings = await prisma.practiceSettings.findUnique({ where: { workspaceId } });
  const inviteStatus = initialInviteStatus('lead', practiceStatusOf(settings));
  const name = cleanName(opts.name);
  const existing = await prisma.salesLead.findUnique({ where: { workspaceId_email: { workspaceId, email } } });
  const alreadyAdded = () => new ApiError(409, 'PRACTICE_ALREADY_ADDED', 'This email is already a sales lead in this workspace.');
  let lead: SalesLead;
  let restored = false;
  if (existing && existing.removedAt === null) {
    throw alreadyAdded();
  } else if (existing) {
    const { count } = await prisma.salesLead.updateMany({
      where: { id: existing.id, removedAt: { not: null } },
      data: {
        removedAt: null,
        createdBy,
        createdAt: new Date(),
        accountId: null,
        linkedAt: null,
        inviteStatus,
        lastInviteError: null,
        ...(name ? { name } : {}),
      },
    });
    if (!count) throw alreadyAdded();
    lead = await prisma.salesLead.findUniqueOrThrow({ where: { id: existing.id } });
    restored = true;
  } else {
    try {
      lead = await prisma.salesLead.create({ data: { workspaceId, email, createdBy, name, inviteStatus } });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') throw alreadyAdded();
      throw err;
    }
  }
  if (inviteStatus === 'QUEUED') await queueInvites('lead', [lead.id]);
  return { lead, invited: inviteStatus === 'QUEUED', restored };
}

/** Their agents stay, still pointing at the removed lead, until a super admin moves them. S30: unlinked. */
export async function removeLead(workspaceId: string, leadId: string): Promise<SalesLead> {
  const lead = await prisma.salesLead.findFirst({ where: { id: leadId, workspaceId } });
  if (!lead) throw new ApiError(404, 'NOT_FOUND', 'Sales lead not found.');
  if (lead.removedAt) return lead;
  return prisma.salesLead.update({ where: { id: lead.id }, data: { removedAt: new Date(), accountId: null, linkedAt: null } });
}

export function serializeLead(lead: SalesLead & { _count?: { agents: number } }) {
  return {
    id: lead.id,
    email: lead.email,
    name: lead.name,
    signedIn: lead.accountId !== null,
    linkedAt: lead.linkedAt,
    lastSeenAt: lead.lastSeenAt,
    inviteStatus: lead.inviteStatus,
    invitedAt: lead.invitedAt,
    createdBy: lead.createdBy,
    createdAt: lead.createdAt,
    removedAt: lead.removedAt,
    agents: lead._count?.agents ?? null,
  };
}

export function serializeAgent(agent: PracticeAgent, leadEmail?: string | null) {
  return {
    id: agent.id,
    email: agent.email,
    name: agent.name,
    status: agent.status,
    leadId: agent.leadId,
    leadEmail: leadEmail ?? null,
    addedAt: agent.addedAt,
    activatedAt: agent.activatedAt,
    removedAt: agent.removedAt,
    lastActiveAt: agent.lastActiveAt,
    inviteStatus: agent.inviteStatus,
    invitedAt: agent.invitedAt,
    joinedAt: agent.joinedAt,
    declinedAt: agent.declinedAt,
    lastNudgedAt: agent.lastNudgedAt,
    erasedAt: agent.erasedAt,
  };
}
