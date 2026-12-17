import type { PracticeInviteStatus } from '@prisma/client';
import { clerkClient } from '@clerk/express';
import { prisma } from '../lib/prisma.js';
import { env } from '../lib/env.js';
import { ApiError } from '../lib/errors.js';
import { isTestAuthEnabled } from '../middleware/auth.js';
import { practiceEmailHtml, practiceMailConfigured, sendPracticeEmail } from '../lib/practiceMail.js';
import type { PracticeJobData } from '../lib/queue/types.js';
import { practiceStatusOf } from './practiceAccess.js';

/**
 * Sales Practice invitations, sent OUTSIDE the request (S24).
 *
 * v1 created a Clerk invitation per email inside the add-agents request, one
 * at a time: 500 emails took longer than the dashboard's 20 s timeout, the
 * retry then reported every email "already added", and nobody knew who had
 * been invited. Now the request only writes rows (`inviteStatus = QUEUED`, or
 * `HELD` while the workspace is not LIVE), and this queue sends them:
 *
 * - the address already has an Pineyard sign-in → a branded Pineyard email with a
 *   sign-in link → `EXISTING_USER`;
 * - otherwise a Clerk invitation with `notify: false` and the branded email
 *   carrying Clerk's invitation URL → `SENT`;
 * - no mail provider configured → Clerk sends its own email (`notify: true`)
 *   → `SENT`; under test auth nothing is sent → `NOT_SENT`;
 * - the last failed attempt → `FAILED` with the provider's error CODE only
 *   in `lastInviteError` (S9: a message may carry the address).
 *
 * The copy says Pineyard, never "Vocobase".
 */

export const INVITE_COOLDOWN_MS = 60 * 60_000;
const DAY_MS = 86_400_000;
/** A QUEUED row untouched for this long lost its job (Redis flushed, enqueue failed): the sweep re-queues it. */
const STALE_QUEUED_MS = 10 * 60_000;

// ---------------------------------------------------------------------------
// Enqueueing

type Enqueuer = (jobs: PracticeJobData[]) => Promise<void>;

/** Jobs recorded under vitest instead of reaching Redis. `drainInviteJobs` runs them. */
const testJobs: PracticeJobData[] = [];

const defaultEnqueuer: Enqueuer = async (jobs) => {
  if (process.env.VITEST) {
    testJobs.push(...jobs);
    return;
  }
  // Imported lazily so building the app does not open a Redis connection.
  const { practiceQueue } = await import('../lib/queue/queues.js');
  await Promise.race([
    practiceQueue.addBulk(jobs.map((data) => ({ name: 'invite', data }))),
    new Promise((_, reject) => setTimeout(() => reject(new Error('enqueue timeout')), 5_000)),
  ]);
};

let enqueuer: Enqueuer = defaultEnqueuer;

/** Test seam. */
export function setInviteEnqueuer(fn: Enqueuer | null): void {
  enqueuer = fn ?? defaultEnqueuer;
}

/** Test seam: runs every job recorded so far, in order. */
export async function drainInviteJobs(): Promise<number> {
  let ran = 0;
  while (testJobs.length) {
    const job = testJobs.shift()!;
    await runInviteJob(job, { final: true });
    ran += 1;
  }
  return ran;
}

/** Test seam. */
export function pendingInviteJobs(): readonly PracticeJobData[] {
  return testJobs;
}

/**
 * Queues the invitations of rows already marked `QUEUED`. Never throws: the
 * rows are committed, and a lost job is picked up again by the sweep
 * (`requeueStaleInvites`).
 */
export async function queueInvites(target: 'agent' | 'lead', ids: string[]): Promise<void> {
  if (!ids.length) return;
  try {
    await enqueuer(ids.map((id) => ({ kind: 'invite' as const, target, id })));
  } catch (err) {
    console.warn(`[practice-invites] could not queue ${ids.length} ${target} invite(s); the sweep will retry:`, err instanceof Error ? err.message : err);
  }
}

/** The initial invite status for a new or re-queued row in a workspace of this status. */
export function initialInviteStatus(target: 'agent' | 'lead', status: 'OFF' | 'SETUP' | 'LIVE'): PracticeInviteStatus {
  if (target === 'agent') return status === 'LIVE' ? 'QUEUED' : 'HELD';
  return status === 'OFF' ? 'HELD' : 'QUEUED';
}

/**
 * Sends what was held while the workspace was not LIVE (agents) or OFF
 * (leads). Called by the staff PATCH when the status changes. Returns how many
 * invitations were queued.
 */
