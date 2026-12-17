import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Account, PracticeAgent, PracticePersona, SalesLead, Workspace } from '@prisma/client';

const { createApp } = await import('../src/app.js');
const { prisma } = await import('../src/lib/prisma.js');
const { truncateAll } = await import('./setup.js');
const { as, makeSuperAdmin } = await import('./helpers.js');
const { setPracticeMailTransport } = await import('../src/lib/practiceMail.js');
const { setInviteEnqueuer } = await import('../src/services/practiceInvites.js');
const { flushPracticeNudges } = await import('../src/services/practiceNudges.js');
const { digestBoundary, runPracticeDigestTick } = await import('../src/services/practiceDigest.js');
const f = await import('./practice-features-fixtures.js');

/**
 * "Needs a nudge", the reminder action, PATCH /me and the hourly digest +
 * assignment-reminder tick (v2 spec §5.1, §5.8, §7.2).
 */

const app = createApp();
const LEAD = as('user_lead', 'lead@acme.test');
const DAY = 86_400_000;

let owner: Account;
let workspace: Workspace;
let lead1: SalesLead;
let lead2: SalesLead;
let p: PracticePersona;
let sent: Array<{ to: string; subject: string; text: string }>;
let queued: Array<{ target: string; id: string }>;

beforeEach(async () => {
  await truncateAll();
  sent = [];
  queued = [];
  setPracticeMailTransport(null);
  setInviteEnqueuer(async (jobs) => {
    queued.push(...jobs.map((j) => ({ target: j.target, id: j.id })));
  });
  ({ owner, workspace } = await f.practiceWorkspace());
  lead1 = await f.lead(workspace, 'lead@acme.test');
  lead2 = await f.lead(workspace, 'lead2@acme.test');
  p = await f.persona(workspace, owner);
});

afterEach(async () => {
  setPracticeMailTransport(null);
  setInviteEnqueuer(null);
  await flushPracticeNudges();
  await truncateAll();
});

const ws = (path: string) => `/api/workspaces/${workspace.id}/practice${path}`;
const captureMail = () =>
  setPracticeMailTransport(async (email) => {
    sent.push({ to: email.to, subject: email.subject, text: email.text });
    return { status: 'SENT' };
  });

async function team() {
  const invited = await f.rep(workspace, 'new@acme.test', lead1.id, { status: 'INVITED', joinedAt: null });
  const quiet = await f.rep(workspace, 'quiet@acme.test', lead1.id);
  const idle = await f.rep(workspace, 'idle@acme.test', lead1.id);
  const busy = await f.rep(workspace, 'busy@acme.test', lead1.id);
  const other = await f.rep(workspace, 'other@acme.test', lead2.id, { status: 'INVITED', joinedAt: null });
  await f.rep(workspace, 'gone@acme.test', lead1.id, { status: 'REMOVED', removedAt: new Date() });
  await f.call(workspace, p, { agent: idle, startedAt: new Date(Date.now() - 10 * DAY) });
  await f.call(workspace, p, { agent: busy, startedAt: new Date(Date.now() - DAY) });
  // A lead test call never counts as activity.
  await f.call(workspace, p, { isLeadTest: true, leadId: lead1.id });
  return { invited, quiet, idle, busy, other };
}

describe('the panel', () => {
  it('sorts the team into never signed in, no calls and idle, within the lead\'s own team', async () => {
    const t = await team();
    const res = await request(app).get(ws('/nudges')).set(...LEAD);
    expect(res.status).toBe(200);
    const ids = (k: string) => res.body.data[k].map((a: { id: string }) => a.id);
    expect(ids('neverSignedIn')).toEqual([t.invited.id]);
    expect(ids('zeroCalls')).toEqual([t.quiet.id]);
    expect(ids('idle7d')).toEqual([t.idle.id]);
    expect(res.body.data.overdueAssignments).toEqual([]);
    expect(Object.keys(res.body.data.zeroCalls[0]).sort()).toEqual(['canNudge', 'email', 'id', 'lastActiveAt', 'lastNudgedAt', 'name']);
  });

  it('lists overdue assignments with the agents still short of them', async () => {
    const t = await team();
    const a = await prisma.practiceAssignment.create({
      data: {
        workspaceId: workspace.id,
        personaId: p.id,
        leadId: lead1.id,
        createdByAccountId: 'x',
        createdByEmail: 'lead@acme.test',
        dueAt: new Date(Date.now() - DAY),
        targetCalls: 1,
        agents: { create: [{ practiceAgentId: t.quiet.id }, { practiceAgentId: t.busy.id, completedAt: new Date() }] },
      },
    });
    const res = await request(app).get(ws('/nudges')).set(...LEAD);
    expect(res.body.data.overdueAssignments).toEqual([
      expect.objectContaining({ assignmentId: a.id, personaName: 'Manoj', agents: [expect.objectContaining({ id: t.quiet.id })] }),
    ]);
  });
});

