import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { Account, PracticePersona, SalesLead, Workspace } from '@prisma/client';

// A daily invitation budget small enough to reach (S9). Read when env loads.
process.env.PRACTICE_INVITES_PER_DAY = '5';
// Invitation links point here.
process.env.PRACTICE_APP_URL = 'https://practice.pineyard.test';

vi.mock('../src/adapter/vocobase.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/adapter/vocobase.js')>()),
  startWebSession: vi.fn(),
  getSession: vi.fn(),
}));

const { createApp } = await import('../src/app.js');
const { prisma } = await import('../src/lib/prisma.js');
const { setPracticeMailTransport } = await import('../src/lib/practiceMail.js');
const invites = await import('../src/services/practiceInvites.js');
const { pruneExpiredContent } = await import('../src/services/practiceRetention.js');
const { truncateAll } = await import('./setup.js');
const { as } = await import('./helpers.js');
const fx = await import('./practice-fixtures.js');

/**
 * Teams (v2 spec §5.3) and invitations (§7.1): the seat limit (S9), the daily
 * invite cap and the resend cooldown (S9), NOT_AVAILABLE for another lead's
 * people (S15), queued invitations and their branded email (S24), erasure and
 * retention (S21), and removal ending a live call (§4.5).
 */

const app = createApp();
const LEAD = as('user_lead', 'lead@acme.test');
const LEAD2 = as('user_lead2', 'lead2@acme.test');
const ADMIN = as('user_super', 'super@pineyard.test');

let owner: Account;
let workspace: Workspace;
let lead: SalesLead;
let lead2: SalesLead;
let persona: PracticePersona;

const ws = (path: string) => `/api/workspaces/${workspace.id}/practice${path}`;

beforeEach(async () => {
  await truncateAll();
  await invites.drainInviteJobs().catch(() => 0);
  setPracticeMailTransport(null);
  await fx.seedTier();
  owner = await fx.seedOwner();
  workspace = await fx.seedPracticeWorkspace(owner, 'Acme Sales');
  lead = await fx.seedLead(workspace.id, 'lead@acme.test', { name: 'Priya Shah' });
  lead2 = await fx.seedLead(workspace.id, 'lead2@acme.test');
  persona = await fx.seedPersona(workspace.id, owner.id);
  await prisma.account.create({ data: { clerkUserId: 'user_super', email: 'super@pineyard.test', isSuperAdmin: true } });
});

afterEach(async () => {
  setPracticeMailTransport(null);
  // Jobs queued by one case must not run in the next.
  while (invites.pendingInviteJobs().length) (invites.pendingInviteJobs() as unknown[]).pop();
  await truncateAll();
});

function add(who: [string, string], entries: Array<{ email: string; name?: string }>, extra: Record<string, unknown> = {}) {
  return request(app).post(ws('/agents')).set(...who).send({ entries, ...extra });
}

