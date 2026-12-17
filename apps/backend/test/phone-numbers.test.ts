import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { Account, Workspace } from '@prisma/client';
import { prisma } from '../src/lib/prisma.js';
import { truncateAll } from './setup.js';
import { addMember, as, makeAccount, makeAgent, makeWorkspace } from './helpers.js';

// No test may reach the real partner API.
vi.mock('../src/adapter/vocobase.js', () => ({
  listPurchasedDids: vi.fn(),
  listAgents: vi.fn(),
  listVoices: vi.fn(),
  getAgent: vi.fn(),
  getAgentDocuments: vi.fn(),
  getAgentFunctions: vi.fn(),
  getAgentTools: vi.fn(),
  listPlatformPhoneNumbers: vi.fn(),
}));

const { listPlatformPhoneNumbers } = await import('../src/adapter/vocobase.js');
const { createApp } = await import('../src/app.js');
const app = createApp();

const DEFAULT_PRICE = 5_000_000n;

let owner: Account;
let member: Account;
let outsider: Account;
let workspace: Workspace;

const asOwner = () => as(owner.clerkUserId, owner.email);
const asMember = () => as(member.clerkUserId, member.email);
const asOutsider = () => as(outsider.clerkUserId, outsider.email);

async function fund(account: Account, credits: bigint): Promise<void> {
  await prisma.account.update({ where: { id: account.id }, data: { credits } });
}

const balanceOf = async (account: Account) =>
  (await prisma.account.findUniqueOrThrow({ where: { id: account.id } })).credits;

async function makeDid(did: string, overrides: Record<string, unknown> = {}) {
  return prisma.phoneNumber.create({ data: { did, provider: 'voicelink', ...overrides } });
}

beforeEach(async () => {
  await truncateAll();
  owner = await makeAccount('owner');
  member = await makeAccount('member');
  outsider = await makeAccount('outsider');
  workspace = await makeWorkspace(owner, 'Acme');
  await addMember(workspace, member, 'MEMBER');
});

describe('GET /api/workspaces/:id/phone-numbers', () => {
  it("lists only this workspace's numbers", async () => {
    const other = await makeWorkspace(await makeAccount('rival'), 'Rival');
    await makeDid('+919429390403', { status: 'ASSIGNED', workspaceId: workspace.id });
    await makeDid('+919429390404', { status: 'ASSIGNED', workspaceId: other.id });
    await makeDid('+919429390405');

    const res = await request(app)
      .get(`/api/workspaces/${workspace.id}/phone-numbers`)
      .set(...asMember());

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0]).toMatchObject({
      did: '+919429390403',
      status: 'ASSIGNED',
      monthly_price_credits: '500',
      used_by: [],
    });
  });

  it('says which campaigns use each number', async () => {
    const agent = await makeAgent(workspace, 'Priya');
    const used = await makeDid('+919429390406', { status: 'ASSIGNED', workspaceId: workspace.id });
    await makeDid('+919429390407', { status: 'ASSIGNED', workspaceId: workspace.id });
    const campaign = await prisma.campaign.create({
      data: {
        workspaceId: workspace.id,
        name: 'Diwali leads',
        status: 'RUNNING',
        agentId: agent.id,
        phoneNumberId: used.id,
        dialNumbers: { create: { phoneNumberId: used.id, position: 0 } },
      },
    });

    const res = await request(app)
      .get(`/api/workspaces/${workspace.id}/phone-numbers`)
      .set(...asMember());

    expect(res.status).toBe(200);
    expect(res.body.data.map((row: { did: string }) => row.did)).toEqual([
      '+919429390406',
      '+919429390407',
    ]);
    expect(res.body.data[0].used_by).toEqual([
      {
        campaign_id: campaign.id,
        campaign_name: 'Diwali leads',
        campaign_status: 'RUNNING',
        role: 'outbound',
        agent_id: agent.id,
        agent_name: 'Priya',
      },
    ]);
    expect(res.body.data[1].used_by).toEqual([]);
  });

  it('answers 403 to a caller who is not a member', async () => {
    const res = await request(app)
      .get(`/api/workspaces/${workspace.id}/phone-numbers`)
      .set(...asOutsider());

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });
});