describe('nudging', () => {
  it('re-sends invitations to agents who never signed in, and holds a 24 h cooldown', async () => {
    const t = await team();
    const res = await request(app).post(ws('/agents/nudge')).set(...LEAD).send({ agentIds: [t.invited.id] });
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ queued: 1, skipped: [] });
    expect(queued).toEqual([{ target: 'agent', id: t.invited.id }]);
    expect((await prisma.practiceNudge.findFirstOrThrow({ where: { practiceAgentId: t.invited.id } })).kind).toBe('INVITE_REMINDER');

    const again = await request(app).post(ws('/agents/nudge')).set(...LEAD).send({ agentIds: [t.invited.id] });
    expect(again.body.data).toEqual({ queued: 0, skipped: [{ agentId: t.invited.id, reason: 'COOLDOWN' }] });
    expect((await request(app).get(ws('/nudges')).set(...LEAD)).body.data.neverSignedIn[0].canNudge).toBe(false);
  });

  it('emails a practice reminder after the response, and says when no mail provider is set', async () => {
    const t = await team();
    const none = await request(app).post(ws('/agents/nudge')).set(...LEAD).send({ agentIds: [t.quiet.id] });
    expect(none.body.data.skipped).toEqual([{ agentId: t.quiet.id, reason: 'NO_EMAIL_PROVIDER' }]);

    captureMail();
    const res = await request(app).post(ws('/agents/nudge')).set(...LEAD).send({ agentIds: [t.quiet.id] });
    expect(res.body.data.queued).toBe(1);
    await flushPracticeNudges();
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe('quiet@acme.test');
    expect(sent[0]!.text).not.toMatch(/vocobase/i);
    expect(sent[0]!.text).not.toMatch(/score|pass/i);
    const nudge = await prisma.practiceNudge.findFirstOrThrow({ where: { practiceAgentId: t.quiet.id } });
    expect(nudge).toMatchObject({ kind: 'PRACTICE_REMINDER', status: 'SENT' });
    expect(await prisma.practiceAuditLog.count({ where: { action: 'AGENTS_NUDGED' } })).toBe(1);
  });

  it('with no ids, nudges everyone on the panel who can be nudged', async () => {
    captureMail();
    const t = await team();
    const res = await request(app).post(ws('/agents/nudge')).set(...LEAD).send({});
    expect(res.body.data.queued).toBe(3);
    await flushPracticeNudges();
    expect(sent.map((s) => s.to).sort()).toEqual(['idle@acme.test', 'quiet@acme.test']);
    expect(queued.map((q) => q.id)).toEqual([t.invited.id]);
  });

  it('refuses another lead\'s agent and a workspace still in SETUP', async () => {
    const t = await team();
    expect((await request(app).post(ws('/agents/nudge')).set(...LEAD).send({ agentIds: [t.other.id] })).status).toBe(404);
    await prisma.practiceSettings.update({ where: { workspaceId: workspace.id }, data: { status: 'SETUP' } });
    const res = await request(app).post(ws('/agents/nudge')).set(...LEAD).send({ agentIds: [t.quiet.id] });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('PRACTICE_NOT_ENABLED');
  });
});

describe('PATCH /me', () => {
  it('stores a lead\'s digest opt-out and name; a super admin has no preferences here', async () => {
    const res = await request(app).patch(ws('/me')).set(...LEAD).send({ digestOptOut: true, name: 'Priya' });
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ email: 'lead@acme.test', name: 'Priya', digestOptOut: true });
    expect((await prisma.salesLead.findUniqueOrThrow({ where: { id: lead1.id } })).digestOptOut).toBe(true);
    await makeSuperAdmin('boss');
    expect((await request(app).patch(ws('/me')).set(...as('user_boss', 'boss@pineyard.test')).send({ digestOptOut: true })).status).toBe(403);
    expect((await request(app).patch(ws('/me')).set(...LEAD).send({ digestOptOut: 'yes' })).status).toBe(400);
  });
});

