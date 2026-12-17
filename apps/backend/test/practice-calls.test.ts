import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { Account, PracticeAgent, PracticePersona, SalesLead, Workspace } from '@prisma/client';

// A platform-wide ceiling low enough to reach in a test (S5). Read when env loads.
process.env.PRACTICE_MAX_CONCURRENT = '3';

vi.mock('../src/adapter/vocobase.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/adapter/vocobase.js')>()),
  startWebSession: vi.fn(),
  getSession: vi.fn(),
}));

const client = await import('../src/adapter/vocobase.js');
const { createApp } = await import('../src/app.js');
const { prisma } = await import('../src/lib/prisma.js');
const { ApiError } = await import('../src/lib/errors.js');
const { resetStartThrottle, sweepPracticeCalls } = await import('../src/services/practiceCalls.js');
const { settleTestSession } = await import('../src/services/testSessionOutcome.js');
const { truncateAll } = await import('./setup.js');
const { as } = await import('./helpers.js');
const fx = await import('./practice-fixtures.js');

/**
 * The start gates of a practice call (v2 spec §4.4) and what bounds a call
 * once it runs: live load from unsettled sessions (S3), the throttle slot taken
 * last (S4), the platform ceiling (S5), the credit hold (S6), the settings-row
 * lock (S19), the cap snapshot (B17) and the billing ceiling (S3).
 */

const app = createApp();

let owner: Account;
let workspace: Workspace;
let lead: SalesLead;
let persona: PracticePersona;
let seq = 0;

interface Rep {
  header: [string, string];
  row: PracticeAgent;
}

async function rep(n: number, ws: Workspace = workspace): Promise<Rep> {
  const email = `rep${n}-${ws.id.slice(-4)}@acme.test`;
  const account = await prisma.account.create({ data: { clerkUserId: `user_rep${n}_${ws.id}`, email, name: `Rep ${n}` } });
  const row = await fx.seedAgent(ws.id, email, lead.workspaceId === ws.id ? lead.id : null, {
    accountId: account.id,
    joinedAt: new Date(),
    status: 'ACTIVE',
  });
  return { header: as(account.clerkUserId, email), row };
}

function start(r: Rep, body: Record<string, unknown> = {}) {
  return request(app)
    .post('/api/practice/sessions')
    .set(...r.header)
    .send({ workspaceId: r.row.workspaceId, personaId: persona.id, ...body });
}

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
  workspace = await fx.seedPracticeWorkspace(owner, 'Acme Sales', { liveCallCap: 2 });
  lead = await fx.seedLead(workspace.id, 'lead@acme.test');
  persona = await fx.seedPersona(workspace.id, owner.id);
});

afterEach(truncateAll);