/**
 * The hint behind the campaign number picker: which agent the platform has
 * each number answering inbound for. Opt-in, best-effort, and never an
 * upstream agent id or another tenant's agent name.
 */
describe('GET /api/workspaces/:id/phone-numbers?include=inbound_agent', () => {
  beforeEach(() => {
    vi.mocked(listPlatformPhoneNumbers).mockReset();
  });

  const list = (query = '?include=inbound_agent') =>
    request(app).get(`/api/workspaces/${workspace.id}/phone-numbers${query}`).set(...asMember());

  it('does not read the platform unless asked', async () => {
    await makeDid('+919429390410', { status: 'ASSIGNED', workspaceId: workspace.id });

    const res = await list('');

    expect(res.status).toBe(200);
    expect(res.body.data[0]).not.toHaveProperty('inbound_agent');
    expect(vi.mocked(listPlatformPhoneNumbers)).not.toHaveBeenCalled();
  });

  it("names every holder, ids only this workspace's agents, and nulls a free number", async () => {
    const own = await makeAgent(workspace, 'Front Desk');
    const foreign = await makeAgent(await makeWorkspace(await makeAccount('rival'), 'Rival'), 'Rival Desk');
    await makeDid('+919429390411', { status: 'ASSIGNED', workspaceId: workspace.id });
    await makeDid('+919429390412', { status: 'ASSIGNED', workspaceId: workspace.id });
    await makeDid('+919429390413', { status: 'ASSIGNED', workspaceId: workspace.id });
    await makeDid('+919429390414', { status: 'ASSIGNED', workspaceId: workspace.id });
    vi.mocked(listPlatformPhoneNumbers).mockResolvedValue([
      { id: 'p1', phone_number: '+919429390411', inbound_enabled: true, agent: { id: own.externalId, name: 'Front Desk' } },
      { id: 'p2', phone_number: '+919429390412', inbound_enabled: true, agent: { id: foreign.externalId, name: 'Rival Desk' } },
      { id: 'p3', phone_number: '+919429390413', inbound_enabled: false, agent: { id: own.externalId, name: 'Front Desk' } },
    ]);

    const res = await list();

    expect(res.status).toBe(200);
    const byDid = Object.fromEntries(res.body.data.map((row: { did: string }) => [row.did, row]));
    expect(byDid['+919429390411'].inbound_agent).toEqual({ agent_id: own.id, name: 'Front Desk' });
    expect(byDid['+919429390412'].inbound_agent).toEqual({ agent_id: null, name: 'Rival Desk' });
    // A caller-id binding answers nothing inbound.
    expect(byDid['+919429390413'].inbound_agent).toBeNull();
    // Not on the platform at all.
    expect(byDid['+919429390414'].inbound_agent).toBeNull();
    expect(JSON.stringify(res.body)).not.toContain(foreign.externalId);
    expect(JSON.stringify(res.body)).not.toContain(own.externalId);
  });

  it('still lists the numbers, without the field, when the platform cannot be read', async () => {
    await makeDid('+919429390415', { status: 'ASSIGNED', workspaceId: workspace.id });
    vi.mocked(listPlatformPhoneNumbers).mockRejectedValue(new Error('platform down'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const res = await list();

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0]).not.toHaveProperty('inbound_agent');
    warn.mockRestore();
  });
});

