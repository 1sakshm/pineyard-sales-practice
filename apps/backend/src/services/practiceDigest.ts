import { prisma } from '../lib/prisma.js';
import { env } from '../lib/env.js';
import { practiceEmailHtml, practiceMailConfigured, sendPracticeEmail } from '../lib/practiceMail.js';
import { practiceStatusOf, startOfIstWeek, type ManagerScope } from './practiceAccess.js';
import { assignmentCounts } from './practiceAssignments.js';
import { overviewReport } from './practiceReports.js';
import { reviewQueueCount } from './practiceReview.js';
import { statusWhere } from './practiceStaff.js';

/**
 * The hourly Sales Practice mail tick (v2 spec §7.2), on the maintenance
 * queue behind `PRACTICE_DIGEST_ENABLED`:
 *
 * (a) **The weekly digest** to each active lead of a LIVE workspace who has
 *     signed in and not opted out, once per week, from Monday 09:00 IST. Built
 *     from `overviewReport` over the last seven days, with links back to the
 *     dashboard. Lead-facing, so it may carry scores.
 * (b) **Assignment reminders** to agents, once per assignment, when it falls
 *     due within 24 hours. Agent-facing, so it is score-free by construction:
 *     who gets one depends on call counts only, never on a pass.
 *
 * Both claim their row with a conditional write before sending (`lastDigestAt`,
 * `remindedAt`), so two instances — or a tick that outlives the hour — send
 * each email once. Without a mail provider the tick does nothing and stamps
 * nothing, so turning mail on later still sends this week's digest.
 */

const DIGEST_BATCH = 200;
const REMINDER_BATCH = 200;
const DAY_MS = 86_400_000;
const DIGEST_HOUR_IST = 9;

/** The latest Monday 09:00 IST at or before `now`. */
export function digestBoundary(now: Date): Date {
  const monday = startOfIstWeek(now).getTime() + DIGEST_HOUR_IST * 3_600_000;
  return new Date(monday <= now.getTime() ? monday : monday - 7 * DAY_MS);
}

function dashboardBase(): string | null {
  const base = env.dashboardUrl;
  return base ? base.replace(/\/+$/, '') : null;
}

const istDate = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  hour: 'numeric',
  minute: '2-digit',
});

function pct(n: number | null | undefined): string {
  return n === null || n === undefined ? '—' : `${Math.round(n)}%`;
}

interface OverviewLike {
  totals?: { calls?: number; activeAgents?: number; averageScore?: number | null; passRate?: number | null; practiceMinutes?: number };
  team?: { agents?: number; neverSignedIn?: number };
  top?: Array<{ agent?: { email?: string; name?: string | null }; totals?: { averageScore?: number | null } }>;
  biggestGaps?: Array<{ question?: string; passShare?: number | null }>;
}

