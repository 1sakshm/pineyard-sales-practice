import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { Account, PracticeAgent, PracticePersona, SalesLead, Workspace } from '@prisma/client';

// No test may reach the real partner API.
vi.mock('../src/adapter/vocobase.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/adapter/vocobase.js')>()),
  startWebSession: vi.fn(),
  getSession: vi.fn(),
}));

const client = await import('../src/adapter/vocobase.js');
const { createApp } = await import('../src/app.js');
const { prisma } = await import('../src/lib/prisma.js');
const { resetStartThrottle } = await import('../src/services/practiceCalls.js');
const { nextIstMidnight, startOfIstDay } = await import('../src/services/practiceAccess.js');
const { streakDays, suggestPersona, repCallStatus } = await import('../src/services/practiceRep.js');
const { truncateAll } = await import('./setup.js');
const { as } = await import('./helpers.js');
const fx = await import('./practice-fixtures.js');

/**
 * The sales agents' API (`/api/practice/*`, v2 spec §4): explicit membership
 * (S2), paused vs no access (S34), score-free responses pinned by key set
 * (S33), the open-call refusal (B21), CONNECT_FAILED (B4), history and flags.
 */

const app = createApp();
const AGENT = as('user_agent', 'agent@acme.test');
const OTHER_AGENT = as('user_agent2', 'other@acme.test');
const STRANGER = as('user_stranger', 'stranger@nowhere.test');

let owner: Account;
let workspace: Workspace;
let second: Workspace;
let lead: SalesLead;
let agentRow: PracticeAgent;
let persona: PracticePersona;
let seq = 0;

beforeEach(async () => {
  await truncateAll();
  resetStartThrottle();
  vi.mocked(client.startWebSession).mockReset();
  vi.mocked(client.getSession).mockReset();
  vi.mocked(client.startWebSession).mockImplementation(async () => ({
    session_id: `sess-${++seq}`,
    daily_room_url: 'https://daily.test/room',
    daily_token: 'tok-room',
  }));
  await fx.seedTier();
  owner = await fx.seedOwner();
  workspace = await fx.seedPracticeWorkspace(owner, 'Acme Sales', { dailyLimit: 5, weeklyGoalCalls: 10 });
  second = await fx.seedPracticeWorkspace(owner, 'Beta Sales');
  lead = await fx.seedLead(workspace.id, 'lead@acme.test', { name: 'Priya' });
  agentRow = await fx.seedAgent(workspace.id, 'agent@acme.test', lead.id);
  persona = await fx.seedPersona(workspace.id, owner.id);
});

afterEach(truncateAll);

async function join(row: PracticeAgent = agentRow, who = AGENT) {
  const res = await request(app).post(`/api/practice/memberships/${row.id}/join`).set(...who);
  expect(res.status).toBe(200);
  return res.body.data;
}

async function start(body: Record<string, unknown> = {}, who = AGENT) {
  return request(app)
    .post('/api/practice/sessions')
    .set(...who)
    .send({ workspaceId: workspace.id, personaId: persona.id, ...body });
}

function errOf(res: { body: { error?: object; details?: unknown } }) {
  return { ...res.body.error, details: res.body.details };
}

function sorted(o: object) {
  return Object.keys(o).sort();
}

function expectScoreFree(body: unknown) {
  const keys = fx.deepKeys(body);
  for (const k of fx.SCORE_KEYS) expect(keys.has(k), `rep response carries "${k}"`).toBe(false);
}

