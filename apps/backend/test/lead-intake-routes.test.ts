import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { Prisma } from '@prisma/client';
import { createApp } from '../src/app.js';
import { prisma } from '../src/lib/prisma.js';
import { hashApiKey } from '../src/lib/apiKeys.js';
import { env } from '../src/lib/env.js';
import { truncateAll } from './setup.js';
import { addMember, as, makeAccount, makeWorkspace } from './helpers.js';

/**
 * A campaign's lead intake, managed from the dashboard: the mapping, the
 * secret URL, the captured sample and the delivery log.
 *
 * The properties it protects: ADMIN only on every route, reads included — the
 * sample is a real person's details; the URL's token is shown once, by the
 * create, and a regenerate or a delete kills the old one at once; a mapping is
 * validated with a refusal naming the field; preview writes nothing; a
 * sample older than a day reads as none; a stopped campaign's intake is
 * frozen.
 */

vi.mock('../src/adapter/vocobase.js', () => ({
  voicelinkCallReady: vi.fn(),
  startCall: vi.fn(),
  getConcurrency: vi.fn(),
  getCall: vi.fn(),
  getAgent: vi.fn(),
  updateAgent: vi.fn(),
}));

const app = createApp();
const ALICE = as('user_alice', 'alice@pineyard.test');
const BOB = as('user_bob', 'bob@pineyard.test');

const MAPPING = {
  listPath: null,
  fields: { phone: ['Current.Phone', 'Current.Mobile'], name: 'Current.FirstName' },
  variables: { crm_id: ['Current.ProspectID'] },
  skipIf: [{ path: 'Current.DoNotCall', op: 'equals', value: '1' }],
};

const NORMALISED = {
  listPath: null,
  fields: {
    phone: ['Current.Phone', 'Current.Mobile'],
    name: ['Current.FirstName'],
    email: [],
    tags: [],
  },
  variables: { crm_id: ['Current.ProspectID'] },
  skipIf: [{ path: 'Current.DoNotCall', op: 'equals', value: '1' }],
};

const SAMPLE = {
  Current: { Phone: '', Mobile: '9000000001', FirstName: 'Test Person', ProspectID: 'p-1', DoNotCall: '0' },
};

const DAY_MS = 24 * 60 * 60 * 1000;

beforeEach(async () => {
  await truncateAll();
});

async function setup(campaign: { stoppedAt?: Date; leadMapping?: Prisma.InputJsonValue } = {}) {
  const alice = await makeAccount('alice');
  const ws = await makeWorkspace(alice, 'A Co');
  const row = await prisma.campaign.create({
    data: { workspaceId: ws.id, name: 'Intake', status: 'RUNNING', ...campaign },
  });
  return { alice, ws, campaign: row, base: `/api/workspaces/${ws.id}/campaigns/${row.id}` };
}

type Method = 'get' | 'put' | 'post' | 'delete';
const ROUTES: [Method, string, object?][] = [
  ['get', '/lead-intake'],
  ['put', '/lead-mapping', { mapping: MAPPING }],
  ['post', '/lead-mapping/preview', { mapping: MAPPING, sample: SAMPLE }],
  ['post', '/lead-hook'],
  ['delete', '/lead-hook'],
  ['get', '/lead-sample'],
  ['get', '/lead-deliveries'],
  ['get', '/lead-replay?days=1'],
  ['post', '/lead-replay', { days: 1 }],
];

function call(method: Method, url: string, who: [string, string], body?: object) {
  const req = request(app)[method](url).set(...who);
  return body ? req.send(body) : req;
}

describe('who may manage lead intake', () => {
  it('refuses a MEMBER on every route, reads included', async () => {
    const { ws, base } = await setup();
    await addMember(ws, await makeAccount('bob'), 'MEMBER');

    for (const [method, path, body] of ROUTES) {
      const res = await call(method, base + path, BOB, body);
      expect(res.status, `${method} ${path}`).toBe(403);
    }
    expect(await prisma.campaignLeadHook.count()).toBe(0);
  });

  it("answers 404 for another workspace's campaign on every route", async () => {
    const { campaign } = await setup();
    const bob = await makeAccount('bob');
    const other = await makeWorkspace(bob, 'B Co');
    const base = `/api/workspaces/${other.id}/campaigns/${campaign.id}`;

    for (const [method, path, body] of ROUTES) {
      const res = await call(method, base + path, BOB, body);
      expect(res.status, `${method} ${path}`).toBe(404);
    }
    expect(await prisma.campaignLeadHook.count()).toBe(0);
  });
});

