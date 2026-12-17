import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { Account, PracticePersona, Workspace } from '@prisma/client';

const STAFF_TOKEN = 'staff-token-for-admin-practice-tests-0123456789';
process.env.ADMIN_STAFF_TOKEN = STAFF_TOKEN;

// No test may reach the real partner API.
vi.mock('../src/adapter/vocobase.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/adapter/vocobase.js')>()),
  updateAgent: vi.fn(async () => ({})),
  getAgent: vi.fn(async () => ({})),
  deleteAgent: vi.fn(async () => ({})),
}));

const client = await import('../src/adapter/vocobase.js');
const { createApp } = await import('../src/app.js');
const { prisma } = await import('../src/lib/prisma.js');
const { truncateAll } = await import('./setup.js');
const { setInviteEnqueuer } = await import('../src/services/practiceInvites.js');
const f = await import('./practice-features-fixtures.js');

/**
 * The staff console's Sales Practice section (v2 spec §6): status and
 * settings, readiness, billing, health, live calls, the audit trail, the lead
 * lifecycle (S30/S31/S32, B12/V6), the platform card and the workspaces list.
 */

const app = createApp();
const STAFF = ['X-Admin-Token', STAFF_TOKEN] as [string, string];
const DAY = 86_400_000;

let owner: Account;
let workspace: Workspace;
let queued: Array<{ target: string; id: string }>;

beforeEach(async () => {
  await truncateAll();
  queued = [];
  setInviteEnqueuer(async (jobs) => {
    queued.push(...jobs.map((j) => ({ target: j.target, id: j.id })));
  });
  ({ owner, workspace } = await f.practiceWorkspace('Acme Sales', 'OFF'));
});

afterEach(async () => {
  setInviteEnqueuer(null);
  await truncateAll();
});

const staff = (path: string) => `/api/admin/workspaces/${workspace.id}/practice${path}`;
const patch = (body: Record<string, unknown>) => request(app).patch(staff('')).set(...STAFF).send(body);