describe('the hourly tick', () => {
  it('does nothing without a mail provider', async () => {
    expect(await runPracticeDigestTick()).toEqual({ digests: 0, reminders: 0, failed: 0 });
  });

  it('sends each signed-in, opted-in lead of a LIVE workspace one digest a week', async () => {
    captureMail();
    const signedIn = await prisma.account.create({ data: { clerkUserId: 'user_lead', email: 'lead@acme.test', name: 'Lead' } });
    const past = new Date(Date.now() - 30 * DAY);
    await prisma.salesLead.update({ where: { id: lead1.id }, data: { accountId: signedIn.id, createdAt: past, name: 'Priya Rao' } });
    await prisma.salesLead.update({ where: { id: lead2.id }, data: { accountId: owner.id, createdAt: past, digestOptOut: true } });
    const quiet = await f.rep(workspace, 'quiet@acme.test', lead1.id);
    await f.call(workspace, p, { agent: quiet, startedAt: new Date(Date.now() - DAY) });

    const now = new Date();
    const first = await runPracticeDigestTick(now);
    expect(first.digests).toBe(1);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: 'lead@acme.test' });
    expect(sent[0]!.text).toContain('Hi Priya,');
    expect(sent[0]!.text).not.toMatch(/vocobase/i);
    const stamped = await prisma.salesLead.findUniqueOrThrow({ where: { id: lead1.id } });
    expect(stamped.lastDigestAt!.getTime()).toBeGreaterThanOrEqual(digestBoundary(now).getTime());

    expect((await runPracticeDigestTick(now)).digests).toBe(0);
    // Off and SETUP workspaces get none.
    await prisma.salesLead.update({ where: { id: lead1.id }, data: { lastDigestAt: null } });
    await prisma.practiceSettings.update({ where: { workspaceId: workspace.id }, data: { status: 'SETUP' } });
    expect((await runPracticeDigestTick(now)).digests).toBe(0);
  });

  it('reminds agents short of the call target once, 24 h before the due date, without a score', async () => {
    captureMail();
    const short = await f.rep(workspace, 'short@acme.test', lead1.id);
    const done = await f.rep(workspace, 'done@acme.test', lead1.id);
    const a = await prisma.practiceAssignment.create({
      data: {
        workspaceId: workspace.id,
        personaId: p.id,
        leadId: lead1.id,
        createdByAccountId: 'x',
        createdByEmail: 'lead@acme.test',
        dueAt: new Date(Date.now() + 12 * 3_600_000),
        targetCalls: 2,
        targetScore: 80,
        note: 'Focus on the opener',
        agents: { create: [{ practiceAgentId: short.id, callsDone: 1 }, { practiceAgentId: done.id, callsDone: 2 }] },
      },
    });
    // Not yet due within 24 h: no reminder.
    await prisma.practiceAssignment.create({
      data: {
        workspaceId: workspace.id,
        personaId: p.id,
        leadId: lead1.id,
        createdByAccountId: 'x',
        createdByEmail: 'lead@acme.test',
        dueAt: new Date(Date.now() + 3 * DAY),
        targetCalls: 1,
        agents: { create: [{ practiceAgentId: short.id }] },
      },
    });

    const r = await runPracticeDigestTick();
    expect(r.reminders).toBe(1);
    const reminder = sent.find((s) => s.to === 'short@acme.test')!;
    expect(reminder.subject).toBe('Practice with Manoj is due soon');
    expect(reminder.text).toContain('1 more call to go.');
    expect(reminder.text).toContain('Focus on the opener');
    expect(reminder.text).not.toMatch(/score|pass/i);
    expect(sent.some((s) => s.to === 'done@acme.test')).toBe(false);
    expect((await prisma.practiceAssignment.findUniqueOrThrow({ where: { id: a.id } })).remindedAt).not.toBeNull();
    expect(await prisma.practiceNudge.count({ where: { kind: 'ASSIGNMENT_DUE' } })).toBe(1);

    expect((await runPracticeDigestTick()).reminders).toBe(0);
  });

  it('is not starved by leads and assignments it will never send to (SETUP workspaces, drafts)', async () => {
    captureMail();
    const past = new Date(Date.now() - 30 * DAY);
    const older = new Date(Date.now() - 60 * DAY);
    const { workspace: setup } = await f.practiceWorkspace('Setup Co', 'SETUP');
    // More than a whole batch of never-stamped rows, all ordered ahead of the real one.
    await prisma.salesLead.createMany({
      data: Array.from({ length: 205 }, (_, i) => ({
        workspaceId: setup.id,
        email: `l${i}@setup.test`,
        accountId: `acct-${i}`,
        createdBy: 'Pineyard staff console',
        createdAt: older,
      })),
    });
    await prisma.salesLead.update({ where: { id: lead1.id }, data: { accountId: owner.id, createdAt: past } });
    await prisma.salesLead.update({ where: { id: lead2.id }, data: { digestOptOut: true } });

    const draft = await f.persona(workspace, owner, { name: 'Draft', published: false });
    const soon = new Date(Date.now() + 12 * 3_600_000);
    await prisma.practiceAssignment.createMany({
      data: Array.from({ length: 205 }, () => ({
        workspaceId: workspace.id,
        personaId: draft.id,
        leadId: lead1.id,
        createdByAccountId: 'x',
        createdByEmail: 'lead@acme.test',
        dueAt: soon,
        targetCalls: 1,
        createdAt: older,
      })),
    });
    const rep = await f.rep(workspace, 'due@acme.test', lead1.id);
    await prisma.practiceAssignment.create({
      data: {
        workspaceId: workspace.id,
        personaId: p.id,
        leadId: lead1.id,
        createdByAccountId: 'x',
        createdByEmail: 'lead@acme.test',
        dueAt: soon,
        targetCalls: 1,
        agents: { create: [{ practiceAgentId: rep.id }] },
      },
    });

    const r = await runPracticeDigestTick();
    expect(r.digests).toBe(1);
    expect(r.reminders).toBe(1);
    expect(sent.map((m) => m.to).sort()).toEqual(['due@acme.test', 'lead@acme.test']);
    // The skipped rows were never claimed, so nothing is lost if they become sendable.
    expect(await prisma.practiceAssignment.count({ where: { personaId: draft.id, remindedAt: { not: null } } })).toBe(0);
  });
});
