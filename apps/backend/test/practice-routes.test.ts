import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { Account, Workspace } from '@prisma/client';

const STAFF_TOKEN = 'staff-token-for-practice-tests-0123456789';
process.env.ADMIN_STAFF_TOKEN = STAFF_TOKEN;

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

const client = await import('../src/adapter/vocobase.js');
const { createApp } = await import('../src/app.js');
const { prisma } = await import('../src/lib/prisma.js');
const { toInternalCredits } = await import('../src/lib/credits.js');
const { settleTestSession } = await import('../src/services/testSessionOutcome.js');
const { finalizePractice, resetStartThrottle, sweepPracticeCalls } = await import('../src/services/practiceCalls.js');
const { truncateAll } = await import('./setup.js');
const { as, makeWorkspace } = await import('./helpers.js');

const app = createApp();
const credits = (display: string) => toInternalCredits(display);
const STAFF = ['X-Admin-Token', STAFF_TOKEN] as [string, string];
const OWNER = as('user_owner', 'owner@pineyard.test');
const LEAD = as('user_lead', 'lead@acme.test');
const AGENT = as('user_agent', 'agent@acme.test');
const OTHER_LEAD = as('user_lead2', 'lead2@acme.test');

let owner: Account;
let workspace: Workspace;
let upstreamSeq = 0;

const criteria = [
  { question: 'Did the agent ask about budget?', type: 'yes_no', weight: 2 },
  { question: 'How well did the agent handle the price objection?', type: 'scale_0_10', weight: 3 },
];
const promptFields = {
  identity: 'Manoj, ops manager',
  situation: 'Uses spreadsheets',
  objections: 'Price',
  push: 'Moderately',
  agree: 'If the objection is handled',
};

beforeEach(async () => {
  await truncateAll();
  resetStartThrottle();
  for (const fn of Object.values(client)) (fn as ReturnType<typeof vi.fn>).mockReset?.();
  vi.mocked(client.createAgent).mockImplementation(async () => ({ id: `ext-agent-${++upstreamSeq}`, agent_name: 'Manoj' }));
  // S17: a persona's voice must be in the catalogue, on a tier the owner is entitled to.
  vi.mocked(client.listVoices).mockResolvedValue({ voices: [{ id: 'voice-1', name: 'Asha', tier: 'va-pro' }] } as never);
  vi.mocked(client.createExtractionSet).mockImplementation(async () => ({ id: `set-${++upstreamSeq}` }));
  vi.mocked(client.attachAgentExtractionSet).mockResolvedValue({});
  vi.mocked(client.getAgent).mockResolvedValue({ extraction_enabled: true });
  vi.mocked(client.updateAgent).mockResolvedValue({});
  vi.mocked(client.startWebSession).mockImplementation(async () => ({
    session_id: `sess-${++upstreamSeq}`,
    daily_room_url: 'https://daily.test/room',
    daily_token: 'tok-room',
  }));

  await prisma.tier.create({
    data: { slug: 'va-pro', name: 'VA-PRO', defaultPriceCreditsPerMin: credits('2.00'), billingIncrementSecs: 60, isDefault: true },
  });
  owner = await prisma.account.create({
    data: { clerkUserId: 'user_owner', email: 'owner@pineyard.test', name: 'owner', credits: credits('100.00') },
  });
  workspace = await makeWorkspace(owner, 'Acme Sales');
});

afterEach(truncateAll);

const ws = (path: string) => `/api/workspaces/${workspace.id}/practice${path}`;

async function enable(body: Record<string, unknown> = {}) {
  await request(app).patch(`/api/admin/workspaces/${workspace.id}/practice`).set(...STAFF).send({ enabled: true, ...body }).expect(200);
}

async function makeLead(email = 'lead@acme.test') {
  const res = await request(app).post(`/api/admin/workspaces/${workspace.id}/practice/leads`).set(...STAFF).send({ email });
  expect(res.status).toBe(201);
  return res.body.data as { id: string };
}