describe('GET /api/workspaces/:id/phone-numbers/available', () => {
  it('lists the unowned pool to any member, including released-for-nonpayment', async () => {
    await makeDid('+919429390403');
    await makeDid('+919429390404', { status: 'RELEASED_NONPAYMENT' });
    await makeDid('+919429390405', { status: 'ASSIGNED', workspaceId: workspace.id });

    const res = await request(app)
      .get(`/api/workspaces/${workspace.id}/phone-numbers/available`)
      .set(...asMember());

    expect(res.status).toBe(200);
    expect(res.body.data.map((n: { did: string }) => n.did)).toEqual([
      '+919429390403',
      '+919429390404',
    ]);
    expect(res.body.data[1].released_for_nonpayment).toBe(true);
    expect(res.body.data[0].released_for_nonpayment).toBe(false);
  });

  it('leaves out numbers VoiceLink reports released', async () => {
    await makeDid('+919429390403');
    await makeDid('+919429390404', { status: 'RELEASED_UPSTREAM' });

    const res = await request(app)
      .get(`/api/workspaces/${workspace.id}/phone-numbers/available`)
      .set(...asMember());

    expect(res.body.data.map((n: { did: string }) => n.did)).toEqual(['+919429390403']);
  });

  it("never exposes another workspace's id through the pool", async () => {
    await makeDid('+919429390403');

    const res = await request(app)
      .get(`/api/workspaces/${workspace.id}/phone-numbers/available`)
      .set(...asMember());

    expect(Object.keys(res.body.data[0])).toEqual([
      'id',
      'did',
      'country_code',
      'number_type',
      'monthly_price_credits',
      'released_for_nonpayment',
    ]);
  });

  it('shows a per-DID price when staff set one', async () => {
    await makeDid('+919429390403', { monthlyPriceCredits: 123_400n });

    const res = await request(app)
      .get(`/api/workspaces/${workspace.id}/phone-numbers/available`)
      .set(...asMember());

    expect(res.body.data[0].monthly_price_credits).toBe('12.34');
  });
});

describe('POST .../phone-numbers/:didId/rent', () => {
  it('rents a number as ADMIN and returns the updated row', async () => {
    await fund(owner, 10_000_000n);
    const did = await makeDid('+919429390403');

    const res = await request(app)
      .post(`/api/workspaces/${workspace.id}/phone-numbers/${did.id}/rent`)
      .set(...asOwner());

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ did: '+919429390403', status: 'ASSIGNED' });
    expect(res.body.data.next_renewal_at).not.toBeNull();
    expect(
      (await prisma.account.findUniqueOrThrow({ where: { id: owner.id } })).credits,
    ).toBe(5_000_000n);
  });

  it('refuses a rental from a MEMBER and changes nothing', async () => {
    await fund(owner, 10_000_000n);
    const did = await makeDid('+919429390403');

    const res = await request(app)
      .post(`/api/workspaces/${workspace.id}/phone-numbers/${did.id}/rent`)
      .set(...asMember());

    expect(res.status).toBe(403);
    expect((await prisma.phoneNumber.findUniqueOrThrow({ where: { id: did.id } })).workspaceId)
      .toBeNull();
    expect(await prisma.creditTransaction.count()).toBe(0);
  });

  it('returns 409 PHONE_NUMBER_TAKEN when the number is already rented', async () => {
    const other = await makeWorkspace(await makeAccount('rival'), 'Rival');
    await fund(owner, 10_000_000n);
    const did = await makeDid('+919429390403', { status: 'ASSIGNED', workspaceId: other.id });

    const res = await request(app)
      .post(`/api/workspaces/${workspace.id}/phone-numbers/${did.id}/rent`)
      .set(...asOwner());

    expect(res.status).toBe(409);
    expect(res.body).toEqual({
      success: false,
      error: { code: 'PHONE_NUMBER_TAKEN', message: expect.any(String) },
    });
  });

  it('returns 402 INSUFFICIENT_CREDITS when the owner is short', async () => {
    await fund(owner, DEFAULT_PRICE - 1n);
    const did = await makeDid('+919429390403');

    const res = await request(app)
      .post(`/api/workspaces/${workspace.id}/phone-numbers/${did.id}/rent`)
      .set(...asOwner());

    expect(res.status).toBe(402);
    expect(res.body.error.code).toBe('INSUFFICIENT_CREDITS');
    expect((await prisma.account.findUniqueOrThrow({ where: { id: owner.id } })).credits)
      .toBe(DEFAULT_PRICE - 1n);
  });

  it('returns 409 for a DID that does not exist', async () => {
    await fund(owner, 10_000_000n);

    const res = await request(app)
      .post(`/api/workspaces/${workspace.id}/phone-numbers/nope/rent`)
      .set(...asOwner());

    expect(res.status).toBe(409);
  });
});

