import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { Account, PracticeAgent, PracticePersona, SalesLead, Workspace } from '@prisma/client';

// No test may reach the real partner API.
vi.mock('../src/adapter/vocobase.js', () => ({
  startWebSession: vi.fn(),
  getSession: vi.fn(),
  createAgent: vi.fn(),
  updateAgent: vi.fn(),
  getAgent: vi.fn(),
  listVoices: vi.fn(),
  createExtractionSet: vi.fn(),
  attachAgentExtractionSet: vi.fn(),
  detachAgentExtractionSet: vi.fn(),
  listAgentExtractionSets: vi.fn(),
}));

const { createApp } = await import('../src/app.js');
const { prisma } = await import('../src/lib/prisma.js');
const { toInternalCredits } = await import('../src/lib/credits.js');
const { finalizePractice, rescoreSession, scoreUpdateFromAnswers } = await import('../src/services/practiceFinalize.js');
const { runBackfill } = await import('../src/services/practiceBackfill.js');
const { readStoredAnswers } = await import('../src/lib/practiceScoring.js');
const { truncateAll } = await import('./setup.js');
const { as, makeAgent, makeWorkspace } = await import('./helpers.js');

/**
 * Sales Practice v2 reports, calls, export, finalize and the re-score
 * backfill (be-reports; v2 contract §3, §5.4–5.5). Rows are seeded directly
 * so these cases do not depend on persona creation upstream.
 */

const app = createApp();
const LEAD_A = as('user_lead_a', 'lead.a@acme.test');
const LEAD_B = as('user_lead_b', 'lead.b@acme.test');
const ADMIN = as('user_super', 'super@pineyard.test');
const STRANGER = as('user_stranger', 'stranger@elsewhere.test');

const CRITERIA = [
  { key: 'budget', question: 'Did the agent ask about budget?', type: 'yes_no', weight: 2, fatal: false },
  { key: 'objection', question: 'How well did the agent handle the price objection?', type: 'scale_0_10', weight: 3, fatal: false },
];

let owner: Account;
let workspace: Workspace;
let leadA: SalesLead;
let leadB: SalesLead;
let rep1: PracticeAgent;
let rep2: PracticeAgent;
let p1: PracticePersona;
let p2: PracticePersona;
let seq = 0;

const ws = (path: string) => `/api/workspaces/${workspace.id}/practice${path}`;
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000);

async function makePersona(name: string, extra: Partial<PracticePersona> = {}) {
  const agent = await makeAgent(workspace, `persona-${name}`);
  return prisma.practicePersona.create({
    data: {
      workspaceId: workspace.id,
      agentId: agent.id,
      name,
      difficulty: 'MEDIUM',
      criteria: CRITERIA,
      passScore: 70,
      published: true,
      createdByAccountId: owner.id,
      ...(extra as object),
    },
  });
}

interface CallInput {
  agent?: PracticeAgent | null;
  leadId?: string | null;
  persona?: PracticePersona;
  answers?: Array<{ key: string; answer: unknown; aiAnswer?: unknown; override?: unknown; evidence?: unknown; type?: string }>;
  score?: number | null;
  passed?: boolean | null;
  scoreStatus?: 'PENDING' | 'SCORED' | 'TOO_SHORT' | 'FAILED';
  status?: 'LIVE' | 'ENDED' | 'FAILED';
  startedAt?: Date;
  durationSecs?: number | null;
  isLeadTest?: boolean;
  scorecardVersion?: number;
  costCredits?: bigint | null;
  extracted?: Record<string, unknown> | null;
  scoringRulesVersion?: number;
  reviewedAt?: Date | null;
  needsReview?: boolean;
  difficulty?: 'EASY' | 'MEDIUM' | 'HARD';
}