async function publishedPersona(by = LEAD) {
  const res = await request(app)
    .post(ws('/personas'))
    .set(...by)
    .send({ name: 'Manoj', difficulty: 'HARD', voiceId: 'voice-1', promptFields, criteria });
  expect(res.status).toBe(201);
  const id = res.body.data.id as string;
  const agent = await prisma.agent.findUniqueOrThrow({ where: { id: res.body.data.agentId } });
  await prisma.agent.update({ where: { id: agent.id }, data: { voiceTierSlug: 'va-pro' } });
  vi.mocked(client.listAgentExtractionSets).mockResolvedValue({
    extraction_sets: [{ id: (await prisma.practicePersona.findUniqueOrThrow({ where: { id } })).extractionSetExternalId }],
  } as never);
  await request(app).post(ws(`/personas/${id}/publish`)).set(...by).expect(200);
  return { id, agentId: agent.id as string };
}

describe('staff: turning it on, and sales leads', () => {
  it('is off until staff turn it on; a lead then sees it in /api/me', async () => {
    await makeLead();
    expect((await request(app).get(ws('/context')).set(...LEAD)).body.error.code).toBe('PRACTICE_NOT_ENABLED');
    await enable({ dailyLimit: 5 });
    const me = await request(app).get('/api/me').set(...LEAD);
    expect(me.body.data.workspaces).toEqual([]);
    expect(me.body.data.products.salesPractice).toEqual([{ workspaceId: workspace.id, name: 'Acme Sales', slug: workspace.slug, as: 'LEAD', status: 'LIVE' }]);
    const ctx = await request(app).get(ws('/context')).set(...LEAD);
    expect(ctx.body.data).toMatchObject({ as: 'LEAD', settings: { dailyLimit: 5, liveCallCap: 20, callCapSecs: 600 } });
  });

  it('refuses a duplicate lead and lets a removed one be added back', async () => {
    const lead = await makeLead();
    const dup = await request(app).post(`/api/admin/workspaces/${workspace.id}/practice/leads`).set(...STAFF).send({ email: 'LEAD@acme.test' });
    expect(dup.body.error.code).toBe('PRACTICE_ALREADY_ADDED');
    await request(app).delete(`/api/admin/workspaces/${workspace.id}/practice/leads/${lead.id}`).set(...STAFF).expect(200);
    await makeLead();
  });

  it('keeps workspace admins out: Sales Practice is for leads and super admins', async () => {
    await enable();
    expect((await request(app).get(ws('/context')).set(...OWNER)).status).toBe(403);
  });
});

describe('personas', () => {
  beforeEach(async () => {
    await enable();
    await makeLead();
  });

  it('creates the platform agent and one extraction key per criterion, about the agent', async () => {
    const res = await request(app)
      .post(ws('/personas'))
      .set(...LEAD)
      .send({ name: 'Manoj', difficulty: 'HARD', voiceId: 'voice-1', promptFields, criteria });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ label: 'Manoj (Hard)', published: false, passScore: 70 });
    expect(vi.mocked(client.createAgent)).toHaveBeenCalledWith(
      expect.objectContaining({ voice_id: 'voice-1', extraction_enabled: true, prompt: expect.stringContaining('Difficulty: Hard.') }),
    );
    const set = vi.mocked(client.createExtractionSet).mock.calls[0]![0];
    // v2: each criterion key is followed by its evidence key (`key__ev`).
    expect(set.keys).toEqual([
      expect.objectContaining({ name: 'did_the_agent_ask_about_budget', type: 'boolean' }),
      expect.objectContaining({ name: 'did_the_agent_ask_about_budget__ev', type: 'string' }),
      expect.objectContaining({ name: 'how_well_did_the_agent_handle_the_price_objection', type: 'number' }),
      expect.objectContaining({ name: 'how_well_did_the_agent_handle_the_price_objection__ev', type: 'string' }),
    ]);
  });

  it('copies a ready-made persona from the library', async () => {
    const library = await request(app).get(ws('/persona-library')).set(...LEAD);
    expect(library.body.data.length).toBeGreaterThanOrEqual(3);
    const res = await request(app).post(ws('/personas/from-library')).set(...LEAD).send({ key: 'busy-ops-manager', voiceId: 'voice-1' });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ name: 'Manoj', difficulty: 'MEDIUM', premadeKey: 'busy-ops-manager' });
  });

  it('refuses to publish while extraction is off', async () => {
    const res = await request(app).post(ws('/personas')).set(...LEAD).send({ name: 'M', voiceId: 'voice-1', promptFields, criteria });
    vi.mocked(client.listAgentExtractionSets).mockResolvedValue({ extraction_sets: [] } as never);
    vi.mocked(client.getAgent).mockResolvedValue({ extraction_enabled: false });
    const pub = await request(app).post(ws(`/personas/${res.body.data.id}/publish`)).set(...LEAD);
    expect(pub.body.error.code).toBe('PRACTICE_PERSONA_NOT_READY');
  });

  it("keeps a persona's agent off campaigns", async () => {
    const { agentId } = await publishedPersona();
    const res = await request(app).post(`/api/workspaces/${workspace.id}/campaigns`).set(...OWNER).send({ name: 'Q4', agentId });
    expect(res.body.error.code).toBe('CAMPAIGN_AGENT_IS_PRACTICE');
  });
});