describe('adding agents', () => {
  it('queues invitations instead of sending them in the request (S24)', async () => {
    const res = await add(LEAD, [{ email: 'Asha@Acme.test', name: '  Asha   Rao ' }]);
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({
      added: [{ email: 'asha@acme.test', name: 'Asha Rao', inviteStatus: 'QUEUED' }],
      restored: [],
      rejected: [],
      seats: { used: 1, limit: null },
    });
    expect(invites.pendingInviteJobs()).toEqual([{ kind: 'invite', target: 'agent', id: res.body.data.added[0].id }]);
    expect(await prisma.practiceAuditLog.count({ where: { action: 'AGENTS_ADDED' } })).toBe(1);
  });

  it('holds invitations while the workspace is in SETUP and sends them once it goes LIVE', async () => {
    await prisma.practiceSettings.update({ where: { workspaceId: workspace.id }, data: { status: 'SETUP' } });
    const res = await add(LEAD, [{ email: 'asha@acme.test' }]);
    expect(res.body.data.added[0].inviteStatus).toBe('HELD');
    expect(invites.pendingInviteJobs()).toHaveLength(0);
    await prisma.practiceSettings.update({ where: { workspaceId: workspace.id }, data: { status: 'LIVE' } });
    expect(await invites.releaseHeldInvites(workspace.id)).toBe(1);
    expect((await prisma.practiceAgent.findFirstOrThrow({ where: { email: 'asha@acme.test' } })).inviteStatus).toBe('QUEUED');
    expect(invites.pendingInviteJobs()).toHaveLength(1);
  });

  it("answers NOT_AVAILABLE for another lead's agent and ALREADY_ADDED for its own (S15)", async () => {
    await fx.seedAgent(workspace.id, 'theirs@acme.test', lead2.id, { inviteStatus: 'SENT' });
    await fx.seedAgent(workspace.id, 'mine@acme.test', lead.id, { inviteStatus: 'FAILED' });
    await fx.seedAgent(workspace.id, 'gone@acme.test', lead2.id, { status: 'REMOVED', removedAt: new Date() });
    await fx.seedAgent(workspace.id, 'orphan@acme.test', null, { status: 'REMOVED', removedAt: new Date() });
    const res = await add(LEAD, [
      { email: 'theirs@acme.test' },
      { email: 'mine@acme.test' },
      { email: 'gone@acme.test' },
      { email: 'orphan@acme.test' },
      { email: 'not-an-email' },
      { email: 'MINE@acme.test' },
    ]);
    expect(res.status).toBe(201);
    expect(res.body.data.restored.map((r: { email: string }) => r.email)).toEqual(['orphan@acme.test']);
    expect(res.body.data.rejected).toEqual(
      expect.arrayContaining([
        { email: 'theirs@acme.test', reason: 'NOT_AVAILABLE' },
        { email: 'gone@acme.test', reason: 'NOT_AVAILABLE' },
        { email: 'mine@acme.test', reason: 'ALREADY_ADDED', inviteStatus: 'FAILED' },
        { email: 'not-an-email', reason: 'INVALID_EMAIL' },
        { email: 'mine@acme.test', reason: 'DUPLICATE' },
      ]),
    );
    // A super admin may be told the truth.
    const admin = await add(ADMIN, [{ email: 'theirs@acme.test' }], { leadId: lead.id });
    expect(admin.body.data.rejected).toEqual([{ email: 'theirs@acme.test', reason: 'ALREADY_ADDED', inviteStatus: 'SENT' }]);
  });

  it('refuses the whole request past the seat limit, and the last seat goes to one of two racing adds (S9)', async () => {
    await prisma.practiceSettings.update({ where: { workspaceId: workspace.id }, data: { seatLimit: 3 } });
    await fx.seedAgent(workspace.id, 'one@acme.test', lead.id);
    const over = await add(LEAD, [{ email: 'a@acme.test' }, { email: 'b@acme.test' }, { email: 'c@acme.test' }]);
    expect(over.status).toBe(409);
    expect(over.body.error.code).toBe('PRACTICE_SEAT_LIMIT');
    expect(over.body.details).toEqual({ seatsLeft: 2, requested: 3, limit: 3 });
    expect(await prisma.practiceAgent.count()).toBe(1);

    const racing = await Promise.all([add(LEAD, [{ email: 'a@acme.test' }, { email: 'b@acme.test' }]), add(LEAD2, [{ email: 'c@acme.test' }, { email: 'd@acme.test' }])]);
    expect(racing.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await prisma.practiceAgent.count({ where: { status: { not: 'REMOVED' } } })).toBe(3);

    // A removed agent does not hold a seat, and restoring one needs a free one.
    const anyRow = await prisma.practiceAgent.findFirstOrThrow({ where: { email: 'one@acme.test' } });
    await request(app).post(ws(`/agents/${anyRow.id}/remove`)).set(...LEAD).expect(200);
    const third = await add(LEAD, [{ email: 'e@acme.test' }]);
    expect(third.status).toBe(201);
    const restore = await request(app).post(ws(`/agents/${anyRow.id}/restore`)).set(...LEAD);
    expect(restore.status).toBe(409);
    expect(restore.body.error.code).toBe('PRACTICE_SEAT_LIMIT');
  });

  it('caps invitations per workspace per day (S9)', async () => {
    const over = await add(LEAD, [1, 2, 3, 4, 5, 6].map((n) => ({ email: `p${n}@acme.test` })));
    expect(over.status).toBe(429);
    expect(over.body.error.code).toBe('PRACTICE_INVITE_CAP');
    expect(over.body.details).toEqual({ limit: 5 });
    expect((await add(LEAD, [1, 2, 3, 4, 5].map((n) => ({ email: `p${n}@acme.test` })))).status).toBe(201);
    expect((await add(LEAD, [{ email: 'p6@acme.test' }])).body.error.code).toBe('PRACTICE_INVITE_CAP');
  });

  it('accepts the v1 `emails` body', async () => {
    const res = await request(app).post(ws('/agents')).set(...LEAD).send({ emails: ['x@acme.test'] });
    expect(res.status).toBe(201);
    expect(res.body.data.added).toHaveLength(1);
  });
});