describe('memberships (S2)', () => {
  it('lists every workspace the email was added to and never joins one on its own', async () => {
    await fx.seedAgent(second.id, 'agent@acme.test', null);
    const me = await request(app).get('/api/practice/me').set(...AGENT);
    expect(me.status).toBe(200);
    expect(me.body.data.home).toBeNull();
    expect(me.body.data.memberships.map((m: { workspaceName: string; joined: boolean }) => [m.workspaceName, m.joined])).toEqual([
      ['Acme Sales', false],
      ['Beta Sales', false],
    ]);
    expect(me.body.data.memberships[0].invitedBy).toBe('Priya');
    // Reading never links the row to the account.
    expect(await prisma.practiceAgent.count({ where: { joinedAt: { not: null } } })).toBe(0);
    expect(await prisma.practiceAgent.count({ where: { accountId: { not: null } } })).toBe(0);
  });

  it('answers MEMBERSHIP_REQUIRED for an unjoined workspace and NOT_FOUND for any other', async () => {
    const res = await request(app).get(`/api/practice/me?workspaceId=${workspace.id}`).set(...AGENT);
    expect(res.status).toBe(409);
    expect(errOf(res)).toMatchObject({ code: 'PRACTICE_MEMBERSHIP_REQUIRED', details: { practiceAgentId: agentRow.id } });
    expect((await request(app).get(`/api/practice/me?workspaceId=${second.id}`).set(...AGENT)).status).toBe(404);
    // A start in an unjoined workspace is refused the same way.
    expect((await start()).body.error.code).toBe('PRACTICE_MEMBERSHIP_REQUIRED');
  });

  it('fills home for the one joined workspace, and needs a workspaceId once two are joined', async () => {
    const other = await fx.seedAgent(second.id, 'agent@acme.test', null);
    const joined = await join();
    expect(joined).toMatchObject({ practiceAgentId: agentRow.id, joined: true, practiceStatus: 'LIVE' });
    const row = await prisma.practiceAgent.findUniqueOrThrow({ where: { id: agentRow.id } });
    expect(row).toMatchObject({ status: 'ACTIVE', joinedAt: expect.any(Date), activatedAt: expect.any(Date) });

    const me = await request(app).get('/api/practice/me').set(...AGENT);
    expect(me.body.data.home.workspace).toEqual({ id: workspace.id, name: 'Acme Sales' });

    await join(other);
    const both = await request(app).get('/api/practice/me').set(...AGENT);
    expect(both.body.data.home).toBeNull();
    const chosen = await request(app).get(`/api/practice/me?workspaceId=${second.id}`).set(...AGENT);
    expect(chosen.body.data.home.workspace.id).toBe(second.id);

    // A history read without a workspace is refused rather than guessed.
    const hist = await request(app).get('/api/practice/me/sessions').set(...AGENT);
    expect(hist.status).toBe(400);
    expect(errOf(hist)).toMatchObject({ code: 'PRACTICE_WORKSPACE_REQUIRED', details: { memberships: 2 } });
  });

  it('starts the call in the workspace named, never the oldest one (S2)', async () => {
    // The OTHER workspace's row is older; v1 picked by addedAt.
    const older = await fx.seedAgent(second.id, 'agent@acme.test', null, { addedAt: new Date('2020-01-01') });
    const otherPersona = await fx.seedPersona(second.id, owner.id, { name: 'Ravi' });
    await join();
    await join(older);
    const res = await start({ workspaceId: second.id, personaId: otherPersona.id });
    expect(res.status).toBe(201);
    expect((await prisma.practiceSession.findUniqueOrThrow({ where: { id: res.body.data.id } })).workspaceId).toBe(second.id);
    // A persona of another workspace is not reachable through this one.
    const cross = await start({ workspaceId: second.id, personaId: persona.id, replaceOpenCall: true });
    expect(cross.body.error.code).toBe('PRACTICE_PERSONA_UNAVAILABLE');
  });

  it('declines: hidden from the agent, unlinked, and shown to the lead as declined', async () => {
    await join();
    await request(app).post(`/api/practice/memberships/${agentRow.id}/decline`).set(...AGENT).expect(204);
    const row = await prisma.practiceAgent.findUniqueOrThrow({ where: { id: agentRow.id } });
    expect(row).toMatchObject({ declinedAt: expect.any(Date), accountId: null, joinedAt: null });
    expect((await request(app).get('/api/practice/me').set(...AGENT)).body.error.code).toBe('PRACTICE_NO_ACCESS');
  });

  it('refuses to join a row of another email', async () => {
    const theirs = await fx.seedAgent(workspace.id, 'other@acme.test', lead.id);
    expect((await request(app).post(`/api/practice/memberships/${theirs.id}/join`).set(...AGENT)).status).toBe(404);
    expect((await request(app).post(`/api/practice/memberships/${theirs.id}/decline`).set(...AGENT)).status).toBe(404);
  });
});

