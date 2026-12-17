import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { Account, PracticePersona, SalesLead, Workspace } from '@prisma/client';

vi.mock('../src/adapter/vocobase.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/adapter/vocobase.js')>()),
  startWebSession: vi.fn(),
  getSession: vi.fn(),
  updateAgent: vi.fn(),
}));

const { createApp } = await import('../src/app.js');
const { prisma } = await import('../src/lib/prisma.js');
const { truncateAll } = await import('./setup.js');
const { as, addMember } = await import('./helpers.js');
const fx = await import('./practice-fixtures.js');

/**
 * The lead gate (v2 spec §1): authorization BEFORE a limiter keyed on account
 * and workspace (S12/S23), super-admin writes audited (S14), OFF answers 404,
 * the context payload, `/api/me` products (SETUP included), and the generic
 * agent API kept off persona agents (S7).
 */

const app = createApp();
const OWNER = as('user_owner', 'owner@pineyard.test');
const LEAD = as('user_lead', 'lead@acme.test');
const LEAD2 = as('user_lead2', 'lead2@acme.test');
const STRANGER = as('user_stranger', 'stranger@nowhere.test');
const ADMIN = as('user_super', 'super@pineyard.test');

let owner: Account;
let workspace: Workspace;
let lead: SalesLead;
let persona: PracticePersona;

const ws = (path: string, id = workspace.id) => `/api/workspaces/${id}/practice${path}`;

beforeEach(async () => {
  await truncateAll();
  await fx.seedTier();
  owner = await fx.seedOwner();
  workspace = await fx.seedPracticeWorkspace(owner, 'Acme Sales', { seatLimit: 25 });
  lead = await fx.seedLead(workspace.id, 'lead@acme.test', { name: 'Priya' });
  await fx.seedLead(workspace.id, 'lead2@acme.test');
  persona = await fx.seedPersona(workspace.id, owner.id);
  await prisma.account.create({ data: { clerkUserId: 'user_super', email: 'super@pineyard.test', isSuperAdmin: true } });
});

afterEach(truncateAll);

describe('the gate', () => {
  it('keeps out workspace owners, strangers and unknown workspaces alike', async () => {
    expect((await request(app).get(ws('/context')).set(...OWNER)).status).toBe(403);
    expect((await request(app).get(ws('/context')).set(...STRANGER)).status).toBe(403);
    expect((await request(app).get(ws('/context', 'no-such-workspace')).set(...LEAD)).status).toBe(403);
    expect((await request(app).get(ws('/context'))).status).toBe(401);
  });

  it('answers PRACTICE_NOT_ENABLED to a lead while staff have it OFF, and opens in SETUP', async () => {
    await prisma.practiceSettings.update({ where: { workspaceId: workspace.id }, data: { status: 'OFF', enabled: false } });
    const off = await request(app).get(ws('/context')).set(...LEAD);
    expect(off.status).toBe(404);
    expect(off.body.error.code).toBe('PRACTICE_NOT_ENABLED');
    await prisma.practiceSettings.update({ where: { workspaceId: workspace.id }, data: { status: 'SETUP', enabled: true } });
    const setup = await request(app).get(ws('/context')).set(...LEAD);
    expect(setup.status).toBe(200);
    expect(setup.body.data.status).toBe('SETUP');
  });

  it('reads a v1 row (enabled, status left OFF) as LIVE', async () => {
    await prisma.practiceSettings.update({ where: { workspaceId: workspace.id }, data: { status: 'OFF', enabled: true } });
    expect((await request(app).get(ws('/context')).set(...LEAD)).body.data.status).toBe('LIVE');
  });

  it('cannot be spent by someone it refuses, nor by another lead (S12/S23)', async () => {
    for (let i = 0; i < 250; i += 1) {
      const res = await request(app).get(ws('/context')).set(...STRANGER);
      expect(res.status).toBe(403);
    }
    expect((await request(app).get(ws('/context')).set(...LEAD)).status).toBe(200);

    let last = 200;
    for (let i = 0; i < 245 && last !== 429; i += 1) last = (await request(app).get(ws('/agents?fields=basic')).set(...LEAD)).status;
    expect(last).toBe(429);
    // One lead's busy page does not lock the other lead out.
    expect((await request(app).get(ws('/agents?fields=basic')).set(...LEAD2)).status).toBe(200);
    // ~500 requests: over vitest's 5 s default on a loaded machine.
  }, 30_000);

  it('links the lead to the account once, and stamps when they were last seen', async () => {
    await request(app).get(ws('/context')).set(...LEAD).expect(200);
    const row = await prisma.salesLead.findUniqueOrThrow({ where: { id: lead.id } });
    expect(row).toMatchObject({ accountId: expect.any(String), linkedAt: expect.any(Date) });
    await vi.waitFor(async () => expect((await prisma.salesLead.findUniqueOrThrow({ where: { id: lead.id } })).lastSeenAt).not.toBeNull());
  });

  it("records a super admin's writes, and not their reads (S14)", async () => {
    const agent = await fx.seedAgent(workspace.id, 'asha@acme.test', lead.id);
    await request(app).get(ws('/agents')).set(...ADMIN).expect(200);
    await request(app).patch(ws(`/agents/${agent.id}`)).set(...ADMIN).send({ name: 'Asha' }).expect(200);
    await vi.waitFor(async () => expect(await prisma.superAdminAction.count()).toBe(1));
    const row = await prisma.superAdminAction.findFirstOrThrow();
    expect(row).toMatchObject({ method: 'PATCH', path: `/api/workspaces/${workspace.id}/practice/agents/${agent.id}`, status: 200, workspaceId: workspace.id });
    // A lead's write is the practice audit's business, not the super-admin trail's.
    await request(app).patch(ws(`/agents/${agent.id}`)).set(...LEAD).send({ name: 'Asha R' }).expect(200);
    await new Promise((r) => setTimeout(r, 50));
    expect(await prisma.superAdminAction.count()).toBe(1);
  });
});