describe('the mapping', () => {
  it('stores the normalised mapping and reads it back', async () => {
    const { base, campaign } = await setup();

    const res = await call('put', `${base}/lead-mapping`, ALICE, { mapping: MAPPING });

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ mapping: NORMALISED });
    const row = await prisma.campaign.findUniqueOrThrow({ where: { id: campaign.id } });
    expect(row.leadMapping).toEqual(NORMALISED);

    const intake = await call('get', `${base}/lead-intake`, ALICE);
    expect(intake.body.data).toEqual({ mapping: NORMALISED, hook: null, sampleReceivedAt: null });
  });

  it('names the field a refused mapping got wrong', async () => {
    const { base, campaign } = await setup();

    const res = await call('put', `${base}/lead-mapping`, ALICE, {
      mapping: { fields: { phone: ['a..b'] } },
    });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.message).toMatch(/^mapping\.fields\.phone\.0: /);
    const row = await prisma.campaign.findUniqueOrThrow({ where: { id: campaign.id } });
    expect(row.leadMapping).toBeNull();
  });

  it('refuses a body with no mapping key rather than clearing', async () => {
    const { base, campaign } = await setup({ leadMapping: NORMALISED });

    const res = await call('put', `${base}/lead-mapping`, ALICE, {});

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    const row = await prisma.campaign.findUniqueOrThrow({ where: { id: campaign.id } });
    expect(row.leadMapping).toEqual(NORMALISED);
  });

  it('clears with null, as SQL NULL', async () => {
    const { base, campaign } = await setup({ leadMapping: NORMALISED });

    const res = await call('put', `${base}/lead-mapping`, ALICE, { mapping: null });

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ mapping: null });
    // SQL NULL, not a JSON null: "no mapping" must stay one reliable test.
    const nulls = await prisma.$queryRaw<{ n: bigint }[]>`
      SELECT COUNT(*) AS n FROM "Campaign" WHERE id = ${campaign.id} AND "leadMapping" IS NULL`;
    expect(Number(nulls[0]!.n)).toBe(1);
  });
});

describe('a stopped campaign', () => {
  it('refuses every write with 409 and changes nothing', async () => {
    const { base, campaign } = await setup({ stoppedAt: new Date() });

    for (const [method, path, body] of [
      ['put', '/lead-mapping', { mapping: MAPPING }],
      ['post', '/lead-hook'],
      ['delete', '/lead-hook'],
    ] as [Method, string, object?][]) {
      const res = await call(method, base + path, ALICE, body);
      expect(res.status, `${method} ${path}`).toBe(409);
      expect(res.body.error.code).toBe('CAMPAIGN_CONTACTS_LOCKED');
      expect(res.body.error.message).not.toMatch(/vocobase/i);
    }
    const row = await prisma.campaign.findUniqueOrThrow({ where: { id: campaign.id } });
    expect(row.leadMapping).toBeNull();
    expect(await prisma.campaignLeadHook.count()).toBe(0);
  });

  it('still answers reads and preview', async () => {
    const { base } = await setup({ stoppedAt: new Date() });

    expect((await call('get', `${base}/lead-intake`, ALICE)).status).toBe(200);
    const preview = await call('post', `${base}/lead-mapping/preview`, ALICE, {
      mapping: MAPPING,
      sample: SAMPLE,
    });
    expect(preview.status).toBe(200);
  });
});