describe('no access vs paused (S34)', () => {
  it('is NO_ACCESS only when the email has no live row anywhere', async () => {
    const res = await request(app).get('/api/practice/me').set(...STRANGER);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('PRACTICE_NO_ACCESS');
    await prisma.practiceAgent.update({ where: { id: agentRow.id }, data: { status: 'REMOVED', removedAt: new Date() } });
    expect((await request(app).get('/api/practice/me').set(...AGENT)).body.error.code).toBe('PRACTICE_NO_ACCESS');
  });

  it.each([
    ['OFF', 'WORKSPACE_OFF'],
    ['SETUP', 'WORKSPACE_SETUP'],
  ] as const)('shows a %s workspace as a paused home and refuses starts with its reason', async (status, reason) => {
    await join();
    await prisma.practiceSettings.update({ where: { workspaceId: workspace.id }, data: { status, enabled: status !== 'OFF' } });
    const me = await request(app).get('/api/practice/me').set(...AGENT);
    expect(me.status).toBe(200);
    expect(me.body.data.memberships[0].practiceStatus).toBe(status);
    expect(me.body.data.home).toMatchObject({ practicePaused: true, pausedReason: reason });
    const res = await start();
    expect(res.status).toBe(403);
    expect(errOf(res)).toMatchObject({ code: 'PRACTICE_NOT_ENABLED', details: { reason } });
    expect(vi.mocked(client.startWebSession)).not.toHaveBeenCalled();
  });
});

describe('score-free responses (S33)', () => {
  it('pins the key set of /me, the start answer, history and the after-call card', async () => {
    await join();
    const assigned = await prisma.practiceAssignment.create({
      data: {
        workspaceId: workspace.id,
        personaId: persona.id,
        leadId: lead.id,
        createdByAccountId: owner.id,
        createdByEmail: 'lead@acme.test',
        targetCalls: 3,
        targetPasses: 2,
        targetScore: 80,
        note: 'Before Friday',
        agents: { create: { practiceAgentId: agentRow.id } },
      },
    });
    await fx.seedCall(persona, agentRow, owner.id, { startedAt: new Date(Date.now() - 3_600_000) });

    const me = await request(app).get('/api/practice/me').set(...AGENT);
    expect(me.status).toBe(200);
    const data = me.body.data;
    expect(sorted(data)).toEqual(['account', 'home', 'memberships']);
    expect(sorted(data.account)).toEqual(['email', 'name']);
    expect(sorted(data.memberships[0])).toEqual(['addedAt', 'invitedBy', 'joined', 'practiceAgentId', 'practiceStatus', 'workspaceId', 'workspaceName']);
    expect(sorted(data.home)).toEqual([
      'agent',
      'assignments',
      'callCapSecs',
      'openCall',
      'pausedReason',
      'personas',
      'practicePaused',
      'practiceStatus',
      'stats',
      'today',
      'workspace',
    ]);
    expect(sorted(data.home.today)).toEqual(['count', 'limit', 'resetsAt']);
    expect(sorted(data.home.stats)).toEqual(['callsThisWeek', 'practisedPersonas', 'streakDays', 'suggestedPersonaId', 'totalCalls', 'weeklyGoal']);
    expect(data.home.stats).toMatchObject({ streakDays: expect.any(Number), totalCalls: 1, weeklyGoal: 10, practisedPersonas: 1 });
    expect(data.home.personas[0]).toMatchObject({
      id: persona.id,
      brief: expect.objectContaining({ goal: 'Book a demo' }),
      callCapSecs: 600,
      practisedCount: 1,
      lastPractisedAt: expect.any(String),
    });
    expect(data.home.assignments).toEqual([
      expect.objectContaining({ id: assigned.id, personaId: persona.id, targetCalls: 3, callsDone: expect.any(Number), note: 'Before Friday' }),
    ]);
    expectScoreFree(data);

    const started = await start();
    expect(started.status).toBe(201);
    expect(sorted(started.body.data)).toEqual(['connect_timeout_secs', 'end_key', 'id', 'max_duration_secs', 'min_scored_secs', 'room_url', 'token']);
    expect(started.body.data).toMatchObject({ connect_timeout_secs: 20, min_scored_secs: 60, max_duration_secs: 600 });

    const hist = await request(app).get(`/api/practice/me/sessions?workspaceId=${workspace.id}`).set(...AGENT);
    expect(sorted(hist.body.data)).toEqual(['items', 'nextCursor']);
    expect(sorted(hist.body.data.items[0])).toEqual(['countsTowardProgress', 'difficulty', 'durationSecs', 'id', 'personaId', 'personaName', 'startedAt', 'status']);
    expectScoreFree(hist.body);

    const card = await request(app).get(`/api/practice/sessions/${started.body.data.id}`).set(...AGENT);
    expect(sorted(card.body.data)).toEqual([
      'countsTowardProgress',
      'difficulty',
      'durationSecs',
      'flagWindowOpen',
      'flagged',
      'id',
      'minScoredSecs',
      'personaId',
      'personaName',
      'startedAt',
      'status',
      'tooShortReason',
    ]);
    expectScoreFree(card.body);
  });
});