describe('the context (§5.1)', () => {
  it('carries status, settings, seats, credits, setup and the lead\'s own figures', async () => {
    const mine = await fx.seedAgent(workspace.id, 'asha@acme.test', lead.id, { joinedAt: new Date(), status: 'ACTIVE' });
    const otherLead = await prisma.salesLead.findFirstOrThrow({ where: { email: 'lead2@acme.test' } });
    await fx.seedAgent(workspace.id, 'ravi@acme.test', otherLead.id);
    await fx.seedCall(persona, mine, owner.id, { needsReview: true });
    const res = await request(app).get(ws('/context')).set(...LEAD);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      workspace: { id: workspace.id, name: 'Acme Sales', slug: workspace.slug },
      as: 'LEAD',
      leadId: lead.id,
      status: 'LIVE',
      settings: { liveCallCap: 20, dailyLimit: 50, callCapSecs: 600, maxCallCapSecs: 1800, defaultPassScore: 70, seatLimit: 25, weeklyGoalCalls: null, retentionDays: null },
      seats: { used: 2, limit: 25 },
      credits: { balance: expect.any(String), low: false, refusedStarts24h: 0 },
      platform: { practicePaused: false },
      me: { email: 'lead@acme.test', name: 'Priya', digestOptOut: false },
      setup: { personas: 1, publishedByDifficulty: { EASY: 0, MEDIUM: 1, HARD: 0 }, agents: 1, agentsSignedIn: 1, firstCallAt: expect.any(String) },
      reviewQueue: 1,
      leads: [],
    });
    const admin = await request(app).get(ws('/context')).set(...ADMIN);
    expect(admin.body.data).toMatchObject({ as: 'SUPER_ADMIN', leadId: null, setup: { agents: 2 } });
    expect(admin.body.data.leads).toHaveLength(2);
  });

  it('lists SETUP workspaces in /api/me with their status, and never OFF ones', async () => {
    const other = await fx.seedPracticeWorkspace(owner, 'Beta Sales', { status: 'SETUP' });
    const off = await fx.seedPracticeWorkspace(owner, 'Gamma Sales', { status: 'OFF' });
    await fx.seedLead(other.id, 'lead@acme.test');
    await fx.seedLead(off.id, 'lead@acme.test');
    const me = await request(app).get('/api/me').set(...LEAD);
    expect(me.body.data.products.salesPractice).toEqual([
      { workspaceId: workspace.id, name: 'Acme Sales', slug: workspace.slug, as: 'LEAD', status: 'LIVE' },
      { workspaceId: other.id, name: 'Beta Sales', slug: other.slug, as: 'LEAD', status: 'SETUP' },
    ]);
  });
});

