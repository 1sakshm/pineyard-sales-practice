import type { Account, PracticeAgent, PracticeSettings, SalesLead } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { env } from '../lib/env.js';
import { ApiError } from '../lib/errors.js';

/**
 * Who may do what in Sales Practice. Everyone is a Clerk user (an Account);
 * the practice tables say what that person is:
 *
 * - **Super admin** (`Account.isSuperAdmin`): every team in every workspace.
 * - **Sales lead**: a live `SalesLead` row for the workspace whose email is the
 *   account's. Their own team only. Linked to the Account on first use.
 * - **Sales agent**: a `PracticeAgent` row whose email is the account's. An
 *   email may be an agent in several workspaces (a PRD feature), so a row only
 *   ever resolves to the account **after the agent explicitly joins it** (S2,
 *   `joinedAt`), every rep endpoint names its workspace, and nothing picks a
 *   workspace by `addedAt`. Simulator only; never a score.
 *
 * Emails are compared lower-cased. A lead or agent row is created by email
 * before the person has ever signed in, which is why email and not account id
 * is the key.
 */

export function normaliseEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

export type PracticeStatus = 'OFF' | 'SETUP' | 'LIVE';

/**
 * The workspace's practice status. `status` is the source of truth; a row
 * written by the v1 staff PATCH carries only the deprecated `enabled` flag
 * (status left at its OFF default), which reads as LIVE — exactly what that
 * PATCH meant. The v2 PATCH always writes both, so the two never disagree the
 * other way round.
 */
export function practiceStatusOf(settings: Pick<PracticeSettings, 'status' | 'enabled'> | null | undefined): PracticeStatus {
  if (!settings) return 'OFF';
  if (settings.status === 'OFF' && settings.enabled) return 'LIVE';
  return settings.status;
}

/** Agents may practise: the workspace is LIVE. */
export function practiceEnabled(settings: PracticeSettings | null | undefined): settings is PracticeSettings {
  return practiceStatusOf(settings) === 'LIVE';
}

/** Leads may use the dashboard: SETUP or LIVE. */
export function practiceOpenForLeads(settings: PracticeSettings | null | undefined): settings is PracticeSettings {
  return practiceStatusOf(settings) !== 'OFF';
}

export type PausedReason = 'PLATFORM_PAUSED' | 'WORKSPACE_OFF' | 'WORKSPACE_SETUP';

/** Why an agent cannot start calls in this workspace right now, or null when they can (S34). */
export function pausedReasonOf(settings: PracticeSettings | null | undefined): PausedReason | null {
  if (!env.practiceEnabled) return 'PLATFORM_PAUSED';
  const status = practiceStatusOf(settings);
  if (status === 'OFF') return 'WORKSPACE_OFF';
  if (status === 'SETUP') return 'WORKSPACE_SETUP';
  return null;
}

const IST_OFFSET_MS = 330 * 60_000;

/** The start of today in India (UTC+05:30, no DST), as an instant. The daily limit resets here. */
export function startOfIstDay(now: Date = new Date()): Date {
  const ist = new Date(now.getTime() + IST_OFFSET_MS);
  return new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()) - IST_OFFSET_MS);
}

/** The next IST midnight, as an instant: when today's count resets. */
export function nextIstMidnight(now: Date = new Date()): Date {
  return new Date(startOfIstDay(now).getTime() + 86_400_000);
}

/** The start of this IST week (Monday 00:00 IST), as an instant. */
export function startOfIstWeek(now: Date = new Date()): Date {
  const day = startOfIstDay(now);
  const weekday = new Date(day.getTime() + IST_OFFSET_MS).getUTCDay(); // 0 = Sunday
  const back = (weekday + 6) % 7;
  return new Date(day.getTime() - back * 86_400_000);
}