describe('preview', () => {
  it('reads a posted sample through the mapping, writing nothing', async () => {
    const { base } = await setup();

    const res = await call('post', `${base}/lead-mapping/preview`, ALICE, {
      mapping: MAPPING,
      sample: SAMPLE,
    });

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      rows: [{ phone: '+919000000001', name: 'Test Person', email: null, tags: [], variables: { crm_id: 'p-1' } }],
      invalid: [],
    });
    expect(await prisma.contact.count()).toBe(0);
    expect(await prisma.campaignLeadSample.count()).toBe(0);
    expect(await prisma.leadDelivery.count()).toBe(0);
  });

  it('reports skipped and unreadable leads with their reasons', async () => {
    const { base } = await setup();

    const res = await call('post', `${base}/lead-mapping/preview`, ALICE, {
      mapping: { ...MAPPING, listPath: 'items' },
      sample: {
        items: [
          { Current: { ...SAMPLE.Current, DoNotCall: '1' } },
          { Current: { FirstName: 'No Number' } },
        ],
      },
    });

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      rows: [],
      invalid: [
        { index: 0, reason: 'SKIPPED_BY_RULE', rule: 0 },
        { index: 1, reason: 'PHONE_NOT_FOUND' },
      ],
    });
  });

  it('falls back to the stored sample', async () => {
    const { base, campaign } = await setup();
    await prisma.campaignLeadSample.create({
      data: { campaignId: campaign.id, body: SAMPLE, receivedAt: new Date() },
    });

    const res = await call('post', `${base}/lead-mapping/preview`, ALICE, { mapping: MAPPING });

    expect(res.status).toBe(200);
    expect(res.body.data.rows).toEqual([
      { phone: '+919000000001', name: 'Test Person', email: null, tags: [], variables: { crm_id: 'p-1' } },
    ]);
  });

  it('prefers a posted sample over the stored one', async () => {
    const { base, campaign } = await setup();
    await prisma.campaignLeadSample.create({
      data: { campaignId: campaign.id, body: SAMPLE, receivedAt: new Date() },
    });

    const res = await call('post', `${base}/lead-mapping/preview`, ALICE, {
      mapping: MAPPING,
      sample: { Current: { Mobile: '9000000002' } },
    });

    expect(res.body.data.rows).toEqual([
      { phone: '+919000000002', name: null, email: null, tags: [], variables: {} },
    ]);
  });

  it('answers NO_SAMPLE with neither a posted nor a fresh stored sample', async () => {
    const { base, campaign } = await setup();

    const none = await call('post', `${base}/lead-mapping/preview`, ALICE, { mapping: MAPPING });
    expect(none.status).toBe(404);
    expect(none.body.error.code).toBe('NO_SAMPLE');

    await prisma.campaignLeadSample.create({
      data: { campaignId: campaign.id, body: SAMPLE, receivedAt: new Date(Date.now() - DAY_MS - 1000) },
    });
    const stale = await call('post', `${base}/lead-mapping/preview`, ALICE, { mapping: MAPPING });
    expect(stale.status).toBe(404);
    expect(stale.body.error.code).toBe('NO_SAMPLE');
  });

  it('refuses a posted sample over 64 KB with 413', async () => {
    const { base } = await setup();

    const res = await call('post', `${base}/lead-mapping/preview`, ALICE, {
      mapping: MAPPING,
      sample: { Current: { Mobile: '9000000001', note: 'x'.repeat(64 * 1024) } },
    });

    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('measures the 64 KB in bytes, not characters', async () => {
    const { base } = await setup();

    // 40,000 characters, 80,000 bytes once encoded.
    const res = await call('post', `${base}/lead-mapping/preview`, ALICE, {
      mapping: MAPPING,
      sample: { Current: { Mobile: '9000000001', note: 'é'.repeat(40_000) } },
    });

    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('answers a sample with no lead list with 400 naming the reason', async () => {
    const { base } = await setup();

    const res = await call('post', `${base}/lead-mapping/preview`, ALICE, {
      mapping: { ...MAPPING, listPath: 'items' },
      sample: { items: 'nope' },
    });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    // A sentence for the screen; the reader's code rides beside it.
    expect(res.body.error.message).not.toMatch(/NO_LEADS|[A-Z]{2,}_[A-Z]/);
    expect(res.body.error.message).toMatch(/no list there/);
    expect(res.body.details).toEqual({ reason: 'NO_LEADS' });
  });

  it('validates the mapping it is given', async () => {
    const { base } = await setup();

    const res = await call('post', `${base}/lead-mapping/preview`, ALICE, {
      mapping: { fields: { phone: [] } },
      sample: SAMPLE,
    });

    expect(res.status).toBe(400);
    expect(res.body.error.message).toMatch(/^mapping\.fields\.phone: /);
  });
});

describe('the secret URL', () => {
  it('shows the token once, in the create, and never again', async () => {
    const { alice, base, campaign } = await setup();

    const res = await call('post', `${base}/lead-hook`, ALICE);

    expect(res.status).toBe(201);
    const { url, lastFour } = res.body.data;
    expect(Object.keys(res.body.data).sort()).toEqual(['lastFour', 'url']);
    const token = url.split('/api/v1/hooks/')[1] as string;
    expect(url).toBe(`${env.publicApiUrl}/api/v1/hooks/${token}`);
    expect(url).toMatch(/^https?:\/\//);
    expect(token.startsWith('pineyard_hook_')).toBe(true);
    expect(lastFour).toBe(token.slice(-4));

    const row = await prisma.campaignLeadHook.findUniqueOrThrow({ where: { campaignId: campaign.id } });
    expect(row.tokenHash).toBe(hashApiKey(token));
    expect(row.createdByAccountId).toBe(alice.id);

    const intake = await call('get', `${base}/lead-intake`, ALICE);
    expect(intake.body.data.hook).toEqual({
      lastFour,
      createdAt: row.createdAt.toISOString(),
      lastUsedAt: null,
    });
    const text = JSON.stringify(intake.body);
    expect(text).not.toContain(token);
    expect(text).not.toContain(row.tokenHash);

    // The URL works.
    const pushed = await request(app).post(`/api/v1/hooks/${token}`).send({ leads: [{ phone: '9876543210' }] });
    expect(pushed.status).toBe(200);
  });

  it('regenerates in place, and the old URL dies at once', async () => {
    const { base, campaign } = await setup();
    const first = await call('post', `${base}/lead-hook`, ALICE);
    const oldToken = first.body.data.url.split('/api/v1/hooks/')[1] as string;
    await prisma.campaignLeadHook.update({
      where: { campaignId: campaign.id },
      data: { lastUsedAt: new Date(), createdAt: new Date(Date.now() - DAY_MS) },
    });

    const second = await call('post', `${base}/lead-hook`, ALICE);

    expect(second.status).toBe(201);
    const newToken = second.body.data.url.split('/api/v1/hooks/')[1] as string;
    expect(newToken).not.toBe(oldToken);
    expect(await prisma.campaignLeadHook.count()).toBe(1);
    const row = await prisma.campaignLeadHook.findUniqueOrThrow({ where: { campaignId: campaign.id } });
    expect(row.lastUsedAt).toBeNull();
    expect(Date.now() - row.createdAt.getTime()).toBeLessThan(60_000);

    const old = await request(app).post(`/api/v1/hooks/${oldToken}`).send({ leads: [] });
    expect(old.status).toBe(404);
    const fresh = await request(app).post(`/api/v1/hooks/${newToken}`).send({ leads: [{ phone: '9876543210' }] });
    expect(fresh.status).toBe(200);
  });

  it('turns the URL off, idempotently', async () => {
    const { base } = await setup();
    const created = await call('post', `${base}/lead-hook`, ALICE);
    const token = created.body.data.url.split('/api/v1/hooks/')[1] as string;

    const res = await call('delete', `${base}/lead-hook`, ALICE);
    expect(res.status).toBe(204);
    expect(await prisma.campaignLeadHook.count()).toBe(0);
    expect((await call('delete', `${base}/lead-hook`, ALICE)).status).toBe(204);

    const pushed = await request(app).post(`/api/v1/hooks/${token}`).send({ leads: [{ phone: '9876543210' }] });
    expect(pushed.status).toBe(404);
    expect((await call('get', `${base}/lead-intake`, ALICE)).body.data.hook).toBeNull();
  });
});

describe('the sample', () => {
  it('reads the stored sample while it is under a day old', async () => {
    const { base, campaign } = await setup();
    const receivedAt = new Date(Date.now() - 60_000);
    await prisma.campaignLeadSample.create({ data: { campaignId: campaign.id, body: SAMPLE, receivedAt } });

    const res = await call('get', `${base}/lead-sample`, ALICE);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ body: SAMPLE, receivedAt: receivedAt.toISOString() });

    const intake = await call('get', `${base}/lead-intake`, ALICE);
    expect(intake.body.data.sampleReceivedAt).toBe(receivedAt.toISOString());
  });

  it('reads none when there is none, or it is a day old', async () => {
    const { base, campaign } = await setup();

    const none = await call('get', `${base}/lead-sample`, ALICE);
    expect(none.status).toBe(200);
    expect(none.body).toEqual({ success: true, data: null });

    await prisma.campaignLeadSample.create({
      data: { campaignId: campaign.id, body: SAMPLE, receivedAt: new Date(Date.now() - DAY_MS) },
    });
    const stale = await call('get', `${base}/lead-sample`, ALICE);
    expect(stale.body).toEqual({ success: true, data: null });
    expect((await call('get', `${base}/lead-intake`, ALICE)).body.data.sampleReceivedAt).toBeNull();
  });
});

describe('the delivery log', () => {
  it('lists the newest twenty, newest first, without a payload', async () => {
    const { base, campaign } = await setup();
    const start = Date.now() - 60 * 60_000;
    await prisma.leadDelivery.createMany({
      data: Array.from({ length: 22 }, (_, i) => ({
        campaignId: campaign.id,
        via: i % 2 === 0 ? ('KEY' as const) : ('HOOK' as const),
        receivedAt: new Date(start + i * 1000),
        leads: i,
        added: 0,
        duplicates: 0,
        skipped: 0,
        invalid: 0,
        firstReason: i === 21 ? 'NO_LEADS' : null,
        maskedPhones: ['3210'],
      })),
    });

    const res = await call('get', `${base}/lead-deliveries`, ALICE);

    expect(res.status).toBe(200);
    const { deliveries } = res.body.data;
    expect(deliveries).toHaveLength(20);
    expect(deliveries.map((d: { leads: number }) => d.leads)).toEqual(
      Array.from({ length: 20 }, (_, i) => 21 - i),
    );
    expect(Object.keys(deliveries[0]).sort()).toEqual(
      ['added', 'duplicates', 'firstReason', 'id', 'invalid', 'leads', 'maskedPhones', 'receivedAt', 'skipped', 'via'].sort(),
    );
    expect(deliveries[0]).toMatchObject({ via: 'HOOK', firstReason: 'NO_LEADS', maskedPhones: ['3210'] });
  });
});
