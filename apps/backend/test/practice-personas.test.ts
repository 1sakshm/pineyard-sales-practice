import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { Account, Workspace } from '@prisma/client';

const STAFF_TOKEN = 'staff-token-for-practice-persona-tests-0123';
process.env.ADMIN_STAFF_TOKEN = STAFF_TOKEN;

// No test may reach the real partner API.
vi.mock('../src/adapter/vocobase.js', () => ({
  startWebSession: vi.fn(),
  getSession: vi.fn(),
  createAgent: vi.fn(),
  updateAgent: vi.fn(),
  getAgent: vi.fn(),
  deleteAgent: vi.fn(),
  listVoices: vi.fn(),
  createExtractionSet: vi.fn(),
  deleteExtractionSet: vi.fn(),
  attachAgentExtractionSet: vi.fn(),
  detachAgentExtractionSet: vi.fn(),
  listAgentExtractionSets: vi.fn(),
}));

const client = await import('../src/adapter/vocobase.js');
const { createApp } = await import('../src/app.js');
const { prisma } = await import('../src/lib/prisma.js');
const { toInternalCredits } = await import('../src/lib/credits.js');
const { resetStartThrottle } = await import('../src/services/practiceCalls.js');
const { detachRetiredScorecards, withKeys, PERSONA_CAP } = await import('../src/services/practicePersonas.js');
const { truncateAll } = await import('./setup.js');
const { as, makeWorkspace } = await import('./helpers.js');

const app = createApp();
const credits = (display: string) => toInternalCredits(display);
const STAFF = ['X-Admin-Token', STAFF_TOKEN] as [string, string];
const LEAD = as('user_lead', 'lead@acme.test');
const OTHER_LEAD = as('user_lead2', 'lead2@acme.test');
const SUPER = as('user_super', 'super@pineyard.test');
const OUTSIDER_LEAD = as('user_lead3', 'lead3@other.test');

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
const brief = { roleCompany: 'Ops manager, Sharma Logistics', scenario: 'Cold call about dispatch software.', goal: 'Book a demo.', opener: 'REP' };

beforeEach(async () => {
  await truncateAll();
  resetStartThrottle();
  for (const fn of Object.values(client)) (fn as ReturnType<typeof vi.fn>).mockReset?.();
  vi.mocked(client.createAgent).mockImplementation(async () => ({ id: `ext-agent-${++upstreamSeq}`, agent_name: 'Manoj' }));
  vi.mocked(client.listVoices).mockResolvedValue({
    voices: [
      { id: 'voice-1', name: 'Asha', tier: 'va-pro' },
      { id: 'voice-premium', name: 'Rhea', tier: 'va-ultra' },
    ],
  } as never);
  vi.mocked(client.createExtractionSet).mockImplementation(async () => ({ id: `set-${++upstreamSeq}` }));
  vi.mocked(client.attachAgentExtractionSet).mockResolvedValue({});
  vi.mocked(client.deleteExtractionSet).mockResolvedValue({} as never);
  vi.mocked(client.deleteAgent).mockResolvedValue({} as never);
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
  await prisma.account.create({ data: { clerkUserId: 'user_super', email: 'super@pineyard.test', name: 'super', isSuperAdmin: true } });
  workspace = await makeWorkspace(owner, 'Acme Sales');
  await request(app).patch(`/api/admin/workspaces/${workspace.id}/practice`).set(...STAFF).send({ enabled: true }).expect(200);
  await makeLead('lead@acme.test');
  await makeLead('lead2@acme.test');
});

afterEach(truncateAll);

const ws = (path: string, id = workspace.id) => `/api/workspaces/${id}/practice${path}`;

async function makeLead(email: string, workspaceId = workspace.id) {
  const res = await request(app).post(`/api/admin/workspaces/${workspaceId}/practice/leads`).set(...STAFF).send({ email });
  expect(res.status).toBe(201);
  return res.body.data as { id: string };
}

