import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Account, PracticeAgent, PracticePersona, SalesLead, Workspace } from '@prisma/client';

const { createApp } = await import('../src/app.js');
const { prisma } = await import('../src/lib/prisma.js');
const { truncateAll } = await import('./setup.js');
const { as, makeSuperAdmin } = await import('./helpers.js');
const f = await import('./practice-features-fixtures.js');

/**
 * Overrides, review and coaching notes (v2 spec §5.6). Lead-facing only: the
 * S8 snapshot decides scope, another lead's call and another workspace's call
 * are the same 404, and nothing here is on the rep API.
 */

const app = createApp();
const LEAD = as('user_lead', 'lead@acme.test');
const OTHER_LEAD = as('user_lead2', 'lead2@acme.test');

let owner: Account;
let workspace: Workspace;
let lead1: SalesLead;
let lead2: SalesLead;
let agent1: PracticeAgent;
let p: PracticePersona;

beforeEach(async () => {
  await truncateAll();
  ({ owner, workspace } = await f.practiceWorkspace());
  lead1 = await f.lead(workspace, 'lead@acme.test');
  lead2 = await f.lead(workspace, 'lead2@acme.test');
  agent1 = await f.rep(workspace, 'rep1@acme.test', lead1.id);
  p = await f.persona(workspace, owner);
});

afterEach(truncateAll);

const ws = (path: string, w: Workspace = workspace) => `/api/workspaces/${w.id}/practice${path}`;

