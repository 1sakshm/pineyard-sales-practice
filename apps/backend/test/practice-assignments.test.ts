import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Account, PracticeAgent, PracticePersona, SalesLead, Workspace } from '@prisma/client';

const { createApp } = await import('../src/app.js');
const { prisma } = await import('../src/lib/prisma.js');
const { truncateAll } = await import('./setup.js');
const { as, makeSuperAdmin } = await import('./helpers.js');
const { activeAssignmentFor, recordAssignmentProgress, repAssignments } = await import('../src/services/practiceAssignments.js');
const f = await import('./practice-features-fixtures.js');

/**
 * Assignments (v2 spec §5.7): CRUD in a lead's scope, progress recounted from
 * the calls themselves, and the rep's score-free view.
 */

const app = createApp();
const LEAD = as('user_lead', 'lead@acme.test');
const OTHER_LEAD = as('user_lead2', 'lead2@acme.test');
const DAY = 86_400_000;

let owner: Account;
let workspace: Workspace;
let lead1: SalesLead;
let lead2: SalesLead;
let a1: PracticeAgent;
let a2: PracticeAgent;
let theirs: PracticeAgent;
let p: PracticePersona;

beforeEach(async () => {
  await truncateAll();
  ({ owner, workspace } = await f.practiceWorkspace());
  lead1 = await f.lead(workspace, 'lead@acme.test');
  lead2 = await f.lead(workspace, 'lead2@acme.test');
  a1 = await f.rep(workspace, 'rep1@acme.test', lead1.id);
  a2 = await f.rep(workspace, 'rep2@acme.test', lead1.id);
  theirs = await f.rep(workspace, 'rep3@acme.test', lead2.id);
  p = await f.persona(workspace, owner);
});

afterEach(truncateAll);

const ws = (path: string) => `/api/workspaces/${workspace.id}/practice${path}`;
const inDays = (n: number) => new Date(Date.now() + n * DAY).toISOString();

async function assign(body: Record<string, unknown>, who = LEAD) {
  return request(app).post(ws('/assignments')).set(...who).send({ personaId: p.id, agentIds: [a1.id, a2.id], ...body });
}

describe('creating and listing', () => {
  it('defaults to one call, belongs to the lead, and lists with progress counts', async () => {
    const res = await assign({ dueAt: inDays(3), note: 'Before Friday' });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({
      personaId: p.id,
      personaName: 'Manoj',
      difficulty: 'HARD',
      leadId: lead1.id,
      createdByEmail: 'lead@acme.test',
      targetCalls: 1,
      targetPasses: null,
      targetScore: null,
      note: 'Before Friday',
      overdue: false,
      agents: 2,
      completed: 0,
    });
    const list = await request(app).get(ws('/assignments')).set(...LEAD);
    expect(list.body.data).toHaveLength(1);
    // Another lead sees none of it, and its detail is a 404.
    expect((await request(app).get(ws('/assignments')).set(...OTHER_LEAD)).body.data).toEqual([]);
    expect((await request(app).get(ws(`/assignments/${res.body.data.id}`)).set(...OTHER_LEAD)).status).toBe(404);
    const audit = await prisma.practiceAuditLog.count({ where: { action: 'ASSIGNMENT_CREATED' } });
    expect(audit).toBe(1);
  });

  it('refuses agents outside the lead\'s team, past due dates and unknown scorecard points', async () => {
    expect((await assign({ agentIds: [a1.id, theirs.id] })).status).toBe(404);
    expect((await assign({ dueAt: inDays(-1) })).status).toBe(400);
    expect((await assign({ criterionKey: 'nope' })).status).toBe(400);
    const withKey = await assign({ criterionKey: 'budget' });
    expect(withKey.body.data.criterionQuestion).toBe('Did the agent ask about budget?');
    expect((await assign({ targetCalls: 0 })).status).toBe(400);
  });

  it('refuses a persona the lead cannot see (another team\'s)', async () => {
    const team = await f.persona(workspace, owner, { audience: 'TEAM', teamLeadId: lead2.id });
    const res = await request(app).post(ws('/assignments')).set(...LEAD).send({ personaId: team.id, agentIds: [a1.id] });
    expect(res.status).toBe(404);
  });

  it('a super admin assigns one team at a time and the assignment takes that team\'s lead', async () => {
    await makeSuperAdmin('boss');
    const SA = as('user_boss', 'boss@pineyard.test');
    expect((await assign({ agentIds: [a1.id, theirs.id] }, SA)).status).toBe(400);
    const ok = await assign({ agentIds: [theirs.id] }, SA);
    expect(ok.status).toBe(201);
    expect(ok.body.data.leadId).toBe(lead2.id);
  });
});