describe('POST .../phone-numbers/rent (bulk)', () => {
  const rentBulk = (body: unknown, who = asOwner()) =>
    request(app)
      .post(`/api/workspaces/${workspace.id}/phone-numbers/rent`)
      .set(...who)
      .send(body as object);

  it('rents three by id and debits the sum, with three ledger rows', async () => {
    await fund(owner, 20_000_000n);
    const a = await makeDid('+919429390401');
    const b = await makeDid('+919429390402');
    const c = await makeDid('+919429390403');

    const res = await rentBulk({ ids: [a.id, b.id, c.id] });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.total_credits).toBe('1500');
    expect(res.body.data.rented).toHaveLength(3);
    expect(res.body.data.rented[0]).toMatchObject({ status: 'ASSIGNED', monthly_price_credits: '500' });
    expect(await balanceOf(owner)).toBe(20_000_000n - 3n * DEFAULT_PRICE);
    expect(await prisma.creditTransaction.count({ where: { type: 'DID_PURCHASE' } })).toBe(3);
  });

  it('count=2 takes the two lowest DIDs', async () => {
    await fund(owner, 20_000_000n);
    await makeDid('+919429390409');
    await makeDid('+919429390401');
    await makeDid('+919429390405');

    const res = await rentBulk({ count: 2 });

    expect(res.status).toBe(200);
    expect(res.body.data.rented.map((n: { did: string }) => n.did)).toEqual([
      '+919429390401',
      '+919429390405',
    ]);
  });

  it('409 NOT_ENOUGH_NUMBERS when count exceeds the pool', async () => {
    await fund(owner, 20_000_000n);
    await makeDid('+919429390401');

    const res = await rentBulk({ count: 3 });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('NOT_ENOUGH_NUMBERS');
    expect(res.body.details).toEqual({ available: 1 });
    expect(await balanceOf(owner)).toBe(20_000_000n);
  });

  it('one taken id → 409 naming it, nothing rented, balance unchanged', async () => {
    await fund(owner, 20_000_000n);
    const other = await makeWorkspace(await makeAccount('rival'), 'Rival');
    const free = await makeDid('+919429390401');
    const taken = await makeDid('+919429390402', { status: 'ASSIGNED', workspaceId: other.id });

    const res = await rentBulk({ ids: [free.id, taken.id] });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('PHONE_NUMBER_TAKEN');
    expect(res.body.details).toEqual({ ids: [taken.id] });
    expect(await balanceOf(owner)).toBe(20_000_000n);
    expect((await prisma.phoneNumber.findUniqueOrThrow({ where: { id: free.id } })).workspaceId).toBeNull();
  });

  it('a released-upstream id → 409', async () => {
    await fund(owner, 20_000_000n);
    const gone = await makeDid('+919429390401', { status: 'RELEASED_UPSTREAM' });

    const res = await rentBulk({ ids: [gone.id] });

    expect(res.status).toBe(409);
    expect(res.body.details).toEqual({ ids: [gone.id] });
  });

  it('short balance → 402 with required and balance, nothing rented', async () => {
    await fund(owner, 7_000_000n);
    const a = await makeDid('+919429390401');
    const b = await makeDid('+919429390402');

    const res = await rentBulk({ ids: [a.id, b.id] });

    expect(res.status).toBe(402);
    expect(res.body.error.code).toBe('INSUFFICIENT_CREDITS');
    expect(res.body.details).toEqual({ required: '1000', balance: '700' });
    expect(await balanceOf(owner)).toBe(7_000_000n);
    expect(await prisma.phoneNumber.count({ where: { workspaceId: workspace.id } })).toBe(0);
  });

  it('refuses a MEMBER with 403', async () => {
    await fund(owner, 20_000_000n);
    const a = await makeDid('+919429390401');

    const res = await rentBulk({ ids: [a.id] }, asMember());

    expect(res.status).toBe(403);
    expect((await prisma.phoneNumber.findUniqueOrThrow({ where: { id: a.id } })).workspaceId).toBeNull();
  });

  it.each([
    ['more than 100 ids', { ids: Array.from({ length: 101 }, (_, i) => `id${i}`) }],
    ['both ids and count', { ids: ['a'], count: 1 }],
    ['neither', {}],
    ['an empty id list', { ids: [] }],
    ['duplicate ids', { ids: ['a', 'a'] }],
    ['count over 100', { count: 101 }],
    ['count zero', { count: 0 }],
    ['a fractional count', { count: 1.5 }],
  ])('400 VALIDATION_ERROR for %s', async (_label, body) => {
    const res = await rentBulk(body);

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });
});