describe('resend, rename, remove, restore', () => {
  it('lets an invitation be re-sent once an hour (S9)', async () => {
    const row = await fx.seedAgent(workspace.id, 'asha@acme.test', lead.id, { inviteStatus: 'SENT', invitedAt: new Date(Date.now() - 10 * 60_000) });
    const early = await request(app).post(ws(`/agents/${row.id}/resend`)).set(...LEAD);
    expect(early.status).toBe(429);
    expect(early.body.error.code).toBe('PRACTICE_INVITE_COOLDOWN');
    expect(early.body.details.retryAfterSecs).toBeGreaterThan(2500);
    await prisma.practiceAgent.update({ where: { id: row.id }, data: { invitedAt: new Date(Date.now() - 2 * 3_600_000) } });
    const ok = await request(app).post(ws(`/agents/${row.id}/resend`)).set(...LEAD);
    expect(ok.body.data).toEqual({ inviteStatus: 'QUEUED' });
  });

  it("keeps every write on another lead's agent a 404", async () => {
    const theirs = await fx.seedAgent(workspace.id, 'theirs@acme.test', lead2.id);
    for (const [method, path] of [
      ['post', `/agents/${theirs.id}/resend`],
      ['post', `/agents/${theirs.id}/remove`],
      ['post', `/agents/${theirs.id}/erase`],
      ['patch', `/agents/${theirs.id}`],
    ] as const) {
      const res = await request(app)[method](ws(path)).set(...LEAD).send({ name: 'x' });
      expect(res.status, `${method} ${path}`).toBe(404);
    }
    await prisma.practiceAgent.update({ where: { id: theirs.id }, data: { status: 'REMOVED', removedAt: new Date() } });
    expect((await request(app).post(ws(`/agents/${theirs.id}/restore`)).set(...LEAD)).status).toBe(404);
    expect((await request(app).get(ws('/agents?fields=basic&includeRemoved=true')).set(...LEAD)).body.data).toEqual([]);
  });

  it('renames, lists basic rows without the removed, and ends a removed agent\'s live call', async () => {
    const row = await fx.seedAgent(workspace.id, 'asha@acme.test', lead.id, { status: 'ACTIVE', joinedAt: new Date(), accountId: owner.id });
    const renamed = await request(app).patch(ws(`/agents/${row.id}`)).set(...LEAD).send({ name: ' Asha  R ' });
    expect(renamed.body.data.name).toBe('Asha R');
    const live = await fx.seedCall(persona, row, owner.id, { status: 'LIVE', endedAt: null, durationSecs: null });

    const removed = await request(app).post(ws(`/agents/${row.id}/remove`)).set(...LEAD);
    expect(removed.body.data.status).toBe('REMOVED');
    expect(await prisma.practiceSession.findUniqueOrThrow({ where: { id: live.id } })).toMatchObject({ status: 'ENDED', endReason: 'REMOVED' });

    expect((await request(app).get(ws('/agents?fields=basic')).set(...LEAD)).body.data).toEqual([]);
    const all = await request(app).get(ws('/agents?fields=basic&includeRemoved=true')).set(...LEAD);
    expect(all.body.data).toEqual([{ id: row.id, email: 'asha@acme.test', name: 'Asha R', status: 'REMOVED', leadId: lead.id }]);

    const restored = await request(app).post(ws(`/agents/${row.id}/restore`)).set(...LEAD);
    // They had joined: straight back to ACTIVE, no new invitation.
    expect(restored.body.data).toMatchObject({ status: 'ACTIVE', removedAt: null });
    expect(invites.pendingInviteJobs()).toHaveLength(0);
  });
});