describe('starting and ending calls', () => {
  beforeEach(() => join());

  it('refuses a second call while one is open, and replaces it only when asked (B21)', async () => {
    const first = await start();
    expect(first.status).toBe(201);
    const me = await request(app).get('/api/practice/me').set(...AGENT);
    expect(me.body.data.home.openCall).toEqual({ id: first.body.data.id, personaId: persona.id, personaName: 'Manoj', startedAt: expect.any(String) });

    const again = await start();
    expect(again.status).toBe(409);
    expect(errOf(again)).toMatchObject({
      code: 'PRACTICE_CALL_OPEN',
      details: { openCallId: first.body.data.id, personaName: 'Manoj', startedAt: expect.any(String) },
    });

    const replaced = await start({ replaceOpenCall: true });
    expect(replaced.status).toBe(201);
    expect(await prisma.practiceSession.findUniqueOrThrow({ where: { id: first.body.data.id } })).toMatchObject({ status: 'ENDED', endReason: 'REPLACED' });
  });

  it('marks a call that never connected FAILED, out of the daily count (B4)', async () => {
    const res = await start();
    await request(app).post(`/api/practice/sessions/${res.body.data.id}/end`).set(...AGENT).send({ reason: 'CONNECT_FAILED' }).expect(204);
    expect(await prisma.practiceSession.findUniqueOrThrow({ where: { id: res.body.data.id } })).toMatchObject({
      status: 'FAILED',
      endReason: 'CONNECT_FAILED',
      scoreStatus: 'TOO_SHORT',
      tooShortReason: 'NOT_CONNECTED',
    });
    const me = await request(app).get('/api/practice/me').set(...AGENT);
    expect(me.body.data.home.today.count).toBe(0);
    const card = await request(app).get(`/api/practice/sessions/${res.body.data.id}`).set(...AGENT);
    expect(card.body.data).toMatchObject({ status: 'NOT_CONNECTED', countsTowardProgress: false, tooShortReason: null });
  });

  it('stores CONNECT_FAILED later than 45 s as an ordinary ERROR end', async () => {
    const res = await start();
    await prisma.practiceSession.update({ where: { id: res.body.data.id }, data: { startedAt: new Date(Date.now() - 60_000) } });
    await request(app).post(`/api/practice/sessions/${res.body.data.id}/end`).set(...AGENT).send({ reason: 'CONNECT_FAILED' }).expect(204);
    expect(await prisma.practiceSession.findUniqueOrThrow({ where: { id: res.body.data.id } })).toMatchObject({ status: 'ENDED', endReason: 'ERROR' });
  });

  it('ends only the caller\'s own call', async () => {
    const res = await start();
    const otherRow = await fx.seedAgent(workspace.id, 'other@acme.test', lead.id);
    await join(otherRow, OTHER_AGENT);
    expect((await request(app).post(`/api/practice/sessions/${res.body.data.id}/end`).set(...OTHER_AGENT).send({})).status).toBe(404);
    expect((await prisma.practiceSession.findUniqueOrThrow({ where: { id: res.body.data.id } })).status).toBe('LIVE');
  });

  it('answers the daily limit with when it resets', async () => {
    await prisma.practiceSettings.update({ where: { workspaceId: workspace.id }, data: { dailyLimit: 1 } });
    const res = await start();
    await request(app).post(`/api/practice/sessions/${res.body.data.id}/end`).set(...AGENT).send({ reason: 'REP' }).expect(204);
    const refused = await start();
    expect(refused.status).toBe(429);
    expect(errOf(refused)).toMatchObject({ code: 'PRACTICE_DAILY_LIMIT', details: { resetsAt: nextIstMidnight().toISOString() } });
    const me = await request(app).get('/api/practice/me').set(...AGENT);
    expect(me.body.data.home.today).toEqual({ count: 1, limit: 1, resetsAt: nextIstMidnight().toISOString() });
  });

  it('throttles one account below the global throttle with retryAfterSecs (S4)', async () => {
    // Every attempt counts, accepted or refused.
    let last = await start();
    for (let i = 0; i < 10 && last.status !== 429; i += 1) last = await start({ replaceOpenCall: true });
    expect(last.status).toBe(429);
    expect(errOf(last)).toMatchObject({ code: 'PRACTICE_START_THROTTLED', details: { retryAfterSecs: expect.any(Number) } });
  });
});