describe('POST .../phone-numbers/:didId/release', () => {
  it('releases a number as ADMIN, with no refund', async () => {
    await fund(owner, 10_000_000n);
    const did = await makeDid('+919429390403');
    await request(app)
      .post(`/api/workspaces/${workspace.id}/phone-numbers/${did.id}/rent`)
      .set(...asOwner());

    const res = await request(app)
      .post(`/api/workspaces/${workspace.id}/phone-numbers/${did.id}/release`)
      .set(...asOwner());

    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('UNASSIGNED');
    expect((await prisma.account.findUniqueOrThrow({ where: { id: owner.id } })).credits)
      .toBe(5_000_000n);
  });

  it('refuses a release from a MEMBER', async () => {
    const did = await makeDid('+919429390403', { status: 'ASSIGNED', workspaceId: workspace.id });

    const res = await request(app)
      .post(`/api/workspaces/${workspace.id}/phone-numbers/${did.id}/release`)
      .set(...asMember());

    expect(res.status).toBe(403);
  });

  it('returns 404 releasing a number this workspace does not hold', async () => {
    const other = await makeWorkspace(await makeAccount('rival'), 'Rival');
    const did = await makeDid('+919429390403', { status: 'ASSIGNED', workspaceId: other.id });

    const res = await request(app)
      .post(`/api/workspaces/${workspace.id}/phone-numbers/${did.id}/release`)
      .set(...asOwner());

    // Not 403: a 403 would confirm the id names something real.
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });
});

describe('POST .../phone-numbers/release (bulk)', () => {
  const releaseBulk = (body: unknown, who = asOwner()) =>
    request(app)
      .post(`/api/workspaces/${workspace.id}/phone-numbers/release`)
      .set(...who)
      .send(body as object);

  it('releases its own numbers, reports a foreign one as NOT_FOUND, and leaves it alone', async () => {
    await fund(owner, 20_000_000n);
    const other = await makeWorkspace(await makeAccount('rival'), 'Rival');
    const a = await makeDid('+919429390401');
    const b = await makeDid('+919429390402');
    await request(app)
      .post(`/api/workspaces/${workspace.id}/phone-numbers/rent`)
      .set(...asOwner())
      .send({ ids: [a.id, b.id] });
    const foreign = await makeDid('+919429390403', { status: 'ASSIGNED', workspaceId: other.id });

    const res = await releaseBulk({ ids: [a.id, foreign.id, b.id] });

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      released: [a.id, b.id],
      failed: [{ id: foreign.id, code: 'NOT_FOUND' }],
    });

    const mine = await prisma.phoneNumber.findMany({ where: { id: { in: [a.id, b.id] } } });
    expect(mine.every((n) => n.workspaceId === null && n.status === 'UNASSIGNED')).toBe(true);
    expect((await prisma.phoneNumber.findUniqueOrThrow({ where: { id: foreign.id } })).workspaceId).toBe(
      other.id,
    );

    const rentals = await prisma.phoneNumberRental.findMany({ where: { phoneNumberId: { in: [a.id, b.id] } } });
    expect(rentals).toHaveLength(2);
    expect(rentals.every((r) => r.releasedAt !== null && r.reason === 'RELEASED_BY_WORKSPACE')).toBe(true);
    expect(await prisma.creditTransaction.count({ where: { type: 'DID_RELEASE' } })).toBe(2);
  });

  it('refuses a MEMBER with 403 and releases nothing', async () => {
    const a = await makeDid('+919429390401', { status: 'ASSIGNED', workspaceId: workspace.id });

    const res = await releaseBulk({ ids: [a.id] }, asMember());

    expect(res.status).toBe(403);
    expect((await prisma.phoneNumber.findUniqueOrThrow({ where: { id: a.id } })).workspaceId).toBe(
      workspace.id,
    );
  });

  it.each([
    ['no ids', {}],
    ['an empty list', { ids: [] }],
    ['more than 500 ids', { ids: Array.from({ length: 501 }, (_, i) => `id${i}`) }],
    ['duplicate ids', { ids: ['a', 'a'] }],
  ])('400 VALIDATION_ERROR for %s', async (_label, body) => {
    const res = await releaseBulk(body);

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });
});