async function makeCall(input: CallInput = {}) {
  const persona = input.persona ?? p1;
  const agent = input.agent === undefined ? rep1 : input.agent;
  const startedAt = input.startedAt ?? daysAgo(1);
  const ts = await prisma.testSession.create({
    data: {
      workspaceId: workspace.id,
      accountId: owner.id,
      agentId: persona.agentId,
      startedByAccountId: owner.id,
      upstreamSessionId: `sess-${++seq}`,
      status: 'COMPLETED',
      source: 'PRACTICE',
      durationSecs: input.durationSecs === undefined ? 180 : input.durationSecs,
      costCredits: input.costCredits === undefined ? toInternalCredits('6.00') : input.costCredits,
      startedAt,
    },
  });
  const answers = (input.answers ?? []).map((a) => {
    const c = CRITERIA.find((x) => x.key === a.key)!;
    return { ...c, appliesWhen: null, guidance: null, raw: null, aiAnswer: a.aiAnswer ?? a.answer, evidence: null, override: null, ...a, type: a.type ?? c.type };
  });
  return prisma.practiceSession.create({
    data: {
      workspaceId: workspace.id,
      practiceAgentId: input.isLeadTest ? null : (agent?.id ?? null),
      leadId: input.leadId === undefined ? (agent?.leadId ?? null) : input.leadId,
      personaId: persona.id,
      personaName: persona.name,
      difficulty: input.difficulty ?? persona.difficulty,
      testSessionId: ts.id,
      status: input.status ?? 'ENDED',
      startedAt,
      endedAt: new Date(startedAt.getTime() + 180_000),
      durationSecs: input.durationSecs === undefined ? 180 : input.durationSecs,
      scoreStatus: input.scoreStatus ?? 'SCORED',
      score: input.score === undefined ? 80 : input.score,
      passed: input.passed === undefined ? (input.score ?? 80) >= 70 : input.passed,
      answers: answers as never,
      scorecard: CRITERIA,
      scorecardVersion: input.scorecardVersion ?? persona.scorecardVersion,
      passScore: 70,
      isLeadTest: input.isLeadTest ?? false,
      extracted: (input.extracted ?? undefined) as never,
      scoringRulesVersion: input.scoringRulesVersion ?? 2,
      reviewedAt: input.reviewedAt ?? null,
      needsReview: input.needsReview ?? false,
    },
  });
}

beforeEach(async () => {
  await truncateAll();
  owner = await prisma.account.create({ data: { clerkUserId: 'user_owner', email: 'owner@pineyard.test', name: 'owner', credits: toInternalCredits('100.00') } });
  await prisma.account.create({ data: { clerkUserId: 'user_super', email: 'super@pineyard.test', name: 'Super', isSuperAdmin: true } });
  workspace = await makeWorkspace(owner, 'Acme Sales');
  await prisma.practiceSettings.create({ data: { workspaceId: workspace.id, enabled: true, status: 'LIVE' } });
  leadA = await prisma.salesLead.create({ data: { workspaceId: workspace.id, email: 'lead.a@acme.test', createdBy: 'staff' } });
  leadB = await prisma.salesLead.create({ data: { workspaceId: workspace.id, email: 'lead.b@acme.test', createdBy: 'staff' } });
  rep1 = await prisma.practiceAgent.create({
    data: { workspaceId: workspace.id, email: 'rep1@acme.test', name: 'Riya', leadId: leadA.id, status: 'ACTIVE', addedByAccountId: owner.id },
  });
  rep2 = await prisma.practiceAgent.create({
    data: { workspaceId: workspace.id, email: 'rep2@acme.test', leadId: leadB.id, status: 'ACTIVE', addedByAccountId: owner.id },
  });
  p1 = await makePersona('Manoj');
  p2 = await makePersona('Priya');
});

afterEach(truncateAll);