async function createPersona(body: Record<string, unknown> = {}, by = LEAD) {
  const res = await request(app)
    .post(ws('/personas'))
    .set(...by)
    .send({ name: 'Manoj', difficulty: 'HARD', voiceId: 'voice-1', promptFields, criteria, ...body });
  expect(res.status).toBe(201);
  return res.body.data as { id: string; agentId: string; criteria: Array<{ key: string; question: string }>; scorecardVersion: number };
}

async function publish(id: string, by = LEAD) {
  const persona = await prisma.practicePersona.findUniqueOrThrow({ where: { id } });
  vi.mocked(client.listAgentExtractionSets).mockResolvedValue({ extraction_sets: [{ id: persona.extractionSetExternalId }] } as never);
  await request(app).post(ws(`/personas/${id}/publish`)).set(...by).expect(200);
}

/** A finished, scored agent call written straight into the tables. */
async function seedCall(
  personaId: string,
  opts: { score?: number | null; passed?: boolean; isLeadTest?: boolean; leadId?: string | null; status?: 'LIVE' | 'ENDED'; version?: number; scoreStatus?: 'PENDING' | 'SCORED' } = {},
) {
  const persona = await prisma.practicePersona.findUniqueOrThrow({ where: { id: personaId } });
  const ts = await prisma.testSession.create({
    data: {
      workspaceId: workspace.id,
      accountId: owner.id,
      agentId: persona.agentId,
      startedByAccountId: owner.id,
      status: opts.status === 'LIVE' ? 'ACTIVE' : 'COMPLETED',
      source: 'PRACTICE',
    },
  });
  let practiceAgentId: string | null = null;
  if (!opts.isLeadTest) {
    const pa = await prisma.practiceAgent.create({
      data: { workspaceId: workspace.id, email: `rep${++upstreamSeq}@acme.test`, addedByAccountId: owner.id, status: 'ACTIVE', leadId: opts.leadId ?? null },
    });
    practiceAgentId = pa.id;
  }
  const scored = opts.scoreStatus !== 'PENDING' && opts.status !== 'LIVE';
  return prisma.practiceSession.create({
    data: {
      workspaceId: workspace.id,
      practiceAgentId,
      leadId: opts.leadId ?? null,
      personaId,
      personaName: persona.name,
      difficulty: persona.difficulty,
      testSessionId: ts.id,
      status: opts.status ?? 'ENDED',
      isLeadTest: opts.isLeadTest ?? false,
      scoreStatus: scored ? 'SCORED' : 'PENDING',
      score: scored ? (opts.score ?? 80) : null,
      passed: scored ? (opts.passed ?? (opts.score ?? 80) >= 70) : null,
      scorecard: persona.criteria as object,
      scorecardVersion: opts.version ?? persona.scorecardVersion,
      passScore: persona.passScore,
      durationSecs: 300,
      answers: scored
        ? (persona.criteria as Array<{ key: string; type: string }>).map((c) => ({ ...c, answer: c.type === 'yes_no' ? 'yes' : 7 }))
        : undefined,
    },
  });
}

describe('S17: voices', () => {
  it("refuses a voice that isn't in the catalogue or on the owner's plan", async () => {
    for (const voiceId of ['voice-nope', 'voice-premium']) {
      const res = await request(app).post(ws('/personas')).set(...LEAD).send({ name: 'M', voiceId, promptFields, criteria });
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('PRACTICE_VOICE_NOT_ENTITLED');
    }
    expect(client.createAgent).not.toHaveBeenCalled();
  });

  it('checks the voice on PATCH and refreshes the local mirror after the upstream write', async () => {
    const p = await createPersona();
    const bad = await request(app).patch(ws(`/personas/${p.id}`)).set(...LEAD).send({ voiceId: 'voice-premium' });
    expect(bad.body.error.code).toBe('PRACTICE_VOICE_NOT_ENTITLED');
    vi.mocked(client.getAgent).mockClear();
    const ok = await request(app).patch(ws(`/personas/${p.id}`)).set(...LEAD).send({ name: 'Manoj K' });
    expect(ok.status).toBe(200);
    expect(client.getAgent).toHaveBeenCalled(); // refreshAgent re-read the agent
  });
});