describe('status and settings', () => {
  it('starts OFF with a readiness checklist, and every change lands in the audit trail', async () => {
    const view = await request(app).get(staff('')).set(...STAFF);
    expect(view.status).toBe(200);
    expect(view.body.data).toMatchObject({
      status: 'OFF',
      enabled: false,
      seat_limit: null,
      // The PATCH's liveCallCap ceiling, so the console validates against the real one.
      max_live_call_cap: expect.any(Number),
      readiness: { active_lead: false, lead_signed_in: false, published_personas: 0, credits: { balance: '100', sufficient: expect.any(Boolean) } },
      platform: { kill_switch_on: expect.any(Boolean), workspaces: { live: 0, setup: 0 } },
    });

    const setup = await patch({ status: 'SETUP', seatLimit: 25, dailyLimit: 10 });
    expect(setup.status).toBe(200);
    expect(setup.body.data).toMatchObject({ status: 'SETUP', enabled: true, seat_limit: 25, daily_limit: 10, warnings: [] });

    const live = await patch({ status: 'LIVE' });
    expect(live.body.data.status).toBe('LIVE');
    expect(live.body.data.warnings).toEqual(
      expect.arrayContaining([expect.stringMatching(/no sales lead/i), expect.stringMatching(/No persona is published/)]),
    );

    // v1 compatibility: enabled false → OFF.
    expect((await patch({ enabled: false })).body.data).toMatchObject({ status: 'OFF', enabled: false });

    const audit = await request(app).get(staff('/audit?limit=2')).set(...STAFF);
    expect(audit.body.data.items).toHaveLength(2);
    expect(audit.body.data.items[0]).toMatchObject({ actor_type: 'STAFF', actor_label: 'Pineyard staff console', action: 'STATUS_CHANGED', details: { from: 'LIVE', to: 'OFF' } });
    const page2 = await request(app).get(staff(`/audit?limit=2&cursor=${audit.body.data.next_cursor}`)).set(...STAFF);
    const actions = [...audit.body.data.items, ...page2.body.data.items].map((r: { action: string }) => r.action);
    expect(actions).toEqual(expect.arrayContaining(['STATUS_CHANGED', 'SETTINGS_UPDATED']));
    const settingsRow = [...audit.body.data.items, ...page2.body.data.items].find((r: { action: string }) => r.action === 'SETTINGS_UPDATED');
    expect(settingsRow.details).toEqual({ before: { dailyLimit: 50, seatLimit: null }, after: { dailyLimit: 10, seatLimit: 25 } });
  });

  it('validates bounds, keeps the call length inside the maximum, and says what it clamped', async () => {
    expect((await patch({ status: 'LIVE', enabled: true })).status).toBe(400);
    expect((await patch({ callCapSecs: 90 })).status).toBe(400);
    expect((await patch({ callCapSecs: 150 })).status).toBe(400);
    expect((await patch({ liveCallCap: 100_000 })).status).toBe(400);
    expect((await patch({ retentionDays: 5 })).status).toBe(400);
    expect((await patch({ bogus: 1 })).status).toBe(400);
    expect((await patch({})).status).toBe(400);
    expect((await patch({ callCapSecs: 2400 })).status).toBe(400);

    const clamp = await patch({ maxCallCapSecs: 300 });
    expect(clamp.status).toBe(200);
    expect(clamp.body.data).toMatchObject({ call_cap_secs: 300, max_call_cap_secs: 300 });
    expect(clamp.body.data.warnings[0]).toMatch(/lowered to 5 minutes/);
    expect((await patch({ seatLimit: null })).body.data.seat_limit).toBeNull();
  });

  it('refuses without the staff token and 404s an unknown or deleted workspace', async () => {
    expect((await request(app).get(staff(''))).status).toBe(401);
    expect((await request(app).get('/api/admin/workspaces/nope/practice').set(...STAFF)).status).toBe(404);
    await prisma.workspace.update({ where: { id: workspace.id }, data: { deletedAt: new Date() } });
    expect((await request(app).get(staff('')).set(...STAFF)).status).toBe(404);
  });
});