describe('erasure and retention (S21)', () => {
  it('erases only a removed agent, wiping what was said and keeping the scores', async () => {
    const row = await fx.seedAgent(workspace.id, 'asha@acme.test', lead.id, { name: 'Asha', accountId: owner.id, joinedAt: new Date() });
    const call = await fx.seedCall(persona, row, owner.id, {
      transcript: [{ role: 'user', content: 'My budget is 5 lakh' }],
      extracted: { asked_budget: true },
      answers: [{ key: 'asked_budget', answer: 'yes', evidence: { quote: 'What budget', reason: 'asked' } }],
      repFlagNote: 'audio broke',
    });
    await prisma.practiceCallNote.create({ data: { sessionId: call.id, workspaceId: workspace.id, authorAccountId: owner.id, authorEmail: 'lead@acme.test', body: 'Good opener' } });

    const early = await request(app).post(ws(`/agents/${row.id}/erase`)).set(...LEAD);
    expect(early.status).toBe(409);
    expect(early.body.error.code).toBe('PRACTICE_AGENT_NOT_REMOVED');

    await request(app).post(ws(`/agents/${row.id}/remove`)).set(...LEAD).expect(200);
    const res = await request(app).post(ws(`/agents/${row.id}/erase`)).set(...LEAD);
    expect(res.body.data).toEqual({ erased: true, sessions: 1 });

    expect(await prisma.practiceAgent.findUniqueOrThrow({ where: { id: row.id } })).toMatchObject({
      email: `erased+${row.id}@invalid.pineyard`,
      name: null,
      accountId: null,
      erasedAt: expect.any(Date),
    });
    const after = await prisma.practiceSession.findUniqueOrThrow({ where: { id: call.id } });
    expect(after).toMatchObject({ transcript: null, extracted: null, repFlagNote: null, score: 80, passed: true, contentPrunedAt: expect.any(Date) });
    expect(after.answers).toEqual([{ key: 'asked_budget', answer: 'yes', evidence: null }]);
    expect(await prisma.practiceCallNote.count()).toBe(0);
    expect(await prisma.practiceAuditLog.count({ where: { action: 'AGENT_ERASED', targetId: row.id } })).toBe(1);
    // An erased row cannot be restored into a seat.
    expect((await request(app).post(ws(`/agents/${row.id}/restore`)).set(...LEAD)).status).toBe(409);
  });

  it('prunes content older than retentionDays and nothing else', async () => {
    await prisma.practiceSettings.update({ where: { workspaceId: workspace.id }, data: { retentionDays: 30 } });
    const row = await fx.seedAgent(workspace.id, 'asha@acme.test', lead.id);
    const old = new Date(Date.now() - 40 * 86_400_000);
    const content = { transcript: [{ role: 'user', content: 'hi' }], extracted: { asked_budget: true } };
    const expired = await fx.seedCall(persona, row, owner.id, { ...content, startedAt: old });
    const pending = await fx.seedCall(persona, row, owner.id, { ...content, startedAt: old, scoreStatus: 'PENDING', score: null });
    const fresh = await fx.seedCall(persona, row, owner.id, { ...content });
    expect(await pruneExpiredContent()).toEqual({ workspaces: 1, pruned: 1 });
    expect(await prisma.practiceSession.findUniqueOrThrow({ where: { id: expired.id } })).toMatchObject({ transcript: null, score: 80 });
    expect((await prisma.practiceSession.findUniqueOrThrow({ where: { id: pending.id } })).transcript).not.toBeNull();
    expect((await prisma.practiceSession.findUniqueOrThrow({ where: { id: fresh.id } })).transcript).not.toBeNull();
    expect(await pruneExpiredContent()).toEqual({ workspaces: 0, pruned: 0 });
  });
});