describe('S16: a persona whose agent moved', () => {
  it('refuses writes with PRACTICE_PERSONA_AGENT_MOVED and touches nothing upstream', async () => {
    const p = await createPersona();
    const other = await makeWorkspace(owner, 'Elsewhere');
    await prisma.agent.update({ where: { id: p.agentId }, data: { workspaceId: other.id } });
    vi.mocked(client.updateAgent).mockClear();
    vi.mocked(client.createExtractionSet).mockClear();
    const res = await request(app).patch(ws(`/personas/${p.id}`)).set(...LEAD).send({ name: 'X', criteria: [{ question: 'New?' }] });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('PRACTICE_PERSONA_AGENT_MOVED');
    expect(client.updateAgent).not.toHaveBeenCalled();
    expect(client.createExtractionSet).not.toHaveBeenCalled();

    // Delete leaves another workspace's agent alone.
    vi.mocked(client.deleteAgent).mockClear();
    await request(app).delete(ws(`/personas/${p.id}`)).set(...LEAD).expect(204);
    expect(client.deleteAgent).not.toHaveBeenCalled();
    expect(await prisma.agent.findUnique({ where: { id: p.agentId } })).not.toBeNull();
  });
});

describe('S18: cap and cleanup', () => {
  it(`stops at ${PERSONA_CAP} personas per workspace`, async () => {
    const lead = await prisma.account.findFirstOrThrow({ where: { email: 'owner@pineyard.test' } });
    for (let i = 0; i < PERSONA_CAP; i++) {
      const agent = await prisma.agent.create({ data: { externalId: `cap-${i}`, workspaceId: workspace.id, name: `P${i}` } });
      await prisma.practicePersona.create({ data: { workspaceId: workspace.id, agentId: agent.id, name: `P${i}`, createdByAccountId: lead.id } });
    }
    const res = await request(app).post(ws('/personas')).set(...LEAD).send({ name: 'M', voiceId: 'voice-1', promptFields, criteria });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('PRACTICE_PERSONA_CAP');
    expect(res.body.details).toEqual({ limit: PERSONA_CAP }); // `details` is a sibling of `error`
    expect(client.createAgent).not.toHaveBeenCalled();
  });

  it('deletes the platform agent and the set when a create fails after the agent exists', async () => {
    vi.mocked(client.attachAgentExtractionSet).mockRejectedValue(new Error('boom'));
    const res = await request(app).post(ws('/personas')).set(...LEAD).send({ name: 'M', voiceId: 'voice-1', promptFields, criteria });
    expect(res.status).toBe(500);
    expect(client.deleteExtractionSet).toHaveBeenCalled();
    expect(client.deleteAgent).toHaveBeenCalled();
    expect(await prisma.agent.count({ where: { workspaceId: workspace.id } })).toBe(0);
    expect(await prisma.practicePersona.count()).toBe(0);
  });

  it('delete removes every scorecard set, the platform agent and the local agent row', async () => {
    const p = await createPersona();
    await request(app).patch(ws(`/personas/${p.id}`)).set(...LEAD).send({ criteria: [{ question: 'Did the agent confirm the next step?' }] }).expect(200);
    const row = await prisma.practicePersona.findUniqueOrThrow({ where: { id: p.id } });
    expect(row.pendingDetachSetIds).toHaveLength(1);
    await seedCall(p.id, { isLeadTest: true }); // a lead's test call does not block a delete
    await request(app).delete(ws(`/personas/${p.id}`)).set(...LEAD).expect(204);
    const deleted = vi.mocked(client.deleteExtractionSet).mock.calls.map((c) => c[0]).sort();
    expect(deleted).toEqual([row.extractionSetExternalId, ...row.pendingDetachSetIds].sort());
    expect(client.deleteAgent).toHaveBeenCalledTimes(1);
    expect(await prisma.agent.findUnique({ where: { id: p.agentId } })).toBeNull();
    expect(await prisma.practiceSession.count()).toBe(0);
  });

  it('refuses to delete a persona with agent calls, and says why', async () => {
    const p = await createPersona();
    await seedCall(p.id);
    const res = await request(app).delete(ws(`/personas/${p.id}`)).set(...LEAD);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('PRACTICE_AGENT_IN_USE');
    expect(res.body.details).toEqual({ reason: 'HAS_CALLS', calls: 1 });
    const view = await request(app).get(ws(`/personas/${p.id}`)).set(...LEAD);
    expect(view.body.data.hasCalls).toBe(true);
  });
});