export async function releaseHeldInvites(workspaceId: string): Promise<number> {
  const settings = await prisma.practiceSettings.findUnique({ where: { workspaceId } });
  const status = practiceStatusOf(settings);
  if (status === 'OFF') return 0;

  const leads = await prisma.salesLead.findMany({
    where: { workspaceId, removedAt: null, inviteStatus: 'HELD' },
    select: { id: true },
  });
  if (leads.length) {
    await prisma.salesLead.updateMany({ where: { id: { in: leads.map((l) => l.id) }, inviteStatus: 'HELD' }, data: { inviteStatus: 'QUEUED' } });
  }
  let agents: Array<{ id: string }> = [];
  if (status === 'LIVE') {
    agents = await prisma.practiceAgent.findMany({
      where: { workspaceId, status: { not: 'REMOVED' }, declinedAt: null, erasedAt: null, inviteStatus: 'HELD' },
      select: { id: true },
    });
    if (agents.length) {
      await prisma.practiceAgent.updateMany({ where: { id: { in: agents.map((a) => a.id) }, inviteStatus: 'HELD' }, data: { inviteStatus: 'QUEUED' } });
    }
  }
  await queueInvites('lead', leads.map((l) => l.id));
  await queueInvites('agent', agents.map((a) => a.id));
  return leads.length + agents.length;
}

/** Re-queues QUEUED rows whose job was lost. Run by the practice sweep. */
export async function requeueStaleInvites(now: Date = new Date()): Promise<number> {
  const before = new Date(now.getTime() - STALE_QUEUED_MS);
  const [agents, leads] = await Promise.all([
    prisma.practiceAgent.findMany({ where: { inviteStatus: 'QUEUED', updatedAt: { lt: before } }, select: { id: true }, take: 200 }),
    prisma.salesLead.findMany({ where: { inviteStatus: 'QUEUED', removedAt: null, OR: [{ invitedAt: null }, { invitedAt: { lt: before } }] }, select: { id: true, createdAt: true }, take: 200 }),
  ]);
  const staleLeads = leads.filter((l) => l.createdAt < before);
  if (agents.length) {
    // Touch the rows so the next sweep does not queue them again straight away.
    await prisma.practiceAgent.updateMany({ where: { id: { in: agents.map((a) => a.id) } }, data: { inviteStatus: 'QUEUED' } });
  }
  await queueInvites('agent', agents.map((a) => a.id));
  await queueInvites('lead', staleLeads.map((l) => l.id));
  return agents.length + staleLeads.length;
}

// ---------------------------------------------------------------------------
// The daily cap (S9) and the resend cooldown

/**
 * Invitations and nudges a workspace has sent (or queued) in the last 24 h:
 * agents and leads invited or waiting in the queue, plus every nudge row.
 */
export async function invitesUsedToday(workspaceId: string, now: Date = new Date()): Promise<number> {
  const since = new Date(now.getTime() - DAY_MS);
  const [agents, leads, nudges] = await Promise.all([
    prisma.practiceAgent.count({ where: { workspaceId, OR: [{ invitedAt: { gte: since } }, { inviteStatus: 'QUEUED' }] } }),
    prisma.salesLead.count({ where: { workspaceId, OR: [{ invitedAt: { gte: since } }, { inviteStatus: 'QUEUED' }] } }),
    prisma.practiceNudge.count({ where: { workspaceId, createdAt: { gte: since } } }),
  ]);
  return agents + leads + nudges;
}

/** Refuses with 429 PRACTICE_INVITE_CAP when `n` more would pass the workspace's daily budget. */
export async function assertInviteBudget(workspaceId: string, n: number, now: Date = new Date()): Promise<void> {
  if (n <= 0) return;
  const used = await invitesUsedToday(workspaceId, now);
  if (used + n > env.practiceInvitesPerDay) {
    throw new ApiError(429, 'PRACTICE_INVITE_CAP', `This workspace has sent its ${env.practiceInvitesPerDay} invitations for today. Try again tomorrow.`, {
      limit: env.practiceInvitesPerDay,
    });
  }
}

/** Refuses a resend within an hour of the last one (S9). */
export function assertInviteCooldown(row: { invitedAt: Date | null }, now: Date = new Date()): void {
  if (!row.invitedAt) return;
  const waited = now.getTime() - row.invitedAt.getTime();
  if (waited < INVITE_COOLDOWN_MS) {
    const retryAfterSecs = Math.max(1, Math.ceil((INVITE_COOLDOWN_MS - waited) / 1000));
    throw new ApiError(429, 'PRACTICE_INVITE_COOLDOWN', 'An invitation went out less than an hour ago. Try again later.', { retryAfterSecs });
  }
}