describe('sales leads', () => {
  it('holds a lead\'s invitation while OFF (S32) and sends it when staff turn practice on', async () => {
    const res = await request(app).post(staff('/leads')).set(...STAFF).send({ email: 'Lead@Acme.test', name: 'Priya' });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ email: 'lead@acme.test', name: 'Priya', inviteStatus: 'HELD', signedIn: false, agents: 0 });
    expect(queued).toEqual([]);
    await patch({ status: 'SETUP' });
    expect(queued).toEqual([{ target: 'lead', id: res.body.data.id }]);
    expect((await prisma.salesLead.findUniqueOrThrow({ where: { id: res.body.data.id } })).inviteStatus).toBe('QUEUED');
  });

  it('answers 409 PRACTICE_ALREADY_ADDED for a duplicate, including two adds racing (S31)', async () => {
    await patch({ status: 'LIVE' });
    const [a, b] = await Promise.all([
      request(app).post(staff('/leads')).set(...STAFF).send({ email: 'lead@acme.test' }),
      request(app).post(staff('/leads')).set(...STAFF).send({ email: 'LEAD@acme.test' }),
    ]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
    expect((a.status === 409 ? a : b).body.error.code).toBe('PRACTICE_ALREADY_ADDED');
  });

  it('adds in bulk and reports what it could not add', async () => {
    await f.lead(workspace, 'old@acme.test', { removedAt: new Date() });
    await f.lead(workspace, 'here@acme.test');
    const res = await request(app)
      .post(staff('/leads/bulk'))
      .set(...STAFF)
      .send({ entries: [{ email: 'a@acme.test' }, { email: 'not-an-email' }, { email: 'A@acme.test' }, { email: 'old@acme.test' }, { email: 'here@acme.test' }] });
    expect(res.status).toBe(201);
    expect(res.body.data.created.map((l: { email: string }) => l.email)).toEqual(['a@acme.test']);
    expect(res.body.data.restored.map((l: { email: string }) => l.email)).toEqual(['old@acme.test']);
    expect(res.body.data.rejected).toEqual([
      { email: 'not-an-email', reason: 'INVALID_EMAIL' },
      { email: 'a@acme.test', reason: 'DUPLICATE' },
      { email: 'here@acme.test', reason: 'ALREADY_ADDED' },
    ]);
  });

  it('changes the email of a lead who has not signed in, and refuses once they have', async () => {
    await patch({ status: 'LIVE' });
    const created = await request(app).post(staff('/leads')).set(...STAFF).send({ email: 'typo@acme.tst' });
    const id = created.body.data.id as string;
    const fixed = await request(app).patch(staff(`/leads/${id}`)).set(...STAFF).send({ email: 'lead@acme.test', name: 'Priya' });
    expect(fixed.status).toBe(200);
    expect(fixed.body.data).toMatchObject({ email: 'lead@acme.test', name: 'Priya', inviteStatus: 'QUEUED' });
    expect(queued.filter((q) => q.id === id)).toHaveLength(2);
    expect(await prisma.practiceAuditLog.count({ where: { action: 'LEAD_EMAIL_CHANGED' } })).toBe(1);

    await prisma.salesLead.update({ where: { id }, data: { accountId: owner.id, linkedAt: new Date() } });
    const refused = await request(app).patch(staff(`/leads/${id}`)).set(...STAFF).send({ email: 'other@acme.test' });
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe('PRACTICE_LEAD_SIGNED_IN');
    // A rename is still fine.
    expect((await request(app).patch(staff(`/leads/${id}`)).set(...STAFF).send({ name: 'P. Rao' })).status).toBe(200);
  });

  it('resends a lead\'s invitation with a cooldown', async () => {
    await patch({ status: 'LIVE' });
    const created = await request(app).post(staff('/leads')).set(...STAFF).send({ email: 'lead@acme.test' });
    const id = created.body.data.id as string;
    expect((await request(app).post(staff(`/leads/${id}/resend`)).set(...STAFF)).body.data).toEqual({ inviteStatus: 'QUEUED' });
    await prisma.salesLead.update({ where: { id }, data: { invitedAt: new Date() } });
    const cooling = await request(app).post(staff(`/leads/${id}/resend`)).set(...STAFF);
    expect(cooling.status).toBe(429);
    expect(cooling.body.error.code).toBe('PRACTICE_INVITE_COOLDOWN');
  });

  it('removes a lead handing the team to another, clearing the sign-in (S30); restore clears it too', async () => {
    const l1 = await f.lead(workspace, 'lead@acme.test', { accountId: owner.id, linkedAt: new Date() });
    const l2 = await f.lead(workspace, 'lead2@acme.test');
    const p = await f.persona(workspace, owner, { audience: 'TEAM', teamLeadId: l1.id });
    const r1 = await f.rep(workspace, 'r1@acme.test', l1.id);
    await f.rep(workspace, 'r2@acme.test', l1.id);
    const c = await f.call(workspace, p, { agent: r1 });

    expect((await request(app).delete(staff(`/leads/${l1.id}?moveAgentsTo=${l1.id}`)).set(...STAFF)).status).toBe(400);
    expect((await request(app).delete(staff(`/leads/${l1.id}?moveAgentsTo=nope`)).set(...STAFF)).status).toBe(404);
    const res = await request(app).delete(staff(`/leads/${l1.id}?moveAgentsTo=${l2.id}`)).set(...STAFF);
    expect(res.status).toBe(200);
    expect(res.body.data.movedAgents).toBe(2);
    expect(res.body.data.lead).toMatchObject({ signedIn: false, linkedAt: null });
    expect(res.body.data.removedAt).not.toBeNull();
    expect(await prisma.practiceAgent.count({ where: { leadId: l2.id } })).toBe(2);
    expect((await prisma.practicePersona.findUniqueOrThrow({ where: { id: p.id } })).teamLeadId).toBe(l2.id);
    // S8: the old call keeps its snapshot.
    expect((await prisma.practiceSession.findUniqueOrThrow({ where: { id: c.id } })).leadId).toBe(l1.id);

    await prisma.salesLead.update({ where: { id: l1.id }, data: { accountId: owner.id } });
    const restored = await request(app).post(staff(`/leads/${l1.id}/restore`)).set(...STAFF);
    expect(restored.status).toBe(200);
    expect(restored.body.data.lead).toMatchObject({ removedAt: null, signedIn: false, linkedAt: null });
    expect(restored.body.data.agents).toBe(0);
  });

  it('lists active leads first with non-removed agent counts (B12/V6, S32)', async () => {
    const gone = await f.lead(workspace, 'aaa@acme.test', { removedAt: new Date() });
    const live = await f.lead(workspace, 'zzz@acme.test');
    await f.rep(workspace, 'r1@acme.test', live.id);
    await f.rep(workspace, 'r2@acme.test', live.id, { status: 'REMOVED', removedAt: new Date() });
    const all = await request(app).get(staff('/leads')).set(...STAFF);
    expect(all.body.data.map((l: { id: string }) => l.id)).toEqual([live.id, gone.id]);
    expect(all.body.data[0]).toMatchObject({ agents: 1, calls30d: 0, activeAgents7d: 0, lastSeenAt: null });
    expect((await request(app).get(staff('/leads?status=removed')).set(...STAFF)).body.data.map((l: { id: string }) => l.id)).toEqual([gone.id]);
    expect((await request(app).get(staff('/leads?status=active')).set(...STAFF)).body.data.map((l: { id: string }) => l.id)).toEqual([live.id]);
    expect((await request(app).get(staff('/leads?status=nope')).set(...STAFF)).status).toBe(400);
  });

  it('purges only a removed lead with no agents and no calls', async () => {
    const active = await f.lead(workspace, 'a@acme.test');
    expect((await request(app).delete(staff(`/leads/${active.id}/purge`)).set(...STAFF)).status).toBe(409);
    const history = await f.lead(workspace, 'h@acme.test', { removedAt: new Date() });
    await f.rep(workspace, 'r@acme.test', history.id);
    const refused = await request(app).delete(staff(`/leads/${history.id}/purge`)).set(...STAFF);
    expect(refused.body.error.code).toBe('PRACTICE_LEAD_HAS_HISTORY');
    // `details` rides beside `error`, as everywhere in this service (lib/errors.ts).
    expect(refused.body.details).toEqual({ agents: 1, sessions: 0 });
    const empty = await f.lead(workspace, 'e@acme.test', { removedAt: new Date() });
    await request(app).delete(staff(`/leads/${empty.id}/purge`)).set(...STAFF).expect(204);
    expect(await prisma.salesLead.findUnique({ where: { id: empty.id } })).toBeNull();
    expect(await prisma.practiceAuditLog.count({ where: { action: 'LEAD_PURGED' } })).toBe(1);
  });
});