describe('My calls, the after-call card and flags', () => {
  beforeEach(() => join());

  it('maps lifecycle to a score-free status and pages newest first', async () => {
    const hour = 3_600_000;
    const now = Date.now();
    const done = await fx.seedCall(persona, agentRow, owner.id, { startedAt: new Date(now - 5 * hour), score: 12, passed: false });
    const short = await fx.seedCall(persona, agentRow, owner.id, { startedAt: new Date(now - 4 * hour), scoreStatus: 'TOO_SHORT', tooShortReason: 'UNDER_MIN_DURATION', durationSecs: 20 });
    const notConnected = await fx.seedCall(persona, agentRow, owner.id, { startedAt: new Date(now - 3 * hour), status: 'FAILED', scoreStatus: 'TOO_SHORT', tooShortReason: 'NOT_CONNECTED', durationSecs: null });
    const processing = await fx.seedCall(persona, agentRow, owner.id, { startedAt: new Date(now - 2 * hour), scoreStatus: 'PENDING', durationSecs: null, score: null, passed: null });
    const failedToScore = await fx.seedCall(persona, agentRow, owner.id, { startedAt: new Date(now - hour), scoreStatus: 'FAILED', score: null, passed: null });
    // Never in a rep's history: a lead's test call, and another agent's call.
    await fx.seedCall(persona, null, owner.id, { startedAt: new Date(now - 30 * 60_000) });
    const otherRow = await fx.seedAgent(workspace.id, 'other@acme.test', lead.id);
    await fx.seedCall(persona, otherRow, owner.id, { startedAt: new Date(now - 20 * 60_000) });

    const items: Array<{ id: string; status: string; countsTowardProgress: boolean }> = [];
    let cursor: string | null = null;
    do {
      const page: request.Response = await request(app)
        .get(`/api/practice/me/sessions?workspaceId=${workspace.id}&limit=2${cursor ? `&cursor=${cursor}` : ''}`)
        .set(...AGENT);
      expect(page.status).toBe(200);
      items.push(...page.body.data.items);
      cursor = page.body.data.nextCursor;
    } while (cursor);

    expect(items.map((i) => [i.id, i.status, i.countsTowardProgress])).toEqual([
      [failedToScore.id, 'COMPLETED', true],
      [processing.id, 'PROCESSING', false],
      [notConnected.id, 'NOT_CONNECTED', false],
      [short.id, 'TOO_SHORT', false],
      [done.id, 'COMPLETED', true],
    ]);
    expect((await request(app).get(`/api/practice/me/sessions?workspaceId=${workspace.id}&cursor=garbage`).set(...AGENT)).status).toBe(400);

    const card = await request(app).get(`/api/practice/sessions/${short.id}`).set(...AGENT);
    expect(card.body.data).toMatchObject({ status: 'TOO_SHORT', tooShortReason: 'UNDER_MIN_DURATION', minScoredSecs: 60, flagWindowOpen: true, flagged: false });
  });

  it("never shows another agent's call or a lead test call", async () => {
    const otherRow = await fx.seedAgent(workspace.id, 'other@acme.test', lead.id);
    const theirs = await fx.seedCall(persona, otherRow, owner.id);
    const test = await fx.seedCall(persona, null, owner.id);
    expect((await request(app).get(`/api/practice/sessions/${theirs.id}`).set(...AGENT)).status).toBe(404);
    expect((await request(app).get(`/api/practice/sessions/${test.id}`).set(...AGENT)).status).toBe(404);
    expect((await request(app).post(`/api/practice/sessions/${theirs.id}/flag`).set(...AGENT).send({ reasons: ['AUDIO'] })).status).toBe(404);
  });

  it('flags an ended call into the review queue, within a day only', async () => {
    const call = await fx.seedCall(persona, agentRow, owner.id, { reviewReasons: ['LOW_COVERAGE'], reviewedAt: new Date() });
    await request(app).post(`/api/practice/sessions/${call.id}/flag`).set(...AGENT).send({ reasons: ['AUDIO', 'CUT_OFF'], note: '  Voice kept dropping ' }).expect(204);
    expect(await prisma.practiceSession.findUniqueOrThrow({ where: { id: call.id } })).toMatchObject({
      repFlags: ['AUDIO', 'CUT_OFF'],
      repFlagNote: 'Voice kept dropping',
      needsReview: true,
      reviewReasons: ['LOW_COVERAGE', 'REP_FLAG'],
      reviewedAt: null,
    });
    const card = await request(app).get(`/api/practice/sessions/${call.id}`).set(...AGENT);
    expect(card.body.data.flagged).toBe(true);

    expect((await request(app).post(`/api/practice/sessions/${call.id}/flag`).set(...AGENT).send({ reasons: ['AUDIO', 'AUDIO'] })).status).toBe(400);
    expect((await request(app).post(`/api/practice/sessions/${call.id}/flag`).set(...AGENT).send({ reasons: [] })).status).toBe(400);

    const old = await fx.seedCall(persona, agentRow, owner.id, { endedAt: new Date(Date.now() - 25 * 3_600_000) });
    const late = await request(app).post(`/api/practice/sessions/${old.id}/flag`).set(...AGENT).send({ reasons: ['OTHER'] });
    expect(late.body.error.code).toBe('PRACTICE_FLAG_WINDOW_CLOSED');
    const live = await fx.seedCall(persona, agentRow, owner.id, { status: 'LIVE', endedAt: null, durationSecs: null });
    expect((await request(app).post(`/api/practice/sessions/${live.id}/flag`).set(...AGENT).send({ reasons: ['OTHER'] })).body.error.code).toBe(
      'PRACTICE_FLAG_WINDOW_CLOSED',
    );
  });

  it("does not re-open a review the lead already did when the same flag is sent again", async () => {
    await join();
    const call = await fx.seedCall(persona, agentRow, owner.id);
    const flag = (reasons: string[], note?: string) =>
      request(app).post(`/api/practice/sessions/${call.id}/flag`).set(...AGENT).send({ reasons, ...(note ? { note } : {}) }).expect(204);
    await flag(['AUDIO']);
    const flagged = await prisma.practiceSession.findUniqueOrThrow({ where: { id: call.id } });
    // The lead reviews it.
    const reviewedAt = new Date(flagged.repFlaggedAt!.getTime() + 1000);
    await prisma.practiceSession.update({
      where: { id: call.id },
      data: { needsReview: false, reviewedAt, reviewedByAccountId: 'lead-acct', reviewedByEmail: 'lead@acme.test' },
    });

    // The same reason again (even with a new note): the review stands.
    await flag(['AUDIO'], 'still bad');
    expect(await prisma.practiceSession.findUniqueOrThrow({ where: { id: call.id } })).toMatchObject({
      needsReview: false,
      reviewedAt,
      reviewedByEmail: 'lead@acme.test',
      repFlags: ['AUDIO'],
      repFlagNote: 'still bad',
      repFlaggedAt: flagged.repFlaggedAt,
    });

    // A reason not reported before is new information: back in the queue, reasons merged.
    await flag(['CUT_OFF']);
    expect(await prisma.practiceSession.findUniqueOrThrow({ where: { id: call.id } })).toMatchObject({
      needsReview: true,
      reviewedAt: null,
      reviewedByEmail: null,
      repFlags: ['AUDIO', 'CUT_OFF'],
    });
  });

  it("answers a rep's start the balance cannot cover without the owner's balance or the hold", async () => {
    await join();
    await prisma.account.update({ where: { id: owner.id }, data: { credits: 0n } });
    const refused = await start();
    expect(refused.status).toBe(402);
    expect(refused.body.error).toEqual({ code: 'INSUFFICIENT_CREDITS', message: 'Practice is paused. Ask your manager.' });
    expect(sorted(refused.body)).toEqual(['error', 'success']);
  });

  it('shows only personas this agent may see: published, and TEAM ones of their own lead', async () => {
    const otherLead = await fx.seedLead(workspace.id, 'lead2@acme.test');
    await fx.seedPersona(workspace.id, owner.id, { name: 'Draft', published: false });
    const mine = await fx.seedPersona(workspace.id, owner.id, { name: 'Team mine', audience: 'TEAM', teamLeadId: lead.id });
    const theirs = await fx.seedPersona(workspace.id, owner.id, { name: 'Team theirs', audience: 'TEAM', teamLeadId: otherLead.id });
    const me = await request(app).get('/api/practice/me').set(...AGENT);
    const ids = me.body.data.home.personas.map((p: { id: string }) => p.id).sort();
    expect(ids).toEqual([persona.id, mine.id].sort());
    expect((await start({ personaId: theirs.id })).body.error.code).toBe('PRACTICE_PERSONA_UNAVAILABLE');
  });
});