export async function buildDigest(input: { workspaceId: string; workspaceName: string; lead: { id: string; name: string | null } }, now: Date) {
  const from = new Date(now.getTime() - 7 * DAY_MS);
  const scope = { kind: 'lead', leadId: input.lead.id } as ManagerScope;
  const [overview, assignments, reviewQueue] = await Promise.all([
    overviewReport(input.workspaceId, { from, to: now, leadId: input.lead.id }) as Promise<OverviewLike>,
    assignmentCounts(input.workspaceId, scope, now),
    reviewQueueCount(input.workspaceId, scope),
  ]);

  const t = overview.totals ?? {};
  const calls = t.calls ?? 0;
  const lines: string[] = [];
  lines.push(
    calls === 0
      ? 'Nobody on your team practised in the last 7 days.'
      : `Your team made ${calls} practice call${calls === 1 ? '' : 's'} in the last 7 days` +
          ` (${t.activeAgents ?? 0} agent${t.activeAgents === 1 ? '' : 's'} practising, ${t.practiceMinutes ?? 0} minutes).`,
  );
  if (calls > 0) lines.push(`Average score ${t.averageScore ?? '—'}, pass rate ${pct(t.passRate)}.`);
  const top = (overview.top ?? []).slice(0, 3).map((r) => r.agent?.name || r.agent?.email).filter(Boolean);
  if (top.length) lines.push(`Top of the leaderboard: ${top.join(', ')}.`);
  const gap = (overview.biggestGaps ?? [])[0];
  if (gap?.question) lines.push(`Most-missed point: "${gap.question}" (passed ${pct(gap.passShare)} of the time).`);
  if (overview.team?.neverSignedIn) {
    lines.push(`${overview.team.neverSignedIn} agent${overview.team.neverSignedIn === 1 ? ' has' : 's have'} never signed in.`);
  }
  if (assignments.overdue) lines.push(`${assignments.overdue} assignment${assignments.overdue === 1 ? ' is' : 's are'} overdue.`);
  if (reviewQueue) lines.push(`${reviewQueue} call${reviewQueue === 1 ? '' : 's'} need${reviewQueue === 1 ? 's' : ''} your review.`);

  const base = dashboardBase();
  const query = `from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent(now.toISOString())}`;
  const url = base ? `${base}/sales-practice/${input.workspaceId}?${query}` : null;
  const settingsUrl = base ? `${base}/sales-practice/${input.workspaceId}/settings` : null;
  const greeting = input.lead.name ? `Hi ${input.lead.name.split(/\s+/)[0]},` : 'Hi,';
  const footer = `You get this every Monday. Turn it off any time${settingsUrl ? ` in Sales Practice settings: ${settingsUrl}` : ' in Sales Practice settings'}.`;
  const paragraphs = [greeting, ...lines, footer];
  return {
    subject: `Your team's practice week at ${input.workspaceName}: ${calls} call${calls === 1 ? '' : 's'}`,
    text: `${paragraphs.join('\n\n')}${url ? `\n\nOpen the report: ${url}` : ''}\n`,
    html: practiceEmailHtml({
      heading: `Practice this week at ${input.workspaceName}`,
      paragraphs,
      ...(url ? { cta: { label: 'Open the report', url } } : {}),
    }),
  };
}