describe('billing, health, live calls and personas', () => {
  let p: PracticePersona;
  beforeEach(async () => {
    await patch({ status: 'LIVE' });
    const l = await f.lead(workspace, 'lead@acme.test');
    const r = await f.rep(workspace, 'r@acme.test', l.id);
    p = await f.persona(workspace, owner);
    await f.call(workspace, p, { agent: r, startedAt: new Date(Date.now() - 2 * 3_600_000), durationSecs: 120 });
    await f.call(workspace, p, { agent: r, startedAt: new Date(Date.now() - 3 * DAY), durationSecs: 300 });
    await f.call(workspace, p, { agent: r, status: 'FAILED', scoreStatus: 'TOO_SHORT', startedAt: new Date(Date.now() - 3_600_000) });
    await f.call(workspace, p, { agent: r, scoreStatus: 'FAILED', score: null, passed: null, endReason: 'ERROR', startedAt: new Date(Date.now() - 3_600_000) });
    await f.call(workspace, p, { status: 'LIVE', scoreStatus: 'PENDING', isLeadTest: true, leadId: l.id, startedAt: new Date(Date.now() - 90_000) });
  });

  it('reports usage over 1, 7 and 30 days and why calls would be paused', async () => {
    const res = await request(app).get(staff('/billing')).set(...STAFF);
    expect(res.status).toBe(200);
    expect(res.body.data.windows.d1.calls).toBe(4);
    expect(res.body.data.windows.d7.calls).toBe(5);
    expect(typeof res.body.data.windows.d7.credits).toBe('string');
    expect(res.body.data.paused_reason).toBeNull();
    await patch({ status: 'SETUP' });
    expect((await request(app).get(staff('/billing')).set(...STAFF)).body.data.paused_reason).toBe('SETUP');
  });

  it('reports health and re-queues unscored calls', async () => {
    const health = await request(app).get(staff('/health')).set(...STAFF);
    expect(health.body.data).toMatchObject({ failed_starts_24h: 1, dropped_24h: 1, unscored: 1, refused_starts_24h: 0 });
    expect(health.body.data.median_secs_to_score_7d).toBe(60);
    const rescore = await request(app).post(staff('/rescore-unscored')).set(...STAFF);
    expect(rescore.body.data).toEqual({ queued: 1 });
    expect((await request(app).get(staff('/health')).set(...STAFF)).body.data.unscored).toBe(0);
  });

  it('lists live calls and personas', async () => {
    const live = await request(app).get(staff('/live-calls')).set(...STAFF);
    expect(live.body.data).toEqual([
      expect.objectContaining({ agent: null, is_lead_test: true, persona_name: 'Manoj', elapsed_secs: expect.any(Number) }),
    ]);
    const personas = await request(app).get(staff('/personas')).set(...STAFF);
    expect(personas.body.data).toEqual([{ id: p.id, name: 'Manoj', difficulty: 'HARD', pass_score: 70, published: true, calls_30d: 4 }]);
  });

  it('shows the platform card and the workspaces list column and filter', async () => {
    const platform = await request(app).get('/api/admin/practice/platform').set(...STAFF);
    expect(platform.body.data).toMatchObject({ live_total: 1, live_call_cap_total: 20, workspaces: { live: 1, setup: 0 } });

    const other = await f.practiceWorkspace('Other Co', 'OFF');
    const list = await request(app).get('/api/admin/workspaces?practice=live').set(...STAFF);
    const ids = list.body.data.items.map((w: { id: string }) => w.id);
    expect(ids).toContain(workspace.id);
    expect(ids).not.toContain(other.workspace.id);
    const row = list.body.data.items.find((w: { id: string }) => w.id === workspace.id);
    expect(row.practice).toEqual({ status: 'LIVE', leads: 1, agents: 1 });
    const off = await request(app).get('/api/admin/workspaces?practice=off').set(...STAFF);
    expect(off.body.data.items.map((w: { id: string }) => w.id)).toContain(other.workspace.id);
  });

  it('filters the staff ledger to Sales Practice charges with ?source=practice', async () => {
    const practiceTs = await prisma.practiceSession.findFirstOrThrow({ where: { workspaceId: workspace.id }, select: { testSessionId: true } });
    const dashTs = await prisma.testSession.create({
      data: { workspaceId: workspace.id, accountId: owner.id, agentId: p.agentId, startedByAccountId: owner.id, status: 'COMPLETED' },
    });
    const practiceRow = await prisma.creditTransaction.create({
      data: { accountId: owner.id, workspaceId: workspace.id, amount: -10_000n, type: 'TEST_SESSION_USAGE', testSessionId: practiceTs.testSessionId },
    });
    await prisma.creditTransaction.create({
      data: { accountId: owner.id, workspaceId: workspace.id, amount: -10_000n, type: 'TEST_SESSION_USAGE', testSessionId: dashTs.id },
    });
    await prisma.creditTransaction.create({ data: { accountId: owner.id, amount: 50_000n, type: 'ADJUSTMENT' } });
    const res = await request(app).get('/api/admin/credit-transactions?source=practice').set(...STAFF);
    expect(res.status).toBe(200);
    expect(res.body.data.items.map((r: { id: string }) => r.id)).toEqual([practiceRow.id]);
    expect((await request(app).get('/api/admin/credit-transactions?source=nope').set(...STAFF)).status).toBe(400);
  });

  it('refuses to hard-delete a persona\'s agent before touching the platform (S28)', async () => {
    const agent = await prisma.agent.findUniqueOrThrow({ where: { id: p.agentId } });
    const res = await request(app).delete(`/api/admin/agents/${agent.id}`).set(...STAFF).send({ confirm: agent.externalId });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('AGENT_IS_PRACTICE_PERSONA');
    expect(vi.mocked(client.deleteAgent)).not.toHaveBeenCalled();
  });
});