describe('overriding one criterion', () => {
  it('recomputes the score from every effective answer, keeps the AI score, and audits it', async () => {
    const c = await f.call(workspace, p, { agent: agent1 });
    const res = await request(app).patch(ws(`/calls/${c.id}/criteria/budget`)).set(...LEAD).send({ answer: 'no', note: 'Never asked' });
    expect(res.status).toBe(200);

    const row = await prisma.practiceSession.findUniqueOrThrow({ where: { id: c.id } });
    // budget (2) now no, objection 8/10 (2): 0 + 1.6 of 4 → 40.
    expect(row.score).toBe(40);
    expect(row.passed).toBe(false);
    expect(row.aiScore).toBe(90);
    expect(row.reviewedByEmail).toBe('lead@acme.test');
    const stored = (row.answers as Array<{ key: string; answer: unknown; aiAnswer: unknown; override: { note: string } | null }>).find(
      (a) => a.key === 'budget',
    )!;
    expect(stored).toMatchObject({ answer: 'no', aiAnswer: 'yes', override: { note: 'Never asked' } });

    expect(await prisma.practiceScoreOverride.count({ where: { sessionId: c.id } })).toBe(1);
    const audit = await prisma.practiceAuditLog.findFirstOrThrow({ where: { workspaceId: workspace.id, action: 'SCORE_OVERRIDDEN' } });
    expect(audit).toMatchObject({ actorType: 'LEAD', actorLabel: 'lead@acme.test', targetId: c.id });
  });

  it('reverts to the AI answer', async () => {
    const c = await f.call(workspace, p, { agent: agent1 });
    await request(app).patch(ws(`/calls/${c.id}/criteria/budget`)).set(...LEAD).send({ answer: 'no' }).expect(200);
    await request(app).delete(ws(`/calls/${c.id}/criteria/budget/override`)).set(...LEAD).expect(200);
    const row = await prisma.practiceSession.findUniqueOrThrow({ where: { id: c.id } });
    expect(row.score).toBe(90);
    expect(row.passed).toBe(true);
    expect(await prisma.practiceAuditLog.count({ where: { action: 'OVERRIDE_REVERTED' } })).toBe(1);
  });

  it('allows "na" only on a conditional point and a number only on a scale point', async () => {
    const c = await f.call(workspace, p, { agent: agent1 });
    const na = await request(app).patch(ws(`/calls/${c.id}/criteria/budget`)).set(...LEAD).send({ answer: 'na' });
    expect(na.status).toBe(400);
    const num = await request(app).patch(ws(`/calls/${c.id}/criteria/budget`)).set(...LEAD).send({ answer: 5 });
    expect(num.status).toBe(400);
    const word = await request(app).patch(ws(`/calls/${c.id}/criteria/objection`)).set(...LEAD).send({ answer: 'yes' });
    expect(word.status).toBe(400);
    await request(app).patch(ws(`/calls/${c.id}/criteria/referral`)).set(...LEAD).send({ answer: 'yes' }).expect(200);
    await request(app).patch(ws(`/calls/${c.id}/criteria/objection`)).set(...LEAD).send({ answer: 2 }).expect(200);
  });

  it('refuses a call that is not scored', async () => {
    const c = await f.call(workspace, p, { agent: agent1, scoreStatus: 'TOO_SHORT' });
    const res = await request(app).patch(ws(`/calls/${c.id}/criteria/budget`)).set(...LEAD).send({ answer: 'no' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('PRACTICE_NOT_SCORED');
  });

  it('scopes by the call\'s lead snapshot (S8): another lead\'s call is a 404, even after the agent moves', async () => {
    const c = await f.call(workspace, p, { agent: agent1 });
    const theirs = await request(app).patch(ws(`/calls/${c.id}/criteria/budget`)).set(...OTHER_LEAD).send({ answer: 'no' });
    expect(theirs.status).toBe(404);
    // The agent moves to lead2: the old call stays lead1's.
    await prisma.practiceAgent.update({ where: { id: agent1.id }, data: { leadId: lead2.id } });
    expect((await request(app).patch(ws(`/calls/${c.id}/criteria/budget`)).set(...OTHER_LEAD).send({ answer: 'no' })).status).toBe(404);
    expect((await request(app).post(ws(`/calls/${c.id}/review`)).set(...OTHER_LEAD).send({ reviewed: true })).status).toBe(404);
    expect((await request(app).get(ws(`/calls/${c.id}/notes`)).set(...OTHER_LEAD)).status).toBe(404);
  });

  it('a lead of another workspace cannot reach this one', async () => {
    const other = await f.practiceWorkspace('Other Co');
    await f.lead(other.workspace, 'lead@acme.test');
    const c = await f.call(workspace, p, { agent: agent1 });
    const res = await request(app).patch(ws(`/calls/${c.id}/criteria/budget`, other.workspace)).set(...LEAD).send({ answer: 'no' });
    expect(res.status).toBe(404);
  });

  it('lets a super admin override any team\'s call', async () => {
    await makeSuperAdmin('boss');
    const c = await f.call(workspace, p, { agent: agent1 });
    const res = await request(app).patch(ws(`/calls/${c.id}/criteria/budget`)).set(...as('user_boss', 'boss@pineyard.test')).send({ answer: 'no' });
    expect(res.status).toBe(200);
  });
});

describe('the review queue', () => {
  it('lists flagged, unreviewed calls in scope, and marking reviewed takes a call out', async () => {
    const flagged = await f.call(workspace, p, { agent: agent1, needsReview: true, reviewReasons: ['OUTLIER_JUMP'] });
    await f.call(workspace, p, { agent: agent1, needsReview: true, reviewReasons: ['REP_FLAG'] });
    await f.call(workspace, p, { agent: agent1 });
    const agent2 = await f.rep(workspace, 'rep2@acme.test', lead2.id);
    await f.call(workspace, p, { agent: agent2, needsReview: true, reviewReasons: ['OUTLIER_JUMP'] });
    await f.call(workspace, p, { isLeadTest: true, leadId: lead1.id, needsReview: true, reviewReasons: ['LOW_COVERAGE'] });

    const q = await request(app).get(ws('/review-queue')).set(...LEAD);
    expect(q.status).toBe(200);
    expect(q.body.data.total).toBe(2);
    expect(q.body.data.items[0]).toHaveProperty('reviewReasons');

    const byReason = await request(app).get(ws('/review-queue?reason=OUTLIER_JUMP')).set(...LEAD);
    expect(byReason.body.data.items.map((r: { id: string }) => r.id)).toEqual([flagged.id]);
    expect((await request(app).get(ws('/review-queue?reason=NOPE')).set(...LEAD)).status).toBe(400);

    await request(app).post(ws(`/calls/${flagged.id}/review`)).set(...LEAD).send({ reviewed: true }).expect(200);
    expect((await request(app).get(ws('/review-queue')).set(...LEAD)).body.data.total).toBe(1);

    // Un-reviewing puts it back: it still has a reason to be there.
    await request(app).post(ws(`/calls/${flagged.id}/review`)).set(...LEAD).send({ reviewed: false }).expect(200);
    expect((await request(app).get(ws('/review-queue')).set(...LEAD)).body.data.total).toBe(2);
  });
});

describe('coaching notes', () => {
  it('lets the author write, edit and delete, and hides the edit from another lead', async () => {
    const c = await f.call(workspace, p, { agent: agent1 });
    const created = await request(app).post(ws(`/calls/${c.id}/notes`)).set(...LEAD).send({ body: 'Ask about budget first.' });
    expect(created.status).toBe(201);
    expect(created.body.data).toMatchObject({ body: 'Ask about budget first.', authorEmail: 'lead@acme.test', canEdit: true });
    expect(Object.keys(created.body.data).sort()).toEqual(['authorEmail', 'body', 'canEdit', 'createdAt', 'id', 'updatedAt']);
    const id = created.body.data.id as string;

    const edited = await request(app).patch(ws(`/calls/${c.id}/notes/${id}`)).set(...LEAD).send({ body: 'Budget, then timeline.' });
    expect(edited.body.data.body).toBe('Budget, then timeline.');
    expect((await request(app).post(ws(`/calls/${c.id}/notes`)).set(...LEAD).send({ body: '' })).status).toBe(400);

    // A super admin sees and can edit it; the second note is theirs.
    await makeSuperAdmin('boss');
    const SA = as('user_boss', 'boss@pineyard.test');
    await request(app).post(ws(`/calls/${c.id}/notes`)).set(...SA).send({ body: 'Agreed.' }).expect(201);
    const list = await request(app).get(ws(`/calls/${c.id}/notes`)).set(...LEAD);
    expect(list.body.data.map((n: { body: string; canEdit: boolean }) => [n.body, n.canEdit])).toEqual([
      ['Budget, then timeline.', true],
      ['Agreed.', false],
    ]);
    const saNote = list.body.data[1].id as string;
    expect((await request(app).delete(ws(`/calls/${c.id}/notes/${saNote}`)).set(...LEAD)).status).toBe(404);
    await request(app).delete(ws(`/calls/${c.id}/notes/${id}`)).set(...SA).expect(204);
  });

  it('is never on the rep API', async () => {
    const c = await f.call(workspace, p, { agent: agent1 });
    await request(app).post(ws(`/calls/${c.id}/notes`)).set(...LEAD).send({ body: 'Secret coaching' }).expect(201);
    const rep = await request(app).get(`/api/practice/sessions/${c.id}`).set(...as('user_rep1', 'rep1@acme.test'));
    expect(JSON.stringify(rep.body)).not.toContain('Secret coaching');
  });
});