async function sendDigests(now: Date): Promise<{ sent: number; failed: number }> {
  const boundary = digestBoundary(now);
  const leads = await prisma.salesLead.findMany({
    where: {
      removedAt: null,
      role: 'LEAD',
      digestOptOut: false,
      accountId: { not: null },
      createdAt: { lt: boundary },
      OR: [{ lastDigestAt: null }, { lastDigestAt: { lt: boundary } }],
      // LIVE in the query, not after it: a lead skipped in the loop is never
      // stamped, so 200 leads of SETUP workspaces used to fill every batch and
      // starve every LIVE workspace's digest.
      workspace: { deletedAt: null, practiceSettings: { is: statusWhere('LIVE') } },
    },
    include: { workspace: { select: { id: true, name: true, practiceSettings: true } } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    take: DIGEST_BATCH,
  });
  let sent = 0;
  let failed = 0;
  for (const lead of leads) {
    if (practiceStatusOf(lead.workspace.practiceSettings) !== 'LIVE') continue;
    const { count } = await prisma.salesLead.updateMany({
      where: { id: lead.id, OR: [{ lastDigestAt: null }, { lastDigestAt: { lt: boundary } }] },
      data: { lastDigestAt: now },
    });
    if (count !== 1) continue;
    try {
      const email = await buildDigest({ workspaceId: lead.workspace.id, workspaceName: lead.workspace.name, lead }, now);
      const result = await sendPracticeEmail({ to: lead.email, ...email });
      if (result.status === 'SENT') sent += 1;
      else if (result.status === 'FAILED') {
        failed += 1;
        // Given back, so the next hour tries again rather than skipping a week.
        await prisma.salesLead.update({ where: { id: lead.id }, data: { lastDigestAt: lead.lastDigestAt } });
      }
    } catch (err) {
      failed += 1;
      await prisma.salesLead.update({ where: { id: lead.id }, data: { lastDigestAt: lead.lastDigestAt } }).catch(() => undefined);
      console.error('[practice] digest failed', { leadId: lead.id, code: err instanceof Error ? err.name : 'unknown' });
    }
  }
  return { sent, failed };
}

function reminderEmail(input: { personaName: string; dueAt: Date; note: string | null; targetCalls: number | null; callsDone: number; agentName: string | null }) {
  const url = env.practiceAppUrl || null;
  const left = input.targetCalls !== null ? Math.max(0, input.targetCalls - input.callsDone) : null;
  const paragraphs = [
    input.agentName ? `Hi ${input.agentName.split(/\s+/)[0]},` : 'Hi,',
    `Your practice with ${input.personaName} is due ${istDate.format(input.dueAt)} IST.`,
    ...(left ? [`${left} more call${left === 1 ? '' : 's'} to go.`] : []),
    ...(input.note ? [`Your manager's note: ${input.note}`] : []),
  ];
  return {
    subject: `Practice with ${input.personaName} is due soon`,
    text: `${paragraphs.join('\n\n')}${url ? `\n\nStart practising: ${url}` : ''}\n`,
    html: practiceEmailHtml({ heading: 'Your practice is due soon', paragraphs, ...(url ? { cta: { label: 'Start practising', url } } : {}) }),
  };
}

async function sendAssignmentReminders(now: Date): Promise<{ sent: number; failed: number }> {
  const due = await prisma.practiceAssignment.findMany({
    where: {
      cancelledAt: null,
      remindedAt: null,
      dueAt: { gt: now, lte: new Date(now.getTime() + DAY_MS) },
      // Both filters in the query for the digest's reason: a skipped row is
      // never stamped, and enough of them would fill every batch.
      workspace: { deletedAt: null, practiceSettings: { is: statusWhere('LIVE') } },
      persona: { published: true },
    },
    include: {
      persona: { select: { name: true, published: true } },
      workspace: { select: { practiceSettings: true } },
      agents: {
        include: { agent: { select: { id: true, email: true, name: true, status: true, declinedAt: true, erasedAt: true } } },
      },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    take: REMINDER_BATCH,
  });
  let sent = 0;
  let failed = 0;
  for (const a of due) {
    if (practiceStatusOf(a.workspace.practiceSettings) !== 'LIVE' || !a.persona.published) continue;
    const { count } = await prisma.practiceAssignment.updateMany({ where: { id: a.id, remindedAt: null }, data: { remindedAt: now } });
    if (count !== 1) continue;
    for (const row of a.agents) {
      const agent = row.agent;
      if (agent.status === 'REMOVED' || agent.declinedAt || agent.erasedAt) continue;
      // Score-free: with a call target, only those short of it; without one, everyone (a pass never decides who is reminded).
      if (a.targetCalls !== null && row.callsDone >= a.targetCalls) continue;
      try {
        const result = await sendPracticeEmail({
          to: agent.email,
          ...reminderEmail({ personaName: a.persona.name, dueAt: a.dueAt!, note: a.note, targetCalls: a.targetCalls, callsDone: row.callsDone, agentName: agent.name }),
        });
        await prisma.practiceNudge.create({
          data: { workspaceId: a.workspaceId, practiceAgentId: agent.id, kind: 'ASSIGNMENT_DUE', status: result.status, error: result.errorCode ?? null },
        });
        if (result.status === 'SENT') sent += 1;
        else if (result.status === 'FAILED') failed += 1;
      } catch (err) {
        failed += 1;
        console.error('[practice] assignment reminder failed', { assignmentId: a.id, code: err instanceof Error ? err.name : 'unknown' });
      }
    }
  }
  return { sent, failed };
}

export async function runPracticeDigestTick(now: Date = new Date()) {
  if (!practiceMailConfigured()) return { digests: 0, reminders: 0, failed: 0 };
  const digests = await sendDigests(now);
  const reminders = await sendAssignmentReminders(now);
  return { digests: digests.sent, reminders: reminders.sent, failed: digests.failed + reminders.failed };
}