describe('settings writes only what they name', () => {
  it("never puts back a lead's own settings change, and still clamps the call length to a lowered maximum", async () => {
    await patch({ status: 'LIVE' });
    await f.lead(workspace, 'lead@acme.test');
    const { as } = await import('./helpers.js');
    const LEAD = as('user_lead', 'lead@acme.test');
    const lead = await request(app)
      .patch(`/api/workspaces/${workspace.id}/practice/settings`)
      .set(...LEAD)
      .send({ defaultPassScore: 55, callCapSecs: 900 });
    expect(lead.status).toBe(200);

    expect((await patch({ dailyLimit: 9 })).status).toBe(200);
    expect(await prisma.practiceSettings.findUniqueOrThrow({ where: { workspaceId: workspace.id } })).toMatchObject({
      dailyLimit: 9,
      defaultPassScore: 55,
      callCapSecs: 900,
    });

    const lowered = await patch({ maxCallCapSecs: 600 });
    expect(lowered.body.data).toMatchObject({ max_call_cap_secs: 600, call_cap_secs: 600, default_pass_score: 55 });
    expect(lowered.body.data.warnings.join(' ')).toMatch(/lowered/);
  });
});

describe('the read-only viewer role', () => {
  it('adds a viewer, shows its role, and keeps it out of team counts', async () => {
    const res = await request(app).post(staff('/leads')).set(...STAFF).send({ email: 'vp@acme.test', name: 'Vik', role: 'VIEWER' });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ email: 'vp@acme.test', role: 'VIEWER' });
    const lead = await request(app).post(staff('/leads')).set(...STAFF).send({ email: 'lead@acme.test' });
    expect(lead.body.data.role).toBe('LEAD');
    expect((await request(app).post(staff('/leads')).set(...STAFF).send({ email: 'x@acme.test', role: 'OWNER' })).status).toBe(400);

    const view = await request(app).get(staff('')).set(...STAFF);
    expect(view.body.data.leads).toBe(1);
    // A viewer cannot take a team, nor be handed one on removal.
    const add = await request(app).post(staff('/agents')).set(...STAFF).send({ entries: [{ email: 'a@acme.test' }], leadId: res.body.data.id });
    expect(add.status).toBe(404);
    const moved = await request(app).delete(staff(`/leads/${lead.body.data.id}?moveAgentsTo=${res.body.data.id}`)).set(...STAFF);
    expect(moved.status).toBe(404);
  });

  it('turns a lead into a viewer only once it has no team', async () => {
    const lead = await f.lead(workspace, 'lead@acme.test');
    const agent = await f.rep(workspace, 'rep@acme.test', lead.id);
    const refused = await request(app).patch(staff(`/leads/${lead.id}`)).set(...STAFF).send({ role: 'VIEWER' });
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe('PRACTICE_LEAD_HAS_TEAM');
    expect(refused.body.details).toMatchObject({ agents: 1 });

    await prisma.practiceAgent.update({ where: { id: agent.id }, data: { status: 'REMOVED', removedAt: new Date() } });
    const ok = await request(app).patch(staff(`/leads/${lead.id}`)).set(...STAFF).send({ role: 'VIEWER' });
    expect(ok.status).toBe(200);
    expect(ok.body.data.role).toBe('VIEWER');
    expect(await prisma.practiceAuditLog.findFirst({ where: { action: 'LEAD_UPDATED', targetId: lead.id } })).toMatchObject({
      details: expect.objectContaining({ role: { from: 'LEAD', to: 'VIEWER' } }),
    });
  });
});