/** The IST calendar date of an instant, as YYYY-MM-DD. */
export function istDateKey(at: Date): string {
  return new Date(at.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/**
 * Who is on the lead dashboard. `viewer` is a SalesLead row with role VIEWER
 * (the PRD's "Workspace member"): it reads the whole workspace like a super
 * admin — `leadId` null, so every `kind === 'lead'` filter leaves it
 * workspace-wide — and `practiceGate` admits it on read routes only.
 */
export type ManagerScope =
  | { kind: 'super_admin'; leadId: null }
  | { kind: 'lead'; leadId: string; lead: SalesLead }
  | { kind: 'viewer'; leadId: null; lead: SalesLead };

/** A lead or super admin managing Sales Practice in one workspace, or a refusal. */
export async function managerScope(account: Account, workspaceId: string): Promise<ManagerScope> {
  if (account.isSuperAdmin) return { kind: 'super_admin', leadId: null };
  let lead = await prisma.salesLead.findFirst({
    where: { workspaceId, email: normaliseEmail(account.email), removedAt: null },
  });
  if (!lead) {
    throw new ApiError(403, 'FORBIDDEN', 'Only sales leads and Pineyard admins can open Sales Practice here.');
  }
  if (lead.accountId !== account.id) {
    // S30: the time the account was linked, so the console can tell "signed in"
    // from "added". Best effort: a failed stamp must not lock the lead out.
    const linkedAt = new Date();
    const { count } = await prisma.salesLead
      .updateMany({ where: { id: lead.id, removedAt: null }, data: { accountId: account.id, linkedAt } })
      .catch(() => ({ count: 0 }));
    if (count) lead = { ...lead, accountId: account.id, linkedAt };
  }
  if (lead.role === 'VIEWER') return { kind: 'viewer', leadId: null, lead };
  return { kind: 'lead', leadId: lead.id, lead };
}

// ---------------------------------------------------------------------------
// Agents: memberships (S2)

export interface MembershipRow {
  agent: PracticeAgent;
  workspace: { id: string; name: string; ownerAccountId: string };
  settings: PracticeSettings;
  lead: { name: string | null; email: string } | null;
}

export interface MembershipView {
  practiceAgentId: string;
  workspaceId: string;
  workspaceName: string;
  invitedBy: string | null;
  joined: boolean;
  practiceStatus: PracticeStatus;
  addedAt: Date;
}

/** Rows a rep can see: not removed, declined or erased, in a live workspace that has practice settings. */
function membershipWhere(email: string) {
  return {
    email,
    status: { not: 'REMOVED' as const },
    declinedAt: null,
    erasedAt: null,
    workspace: { deletedAt: null, practiceSettings: { isNot: null } },
  };
}

const MEMBERSHIP_INCLUDE = {
  workspace: { select: { id: true, name: true, ownerAccountId: true, practiceSettings: true } },
  lead: { select: { name: true, email: true } },
} as const;

/** Every workspace this account's email was added to as an agent, by workspace name. Never joins anything. */
export async function listMemberships(account: Account): Promise<MembershipRow[]> {
  const rows = await prisma.practiceAgent.findMany({
    where: membershipWhere(normaliseEmail(account.email)),
    include: MEMBERSHIP_INCLUDE,
  });
  return rows
    .map(({ workspace, lead, ...agent }) => {
      const { practiceSettings, ...ws } = workspace;
      return { agent: agent as PracticeAgent, workspace: ws, settings: practiceSettings!, lead };
    })
    .sort((a, b) => a.workspace.name.localeCompare(b.workspace.name) || a.agent.id.localeCompare(b.agent.id));
}

/** Joined means THIS account explicitly joined the row. A row joined by another account is not joined for us. */
export function isJoined(agent: Pick<PracticeAgent, 'joinedAt' | 'accountId'>, account: Pick<Account, 'id'>): boolean {
  return agent.joinedAt !== null && agent.accountId === account.id;
}

export function serializeMembership(row: MembershipRow, account: Account): MembershipView {
  return {
    practiceAgentId: row.agent.id,
    workspaceId: row.workspace.id,
    workspaceName: row.workspace.name,
    invitedBy: row.lead ? row.lead.name || row.lead.email : null,
    joined: isJoined(row.agent, account),
    practiceStatus: practiceStatusOf(row.settings),
    addedAt: row.agent.addedAt,
  };
}

function noAccess(): ApiError {
  return new ApiError(403, 'PRACTICE_NO_ACCESS', "This email doesn't have access. Ask your manager.");
}

/**
 * The membership a rep request is about, from the explicit `workspaceId`, or —
 * with none given — the one joined membership when there is exactly one.
 * Null when no workspaceId was given and zero or several are joined.
 *
 * Refusals: no membership at all → 403 PRACTICE_NO_ACCESS; a workspaceId the
 * email has a row in but has not joined → 409 PRACTICE_MEMBERSHIP_REQUIRED;
 * any other workspaceId → 404 (the same as a nonexistent workspace).
 */
export async function resolveMembership(
  account: Account,
  workspaceId: string | undefined,
): Promise<{ memberships: MembershipRow[]; chosen: MembershipRow | null }> {
  const memberships = await listMemberships(account);
  if (memberships.length === 0) throw noAccess();
  if (workspaceId) {
    const row = memberships.find((m) => m.workspace.id === workspaceId);
    if (!row) throw new ApiError(404, 'NOT_FOUND', 'Workspace not found.');
    if (!isJoined(row.agent, account)) {
      throw new ApiError(409, 'PRACTICE_MEMBERSHIP_REQUIRED', 'Join this workspace first.', { practiceAgentId: row.agent.id });
    }
    return { memberships, chosen: row };
  }
  const joined = memberships.filter((m) => isJoined(m.agent, account));
  return { memberships, chosen: joined.length === 1 ? joined[0]! : null };
}

/** Like `resolveMembership`, but the workspace is required: what every rep write needs. */
export async function joinedMembership(account: Account, workspaceId: string | undefined): Promise<MembershipRow> {
  const { memberships, chosen } = await resolveMembership(account, workspaceId);
  if (!chosen) {
    throw new ApiError(400, 'PRACTICE_WORKSPACE_REQUIRED', 'Choose a workspace first.', {
      memberships: memberships.filter((m) => isJoined(m.agent, account)).length,
    });
  }
  return chosen;
}

async function membershipById(account: Account, practiceAgentId: string): Promise<MembershipRow> {
  const row = await prisma.practiceAgent.findFirst({
    where: { id: practiceAgentId, ...membershipWhere(normaliseEmail(account.email)) },
    include: MEMBERSHIP_INCLUDE,
  });
  if (!row) throw new ApiError(404, 'NOT_FOUND', 'Invitation not found.');
  const { workspace, lead, ...agent } = row;
  const { practiceSettings, ...ws } = workspace;
  return { agent: agent as PracticeAgent, workspace: ws, settings: practiceSettings!, lead };
}

/**
 * The agent's explicit "Join" (S2). Idempotent. A row another account had
 * joined is re-linked to this one only here, by the person holding the email.
 */
export async function joinMembership(account: Account, practiceAgentId: string): Promise<MembershipRow> {
  const row = await membershipById(account, practiceAgentId);
  if (isJoined(row.agent, account) && row.agent.status === 'ACTIVE') return row;
  const now = new Date();
  const agent = await prisma.practiceAgent.update({
    where: { id: row.agent.id },
    data: {
      accountId: account.id,
      joinedAt: row.agent.joinedAt && row.agent.accountId === account.id ? row.agent.joinedAt : now,
      status: 'ACTIVE',
      activatedAt: row.agent.activatedAt ?? now,
      name: row.agent.name ?? account.name ?? null,
    },
  });
  return { ...row, agent };
}

/** "Not me / not now": hides the row from the agent and unlinks it. The lead's list shows it as declined. */
export async function declineMembership(account: Account, practiceAgentId: string): Promise<void> {
  const row = await membershipById(account, practiceAgentId);
  await prisma.practiceAgent.update({
    where: { id: row.agent.id },
    data: { declinedAt: new Date(), accountId: null, joinedAt: null },
  });
}

// ---------------------------------------------------------------------------
// /api/me

export interface ProductAccess {
  /** Workspaces where this person may open Sales Practice in the dashboard (SETUP or LIVE). */
  salesPractice: Array<{
    workspaceId: string;
    name: string;
    slug: string;
    as: 'LEAD' | 'VIEWER' | 'SUPER_ADMIN';
    status: 'SETUP' | 'LIVE';
  }>;
  /** A sales agent somewhere: the dashboard says "This account is for practice only" when they hold nothing else. */
  practiceAgent: boolean;
  practiceAppUrl: string | null;
}

/** What `/api/me` reports beside the workspace memberships. */
export async function productAccess(account: Account): Promise<ProductAccess> {
  const email = normaliseEmail(account.email);
  const [leads, agentCount] = await Promise.all([
    prisma.salesLead.findMany({
      where: { email, removedAt: null, workspace: { deletedAt: null, practiceSettings: { isNot: null } } },
      include: { workspace: { select: { id: true, name: true, slug: true, practiceSettings: true } } },
      orderBy: { createdAt: 'asc' },
    }),
    prisma.practiceAgent.count({ where: membershipWhere(email) }),
  ]);
  return {
    salesPractice: leads.flatMap((l) => {
      const status = practiceStatusOf(l.workspace.practiceSettings);
      if (status === 'OFF') return [];
      return [{ workspaceId: l.workspace.id, name: l.workspace.name, slug: l.workspace.slug, as: l.role === 'VIEWER' ? ('VIEWER' as const) : ('LEAD' as const), status }];
    }),
    practiceAgent: agentCount > 0,
    practiceAppUrl: env.practiceAppUrl || null,
  };
}