describe('live load (S3) and the workspace lock (S19)', () => {
  it('counts a call the app ended but the platform has not settled', async () => {
    const [a, b, c] = [await rep(1), await rep(2), await rep(3)];
    const first = await start(a);
    expect(first.status).toBe(201);
    await request(app).post(`/api/practice/sessions/${first.body.data.id}/end`).set(...a.header).send({ reason: 'REP' }).expect(204);
    expect((await start(b)).status).toBe(201);
    // a's call is ENDED for the app but still unsettled on the platform: both lines are taken.
    const refused = await start(c);
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe('PRACTICE_LINES_BUSY');

    // Once the platform settles it, the line frees.
    const call = await prisma.practiceSession.findUniqueOrThrow({ where: { id: first.body.data.id }, include: { testSession: true } });
    await settleTestSession({
      sessionId: call.testSessionId,
      eventKey: `session.completed:${call.testSession.upstreamSessionId}`,
      durationSecs: 90,
      upstreamStatus: 'completed',
      endedAt: new Date(),
    });
    expect((await start(c)).status).toBe(201);
  });

  it('does not count a session long past its own cap (the reaper settles those)', async () => {
    const [a, b] = [await rep(1), await rep(2)];
    await prisma.practiceSettings.update({ where: { workspaceId: workspace.id }, data: { liveCallCap: 1 } });
    const stuck = await fx.seedCall(persona, a.row, owner.id, { status: 'ENDED', callCapSecs: 120, startedAt: new Date(Date.now() - 30 * 60_000) }, { status: 'ENDING', chargedAt: null, startedAt: new Date(Date.now() - 30 * 60_000) });
    expect(stuck).toBeTruthy();
    expect((await start(b)).status).toBe(201);
  });

  it('lets exactly one of two simultaneous starts take the last line', async () => {
    await prisma.practiceSettings.update({ where: { workspaceId: workspace.id }, data: { liveCallCap: 1 } });
    const [a, b] = [await rep(1), await rep(2)];
    const results = await Promise.all([start(a), start(b)]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(results.find((r) => r.status === 409)!.body.error.code).toBe('PRACTICE_LINES_BUSY');
  });

  it('lets one agent hold one live call even when two tabs race (the partial unique index)', async () => {
    const a = await rep(1);
    const results = await Promise.all([start(a), start(a)]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await prisma.practiceSession.count({ where: { practiceAgentId: a.row.id, status: 'LIVE' } })).toBe(1);
  });
});

describe('one platform session per agent (S3)', () => {
  it("refuses a new start while the agent's ended call is still unsettled, then allows it", async () => {
    const a = await rep(1);
    const first = await start(a);
    expect(first.status).toBe(201);
    await request(app).post(`/api/practice/sessions/${first.body.data.id}/end`).set(...a.header).send({ reason: 'REP' }).expect(204);

    const refused = await start(a);
    expect(refused.status).toBe(429);
    expect(refused.body.error.code).toBe('PRACTICE_START_THROTTLED');
    expect(refused.body.details).toEqual({ retryAfterSecs: expect.any(Number), reason: 'PREVIOUS_CALL_CLOSING' });
    expect(vi.mocked(client.startWebSession)).toHaveBeenCalledTimes(1);

    const call = await prisma.practiceSession.findUniqueOrThrow({ where: { id: first.body.data.id }, include: { testSession: true } });
    await settleTestSession({
      sessionId: call.testSessionId,
      eventKey: `session.completed:${call.testSession.upstreamSessionId}`,
      durationSecs: 90,
      upstreamStatus: 'completed',
      endedAt: new Date(),
    });
    expect((await start(a)).status).toBe(201);
  });

  it('allows one replace, but not a second while the replaced call is still closing', async () => {
    await prisma.practiceSettings.update({ where: { workspaceId: workspace.id }, data: { liveCallCap: 5 } });
    const a = await rep(1);
    expect((await start(a)).status).toBe(201);
    expect((await start(a, { replaceOpenCall: true })).status).toBe(201);
    const third = await start(a, { replaceOpenCall: true });
    expect(third.status).toBe(429);
    expect(third.body.details).toMatchObject({ reason: 'PREVIOUS_CALL_CLOSING' });
  });

  it('keeps counting a replaced call against the live cap until it settles', async () => {
    await prisma.practiceSettings.update({ where: { workspaceId: workspace.id }, data: { liveCallCap: 1 } });
    const a = await rep(1);
    const first = await start(a);
    expect(first.status).toBe(201);
    // The open call holds the only line; replacing it does not free one, since
    // the platform keeps running it until it settles.
    const replaced = await start(a, { replaceOpenCall: true });
    expect(replaced.status).toBe(409);
    expect(replaced.body.error.code).toBe('PRACTICE_LINES_BUSY');
    // Refused in the same transaction: the open call is untouched.
    expect((await prisma.practiceSession.findUniqueOrThrow({ where: { id: first.body.data.id } })).status).toBe('LIVE');
  });
});

describe('the lead test call', () => {
  const LEAD_HEADER = as('user_lead', 'lead@acme.test');
  const testCall = () =>
    request(app).post(`/api/workspaces/${workspace.id}/practice/personas/${persona.id}/test-call`).set(...LEAD_HEADER).send({});

  it('takes the per-account start limiter (S4)', async () => {
    const { accountStartLimit } = await import('../src/services/practiceCalls.js');
    await prisma.practiceSettings.update({ where: { workspaceId: workspace.id }, data: { liveCallCap: 50 } });
    vi.mocked(client.startWebSession).mockRejectedValue(new ApiError(400, 'VALIDATION_ERROR', 'nope'));
    for (let i = 0; i < accountStartLimit(); i += 1) expect((await testCall()).status).not.toBe(429);
    const throttled = await testCall();
    expect(throttled.status).toBe(429);
    expect(throttled.body.error.code).toBe('PRACTICE_START_THROTTLED');
    expect(throttled.body.details).toEqual({ retryAfterSecs: expect.any(Number) });
  });

  it('keeps the credit details for a lead (a workspace manager)', async () => {
    await prisma.account.update({ where: { id: owner.id }, data: { credits: fx.credits('5.00') } });
    const refused = await testCall();
    expect(refused.status).toBe(402);
    expect(refused.body.error.code).toBe('INSUFFICIENT_CREDITS');
    expect(Object.keys(refused.body.details).sort()).toEqual(['balance', 'required']);
  });
});

describe('the platform ceiling (S5)', () => {
  it('counts unsettled practice sessions across every workspace', async () => {
    await prisma.practiceSettings.update({ where: { workspaceId: workspace.id }, data: { liveCallCap: 10 } });
    const otherOwner = await fx.seedOwner('owner2');
    const other = await fx.seedPracticeWorkspace(otherOwner, 'Other Co', { liveCallCap: 10 });
    const otherPersona = await fx.seedPersona(other.id, otherOwner.id);
    await fx.seedCall(otherPersona, null, otherOwner.id, { status: 'LIVE', endedAt: null, durationSecs: null });
    await fx.seedCall(otherPersona, null, otherOwner.id, { status: 'LIVE', endedAt: null, durationSecs: null });
    const [a, b] = [await rep(1), await rep(2)];
    expect((await start(a)).status).toBe(201);
    const refused = await start(b);
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe('PRACTICE_PLATFORM_BUSY');
  });
});

describe('the credit hold (S6)', () => {
  it('refuses a start the balance net of live holds cannot cover, and records the refusal', async () => {
    // 600 s at 2.00/min holds 20.00 per call.
    await prisma.account.update({ where: { id: owner.id }, data: { credits: fx.credits('30.00') } });
    const [a, b] = [await rep(1), await rep(2)];
    const first = await start(a);
    expect(first.status).toBe(201);
    const ts = await prisma.practiceSession.findUniqueOrThrow({ where: { id: first.body.data.id }, include: { testSession: true } });
    expect(ts.testSession.reservedCredits).toBe(fx.credits('20.00'));

    const refused = await start(b);
    expect(refused.status).toBe(402);
    expect(refused.body.error.code).toBe('INSUFFICIENT_CREDITS');
    // A rep is no workspace member: never the owner's balance or the hold.
    expect(refused.body.details).toBeUndefined();
    expect(JSON.stringify(refused.body)).not.toMatch(/balance|required/);
    expect(await prisma.practiceAuditLog.count({ where: { workspaceId: workspace.id, action: 'START_REFUSED_CREDITS' } })).toBe(1);
    // Nothing reached the platform for the refused start.
    expect(vi.mocked(client.startWebSession)).toHaveBeenCalledTimes(1);

    // Settled: the hold is released and the real charge is all that is gone.
    await settleTestSession({
      sessionId: ts.testSessionId,
      eventKey: `session.completed:${ts.testSession.upstreamSessionId}`,
      durationSecs: 60,
      upstreamStatus: 'completed',
      endedAt: new Date(),
    });
    expect((await start(b)).status).toBe(201);
  });

  it('bills a practice call at most its cap + 60 s, whatever the platform reports', async () => {
    const a = await rep(1);
    const res = await start(a);
    const call = await prisma.practiceSession.findUniqueOrThrow({ where: { id: res.body.data.id }, include: { testSession: true } });
    expect(call.callCapSecs).toBe(600);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await settleTestSession({
      sessionId: call.testSessionId,
      eventKey: `session.completed:${call.testSession.upstreamSessionId}`,
      durationSecs: 2000,
      upstreamStatus: 'completed',
      endedAt: new Date(),
    });
    warn.mockRestore();
    const ledger = await prisma.creditTransaction.findMany({ where: { testSessionId: call.testSessionId } });
    // 660 s at 60 s pulses = 11 minutes × 2.00.
    expect(ledger).toEqual([expect.objectContaining({ type: 'TEST_SESSION_USAGE', amount: -fx.credits('22.00') })]);
  });
});

describe('the start throttle (S4)', () => {
  it('spends a global slot only on a start that passed every check', async () => {
    await prisma.practiceSettings.update({ where: { workspaceId: workspace.id }, data: { liveCallCap: 1 } });
    const reps = await Promise.all([1, 2, 3, 4, 5, 6, 7].map((n) => rep(n)));
    // Each call settles at once, so neither the workspace nor the platform
    // ceiling is what refuses below: only the throttle can.
    const settled = async (r: Rep) => {
      const res = await start(r);
      expect(res.status).toBe(201);
      const call = await prisma.practiceSession.findUniqueOrThrow({ where: { id: res.body.data.id }, include: { testSession: true } });
      await settleTestSession({ sessionId: call.testSessionId, eventKey: `k-${call.id}`, durationSecs: 60, upstreamStatus: 'completed', endedAt: new Date() });
    };
    const first = await start(reps[0]!);
    expect(first.status).toBe(201);
    // Five refusals on the workspace cap: none may spend the platform's starts.
    for (const r of reps.slice(1, 6)) expect((await start(r)).body.error.code).toBe('PRACTICE_LINES_BUSY');
    const firstCall = await prisma.practiceSession.findUniqueOrThrow({ where: { id: first.body.data.id } });
    await settleTestSession({ sessionId: firstCall.testSessionId, eventKey: 'k-first', durationSecs: 60, upstreamStatus: 'completed', endedAt: new Date() });

    // PRACTICE_STARTS_PER_MINUTE defaults to 4: three more fit, then the global throttle answers.
    for (const r of reps.slice(1, 4)) await settled(r);
    const throttled = await start(reps[6]!);
    expect(throttled.status).toBe(429);
    expect(throttled.body.error.code).toBe('PRACTICE_START_THROTTLED');
    expect(throttled.body.details.retryAfterSecs).toBeGreaterThan(0);
    // The refused start left nothing live behind.
    expect(await prisma.practiceSession.count({ where: { practiceAgentId: reps[6]!.row.id, status: 'LIVE' } })).toBe(0);
  });

  it('gives the slot back when the start never reached the platform (four failures, then a fifth start)', async () => {
    await prisma.practiceSettings.update({ where: { workspaceId: workspace.id }, data: { liveCallCap: 50 } });
    const reps = await Promise.all([1, 2, 3, 4, 5].map((n) => rep(n)));
    vi.mocked(client.startWebSession).mockRejectedValue(new Error('socket hang up'));
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    for (const r of reps.slice(0, 4)) expect((await start(r)).status).toBe(500);
    err.mockRestore();
    // The failed starts are marked, not left live.
    expect(await prisma.practiceSession.count({ where: { status: 'LIVE' } })).toBe(0);
    vi.mocked(client.startWebSession).mockResolvedValue({ session_id: 'sess-ok', daily_room_url: 'https://daily.test/room', daily_token: 't' });
    expect((await start(reps[4]!)).status).toBe(201);
  });

  it('keeps the slot when the platform itself refused', async () => {
    await prisma.practiceSettings.update({ where: { workspaceId: workspace.id }, data: { liveCallCap: 50 } });
    const reps = await Promise.all([1, 2, 3, 4, 5].map((n) => rep(n)));
    vi.mocked(client.startWebSession).mockRejectedValue(new ApiError(502, 'UPSTREAM_ERROR', 'refused'));
    for (const r of reps.slice(0, 4)) expect((await start(r)).status).toBe(502);
    vi.mocked(client.startWebSession).mockResolvedValue({ session_id: 'sess-ok', daily_room_url: 'https://daily.test/room', daily_token: 't' });
    expect((await start(reps[4]!)).body.error.code).toBe('PRACTICE_START_THROTTLED');
  });
});

describe('the sweep (B17)', () => {
  it('judges a live call by the cap it started with, never the current setting', async () => {
    await prisma.practiceSettings.update({ where: { workspaceId: workspace.id }, data: { callCapSecs: 1800, maxCallCapSecs: 1800 } });
    vi.mocked(client.getSession).mockResolvedValue({ status: 'in_progress' } as never);
    const [a, b] = [await rep(1), await rep(2)];
    const tenMinutesAgo = new Date(Date.now() - 10 * 60_000);
    const short = await fx.seedCall(persona, a.row, owner.id, { status: 'LIVE', endedAt: null, durationSecs: null, callCapSecs: 120, startedAt: tenMinutesAgo });
    const long = await fx.seedCall(persona, b.row, owner.id, { status: 'LIVE', endedAt: null, durationSecs: null, callCapSecs: 1800, startedAt: tenMinutesAgo });
    const result = await sweepPracticeCalls();
    expect(result.closed).toBe(1);
    expect(await prisma.practiceSession.findUniqueOrThrow({ where: { id: short.id } })).toMatchObject({ status: 'ENDED', endReason: 'PLATFORM' });
    expect((await prisma.practiceSession.findUniqueOrThrow({ where: { id: long.id } })).status).toBe('LIVE');
  });
});