describe('the invitation worker (S24)', () => {
  it('emails an existing Pineyard user a branded sign-in link, naming the lead and never the supplier', async () => {
    const sent: Array<{ to: string; subject: string; text: string; html: string }> = [];
    setPracticeMailTransport(async (email) => {
      sent.push(email);
      return { status: 'SENT' };
    });
    await prisma.account.create({ data: { clerkUserId: 'user_asha', email: 'asha@acme.test' } });
    const res = await add(LEAD, [{ email: 'asha@acme.test' }]);
    expect(await invites.drainInviteJobs()).toBe(1);
    const row = await prisma.practiceAgent.findUniqueOrThrow({ where: { id: res.body.data.added[0].id } });
    expect(row).toMatchObject({ inviteStatus: 'EXISTING_USER', invitedAt: expect.any(Date), inviteAttempts: 1, lastInviteError: null });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe('asha@acme.test');
    expect(sent[0]!.subject).toContain('Priya Shah');
    expect(sent[0]!.text).toContain('Your manager Priya Shah set up Pineyard sales practice for you at Acme Sales.');
    for (const part of [sent[0]!.subject, sent[0]!.text, sent[0]!.html]) expect(part).not.toMatch(/vocobase/i);
  });

  it('records FAILED with the provider code only on the last attempt, and retries before that', async () => {
    setPracticeMailTransport(async () => ({ status: 'FAILED', errorCode: 'validation_error' }));
    await prisma.account.create({ data: { clerkUserId: 'user_asha', email: 'asha@acme.test' } });
    const res = await add(LEAD, [{ email: 'asha@acme.test' }]);
    const job = { kind: 'invite' as const, target: 'agent' as const, id: res.body.data.added[0].id as string };
    await expect(invites.runInviteJob(job, { final: false })).rejects.toThrow('validation_error');
    expect((await prisma.practiceAgent.findUniqueOrThrow({ where: { id: job.id } })).inviteStatus).toBe('QUEUED');
    expect(await invites.runInviteJob(job, { final: true })).toBe('FAILED');
    expect(await prisma.practiceAgent.findUniqueOrThrow({ where: { id: job.id } })).toMatchObject({ inviteStatus: 'FAILED', lastInviteError: 'validation_error' });
  });

  it('sends nothing under test auth to a new address, and skips rows no longer queued', async () => {
    const res = await add(LEAD, [{ email: 'new@acme.test' }]);
    const id = res.body.data.added[0].id as string;
    expect(await invites.runInviteJob({ kind: 'invite', target: 'agent', id }, { final: true })).toBe('NOT_SENT');
    expect(await invites.runInviteJob({ kind: 'invite', target: 'agent', id }, { final: true })).toBeNull();
  });

  it('re-queues an invitation whose job was lost', async () => {
    const row = await fx.seedAgent(workspace.id, 'asha@acme.test', lead.id, { inviteStatus: 'QUEUED' });
    await prisma.practiceAgent.update({ where: { id: row.id }, data: { updatedAt: new Date(Date.now() - 3_600_000) } });
    expect(await invites.requeueStaleInvites(new Date(Date.now() + 60 * 60_000))).toBeGreaterThanOrEqual(1);
    expect(invites.pendingInviteJobs().some((j) => j.id === row.id)).toBe(true);
  });
});