describe('numbers reserved for internal use', () => {
  const RESERVED = new Date('2026-11-01T00:00:00.000Z');

  it('are not in the pool', async () => {
    await makeDid('+919429390403');
    await makeDid('+919429390401', { reservedAt: RESERVED });

    const res = await request(app)
      .get(`/api/workspaces/${workspace.id}/phone-numbers/available`)
      .set(...asMember());

    expect(res.body.data.map((n: { did: string }) => n.did)).toEqual(['+919429390403']);
  });

  it('cannot be rented singly or by ids, and nothing is charged', async () => {
    await fund(owner, 20_000_000n);
    const free = await makeDid('+919429390403');
    const reserved = await makeDid('+919429390401', { reservedAt: RESERVED });

    const single = await request(app)
      .post(`/api/workspaces/${workspace.id}/phone-numbers/${reserved.id}/rent`)
      .set(...asOwner());
    const bulk = await request(app)
      .post(`/api/workspaces/${workspace.id}/phone-numbers/rent`)
      .set(...asOwner())
      .send({ ids: [free.id, reserved.id] });

    expect(single.status).toBe(409);
    expect(single.body.error.code).toBe('PHONE_NUMBER_TAKEN');
    expect(bulk.status).toBe(409);
    expect(bulk.body.error.code).toBe('PHONE_NUMBER_TAKEN');
    expect(bulk.body.details).toEqual({ ids: [reserved.id] });
    expect(await balanceOf(owner)).toBe(20_000_000n);
    expect(await prisma.phoneNumber.count({ where: { workspaceId: workspace.id } })).toBe(0);
  });

  it('are skipped by a count order', async () => {
    await fund(owner, 20_000_000n);
    await makeDid('+919429390401', { reservedAt: RESERVED });
    const free = await makeDid('+919429390403');

    const ok = await request(app)
      .post(`/api/workspaces/${workspace.id}/phone-numbers/rent`)
      .set(...asOwner())
      .send({ count: 1 });

    expect(ok.status).toBe(200);
    expect(ok.body.data.rented.map((n: { id: string }) => n.id)).toEqual([free.id]);

    const short = await request(app)
      .post(`/api/workspaces/${workspace.id}/phone-numbers/rent`)
      .set(...asOwner())
      .send({ count: 1 });
    expect(short.status).toBe(409);
    expect(short.body.details).toEqual({ available: 0 });
  });

  it('stay reserved, and out of the pool, when the workspace releases one', async () => {
    const did = await makeDid('+919429390401', {
      reservedAt: RESERVED,
      status: 'ASSIGNED',
      workspaceId: workspace.id,
    });

    const mine = await request(app)
      .get(`/api/workspaces/${workspace.id}/phone-numbers`)
      .set(...asOwner());
    expect(mine.body.data[0]).not.toHaveProperty('reserved');
    expect(mine.body.data[0]).not.toHaveProperty('reserved_at');

    const res = await request(app)
      .post(`/api/workspaces/${workspace.id}/phone-numbers/${did.id}/release`)
      .set(...asOwner());
    expect(res.status).toBe(200);

    const row = await prisma.phoneNumber.findUniqueOrThrow({ where: { id: did.id } });
    expect(row.workspaceId).toBeNull();
    expect(row.reservedAt?.toISOString()).toBe(RESERVED.toISOString());

    const pool = await request(app)
      .get(`/api/workspaces/${workspace.id}/phone-numbers/available`)
      .set(...asMember());
    expect(pool.body.data).toEqual([]);
  });
});