// ---------------------------------------------------------------------------
// The worker

interface InviteTarget {
  email: string;
  workspaceName: string;
  /** Who set it up, for the email: the lead's name or email (agents only). */
  inviter: string | null;
  /** Where a new user signs up, and where an existing one signs in. */
  signUpUrl: string | null;
  signInUrl: string | null;
}

function baseUrl(target: 'agent' | 'lead'): string | null {
  const base = target === 'agent' ? env.practiceAppUrl : env.dashboardUrl;
  return base ? base.replace(/\/+$/, '') : null;
}

/** Clerk's error code (ClerkAPIResponseError carries `errors[0].code`), never its message. */
function clerkErrorCode(err: unknown): string {
  const errors = (err as { errors?: Array<{ code?: unknown }> } | null)?.errors;
  const code = Array.isArray(errors) && typeof errors[0]?.code === 'string' ? errors[0].code : null;
  if (code && /^[a-z0-9_.-]{1,64}$/i.test(code)) return code;
  const status = (err as { status?: unknown } | null)?.status;
  return typeof status === 'number' ? `CLERK_HTTP_${status}` : 'CLERK_ERROR';
}

function isExistingUserError(code: string): boolean {
  return code === 'form_identifier_exists' || code === 'duplicate_record';
}

function emailFor(target: 'agent' | 'lead', t: InviteTarget, url: string, existing: boolean) {
  if (target === 'agent') {
    const who = t.inviter ?? 'Your manager';
    const intro = t.inviter
      ? `Your manager ${t.inviter} set up Pineyard sales practice for you at ${t.workspaceName}.`
      : `Your manager set up Pineyard sales practice for you at ${t.workspaceName}.`;
    const paragraphs = [
      intro,
      'Practise real sales conversations with AI customers whenever it suits you: each call takes a few minutes, in your browser, with your microphone.',
      existing
        ? `You already have an Pineyard sign-in. Sign in with this email address and join ${t.workspaceName} to start.`
        : 'Create your sign-in with this email address to start.',
    ];
    const cta = { label: existing ? 'Sign in and join' : 'Start practising', url };
    return {
      subject: `${who} set up sales practice for you on Pineyard`,
      text: `${paragraphs.join('\n\n')}\n\n${cta.label}: ${url}\n`,
      html: practiceEmailHtml({ heading: 'You have been added to Pineyard Sales Practice', paragraphs, cta }),
    };
  }
  const paragraphs = [
    `You have been added as a sales lead for ${t.workspaceName} in Pineyard Sales Practice.`,
    'Build AI customers for your team to practise on, add your sales agents, and see how every call went.',
    existing ? 'Sign in with this email address to open it.' : 'Create your sign-in with this email address to open it.',
  ];
  const cta = { label: existing ? 'Open Sales Practice' : 'Get started', url };
  return {
    subject: `Your Pineyard Sales Practice for ${t.workspaceName} is ready`,
    text: `${paragraphs.join('\n\n')}\n\n${cta.label}: ${url}\n`,
    html: practiceEmailHtml({
      heading: 'Sales Practice is ready for your team',
      paragraphs,
      cta,
      footer: 'You received this because Pineyard set up Sales Practice for your team.',
    }),
  };
}

async function loadTarget(job: PracticeJobData): Promise<{ target: InviteTarget; inviteStatus: PracticeInviteStatus | null; live: boolean } | null> {
  if (job.target === 'agent') {
    const row = await prisma.practiceAgent.findUnique({
      where: { id: job.id },
      include: { workspace: { select: { name: true, deletedAt: true, practiceSettings: true } }, lead: { select: { name: true, email: true } } },
    });
    if (!row || row.status === 'REMOVED' || row.declinedAt || row.erasedAt || row.workspace.deletedAt) return null;
    const base = baseUrl('agent');
    return {
      inviteStatus: row.inviteStatus,
      live: practiceStatusOf(row.workspace.practiceSettings) === 'LIVE',
      target: {
        email: row.email,
        workspaceName: row.workspace.name,
        inviter: row.lead ? row.lead.name || row.lead.email : null,
        signUpUrl: base ? `${base}/sign-up` : null,
        signInUrl: base ? `${base}/sign-in` : null,
      },
    };
  }
  const row = await prisma.salesLead.findUnique({
    where: { id: job.id },
    include: { workspace: { select: { name: true, deletedAt: true, practiceSettings: true } } },
  });
  if (!row || row.removedAt || row.workspace.deletedAt) return null;
  const base = baseUrl('lead');
  return {
    inviteStatus: row.inviteStatus,
    live: practiceStatusOf(row.workspace.practiceSettings) !== 'OFF',
    target: {
      email: row.email,
      workspaceName: row.workspace.name,
      inviter: null,
      signUpUrl: base ? `${base}/sign-up` : null,
      signInUrl: base ? `${base}/sign-in` : null,
    },
  };
}