describe('report scope (S8): the leadId snapshot, never the agent’s current lead', () => {
  it('keeps a call with the lead it was made for after the agent moves teams', async () => {
    const call = await makeCall({ agent: rep1, leadId: leadA.id, score: 90 });
    await prisma.practiceAgent.update({ where: { id: rep1.id }, data: { leadId: leadB.id } });

    const a = await request(app).get(ws('/calls')).set(...LEAD_A).expect(200);
    expect(a.body.data.items.map((c: { id: string }) => c.id)).toEqual([call.id]);
    const b = await request(app).get(ws('/calls')).set(...LEAD_B).expect(200);
    expect(b.body.data.items).toEqual([]);

    await request(app).get(ws(`/calls/${call.id}`)).set(...LEAD_A).expect(200);
    await request(app).get(ws(`/calls/${call.id}`)).set(...LEAD_B).expect(404);
    await request(app).get(ws(`/calls/${call.id}/status`)).set(...LEAD_B).expect(404);

    // The agent report for the moved agent: lead A still sees the call made on their team.
    const report = await request(app).get(ws(`/agents/${rep1.id}`)).set(...LEAD_A).expect(200);
    expect(report.body.data.calls.map((c: { id: string }) => c.id)).toEqual([call.id]);
    const overviewA = await request(app).get(ws('/overview')).set(...LEAD_A).expect(200);
    expect(overviewA.body.data.totals.calls).toBe(1);
    const overviewB = await request(app).get(ws('/overview')).set(...LEAD_B).expect(200);
    expect(overviewB.body.data.totals.calls).toBe(0);
  });

  it('keeps lead test calls out of every report and list', async () => {
    await makeCall({ agent: null, isLeadTest: true, leadId: leadA.id, score: 100 });
    const calls = await request(app).get(ws('/calls')).set(...LEAD_A).expect(200);
    expect(calls.body.data.total).toBe(0);
    const overview = await request(app).get(ws('/overview')).set(...LEAD_A).expect(200);
    expect(overview.body.data.totals.calls).toBe(0);
  });

  it('answers a stranger and another workspace’s call with 403/404', async () => {
    const call = await makeCall();
    expect((await request(app).get(ws('/overview')).set(...STRANGER)).status).toBe(403);
    const other = await makeWorkspace(owner, 'Other');
    await prisma.practiceSettings.create({ data: { workspaceId: other.id, enabled: true, status: 'LIVE' } });
    await prisma.salesLead.create({ data: { workspaceId: other.id, email: 'lead.a@acme.test', createdBy: 'staff' } });
    await request(app).get(`/api/workspaces/${other.id}/practice/calls/${call.id}`).set(...LEAD_A).expect(404);
    // A super admin sees every team.
    const all = await request(app).get(ws(`/calls/${call.id}`)).set(...ADMIN).expect(200);
    expect(all.body.data.id).toBe(call.id);
  });
});

describe('gaps (S26/B6) and the missed filter', () => {
  it('matches misses on persona + key, and merges across personas only when asked', async () => {
    // rep1 misses "budget" on Manoj; rep2 answers "budget" yes on Priya.
    await makeCall({ agent: rep1, persona: p1, answers: [{ key: 'budget', answer: 'no' }, { key: 'objection', answer: 8 }], score: 48 });
    await makeCall({ agent: rep2, persona: p2, answers: [{ key: 'budget', answer: 'yes' }, { key: 'objection', answer: 9 }], score: 94 });

    const gaps = await request(app).get(ws('/gaps')).set(...ADMIN).expect(200);
    const manoj = gaps.body.data.find((g: { personaId: string; key: string }) => g.personaId === p1.id && g.key === 'budget');
    const priya = gaps.body.data.find((g: { personaId: string; key: string }) => g.personaId === p2.id && g.key === 'budget');
    expect(manoj).toMatchObject({ personaName: 'Manoj', applied: 1, passed: 0, passShare: 0 });
    expect(manoj.agents).toEqual([{ agentId: rep1.id, agent: 'rep1@acme.test', agentName: 'Riya', missed: 1, applied: 1 }]);
    expect(priya.agents).toEqual([]);

    const merged = await request(app).get(ws('/gaps?groupBy=question')).set(...ADMIN).expect(200);
    const budget = merged.body.data.find((g: { key: string }) => g.key === 'budget');
    expect(budget).toMatchObject({ personaId: null, personaName: null, applied: 2, passed: 1 });
    expect(budget.personaIds).toEqual([p1.id, p2.id].sort());

    const missed = await request(app).get(ws(`/calls?missed=${p1.id}:budget`)).set(...ADMIN).expect(200);
    expect(missed.body.data.items).toHaveLength(1);
    expect(missed.body.data.items[0]).toMatchObject({ personaId: p1.id, missed: { key: 'budget', question: 'Did the agent ask about budget?' } });
    const none = await request(app).get(ws(`/calls?missed=${p2.id}:budget`)).set(...ADMIN).expect(200);
    expect(none.body.data.items).toEqual([]);
  });

  it('reads gaps on the current scorecard version by default', async () => {
    await prisma.practicePersona.update({ where: { id: p1.id }, data: { scorecardVersion: 2 } });
    await makeCall({ persona: p1, scorecardVersion: 1, answers: [{ key: 'budget', answer: 'no' }] });
    const latest = await request(app).get(ws('/gaps')).set(...ADMIN).expect(200);
    expect(latest.body.data).toEqual([]);
    const all = await request(app).get(ws('/gaps?versions=all')).set(...ADMIN).expect(200);
    expect(all.body.data).toHaveLength(1);
  });
});