describe('persona agents and the generic agent API (S7)', () => {
  it('refuses writes to a persona agent to members, hides it from the list, and tells outsiders nothing', async () => {
    const path = `/api/workspaces/${workspace.id}/agents/${persona.agentId}`;
    const write = await request(app).patch(path).set(...OWNER).send({ name: 'Hijacked' });
    expect(write.status).toBe(409);
    expect(write.body.error.code).toBe('AGENT_IS_PRACTICE_PERSONA');
    expect((await request(app).patch(path).set(...STRANGER).send({ name: 'x' })).status).toBe(403);
    expect((await request(app).post(`${path}/test-session`).set(...OWNER).send({})).body.error.code).toBe('AGENT_IS_PRACTICE_PERSONA');

    const list = await request(app).get(`/api/workspaces/${workspace.id}/agents`).set(...OWNER);
    expect(list.status).toBe(200);
    expect(list.body.data.map((a: { id: string }) => a.id)).not.toContain(persona.agentId);
  });

  it('lets an ordinary agent through', async () => {
    const plain = await prisma.agent.create({ data: { externalId: 'ext_plain', workspaceId: workspace.id, name: 'Support', status: 'active' } });
    await addMember(workspace, await prisma.account.create({ data: { clerkUserId: 'user_member', email: 'member@acme.test' } }), 'MEMBER');
    const res = await request(app).patch(`/api/workspaces/${workspace.id}/agents/${plain.id}`).set(...as('user_member', 'member@acme.test')).send({});
    expect(res.body.error?.code).not.toBe('AGENT_IS_PRACTICE_PERSONA');
  });
});

// ---------------------------------------------------------------------------
// The route sweep (S33) and the read-only viewer role.

/**
 * Every lead-dashboard route (`/api/workspaces/:workspaceId/practice/*`),
 * enumerated from the app's own router stack rather than listed by hand, so a
 * route added later is swept without anybody remembering to add it here.
 */
function practiceRoutes(): Array<{ method: string; path: string }> {
  const found: Array<{ method: string; path: string }> = [];
  for (const layer of (app as never as { _router: { stack: never[] } })._router.stack) {
    const mounted = layer as {
      name: string;
      handle?: { stack?: Array<{ route?: { path: string; methods: Record<string, boolean> } }> };
      regexp?: RegExp;
    };
    if (mounted.name !== 'router' || !mounted.handle?.stack) continue;
    // Every practice router is mounted at /api/workspaces (app.ts).
    const prefix = '/api/workspaces';
    if (!mounted.regexp?.test(`${prefix}/w`) || mounted.regexp.test('/api/w')) continue;
    for (const inner of mounted.handle.stack) {
      const route = inner.route;
      if (!route?.path.startsWith('/:workspaceId/practice')) continue;
      for (const [method, on] of Object.entries(route.methods)) if (on) found.push({ method, path: `${prefix}${route.path}` });
    }
  }
  return found;
}

function urlFor(path: string, workspaceId: string): string {
  return path
    .replace(':workspaceId', workspaceId)
    .replace(/(?<!\\):[A-Za-z]+\(([^|)]+)[^)]*\)/g, '$1')
    .replace(/(?<!\\):[A-Za-z]+/g, 'x');
}

type Send = Record<string, (url: string) => { set(field: string, value: string): PromiseLike<{ status: number; body: { error?: { code?: string } } }> }>;

/** The recording itself authenticates with a signed query token only (§5.9): a session gets its 401. */
const TOKEN_ONLY = new Set(['GET /api/workspaces/:workspaceId/practice/calls/:callId/recording']);
/** GETs a viewer is still refused: practiceHeavy (the CSV export). */
const VIEWER_REFUSED_GETS = new Set(['GET /api/workspaces/:workspaceId/practice/export']);