describe('S25 and scorecard versions', () => {
  it('queues the old set on a scorecard change, writes a version row, and detaches it once no call waits on it', async () => {
    const p = await createPersona();
    const before = await prisma.practicePersona.findUniqueOrThrow({ where: { id: p.id } });
    const live = await seedCall(p.id, { status: 'LIVE' });

    const res = await request(app).patch(ws(`/personas/${p.id}`)).set(...LEAD).send({ passScore: 60, criteria: [{ question: 'Did the agent confirm the next step?' }] });
    expect(res.status).toBe(200);
    expect(res.body.data.scorecardVersion).toBe(2);
    const after = await prisma.practicePersona.findUniqueOrThrow({ where: { id: p.id } });
    expect(after.pendingDetachSetIds).toEqual([before.extractionSetExternalId]);
    expect(client.detachAgentExtractionSet).not.toHaveBeenCalled();
    expect(await prisma.practiceScorecardVersion.findMany({ where: { personaId: p.id }, orderBy: { version: 'asc' } })).toEqual([
      expect.objectContaining({ version: 1, passScore: 70 }),
      expect.objectContaining({ version: 2, passScore: 60 }),
    ]);

    vi.mocked(client.deleteExtractionSet).mockClear();
    expect(await detachRetiredScorecards()).toBe(0); // the live call is still on version 1
    expect(client.deleteExtractionSet).not.toHaveBeenCalled();

    await prisma.practiceSession.update({ where: { id: live.id }, data: { status: 'ENDED', scoreStatus: 'SCORED', score: 50 } });
    expect(await detachRetiredScorecards()).toBe(1);
    expect(client.deleteExtractionSet).toHaveBeenCalledWith(before.extractionSetExternalId);
    expect((await prisma.practicePersona.findUniqueOrThrow({ where: { id: p.id } })).pendingDetachSetIds).toEqual([]);
  });

  it('keeps a criterion key when only its wording changes, and bumps nothing for a model answer', async () => {
    const p = await createPersona();
    const [budget, objection] = p.criteria;
    const reworded = await request(app)
      .patch(ws(`/personas/${p.id}`))
      .set(...LEAD)
      .send({
        criteria: [
          { key: budget!.key, question: 'Did the agent find out the budget?', type: 'yes_no', weight: 2 },
          { key: objection!.key, question: objection!.question, type: 'scale_0_10', weight: 3 },
        ],
      });
    expect(reworded.status).toBe(200);
    expect(reworded.body.data.criteria.map((c: { key: string }) => c.key)).toEqual([budget!.key, objection!.key]);
    expect(reworded.body.data.scorecardVersion).toBe(2); // the question is what the AI judges: a new version

    const sets = vi.mocked(client.createExtractionSet).mock.calls.length;
    const pinned = await request(app)
      .patch(ws(`/personas/${p.id}`))
      .set(...LEAD)
      .send({
        criteria: [
          { key: budget!.key, question: 'Did the agent find out the budget?', type: 'yes_no', weight: 2, modelAnswer: 'So what budget have you set aside?' },
          { key: objection!.key, question: objection!.question, type: 'scale_0_10', weight: 3 },
        ],
      });
    expect(pinned.body.data.scorecardVersion).toBe(2);
    expect(pinned.body.data.criteria[0].modelAnswer).toBe('So what budget have you set aside?');
    expect(vi.mocked(client.createExtractionSet).mock.calls.length).toBe(sets);
  });

  it('gives a retyped criterion a new key, and keeps keys short enough for their evidence key', () => {
    const prev = withKeys([{ question: 'Q one', type: 'yes_no', weight: 1, fatal: false }]);
    const next = withKeys([{ key: prev[0]!.key, question: 'Q one', type: 'scale_0_10', weight: 1, fatal: false }], prev);
    expect(next[0]!.key).not.toBe(prev[0]!.key);
    const long = withKeys([{ question: 'x'.repeat(250), type: 'yes_no', weight: 1, fatal: false }]);
    expect(`${long[0]!.key}__ev`.length).toBeLessThanOrEqual(63);
  });
});

