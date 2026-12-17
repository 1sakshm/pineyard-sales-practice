import { z } from 'zod';
import type { PracticeAgent, PracticeNudgeKind, Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { env } from '../lib/env.js';
import { ApiError } from '../lib/errors.js';
import { parseBody } from '../lib/validate.js';
import { practiceEmailHtml, practiceMailConfigured, sendPracticeEmail } from '../lib/practiceMail.js';
import type { ManagerScope } from './practiceAccess.js';
import { listAssignments } from './practiceAssignments.js';
import { assertInviteBudget, queueInvites } from './practiceInvites.js';

/**
 * "Needs a nudge" (v2 spec §5.8): who on a team has gone quiet, and a
 * one-click reminder for them.
 *
 * The panel is computed from call counts and dates, never from a score. A
 * nudge is an email to the agent, so it is rate limited three ways: 24 h per
 * agent (`lastNudgedAt`), the workspace's daily invite+nudge budget
 * (`PRACTICE_INVITE_CAP`), and the account-keyed write limiter on the route.
 *
 * Delivery happens AFTER the response (S24's lesson: a request that sends 500
 * emails one by one times out). The rows are written and the cooldown stamped
 * in the request, so a retry is a no-op; `flushPracticeNudges()` is the test
 * seam, the same pattern as `flushInboundArrivals()`.
 */

export const NUDGE_COOLDOWN_MS = 24 * 60 * 60_000;
const IDLE_MS = 7 * 86_400_000;
const DEFAULT_WINDOW_DAYS = 30;
const MAX_WINDOW_DAYS = 366;
const PANEL_CAP = 200;
const DELIVERY_CONCURRENCY = 4;

export interface NudgeAgent {
  id: string;
  email: string;
  name: string | null;
  lastActiveAt: string | null;
  lastNudgedAt: string | null;
  canNudge: boolean;
}

export type NudgeSkipReason = 'COOLDOWN' | 'REMOVED' | 'DECLINED' | 'NO_EMAIL_PROVIDER';

const windowSchema = z.object({
  from: z.string().datetime({ offset: true }).optional(),
  to: z.string().datetime({ offset: true }).optional(),
  leadId: z.string().min(1).optional(),
});

export interface NudgeWindow {
  from: Date;
  to: Date;
  /** A lead's own id; a super admin's chosen lead; null = every team. */
  leadId: string | null;
}

/** The report window the panel shares with the Overview; a lead is pinned to their own team. */
export function nudgeWindowOf(query: Record<string, unknown>, scope: ManagerScope, now: Date = new Date()): NudgeWindow {
  const q = parseBody(windowSchema, { from: query.from, to: query.to, leadId: query.leadId });
  const to = q.to ? new Date(q.to) : now;
  const from = q.from ? new Date(q.from) : new Date(to.getTime() - DEFAULT_WINDOW_DAYS * 86_400_000);
  if (from >= to) throw new ApiError(400, 'VALIDATION_ERROR', 'from must be before to.');
  if (to.getTime() - from.getTime() > MAX_WINDOW_DAYS * 86_400_000) {
    throw new ApiError(400, 'VALIDATION_ERROR', `The date range may be at most ${MAX_WINDOW_DAYS} days.`);
  }
  return { from, to, leadId: scope.kind === 'lead' ? scope.leadId : (q.leadId ?? null) };
}

/** Agents a nudge can reach: on the team, not removed, not declined, not erased. */
function reachableWhere(workspaceId: string, leadId: string | null): Prisma.PracticeAgentWhereInput {
  return { workspaceId, status: { not: 'REMOVED' }, declinedAt: null, erasedAt: null, ...(leadId ? { leadId } : {}) };
}

function canNudge(a: Pick<PracticeAgent, 'lastNudgedAt'>, now: Date): boolean {
  return !a.lastNudgedAt || now.getTime() - a.lastNudgedAt.getTime() >= NUDGE_COOLDOWN_MS;
}

function hasJoined(a: Pick<PracticeAgent, 'status' | 'joinedAt'>): boolean {
  return a.status === 'ACTIVE' || a.joinedAt !== null;
}

function out(a: PracticeAgent, lastCall: Date | null, now: Date): NudgeAgent {
  const lastActive = [a.lastActiveAt, lastCall].filter((d): d is Date => d !== null).sort((x, y) => y.getTime() - x.getTime())[0] ?? null;
  return {
    id: a.id,
    email: a.email,
    name: a.name,
    lastActiveAt: lastActive?.toISOString() ?? null,
    lastNudgedAt: a.lastNudgedAt?.toISOString() ?? null,
    canNudge: canNudge(a, now),
  };
}

/** A call that counts for activity: an agent's, not a lead test, and one that connected. */
const COUNTED: Prisma.PracticeSessionWhereInput = { isLeadTest: false, status: { not: 'FAILED' } };

export async function nudgePanel(workspaceId: string, scope: ManagerScope, w: NudgeWindow, now: Date = new Date()) {
  const agents = await prisma.practiceAgent.findMany({
    where: reachableWhere(workspaceId, w.leadId),
    orderBy: [{ email: 'asc' }],
  });
  const ids = agents.map((a) => a.id);
  const [inWindow, lastEver] = ids.length
    ? await Promise.all([
        prisma.practiceSession.groupBy({
          by: ['practiceAgentId'],
          where: { ...COUNTED, workspaceId, practiceAgentId: { in: ids }, startedAt: { gte: w.from, lt: w.to } },
          _count: { _all: true },
        }),
        prisma.practiceSession.groupBy({
          by: ['practiceAgentId'],
          where: { ...COUNTED, workspaceId, practiceAgentId: { in: ids } },
          _max: { startedAt: true },
        }),
      ])
    : [[], []];
  const callsIn = new Map(inWindow.map((r) => [r.practiceAgentId, r._count._all]));
  const lastCall = new Map(lastEver.map((r) => [r.practiceAgentId, r._max.startedAt ?? null]));

  const neverSignedIn: NudgeAgent[] = [];
  const zeroCalls: NudgeAgent[] = [];
  const idle7d: NudgeAgent[] = [];
  for (const a of agents) {
    const last = lastCall.get(a.id) ?? null;
    const row = out(a, last, now);
    if (!hasJoined(a)) neverSignedIn.push(row);
    else if (!callsIn.get(a.id)) zeroCalls.push(row);
    else if (last && now.getTime() - last.getTime() > IDLE_MS) idle7d.push(row);
  }

  const overdue = await listAssignments(
    workspaceId,
    scope.kind === 'lead' ? scope : w.leadId ? ({ kind: 'lead', leadId: w.leadId } as ManagerScope) : scope,
    { status: 'overdue' },
    now,
  );
  const byId = new Map(agents.map((a) => [a.id, a]));
  const pending = overdue.length
    ? await prisma.practiceAssignmentAgent.findMany({
        where: { assignmentId: { in: overdue.map((o) => o.id) }, completedAt: null },
        select: { assignmentId: true, practiceAgentId: true },
      })
    : [];
  const overdueAssignments = overdue.map((o) => ({
    assignmentId: o.id,
    personaName: o.personaName,
    dueAt: o.dueAt!,
    agents: pending
      .filter((p) => p.assignmentId === o.id && byId.has(p.practiceAgentId))
      .map((p) => out(byId.get(p.practiceAgentId)!, lastCall.get(p.practiceAgentId) ?? null, now)),
  }));

  return {
    zeroCalls: zeroCalls.slice(0, PANEL_CAP),
    idle7d: idle7d.slice(0, PANEL_CAP),
    neverSignedIn: neverSignedIn.slice(0, PANEL_CAP),
    overdueAssignments: overdueAssignments.filter((o) => o.agents.length > 0),
  };
}

// ---------------------------------------------------------------------------
// Sending

interface PendingNudge {
  nudgeId: string;
  agentId: string;
}

const deliveries: Promise<void>[] = [];

/** Test seam: waits for every nudge email this process has started sending. */
export async function flushPracticeNudges(): Promise<void> {
  while (deliveries.length) await Promise.allSettled(deliveries.splice(0));
}

function reminderEmail(agent: { name: string | null }, workspaceName: string, inviter: string | null) {
  const url = env.practiceAppUrl || null;
  const greeting = agent.name ? `Hi ${agent.name.split(/\s+/)[0]},` : 'Hi,';
  const paragraphs = [
    greeting,
    inviter
      ? `${inviter} would like you to keep practising your sales calls at ${workspaceName}.`
      : `Your manager would like you to keep practising your sales calls at ${workspaceName}.`,
    'A practice call takes a few minutes in your browser: pick an AI customer and start talking.',
  ];
  return {
    subject: 'A reminder to practise on Pineyard',
    text: `${paragraphs.join('\n\n')}${url ? `\n\nStart practising: ${url}` : ''}\n`,
    html: practiceEmailHtml({ heading: 'Time for a practice call', paragraphs, ...(url ? { cta: { label: 'Start practising', url } } : {}) }),
  };
}

async function deliver(batch: PendingNudge[]): Promise<void> {
  const queue = [...batch];
  const worker = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      try {
        const agent = await prisma.practiceAgent.findUnique({
          where: { id: next.agentId },
          include: { workspace: { select: { name: true } }, lead: { select: { name: true, email: true } } },
        });
        if (!agent || agent.status === 'REMOVED' || agent.declinedAt || agent.erasedAt) {
          await prisma.practiceNudge.update({ where: { id: next.nudgeId }, data: { status: 'NOT_SENT' } });
          continue;
        }
        const result = await sendPracticeEmail({
          to: agent.email,
          ...reminderEmail(agent, agent.workspace.name, agent.lead ? agent.lead.name || agent.lead.email : null),
        });
        await prisma.practiceNudge.update({
          where: { id: next.nudgeId },
          data: { status: result.status, error: result.errorCode ?? null },
        });
      } catch (err) {
        console.error('[practice] nudge delivery failed', { nudgeId: next.nudgeId, code: err instanceof Error ? err.name : 'unknown' });
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(DELIVERY_CONCURRENCY, batch.length) }, worker));
}