describe('teams', () => {
  beforeEach(async () => {
    await enable();
    await makeLead();
    await makeLead('lead2@acme.test');
  });

  it("adds agents to the lead's own team and hides other teams", async () => {
    const res = await request(app).post(ws('/agents')).set(...LEAD).send({ emails: ['Agent@acme.test', 'agent@acme.test', 'nope'] });
    expect(res.body.data.added.map((a: { email: string }) => a.email)).toEqual(['agent@acme.test']);
    expect(res.body.data.rejected.map((r: { reason: string }) => r.reason).sort()).toEqual(['DUPLICATE', 'INVALID_EMAIL']);
    expect((await request(app).get(ws('/agents')).set(...LEAD)).body.data).toHaveLength(1);
    expect((await request(app).get(ws('/agents')).set(...OTHER_LEAD)).body.data).toHaveLength(0);
  });

  it('lets a removed agent sign in nowhere', async () => {
    const add = await request(app).post(ws('/agents')).set(...LEAD).send({ emails: ['agent@acme.test'] });
    expect((await request(app).get('/api/practice/me').set(...AGENT)).status).toBe(200);
    await request(app).post(ws(`/agents/${add.body.data.added[0].id}/remove`)).set(...LEAD).expect(200);
    const me = await request(app).get('/api/practice/me').set(...AGENT);
    expect(me.body.error.code).toBe('PRACTICE_NO_ACCESS');
  });
});