describe('progress', () => {
  it('counts finished calls after the assignment, completes when every target is met, and counts once', async () => {
    const res = await assign({ targetCalls: 2, targetPasses: 1 });
    const id = res.body.data.id as string;

    // Before the assignment, too short, a lead test, and another persona: none count.
    await f.call(workspace, p, { agent: a1, startedAt: new Date(Date.now() - 2 * DAY) });
    const short = await f.call(workspace, p, { agent: a1, scoreStatus: 'TOO_SHORT' });
    await recordAssignmentProgress(short.id);
    const c1 = await f.call(workspace, p, { agent: a1, startedAt: new Date(Date.now() + 1000), score: 40, passed: false });
    await recordAssignmentProgress(c1.id);
    await recordAssignmentProgress(c1.id);

    let detail = await request(app).get(ws(`/assignments/${id}`)).set(...LEAD);
    let row = detail.body.data.progress.find((r: { agentId: string }) => r.agentId === a1.id);
    expect(row).toMatchObject({ callsDone: 1, passesDone: 0, bestScore: 40, completedAt: null });

    const c2 = await f.call(workspace, p, { agent: a1, startedAt: new Date(Date.now() + 2000), score: 90, passed: true });
    await recordAssignmentProgress(c2.id);
    detail = await request(app).get(ws(`/assignments/${id}`)).set(...LEAD);
    row = detail.body.data.progress.find((r: { agentId: string }) => r.agentId === a1.id);
    expect(row).toMatchObject({ callsDone: 2, passesDone: 1, bestScore: 90 });
    expect(row.completedAt).not.toBeNull();
    expect(detail.body.data.completed).toBe(1);
    expect(detail.body.data.progress[0].agent).toMatchObject({ id: a1.id, email: 'rep1@acme.test' });

    // An override that takes the pass back un-completes it.
    await request(app).patch(ws(`/calls/${c2.id}/criteria/budget`)).set(...LEAD).send({ answer: 'no' }).expect(200);
    detail = await request(app).get(ws(`/assignments/${id}`)).set(...LEAD);
    row = detail.body.data.progress.find((r: { agentId: string }) => r.agentId === a1.id);
    expect(row).toMatchObject({ passesDone: 0, completedAt: null });

    // Lowering the target recounts at once.
    await request(app).patch(ws(`/assignments/${id}`)).set(...LEAD).send({ targetPasses: null }).expect(200);
    detail = await request(app).get(ws(`/assignments/${id}`)).set(...LEAD);
    expect(detail.body.data.progress.find((r: { agentId: string }) => r.agentId === a1.id).completedAt).not.toBeNull();
  });

  it('tags the oldest open assignment a call can count toward', async () => {
    const first = (await assign({ targetCalls: 1 })).body.data.id as string;
    const second = (await assign({ targetCalls: 3 })).body.data.id as string;
    expect(await activeAssignmentFor(a1.id, p.id)).toEqual({ id: first });
    const c = await f.call(workspace, p, { agent: a1, startedAt: new Date(Date.now() + 1000) });
    await recordAssignmentProgress(c.id);
    expect(await activeAssignmentFor(a1.id, p.id)).toEqual({ id: second });
    await request(app).delete(ws(`/assignments/${second}`)).set(...LEAD).expect(204);
    expect(await activeAssignmentFor(a1.id, p.id)).toBeNull();
  });
});