/**
 * Nudges the given agents (or, with none named, everyone on the panel who can
 * be nudged now). An agent who never signed in gets their invitation again
 * through the invite queue; anyone else gets a practice reminder email. The
 * cooldown is claimed with a conditional write, so two clicks send one email.
 */
export async function nudgeAgents(input: {
  workspaceId: string;
  scope: ManagerScope;
  sentByAccountId: string;
  agentIds?: string[];
  status: 'SETUP' | 'LIVE';
  now?: Date;
}): Promise<{ queued: number; skipped: Array<{ agentId: string; reason: NudgeSkipReason }> }> {
  const now = input.now ?? new Date();
  const { workspaceId, scope } = input;
  if (input.status !== 'LIVE') {
    throw new ApiError(409, 'PRACTICE_NOT_ENABLED', 'Agents can be reminded once Sales Practice is live in this workspace.', {
      reason: 'WORKSPACE_SETUP',
    });
  }

  let candidates: PracticeAgent[];
  if (input.agentIds?.length) {
    const ids = [...new Set(input.agentIds)];
    candidates = await prisma.practiceAgent.findMany({
      where: { id: { in: ids }, workspaceId, ...(scope.kind === 'lead' ? { leadId: scope.leadId } : {}) },
    });
    if (candidates.length !== ids.length) throw new ApiError(404, 'NOT_FOUND', 'Sales agent not found.');
  } else {
    const panel = await nudgePanel(workspaceId, scope, { from: new Date(now.getTime() - DEFAULT_WINDOW_DAYS * 86_400_000), to: now, leadId: scope.leadId }, now);
    const ids = new Set([...panel.neverSignedIn, ...panel.zeroCalls, ...panel.idle7d].filter((a) => a.canNudge).map((a) => a.id));
    candidates = ids.size ? await prisma.practiceAgent.findMany({ where: { id: { in: [...ids] }, workspaceId } }) : [];
  }

  const skipped: Array<{ agentId: string; reason: NudgeSkipReason }> = [];
  const invite: PracticeAgent[] = [];
  const remind: PracticeAgent[] = [];
  const mail = practiceMailConfigured();
  for (const a of candidates) {
    if (a.status === 'REMOVED' || a.erasedAt) skipped.push({ agentId: a.id, reason: 'REMOVED' });
    else if (a.declinedAt) skipped.push({ agentId: a.id, reason: 'DECLINED' });
    else if (!canNudge(a, now)) skipped.push({ agentId: a.id, reason: 'COOLDOWN' });
    else if (!hasJoined(a)) invite.push(a);
    else if (!mail) skipped.push({ agentId: a.id, reason: 'NO_EMAIL_PROVIDER' });
    else remind.push(a);
  }

  await assertInviteBudget(workspaceId, invite.length + remind.length, now);

  const cutoff = new Date(now.getTime() - NUDGE_COOLDOWN_MS);
  const claim = async (a: PracticeAgent): Promise<boolean> => {
    const { count } = await prisma.practiceAgent.updateMany({
      where: { id: a.id, OR: [{ lastNudgedAt: null }, { lastNudgedAt: { lte: cutoff } }] },
      data: { lastNudgedAt: now },
    });
    if (count === 0) skipped.push({ agentId: a.id, reason: 'COOLDOWN' });
    return count === 1;
  };

  const invited: string[] = [];
  for (const a of invite) {
    if (!(await claim(a))) continue;
    await prisma.practiceAgent.update({ where: { id: a.id }, data: { inviteStatus: 'QUEUED' } });
    await prisma.practiceNudge.create({
      data: { workspaceId, practiceAgentId: a.id, kind: 'INVITE_REMINDER' satisfies PracticeNudgeKind, sentByAccountId: input.sentByAccountId, status: 'QUEUED' },
    });
    invited.push(a.id);
  }
  await queueInvites('agent', invited);

  const pending: PendingNudge[] = [];
  for (const a of remind) {
    if (!(await claim(a))) continue;
    const row = await prisma.practiceNudge.create({
      data: { workspaceId, practiceAgentId: a.id, kind: 'PRACTICE_REMINDER', sentByAccountId: input.sentByAccountId, status: 'QUEUED' },
    });
    pending.push({ nudgeId: row.id, agentId: a.id });
  }
  if (pending.length) {
    const job = new Promise<void>((resolve) => setImmediate(() => void deliver(pending).finally(resolve)));
    deliveries.push(job);
  }

  return { queued: invited.length + pending.length, skipped };
}

// ---------------------------------------------------------------------------
// The lead's own preferences (PATCH /me)

export const meSchema = z
  .object({
    digestOptOut: z.boolean(),
    name: z.string().trim().max(80).nullable(),
  })
  .partial();

export async function updateLeadMe(leadId: string, body: z.infer<typeof meSchema>) {
  const lead = await prisma.salesLead.update({
    where: { id: leadId },
    data: {
      ...(body.digestOptOut !== undefined ? { digestOptOut: body.digestOptOut } : {}),
      ...(body.name !== undefined ? { name: body.name || null } : {}),
    },
  });
  return { email: lead.email, name: lead.name, digestOptOut: lead.digestOptOut };
}