describe('GET .../phone-numbers/released', () => {
  it("lists this workspace's closed rentals, newest release first, and nothing else", async () => {
    const other = await makeWorkspace(await makeAccount('rival'), 'Rival');
    const a = await makeDid('+919429390403', { numberType: 'Landline' });
    const b = await makeDid('+919429390404', { status: 'ASSIGNED', workspaceId: workspace.id });
    const rentedAt = new Date('2026-09-01T00:00:00.000Z');

    await prisma.phoneNumberRental.createMany({
      data: [
        {
          phoneNumberId: a.id,
          workspaceId: workspace.id,
          rentedAt,
          releasedAt: new Date('2026-10-01T00:00:00.000Z'),
          reason: 'RELEASED_BY_WORKSPACE',
        },
        {
          phoneNumberId: a.id,
          workspaceId: workspace.id,
          rentedAt: null,
          releasedAt: new Date('2026-10-20T00:00:00.000Z'),
          reason: 'RELEASED_UPSTREAM',
        },
        // Still held: not released.
        { phoneNumberId: b.id, workspaceId: workspace.id, rentedAt },
        // Another workspace's history.
        {
          phoneNumberId: a.id,
          workspaceId: other.id,
          rentedAt,
          releasedAt: new Date('2026-10-25T00:00:00.000Z'),
          reason: 'NONPAYMENT',
        },
      ],
    });

    const res = await request(app)
      .get(`/api/workspaces/${workspace.id}/phone-numbers/released`)
      .set(...asMember());

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(2);
    expect(res.body.data.map((r: { reason: string }) => r.reason)).toEqual([
      'RELEASED_UPSTREAM',
      'RELEASED_BY_WORKSPACE',
    ]);
    expect(res.body.data[1]).toEqual({
      id: expect.any(String),
      phone_number_id: a.id,
      did: '+919429390403',
      number_type: 'Landline',
      rented_at: rentedAt.toISOString(),
      released_at: '2026-10-01T00:00:00.000Z',
      reason: 'RELEASED_BY_WORKSPACE',
    });
    expect(res.body.data[0].rented_at).toBeNull();
  });

  it('answers 403 to a non-member', async () => {
    const res = await request(app)
      .get(`/api/workspaces/${workspace.id}/phone-numbers/released`)
      .set(...asOutsider());

    expect(res.status).toBe(403);
  });
});

describe('GET /api/workspaces/:id/billing', () => {
  it("returns the owner's balance and this workspace's ledger to an ADMIN", async () => {
    await fund(owner, 10_000_000n);
    const did = await makeDid('+919429390403');
    await request(app)
      .post(`/api/workspaces/${workspace.id}/phone-numbers/${did.id}/rent`)
      .set(...asOwner());

    const res = await request(app)
      .get(`/api/workspaces/${workspace.id}/billing`)
      .set(...asOwner());

    expect(res.status).toBe(200);
    expect(res.body.data.balance).toBe('500');
    expect(res.body.data.ledger).toHaveLength(1);
    expect(res.body.data.ledger[0]).toMatchObject({
      amount: '-500',
      type: 'DID_PURCHASE',
      phone_number: { did: '+919429390403' },
    });
  });

  it('shows the OWNER balance to a non-owner ADMIN, not their own', async () => {
    const admin = await makeAccount('admin');
    await addMember(workspace, admin, 'ADMIN');
    await fund(owner, 10_000_000n);
    await fund(admin, 30_000_000n);

    const res = await request(app)
      .get(`/api/workspaces/${workspace.id}/billing`)
      .set(...as(admin.clerkUserId, admin.email));

    expect(res.body.data.balance).toBe('1000');
  });

  it('refuses billing to a MEMBER', async () => {
    const res = await request(app)
      .get(`/api/workspaces/${workspace.id}/billing`)
      .set(...asMember());

    expect(res.status).toBe(403);
  });

  it("keeps a released number's ledger rows on the workspace's billing", async () => {
    await fund(owner, 10_000_000n);
    const did = await makeDid('+919429390403');
    await request(app)
      .post(`/api/workspaces/${workspace.id}/phone-numbers/${did.id}/rent`)
      .set(...asOwner());
    await request(app)
      .post(`/api/workspaces/${workspace.id}/phone-numbers/${did.id}/release`)
      .set(...asOwner());

    const res = await request(app)
      .get(`/api/workspaces/${workspace.id}/billing`)
      .set(...asOwner());

    // The DID no longer belongs to this workspace; the history does. This is
    // why CreditTransaction carries its own workspaceId.
    expect(res.body.data.ledger.map((r: { type: string }) => r.type)).toEqual([
      'DID_RELEASE',
      'DID_PURCHASE',
    ]);
  });

  it("never shows another workspace's ledger", async () => {
    const other = await makeWorkspace(owner, 'Other');
    await prisma.creditTransaction.create({
      data: { accountId: owner.id, workspaceId: other.id, amount: -1n, type: 'DID_PURCHASE' },
    });

    const res = await request(app)
      .get(`/api/workspaces/${workspace.id}/billing`)
      .set(...asOwner());

    expect(res.body.data.ledger).toEqual([]);
  });

  it('paginates the ledger by cursor', async () => {
    await prisma.creditTransaction.createMany({
      data: Array.from({ length: 3 }, () => ({
        accountId: owner.id,
        workspaceId: workspace.id,
        amount: -1n,
        type: 'DID_PURCHASE' as const,
      })),
    });

    const first = await request(app)
      .get(`/api/workspaces/${workspace.id}/billing?limit=2`)
      .set(...asOwner());

    expect(first.body.data.ledger).toHaveLength(2);
    expect(first.body.data.nextCursor).not.toBeNull();

    const second = await request(app)
      .get(`/api/workspaces/${workspace.id}/billing?limit=2&cursor=${first.body.data.nextCursor}`)
      .set(...asOwner());

    expect(second.body.data.ledger).toHaveLength(1);
    expect(second.body.data.nextCursor).toBeNull();
  });

  it('rejects a malformed limit rather than ignoring it', async () => {
    const res = await request(app)
      .get(`/api/workspaces/${workspace.id}/billing?limit=nope`)
      .set(...asOwner());

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });
});