async function record(job: PracticeJobData, data: { inviteStatus: PracticeInviteStatus; lastInviteError?: string | null; sent?: boolean }): Promise<void> {
  const update = {
    inviteStatus: data.inviteStatus,
    lastInviteError: data.lastInviteError ?? null,
    ...(data.sent ? { invitedAt: new Date() } : {}),
  };
  // Conditional on QUEUED, so a row removed or re-held meanwhile keeps its newer state.
  if (job.target === 'agent') {
    await prisma.practiceAgent.updateMany({
      where: { id: job.id, inviteStatus: 'QUEUED' },
      data: { ...update, inviteAttempts: { increment: 1 } },
    });
  } else {
    await prisma.salesLead.updateMany({ where: { id: job.id, inviteStatus: 'QUEUED' }, data: update });
  }
}

/**
 * Sends one invitation. `final` says whether this is the job's last attempt:
 * earlier failures throw so BullMQ retries with the row still QUEUED; the last
 * one records FAILED.
 */
export async function runInviteJob(job: PracticeJobData, opts: { final: boolean }): Promise<PracticeInviteStatus | null> {
  const loaded = await loadTarget(job);
  if (!loaded || loaded.inviteStatus !== 'QUEUED') return null;
  const { target } = loaded;

  if (!loaded.live) {
    await record(job, { inviteStatus: 'HELD' });
    return 'HELD';
  }

  const fail = async (code: string): Promise<PracticeInviteStatus> => {
    if (!opts.final) throw new Error(`invite failed: ${code}`);
    await record(job, { inviteStatus: 'FAILED', lastInviteError: code });
    return 'FAILED';
  };

  const sendBranded = async (url: string, existing: boolean): Promise<PracticeInviteStatus> => {
    const result = await sendPracticeEmail({ to: target.email, ...emailFor(job.target, target, url, existing) });
    if (result.status === 'SENT') {
      const status: PracticeInviteStatus = existing ? 'EXISTING_USER' : 'SENT';
      await record(job, { inviteStatus: status, sent: true });
      return status;
    }
    if (result.status === 'NOT_SENT') {
      await record(job, { inviteStatus: 'NOT_SENT' });
      return 'NOT_SENT';
    }
    return fail(result.errorCode ?? 'MAIL_ERROR');
  };

  const existingAccount = await prisma.account.findFirst({
    where: { email: { equals: target.email, mode: 'insensitive' } },
    select: { id: true },
  });
  const signIn = target.signInUrl ?? target.signUpUrl;
  if (existingAccount) {
    if (!signIn || !practiceMailConfigured()) {
      // They can already sign in; nothing to send without branded mail.
      await record(job, { inviteStatus: 'NOT_SENT' });
      return 'NOT_SENT';
    }
    return sendBranded(signIn, true);
  }

  if (isTestAuthEnabled()) {
    await record(job, { inviteStatus: 'NOT_SENT' });
    return 'NOT_SENT';
  }

  const branded = practiceMailConfigured();
  try {
    const invitation = await clerkClient.invitations.createInvitation({
      emailAddress: target.email,
      ...(target.signUpUrl ? { redirectUrl: target.signUpUrl } : {}),
      notify: !branded,
      ignoreExisting: true,
    });
    if (!branded) {
      await record(job, { inviteStatus: 'SENT', sent: true });
      return 'SENT';
    }
    const url = invitation.url ?? target.signUpUrl;
    if (!url) return fail('NO_INVITATION_URL');
    return sendBranded(url, false);
  } catch (err) {
    const code = clerkErrorCode(err);
    if (isExistingUserError(code) && signIn && branded) return sendBranded(signIn, true);
    console.warn(`[practice-invites] ${job.target} ${job.id}: Clerk refused (${code})`);
    return fail(code);
  }
}