describe('the staff agent list', () => {
  it('lists every agent with its lead, removed and erased rows and removed leads included, in pages', async () => {
    const lead = await f.lead(workspace, 'lead@acme.test');
    const gone = await f.lead(workspace, 'gone@acme.test', { removedAt: new Date() });
    await f.rep(workspace, 'b@acme.test', lead.id);
    const removed = await f.rep(workspace, 'a@acme.test', gone.id);
    await prisma.practiceAgent.update({ where: { id: removed.id }, data: { status: 'REMOVED', removedAt: new Date() } });
    await f.rep(workspace, 'c@acme.test', gone.id);

    const all = await request(app).get(staff('/agents')).set(...STAFF);
    expect(all.status).toBe(200);
    expect(all.body.data.items.map((a: { email: string }) => a.email)).toEqual(['a@acme.test', 'b@acme.test', 'c@acme.test']);
    expect(Object.keys(all.body.data.items[0]).sort()).toEqual(
      ['added_at', 'email', 'erased_at', 'id', 'invite_status', 'joined_at', 'lead_id', 'name', 'removed_at', 'status'].sort(),
    );
    expect(all.body.data.items[0]).toMatchObject({ id: removed.id, status: 'REMOVED', lead_id: gone.id, erased_at: null });
    expect(all.body.data.next_cursor).toBeNull();

    const onlyRemoved = await request(app).get(staff('/agents?status=removed')).set(...STAFF);
    expect(onlyRemoved.body.data.items.map((a: { id: string }) => a.id)).toEqual([removed.id]);
    const byLead = await request(app).get(staff(`/agents?leadId=${gone.id}&status=active`)).set(...STAFF);
    expect(byLead.body.data.items.map((a: { email: string }) => a.email)).toEqual(['c@acme.test']);

    const page1 = await request(app).get(staff('/agents?limit=2')).set(...STAFF);
    expect(page1.body.data.items).toHaveLength(2);
    const page2 = await request(app).get(staff(`/agents?limit=2&cursor=${page1.body.data.next_cursor}`)).set(...STAFF);
    expect(page2.body.data.items.map((a: { email: string }) => a.email)).toEqual(['c@acme.test']);
    expect(page2.body.data.next_cursor).toBeNull();

    // Then the console erases the removed one.
    expect((await request(app).post(staff(`/agents/${removed.id}/erase`)).set(...STAFF)).status).toBe(200);
    const after = await request(app).get(staff('/agents?status=removed')).set(...STAFF);
    expect(after.body.data.items[0]).toMatchObject({ erased_at: expect.any(String) });

    expect((await request(app).get(staff('/agents'))).status).toBe(401);
    expect((await request(app).get(staff('/agents?status=bogus')).set(...STAFF)).status).toBe(400);
  });
});