/**
 * The guards, stated as tests.
 *
 * Every one of these passed before it was written — the middleware was right.
 * That is exactly why they are worth having: an authorisation rule nothing
 * asserts is a convention, and the next person to add a route to this file
 * gets no warning when they copy the wrong `requireMembership` line.
 */
describe('authorisation on the phone number surface', () => {
  const rentPath = (didId: string) =>
    `/api/workspaces/${workspace.id}/phone-numbers/${didId}/rent`;
  const releasePath = (didId: string) =>
    `/api/workspaces/${workspace.id}/phone-numbers/${didId}/release`;

  it('refuses an unauthenticated caller on every route', async () => {
    const did = await makeDid('+919429390403');

    const responses = await Promise.all([
      request(app).get(`/api/workspaces/${workspace.id}/phone-numbers`),
      request(app).get(`/api/workspaces/${workspace.id}/phone-numbers/available`),
      request(app).get(`/api/workspaces/${workspace.id}/billing`),
      request(app).post(rentPath(did.id)),
      request(app).post(releasePath(did.id)),
    ]);

    for (const res of responses) expect(res.status).toBe(401);
  });

  it('refuses a non-member on the shared pool', async () => {
    // The one deliberate cross-workspace read in this slice, and the only
    // route that had no negative case at all.
    const res = await request(app)
      .get(`/api/workspaces/${workspace.id}/phone-numbers/available`)
      .set(...asOutsider());

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('refuses a non-member on rent, release and billing', async () => {
    const did = await makeDid('+919429390403');

    const responses = await Promise.all([
      request(app).post(rentPath(did.id)).set(...asOutsider()),
      request(app).post(releasePath(did.id)).set(...asOutsider()),
      request(app).get(`/api/workspaces/${workspace.id}/billing`).set(...asOutsider()),
    ]);

    for (const res of responses) expect(res.status).toBe(403);

    // A refused call must not have moved anything.
    expect(await prisma.creditTransaction.count()).toBe(0);
    expect((await prisma.phoneNumber.findUniqueOrThrow({ where: { id: did.id } })).workspaceId)
      .toBeNull();
  });

  it('refuses a MEMBER on rent and release without touching the number', async () => {
    const did = await makeDid('+919429390403');
    await fund(owner, 10_000_000n);

    expect((await request(app).post(rentPath(did.id)).set(...asMember())).status).toBe(403);
    expect((await request(app).post(releasePath(did.id)).set(...asMember())).status).toBe(403);

    expect(await balanceOf(owner)).toBe(10_000_000n);
    expect(await prisma.creditTransaction.count()).toBe(0);
  });

  it('keeps a Clerk-authenticated customer out of the staff surface', async () => {
    // The cross-surface confusion the mount order exists to prevent. A
    // customer holding a perfectly good session must not reach /api/admin/*
    // just because they are authenticated somewhere.
    const responses = await Promise.all([
      request(app).get('/api/admin/phone-numbers').set(...asOwner()),
      request(app).post('/api/admin/phone-numbers/sync').set(...asOwner()),
    ]);

    for (const res of responses) expect(res.status).toBe(401);
  });
});