describe('audience and ownership', () => {
  it("hides a TEAM persona from another lead and shows the creator's email", async () => {
    const p = await createPersona({ audience: 'TEAM', brief });
    const mine = await request(app).get(ws(`/personas/${p.id}`)).set(...LEAD);
    expect(mine.body.data).toMatchObject({ audience: 'TEAM', brief, createdBy: { email: 'lead@acme.test' }, canEdit: true });
    expect((await request(app).get(ws(`/personas/${p.id}`)).set(...OTHER_LEAD)).status).toBe(404);
    expect((await request(app).patch(ws(`/personas/${p.id}`)).set(...OTHER_LEAD).send({ name: 'X' })).status).toBe(404);
    expect((await request(app).get(ws('/personas?fields=basic')).set(...OTHER_LEAD)).body.data).toEqual([]);
    expect((await request(app).get(ws(`/personas/${p.id}`)).set(...SUPER)).status).toBe(200);
  });

  it('makes a super admin name the team for a TEAM persona', async () => {
    const res = await request(app).post(ws('/personas')).set(...SUPER).send({ name: 'M', voiceId: 'voice-1', promptFields, criteria, audience: 'TEAM' });
    expect(res.status).toBe(400);
  });

  it("does not let another workspace's lead reach a persona", async () => {
    const p = await createPersona();
    const otherOwner = await prisma.account.create({ data: { clerkUserId: 'user_o2', email: 'o2@pineyard.test', name: 'o2' } });
    const other = await makeWorkspace(otherOwner, 'Other');
    await request(app).patch(`/api/admin/workspaces/${other.id}/practice`).set(...STAFF).send({ enabled: true }).expect(200);
    await makeLead('lead3@other.test', other.id);
    expect((await request(app).get(ws(`/personas/${p.id}`, other.id)).set(...OUTSIDER_LEAD)).status).toBe(404);
    expect((await request(app).get(ws(`/personas/${p.id}`)).set(...OUTSIDER_LEAD)).status).toBeGreaterThanOrEqual(403);
  });
});

describe('library and templates', () => {
  it('serves scorecard templates and library entries with a brief and inUse', async () => {
    const templates = await request(app).get(ws('/scorecard-templates')).set(...LEAD);
    expect(templates.body.data.map((t: { key: string }) => t.key)).toEqual(['cold_call', 'discovery', 'objection', 'closing']);
    for (const t of templates.body.data) {
      for (const c of t.criteria) expect(`${c.key}__ev`.length).toBeLessThanOrEqual(63);
    }
    const copy = await request(app)
      .post(ws('/personas/from-library'))
      .set(...LEAD)
      .send({ key: 'busy-ops-manager', voiceId: 'voice-1', name: 'Manoj edited', passScore: 65 });
    expect(copy.status).toBe(201);
    expect(copy.body.data).toMatchObject({ name: 'Manoj edited', passScore: 65, premadeKey: 'busy-ops-manager', scorecardVersion: 1 });
    const library = await request(app).get(ws('/persona-library')).set(...LEAD);
    const entry = library.body.data.find((e: { key: string }) => e.key === 'busy-ops-manager');
    expect(entry.inUse).toBe(true);
    expect(entry.brief).toMatchObject({ opener: expect.stringMatching(/REP|CUSTOMER/) });
  });
});