describe('every lead-dashboard route (S33)', () => {
  it('finds the routes to sweep', () => {
    // A guard on the guard: an empty walk would pass everything below vacuously.
    expect(practiceRoutes().length).toBeGreaterThan(50);
  });

  it('refuses a signed-in stranger on every route before anything else runs', async () => {
    for (const { method, path } of practiceRoutes()) {
      const where = `${method.toUpperCase()} ${path}`;
      const res = await (request(app) as never as Send)[method](urlFor(path, workspace.id)).set(...STRANGER);
      if (TOKEN_ONLY.has(where)) {
        expect(res.status, where).toBe(401);
        continue;
      }
      expect(res.status, `${where} answered ${res.status}`).toBe(403);
      expect(res.body.error?.code, where).toBe('FORBIDDEN');
    }
  });

  it("refuses another workspace's lead on every route", async () => {
    const otherOwner = await fx.seedOwner('owner2');
    const other = await fx.seedPracticeWorkspace(otherOwner, 'Other Co');
    for (const { method, path } of practiceRoutes()) {
      const where = `${method.toUpperCase()} ${path}`;
      if (TOKEN_ONLY.has(where)) continue;
      const res = await (request(app) as never as Send)[method](urlFor(path, other.id)).set(...LEAD);
      expect(res.status, `${where} answered ${res.status}`).toBe(403);
    }
  });
});

describe('the read-only viewer (PRD "Workspace member")', () => {
  const VIEWER = as('user_viewer', 'viewer@acme.test');

  beforeEach(async () => {
    await fx.seedLead(workspace.id, 'viewer@acme.test', { role: 'VIEWER', name: 'Vik' });
  });

  it('is refused every write and heavy route, and reaches every read route', async () => {
    for (const { method, path } of practiceRoutes()) {
      const where = `${method.toUpperCase()} ${path}`;
      if (TOKEN_ONLY.has(where)) continue;
      const res = await (request(app) as never as Send)[method](urlFor(path, workspace.id)).set(...VIEWER);
      if (method !== 'get' || VIEWER_REFUSED_GETS.has(where)) {
        expect(res.status, `${where} answered ${res.status}`).toBe(403);
        expect(res.body.error?.code, where).toBe('FORBIDDEN');
      } else {
        expect(res.status, `${where} refused a viewer`).not.toBe(403);
      }
    }
    // Nothing a viewer sent was written or audited.
    expect(await prisma.practiceAuditLog.count()).toBe(0);
  });

  it('reads the whole workspace, says VIEWER, and lists only real leads as teams', async () => {
    const lead2 = await prisma.salesLead.findFirstOrThrow({ where: { email: 'lead2@acme.test' } });
    await fx.seedAgent(workspace.id, 'asha@acme.test', lead.id);
    await fx.seedAgent(workspace.id, 'ravi@acme.test', lead2.id);
    const team = await fx.seedPersona(workspace.id, owner.id, { name: 'Team only', audience: 'TEAM', teamLeadId: lead2.id });

    const ctx = await request(app).get(ws('/context')).set(...VIEWER);
    expect(ctx.status).toBe(200);
    expect(ctx.body.data).toMatchObject({ as: 'VIEWER', leadId: null, me: { email: 'viewer@acme.test', name: 'Vik' }, setup: { agents: 2 } });
    expect(ctx.body.data.leads.map((l: { email: string }) => l.email).sort()).toEqual(['lead2@acme.test', 'lead@acme.test']);

    const agents = await request(app).get(ws('/agents')).set(...VIEWER);
    expect(agents.body.data.map((a: { email: string }) => a.email).sort()).toEqual(['asha@acme.test', 'ravi@acme.test']);
    const personas = await request(app).get(ws('/personas?fields=basic')).set(...VIEWER);
    expect(personas.body.data.map((p: { id: string }) => p.id)).toContain(team.id);

    const me = await request(app).get('/api/me').set(...VIEWER);
    expect(me.body.data.products.salesPractice).toEqual([
      { workspaceId: workspace.id, name: 'Acme Sales', slug: workspace.slug, as: 'VIEWER', status: 'LIVE' },
    ]);
  });

  it('cannot be given a team', async () => {
    const viewer = await prisma.salesLead.findFirstOrThrow({ where: { email: 'viewer@acme.test' } });
    const add = await request(app).post(ws('/agents')).set(...ADMIN).send({ entries: [{ email: 'new@acme.test' }], leadId: viewer.id });
    expect(add.status).toBe(404);
    expect(await prisma.practiceAgent.count({ where: { leadId: viewer.id } })).toBe(0);
  });
});