describe('motivation stats, pure', () => {
  it('counts a streak ending today or yesterday', () => {
    const now = new Date('2026-11-24T10:00:00Z');
    const key = (daysAgo: number) => new Date(startOfIstDay(now).getTime() - daysAgo * 86_400_000 + 3_600_000).toISOString();
    const days = (...ago: number[]) => new Set(ago.map((a) => new Date(new Date(key(a)).getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10)));
    expect(streakDays(days(0, 1, 2), now)).toBe(3);
    expect(streakDays(days(1, 2), now)).toBe(2);
    expect(streakDays(days(2, 3), now)).toBe(0);
    expect(streakDays(new Set(), now)).toBe(0);
  });

  it('suggests the least-practised persona one level above what the agent practises most', () => {
    const personas = [
      { id: 'e1', difficulty: 'EASY' as const },
      { id: 'm1', difficulty: 'MEDIUM' as const },
      { id: 'm2', difficulty: 'MEDIUM' as const },
      { id: 'h1', difficulty: 'HARD' as const },
    ];
    const practised = new Map([
      ['e1', { count: 5 }],
      ['m1', { count: 2 }],
    ]);
    expect(suggestPersona(personas, practised, new Map([['EASY', 5], ['MEDIUM', 2]]))).toBe('m2');
    expect(suggestPersona(personas, new Map(), new Map())).toBe('e1');
    expect(suggestPersona([], new Map(), new Map())).toBeNull();
  });

  it('never derives a status from a score', () => {
    expect(repCallStatus({ status: 'ENDED', durationSecs: 200, scoreStatus: 'SCORED', tooShortReason: null })).toBe('COMPLETED');
    expect(repCallStatus({ status: 'ENDED', durationSecs: 200, scoreStatus: 'FAILED', tooShortReason: null })).toBe('COMPLETED');
    expect(repCallStatus({ status: 'LIVE', durationSecs: null, scoreStatus: 'PENDING', tooShortReason: null })).toBe('IN_PROGRESS');
  });
});