describe('persona performance (B10)', () => {
  it('counts agent calls only, buckets scores, and flags a persona that is too hard', async () => {
    const p = await createPersona();
    const { id: leadId } = await prisma.salesLead.findFirstOrThrow({ where: { email: 'lead@acme.test' } });
    for (let i = 0; i < 10; i++) await seedCall(p.id, { score: 15 + i, passed: false, leadId });
    await seedCall(p.id, { score: 95, passed: true, leadId });
    await seedCall(p.id, { score: 100, passed: true, isLeadTest: true, leadId });
    const res = await request(app).get(ws(`/personas/${p.id}/performance`)).set(...LEAD);
    expect(res.status).toBe(200);
    expect(res.body.data.totals).toMatchObject({ calls: 11, scoredCalls: 11, passRate: 9.1 });
    expect(res.body.data.distribution).toHaveLength(10);
    expect(res.body.data.distribution[1]).toEqual({ from: 10, to: 19, count: 5 });
    expect(res.body.data.distribution[9]).toEqual({ from: 90, to: 100, count: 1 });
    expect(res.body.data.flag).toBe('TOO_HARD');
    expect(res.body.data.versions).toEqual([expect.objectContaining({ version: 1, calls: 11 })]);
    expect(res.body.data.criteria[0]).toMatchObject({ applied: 11, passed: 11, passShare: 100 });

    const list = await request(app).get(ws('/personas')).set(...LEAD);
    expect(list.body.data[0]).toMatchObject({ calls: 11, passRate: 9.1, hasCalls: true });
  });

  it("scopes a lead's figures to calls made on their team", async () => {
    const p = await createPersona();
    const lead2 = await prisma.salesLead.findFirstOrThrow({ where: { email: 'lead2@acme.test' } });
    await seedCall(p.id, { leadId: lead2.id });
    const res = await request(app).get(ws(`/personas/${p.id}/performance`)).set(...LEAD);
    expect(res.body.data.totals.calls).toBe(0);
    const sup = await request(app).get(ws(`/personas/${p.id}/performance`)).set(...SUPER);
    expect(sup.body.data.totals.calls).toBe(1);
  });
});

describe('lead test calls (Top-10 #9)', () => {
  it('starts on an unpublished persona, is billed like a call, and stays out of every figure', async () => {
    const p = await createPersona();
    await prisma.agent.update({ where: { id: p.agentId }, data: { voiceTierSlug: 'va-pro' } });
    const res = await request(app).post(ws(`/personas/${p.id}/test-call`)).set(...LEAD);
    expect(res.status).toBe(201);
    expect(Object.keys(res.body.data).sort()).toEqual(['connect_timeout_secs', 'end_key', 'id', 'max_duration_secs', 'room_url', 'token']);
    const session = await prisma.practiceSession.findUniqueOrThrow({ where: { id: res.body.data.id } });
    expect(session).toMatchObject({ isLeadTest: true, practiceAgentId: null });
    expect(session.leadId).not.toBeNull();

    const calls = await request(app).get(ws(`/personas/${p.id}/test-calls`)).set(...LEAD);
    expect(calls.body.data).toEqual([expect.objectContaining({ id: session.id, isLeadTest: true, agent: null })]);
    expect((await request(app).get(ws(`/personas/${p.id}/test-calls`)).set(...OTHER_LEAD)).body.data).toEqual([]); // another lead's tests stay theirs

    // Another lead cannot end it; its starter can.
    expect((await request(app).post(ws(`/test-calls/${session.id}/end`)).set(...OTHER_LEAD).send({})).status).toBe(404);
    await request(app).post(ws(`/test-calls/${session.id}/end`)).set(...LEAD).send({ reason: 'REP' }).expect(204);

    const perf = await request(app).get(ws(`/personas/${p.id}/performance`)).set(...LEAD);
    expect(perf.body.data.totals.calls).toBe(0);
    const view = await request(app).get(ws(`/personas/${p.id}`)).set(...LEAD);
    expect(view.body.data).toMatchObject({ calls: 0, hasCalls: false });
  });
});