describe('a practice call, end to end', () => {
  beforeEach(async () => {
    await enable({ dailyLimit: 2 });
    await makeLead();
    const add = await request(app).post(ws('/agents')).set(...LEAD).send({ emails: ['agent@acme.test'] });
    // v2 (S2): the agent joins the workspace explicitly before practising.
    await request(app).post(`/api/practice/memberships/${add.body.data.added[0].id}/join`).set(...AGENT).expect(200);
  });

  it('starts as a PRACTICE test session, bills once, scores from extraction, and never tells the agent', async () => {
    const persona = await publishedPersona();
    const me = await request(app).get('/api/practice/me').set(...AGENT);
    expect(me.body.data.home.personas).toEqual([
      expect.objectContaining({ id: persona.id, name: 'Manoj', difficulty: 'HARD', label: 'Manoj (Hard)' }),
    ]);
    expect(me.body.data.home.today).toEqual({ count: 0, limit: 2, resetsAt: expect.any(String) });

    const start = await request(app).post('/api/practice/sessions').set(...AGENT).send({ workspaceId: workspace.id, personaId: persona.id });
    expect(start.status).toBe(201);
    expect(start.body.data).toMatchObject({ room_url: 'https://daily.test/room', max_duration_secs: 600, end_key: expect.any(String) });
    const call = await prisma.practiceSession.findUniqueOrThrow({ where: { id: start.body.data.id }, include: { testSession: true } });
    expect(call.testSession.source).toBe('PRACTICE');

    await request(app).post(`/api/practice/sessions/${call.id}/end`).set(...AGENT).send({}).expect(204);
    const upstream = call.testSession.upstreamSessionId!;
    await settleTestSession({ sessionId: call.testSessionId, eventKey: `session.completed:${upstream}`, durationSecs: 150, upstreamStatus: 'completed', endedAt: new Date() });
    await finalizePractice(call.testSessionId, {
      transcript: [{ role: 'user', content: 'What budget do you have?' }],
      extraction: { values: { did_the_agent_ask_about_budget: true, how_well_did_the_agent_handle_the_price_objection: '6' } },
    });

    const scored = await prisma.practiceSession.findUniqueOrThrow({ where: { id: call.id } });
    // (2 + 3×0.6) / 5 = 76
    expect(scored).toMatchObject({ scoreStatus: 'SCORED', score: 76, passed: true, durationSecs: 150 });
    const ledger = await prisma.creditTransaction.findMany({ where: { testSessionId: call.testSessionId } });
    expect(ledger).toEqual([expect.objectContaining({ type: 'TEST_SESSION_USAGE', amount: -credits('6.00') })]);

    const view = await request(app).get(ws(`/calls/${call.id}`)).set(...LEAD);
    expect(view.body.data).toMatchObject({ score: 76, transcript: [{ role: 'user', content: 'What budget do you have?' }] });
    const after = await request(app).get('/api/practice/me').set(...AGENT);
    expect(JSON.stringify(after.body)).not.toMatch(/score|passed/i);
  });

  it('enforces the daily limit and replaces the first live call only when asked (B21)', async () => {
    const persona = await publishedPersona();
    const body = { workspaceId: workspace.id, personaId: persona.id };
    const first = await request(app).post('/api/practice/sessions').set(...AGENT).send(body);
    const refused = await request(app).post('/api/practice/sessions').set(...AGENT).send(body);
    expect(refused.body.error.code).toBe('PRACTICE_CALL_OPEN');
    const second = await request(app).post('/api/practice/sessions').set(...AGENT).send({ ...body, replaceOpenCall: true });
    expect(second.status).toBe(201);
    expect((await prisma.practiceSession.findUniqueOrThrow({ where: { id: first.body.data.id } })).endReason).toBe('REPLACED');
    resetStartThrottle(); // the per-account limiter (S4) allows three attempts a minute
    const third = await request(app).post('/api/practice/sessions').set(...AGENT).send({ ...body, replaceOpenCall: true });
    expect(third.body.error.code).toBe('PRACTICE_DAILY_LIMIT');
  });

  it('ends a call from the tab-close beacon with its one-time key only', async () => {
    const persona = await publishedPersona();
    const start = await request(app).post('/api/practice/sessions').set(...AGENT).send({ workspaceId: workspace.id, personaId: persona.id });
    await request(app).post(`/api/practice/sessions/${start.body.data.id}/end-beacon?key=wrong`).expect(204);
    expect((await prisma.practiceSession.findUniqueOrThrow({ where: { id: start.body.data.id } })).status).toBe('LIVE');
    await request(app).post(`/api/practice/sessions/${start.body.data.id}/end-beacon?key=${start.body.data.end_key}`).expect(204);
    expect((await prisma.practiceSession.findUniqueOrThrow({ where: { id: start.body.data.id } })).endReason).toBe('TAB_CLOSED');
  });

  it('marks a call under a minute too short, and fails one with no extraction after 30 minutes', async () => {
    const persona = await publishedPersona();
    const a = await request(app).post('/api/practice/sessions').set(...AGENT).send({ workspaceId: workspace.id, personaId: persona.id });
    const callA = await prisma.practiceSession.findUniqueOrThrow({ where: { id: a.body.data.id }, include: { testSession: true } });
    await settleTestSession({ sessionId: callA.testSessionId, eventKey: 'k-a', durationSecs: 20, upstreamStatus: 'completed', endedAt: new Date() });
    await finalizePractice(callA.testSessionId, {});
    expect((await prisma.practiceSession.findUniqueOrThrow({ where: { id: callA.id } })).scoreStatus).toBe('TOO_SHORT');

    const b = await request(app).post('/api/practice/sessions').set(...AGENT).send({ workspaceId: workspace.id, personaId: persona.id, replaceOpenCall: true });
    const callB = await prisma.practiceSession.findUniqueOrThrow({ where: { id: b.body.data.id }, include: { testSession: true } });
    await settleTestSession({ sessionId: callB.testSessionId, eventKey: 'k-b', durationSecs: 200, upstreamStatus: 'completed', endedAt: new Date() });
    await finalizePractice(callB.testSessionId, { transcript: [{ role: 'user', content: 'Hello' }] });
    expect((await prisma.practiceSession.findUniqueOrThrow({ where: { id: callB.id } })).scoreStatus).toBe('PENDING');
    await prisma.practiceSession.update({ where: { id: callB.id }, data: { scoreDeadline: new Date(Date.now() - 1000) } });
    vi.mocked(client.getSession).mockResolvedValue({ status: 'completed' } as never);
    await sweepPracticeCalls();
    expect((await prisma.practiceSession.findUniqueOrThrow({ where: { id: callB.id } })).scoreStatus).toBe('FAILED');
  });
});