describe('calls list, status and neighbours', () => {
  it('filters, sorts, and carries the v2 row fields', async () => {
    const low = await makeCall({ score: 40, passed: false, startedAt: daysAgo(3) });
    const high = await makeCall({ score: 95, startedAt: daysAgo(2) });
    await makeCall({ score: null, passed: null, scoreStatus: 'TOO_SHORT', durationSecs: 30, startedAt: daysAgo(1) });

    const sorted = await request(app).get(ws('/calls?sort=-score&hideTooShort=true')).set(...LEAD_A).expect(200);
    expect(sorted.body.data.items.map((c: { id: string }) => c.id)).toEqual([high.id, low.id]);
    expect(sorted.body.data.items[0]).toMatchObject({
      agent: { id: rep1.id, email: 'rep1@acme.test', name: 'Riya' },
      credits: '6',
      isLeadTest: false,
      reviewed: false,
      overridden: false,
      repFlagged: false,
    });
    const failing = await request(app).get(ws('/calls?result=not_passed')).set(...LEAD_A).expect(200);
    expect(failing.body.data.items.map((c: { id: string }) => c.id)).toEqual([low.id]);
    expect((await request(app).get(ws('/calls?minScore=90&maxScore=10')).set(...LEAD_A)).status).toBe(400);

    const n = await request(app).get(ws(`/calls/${high.id}/neighbors?sort=-score&hideTooShort=true`)).set(...LEAD_A).expect(200);
    expect(n.body.data).toEqual({ prevId: null, nextId: low.id });
  });

  it('serves a cheap, uncached status for polling', async () => {
    const call = await makeCall({ score: 77 });
    const res = await request(app).get(ws(`/calls/${call.id}/status`)).set(...LEAD_A).expect(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(Object.keys(res.body.data).sort()).toEqual(['durationSecs', 'endedAt', 'id', 'scoreStatus', 'scored', 'status', 'updatedAt']);
    expect(res.body.data).toMatchObject({ id: call.id, status: 'ENDED', scoreStatus: 'SCORED', scored: true });
  });
});

describe('overview, leaderboard, agent report', () => {
  it('reports the v2 overview blocks', async () => {
    for (let i = 0; i < 6; i += 1) {
      await makeCall({ score: i < 3 ? 50 : 80, startedAt: new Date(Date.now() - (10 - i) * 3_600_000), answers: [{ key: 'budget', answer: i < 3 ? 'no' : 'yes' }] });
    }
    await makeCall({ persona: p2, score: 70, scoringRulesVersion: 1, extracted: { budget: true }, startedAt: daysAgo(2) });
    await prisma.practiceScorecardVersion.create({ data: { personaId: p1.id, version: 2, criteria: CRITERIA, passScore: 70 } });
    await prisma.practicePersona.update({ where: { id: p1.id }, data: { scorecardVersion: 2 } });

    const res = await request(app).get(ws('/overview')).set(...LEAD_A).expect(200);
    const d = res.body.data;
    expect(d.totals).toMatchObject({ calls: 7, scoredCalls: 7, creditsSpent: '42' });
    expect(d.improvement).toEqual({ samePersona: 30, agents: 1 });
    expect(d.rulesBackfill).toEqual({ pending: 1 });
    expect(d.scorecardChanges).toEqual([
      expect.objectContaining({ personaId: p1.id, personaName: 'Manoj', fromVersion: 1, toVersion: 2, callsBefore: 6, callsAfter: 0 }),
    ]);
    expect(d.biggestGaps[0]).toMatchObject({ personaId: p1.id, personaName: 'Manoj', key: 'budget', passShare: 50 });
    // The reps who miss it most (≤ 2), matched on persona + key like the Gaps page.
    expect(d.biggestGaps[0].topMissers).toEqual([
      { agentId: rep1.id, agentName: 'Riya', email: 'rep1@acme.test', missed: 3, applied: 6 },
    ]);
    expect(d.top[0].agent).toMatchObject({ email: 'rep1@acme.test', name: 'Riya' });
    expect(d.agreement).toMatchObject({ reviewedCalls: 0, criteriaAgreementPct: null, target: 80 });
    expect(d).toHaveProperty('assignments');
    expect(d).toHaveProperty('reviewQueue', 0);
  });

  it('shows the leaderboard mix and the agent report trend, per-persona trend and history', async () => {
    for (let i = 0; i < 5; i += 1) await makeCall({ score: 60 + i, startedAt: new Date(Date.now() - (10 - i) * 3_600_000), answers: [{ key: 'budget', answer: 'yes' }] });
    const board = await request(app).get(ws('/leaderboard')).set(...LEAD_A).expect(200);
    expect(board.body.data.ranked[0].mix).toEqual({ EASY: 0, MEDIUM: 5, HARD: 0 });

    const report = await request(app).get(ws(`/agents/${rep1.id}`)).set(...LEAD_A).expect(200);
    const d = report.body.data;
    // B9: no trend arrow below 6 scored calls.
    expect(d.totals.trend).toBeNull();
    expect(d.trend).toHaveLength(5);
    expect(d.trend[0]).toMatchObject({ score: 60, personaId: p1.id, personaName: 'Manoj', passScore: 70, scorecardVersion: 1 });
    expect(d.trendByPersona[0]).toMatchObject({ personaId: p1.id, improvement: null });
    expect(d.criteriaHistory).toEqual([expect.objectContaining({ personaId: p1.id, key: 'budget', results: expect.any(Array) })]);
    // B8: a criterion passed every time is not "weakest".
    expect(d.weakest).toEqual([]);
    expect(d.vsTeam.averageScore).toBe(62);
    // Another lead cannot open an agent who never worked for them.
    await request(app).get(ws(`/agents/${rep1.id}`)).set(...LEAD_B).expect(404);
  });
});

describe('agreement and learn from the best', () => {
  it('measures how often leads agree with the AI', async () => {
    await makeCall({
      reviewedAt: new Date(),
      answers: [
        { key: 'budget', answer: 'yes', aiAnswer: 'no', override: { answer: 'yes', note: null, byEmail: 'lead.a@acme.test', at: new Date().toISOString() } },
        { key: 'objection', answer: 8 },
      ],
    });
    await makeCall({ reviewedAt: new Date(), answers: [{ key: 'budget', answer: 'yes' }, { key: 'objection', answer: 7 }] });
    const res = await request(app).get(ws('/agreement')).set(...LEAD_A).expect(200);
    expect(res.body.data).toEqual({
      reviewedCalls: 2,
      overriddenCalls: 1,
      reviewedCriteria: 4,
      overriddenCriteria: 1,
      criteriaAgreementPct: 75,
      callAgreementPct: 50,
      target: 80,
    });
  });

  it('returns the best quotes per criterion, distinct agents, lead-only and team-aware', async () => {
    const ev = (quote: string) => ({ quote, reason: 'Asked directly.' });
    await makeCall({ agent: rep1, score: 95, answers: [{ key: 'budget', answer: 'yes', evidence: ev('What budget have you set aside?') }] });
    await makeCall({ agent: rep1, score: 90, answers: [{ key: 'budget', answer: 'yes', evidence: ev('A second quote from the same rep') }] });
    await makeCall({ agent: rep1, score: 40, passed: false, answers: [{ key: 'budget', answer: 'yes', evidence: ev('A failed call') }] });
    const res = await request(app).get(ws(`/personas/${p1.id}/best-examples`)).set(...LEAD_A).expect(200);
    const budget = res.body.data.find((c: { key: string }) => c.key === 'budget');
    expect(budget.examples).toEqual([expect.objectContaining({ quote: 'What budget have you set aside?', score: 95, agent: expect.objectContaining({ id: rep1.id }) })]);

    const team = await makePersona('Team only', { audience: 'TEAM', teamLeadId: leadB.id } as Partial<PracticePersona>);
    await request(app).get(ws(`/personas/${team.id}/best-examples`)).set(...LEAD_A).expect(404);
    await request(app).get(ws(`/personas/${team.id}/best-examples`)).set(...LEAD_B).expect(200);
  });
});

describe('export (S22, B7)', () => {
  it('refuses an unknown kind with 400, never 500', async () => {
    const res = await request(app).get(ws('/export?kind=everything')).set(...LEAD_A);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect((await request(app).get(ws('/export?kind=agent')).set(...LEAD_A)).status).toBe(400);
  });

  it('exports calls with names, credits, links and one column per criterion, honouring every filter', async () => {
    await makeCall({ score: 80, answers: [{ key: 'budget', answer: 'yes' }, { key: 'objection', answer: 6 }] });
    await makeCall({ score: null, passed: null, scoreStatus: 'FAILED' });
    const res = await request(app).get(ws(`/export?kind=calls&personaId=${p1.id}&scoreStatus=SCORED`)).set(...LEAD_A).expect(200);
    const [header, row, ...rest] = res.text.trim().split('\r\n');
    expect(rest).toEqual([]);
    expect(header).toBe(
      'started_at,agent,agent_name,persona,difficulty,duration_secs,status,score_status,score,passed,must_pass_missed,missed_points,credits,call_url,budget,objection',
    );
    expect(row).toContain('rep1@acme.test,Riya,Manoj');
    expect(row).toContain(`/sales-practice/${workspace.id}/calls/`);
    expect(row.endsWith(',yes,6')).toBe(true);
    expect(row).toContain('How well did the agent handle the price objection?');
  });

  it('exports gaps, an agent, and the leaderboard with names and credits', async () => {
    await makeCall({ score: 80, answers: [{ key: 'budget', answer: 'no' }] });
    const gaps = await request(app).get(ws('/export?kind=gaps')).set(...LEAD_A).expect(200);
    expect(gaps.text.split('\r\n')[0]).toBe('persona,key,question,type,applied,passed,pass_share,missed_most_by');
    expect(gaps.text).toContain('Riya (1/1)');
    const agent = await request(app).get(ws(`/export?kind=agent&agentId=${rep1.id}`)).set(...LEAD_A).expect(200);
    expect(agent.text.split('\r\n')).toHaveLength(3);
    await request(app).get(ws(`/export?kind=agent&agentId=${rep2.id}`)).set(...LEAD_A).expect(404);
    const board = await request(app).get(ws('/export?kind=leaderboard')).set(...LEAD_A).expect(200);
    expect(board.text.split('\r\n')[0]).toBe('rank,email,name,lead,calls,scored_calls,average_score,best_score,pass_rate,practice_minutes,credits,last_active_at');
  });
});

describe('finalize (v2 §3.4)', () => {
  async function liveCall(extra: Partial<CallInput> = {}) {
    const call = await makeCall({ status: 'LIVE', scoreStatus: 'PENDING', score: null, passed: null, ...extra });
    return call;
  }

  const transcript = [
    { role: 'assistant', content: 'Hello, who is this?', timestamp: 0 },
    { role: 'user', content: 'Hi, this is Riya. Umm, what budget have you set aside for this?', timestamp: 2 },
    { role: 'assistant', content: 'About two lakh.', timestamp: 10 },
    { role: 'user', content: 'Basically that works. Toh shall we book a demo?', timestamp: 14 },
  ];

  it('scores with rules 2, stores evidence and delivery, and keeps the AI score', async () => {
    const call = await liveCall();
    const done = await finalizePractice(call.testSessionId, {
      transcript,
      duration_seconds: 180.4,
      extraction: { values: { budget: true, budget__ev: 'what budget have you set aside for this? || Asked about budget early.' } },
    });
    expect(done).toMatchObject({ status: 'ENDED', scoreStatus: 'SCORED', scoringRulesVersion: 2, durationSecs: 180, coveragePct: 100 });
    // budget yes (2) + objection missing → 0 under rules 2 (3): 40.
    expect(done!.score).toBe(40);
    expect(done!.aiScore).toBe(40);
    const answers = readStoredAnswers(done!.answers);
    expect(answers.find((a) => a.key === 'objection')!.answer).toBe(0);
    expect(answers.find((a) => a.key === 'budget')!.evidence).toEqual({ quote: 'what budget have you set aside for this?', reason: 'Asked about budget early.' });
    expect(done!.delivery).toMatchObject({ questionCount: 2, fillerCount: 3 });
  });

  it('flags an outlier jump and a short perfect call for review', async () => {
    for (let i = 0; i < 3; i += 1) await makeCall({ score: 30, startedAt: daysAgo(3 + i) });
    const call = await liveCall({ durationSecs: 90 });
    await prisma.testSession.update({ where: { id: call.testSessionId }, data: { durationSecs: 90 } });
    const done = await finalizePractice(call.testSessionId, {
      transcript,
      extraction: { values: { budget: true, objection: 10 } },
    });
    expect(done!.score).toBe(100);
    expect(done!.needsReview).toBe(true);
    expect(done!.reviewReasons.sort()).toEqual(['OUTLIER_JUMP', 'SHORT_PERFECT']);
  });

  it('revives a CONNECT_FAILED call whose transcript shows the agent spoke', async () => {
    const call = await makeCall({ status: 'FAILED', scoreStatus: 'TOO_SHORT', score: null, passed: null });
    await prisma.practiceSession.update({ where: { id: call.id }, data: { tooShortReason: 'NOT_CONNECTED' } });
    const done = await finalizePractice(call.testSessionId, { transcript, extraction: { values: { budget: false, objection: 5 } } });
    expect(done).toMatchObject({ status: 'ENDED', scoreStatus: 'SCORED', tooShortReason: null });
  });
});

describe('re-score backfill (v2 §3.6)', () => {
  it('re-scores rules-1 calls from the stored extraction, keeping overrides, and reports progress', async () => {
    // Under rules 1 the unanswered objection was N/A: 100. Under rules 2 it is 0: 40.
    const old = await makeCall({
      score: 100,
      scoringRulesVersion: 1,
      extracted: { budget: true },
      answers: [{ key: 'budget', answer: 'yes' }, { key: 'objection', answer: 'na' }],
    });
    const overridden = await makeCall({
      score: 100,
      scoringRulesVersion: 1,
      extracted: { budget: false },
      answers: [
        { key: 'budget', answer: 'yes', aiAnswer: 'no', override: { answer: 'yes', note: 'Heard it', byEmail: 'lead.a@acme.test', at: new Date().toISOString() } },
        { key: 'objection', answer: 'na' },
      ],
    });
    const pruned = await makeCall({ score: 90, scoringRulesVersion: 1, extracted: null });
    await prisma.practiceSession.update({ where: { id: pruned.id }, data: { contentPrunedAt: new Date() } });

    const before = await request(app).get(ws('/rescore-backfill')).set(...LEAD_A).expect(200);
    expect(before.body.data).toMatchObject({ pending: 2, currentRulesVersion: 2 });

    const run = await request(app).post(ws('/rescore-backfill')).set(...LEAD_A).send({}).expect(200);
    expect(run.body.data).toEqual({ rescored: 2, skipped: 1, remaining: 0 });

    const a = await prisma.practiceSession.findUniqueOrThrow({ where: { id: old.id } });
    expect(a).toMatchObject({ score: 40, aiScore: 40, scoringRulesVersion: 2, passed: false });
    expect(a.rescoredAt).not.toBeNull();
    expect(a.reviewReasons).toEqual([]);
    const b = await prisma.practiceSession.findUniqueOrThrow({ where: { id: overridden.id } });
    expect(b.score).toBe(40);
    expect(b.aiScore).toBe(0);
    expect(readStoredAnswers(b.answers).find((x) => x.key === 'budget')!.override?.note).toBe('Heard it');

    const audit = await prisma.practiceAuditLog.findFirst({ where: { workspaceId: workspace.id, action: 'RESCORE_BACKFILL' } });
    expect(audit).not.toBeNull();
  });

  it('runs one backfill per workspace at a time', async () => {
    const first = runBackfill(workspace.id);
    await expect(runBackfill(workspace.id)).rejects.toMatchObject({ code: 'PRACTICE_BACKFILL_IN_PROGRESS' });
    await first;
  });

  it('rescoreSession skips a call changed meanwhile, and the override helper recomputes', async () => {
    const call = await makeCall({ score: 100, scoringRulesVersion: 1, extracted: { budget: true } });
    const stale = { ...call, updatedAt: new Date(call.updatedAt.getTime() - 1000) };
    expect(await rescoreSession(stale, { rules: 2 })).toBeNull();

    const update = scoreUpdateFromAnswers(
      readStoredAnswers([
        { key: 'budget', type: 'yes_no', weight: 2, fatal: true, answer: 'no', aiAnswer: 'no', override: { answer: 'yes', note: null, byEmail: 'x', at: '' } },
        { key: 'objection', type: 'scale_0_10', weight: 3, fatal: false, answer: 10 },
      ]),
      70,
    );
    expect(update).toMatchObject({ score: 100, passed: true, fatalFailed: false, aiScore: 0, aiPassed: false, coveragePct: 100 });
  });
});