describe('lead settings', () => {
  it('lets a lead set the call length within the staff maximum and syncs persona caps', async () => {
    const p = await createPersona();
    const settings = await prisma.practiceSettings.findUniqueOrThrow({ where: { workspaceId: workspace.id } });
    const tooLong = await request(app).patch(ws('/settings')).set(...LEAD).send({ callCapSecs: settings.maxCallCapSecs + 60 });
    expect(tooLong.status).toBe(400);
    expect((await request(app).patch(ws('/settings')).set(...LEAD).send({ callCapSecs: 150 })).status).toBe(400);
    expect((await request(app).patch(ws('/settings')).set(...LEAD).send({ liveCallCap: 3 })).status).toBe(400);

    const agent = await prisma.agent.findUniqueOrThrow({ where: { id: p.agentId } });
    vi.mocked(client.updateAgent).mockClear();
    const ok = await request(app).patch(ws('/settings')).set(...LEAD).send({ callCapSecs: 300, defaultPassScore: 60, weeklyGoalCalls: 5 });
    expect(ok.status).toBe(200);
    expect(ok.body.data).toMatchObject({ callCapSecs: 300, defaultPassScore: 60, weeklyGoalCalls: 5 });
    expect(client.updateAgent).toHaveBeenCalledWith(agent.externalId, { max_call_duration_secs: 330 });
    const audit = await prisma.practiceAuditLog.findFirst({ where: { workspaceId: workspace.id, action: 'SETTINGS_UPDATED' } });
    expect(audit?.details).toMatchObject({ before: { callCapSecs: 600 }, after: { callCapSecs: 300 } });

    // A persona's own cap may not exceed the workspace's.
    const capped = await request(app).patch(ws(`/personas/${p.id}`)).set(...LEAD).send({ callCapSecs: 600 });
    expect(capped.status).toBe(400);
    const view = await request(app).patch(ws(`/personas/${p.id}`)).set(...LEAD).send({ callCapSecs: 240 });
    expect(view.body.data).toMatchObject({ callCapSecs: 240, effectiveCallCapSecs: 240 });

    const created = await createPersona({ name: 'Default pass' });
    expect((await prisma.practicePersona.findUniqueOrThrow({ where: { id: created.id } })).passScore).toBe(60);
  });
});

describe('publish', () => {
  it('upgrades a v1 persona to v2 extraction on publish', async () => {
    const p = await createPersona();
    await prisma.practicePersona.update({ where: { id: p.id }, data: { extractionRulesVersion: 1 } });
    const sets = vi.mocked(client.createExtractionSet).mock.calls.length;
    vi.mocked(client.listAgentExtractionSets).mockImplementation(async () => ({
      extraction_sets: [{ id: (await prisma.practicePersona.findUniqueOrThrow({ where: { id: p.id } })).extractionSetExternalId }],
    }) as never);
    await request(app).post(ws(`/personas/${p.id}/publish`)).set(...LEAD).expect(200);
    const row = await prisma.practicePersona.findUniqueOrThrow({ where: { id: p.id } });
    expect(row).toMatchObject({ published: true, extractionRulesVersion: 2, scorecardVersion: 2 });
    expect(row.pendingDetachSetIds).toHaveLength(1);
    expect(vi.mocked(client.createExtractionSet).mock.calls.length).toBe(sets + 1);
  });

  it('records publish in the audit log', async () => {
    const p = await createPersona();
    await publish(p.id);
    expect(await prisma.practiceAuditLog.count({ where: { action: 'PERSONA_PUBLISHED', targetId: p.id } })).toBe(1);
  });
});