describe('status filters, editing and cancelling', () => {
  it('reports overdue, completed and cancelled', async () => {
    const open = (await assign({ dueAt: inDays(2) })).body.data.id as string;
    const late = (await assign({ dueAt: inDays(1) })).body.data.id as string;
    await prisma.practiceAssignment.update({ where: { id: late }, data: { dueAt: new Date(Date.now() - DAY) } });
    const done = (await assign({ agentIds: [a1.id] })).body.data.id as string;
    await prisma.practiceAssignmentAgent.updateMany({ where: { assignmentId: done }, data: { completedAt: new Date() } });
    const gone = (await assign({})).body.data.id as string;
    await request(app).delete(ws(`/assignments/${gone}`)).set(...LEAD).expect(204);
    await request(app).delete(ws(`/assignments/${gone}`)).set(...LEAD).expect(204);

    const ids = async (status: string) =>
      (await request(app).get(ws(`/assignments?status=${status}`)).set(...LEAD)).body.data.map((a: { id: string }) => a.id);
    expect(await ids('open')).toEqual([late, open]);
    expect(await ids('overdue')).toEqual([late]);
    expect(await ids('completed')).toEqual([done]);
    expect(await ids('cancelled')).toEqual([gone]);
    expect((await ids('all')).sort()).toEqual([open, late, done, gone].sort());
    expect((await request(app).get(ws('/assignments?status=bogus')).set(...LEAD)).status).toBe(400);
    expect(await prisma.practiceAuditLog.count({ where: { action: 'ASSIGNMENT_CANCELLED' } })).toBe(1);

    const patched = await request(app).patch(ws(`/assignments/${gone}`)).set(...LEAD).send({ note: 'x' });
    expect(patched.status).toBe(409);
    expect((await request(app).patch(ws(`/assignments/${open}`)).set(...LEAD).send({ targetCalls: null })).status).toBe(400);
  });
});

describe('the rep\'s view stays blind', () => {
  it('shows persona, due date, note and a call count only, never passes or scores', async () => {
    await assign({ dueAt: inDays(1), targetCalls: 2, targetPasses: 2, targetScore: 80, note: 'Go' });
    await assign({ targetScore: 90 });
    const mine = await repAssignments(a1);
    expect(mine).toHaveLength(2);
    for (const a of mine) {
      expect(Object.keys(a).sort()).toEqual(['callsDone', 'dueAt', 'id', 'note', 'overdue', 'personaId', 'personaName', 'targetCalls']);
    }
    expect(mine.find((a) => a.note === 'Go')).toMatchObject({ targetCalls: 2, callsDone: 0 });
    expect(mine.find((a) => a.note === null)).toMatchObject({ targetCalls: null });
  });
});

describe('a TEAM persona is only assigned to, and shown to, its own team', () => {
  it("refuses a super admin assigning one team's persona to another team's agents", async () => {
    await makeSuperAdmin('boss');
    const SA = as('user_boss', 'boss@pineyard.test');
    const team1 = await f.persona(workspace, owner, { audience: 'TEAM', teamLeadId: lead1.id });
    const refused = await request(app).post(ws('/assignments')).set(...SA).send({ personaId: team1.id, agentIds: [theirs.id] });
    expect(refused.status).toBe(400);
    expect(refused.body.error.code).toBe('VALIDATION_ERROR');
    const ok = await request(app).post(ws('/assignments')).set(...SA).send({ personaId: team1.id, agentIds: [a1.id] });
    expect(ok.status).toBe(201);
    expect(ok.body.data.leadId).toBe(lead1.id);
  });

  it("drops an assignment from a moved agent's home once its persona is another team's", async () => {
    const team1 = await f.persona(workspace, owner, { audience: 'TEAM', teamLeadId: lead1.id });
    const res = await request(app).post(ws('/assignments')).set(...LEAD).send({ personaId: team1.id, agentIds: [a1.id], note: 'Team only' });
    expect(res.status).toBe(201);
    await assign({ agentIds: [a1.id], note: 'Everyone' });
    expect((await repAssignments(a1)).map((a) => a.note).sort()).toEqual(['Everyone', 'Team only']);

    const moved = await prisma.practiceAgent.update({ where: { id: a1.id }, data: { leadId: lead2.id } });
    expect((await repAssignments(moved)).map((a) => a.note)).toEqual(['Everyone']);
  });
});
