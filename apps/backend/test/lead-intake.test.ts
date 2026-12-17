import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { CampaignStatus, CampaignType, Prisma, Workspace } from '@prisma/client';
import { createApp } from '../src/app.js';
import { prisma } from '../src/lib/prisma.js';
import { generateApiKey, generateHookToken } from '../src/lib/apiKeys.js';
import { campaignForIntake, ingestLeads, pruneLeadSamples } from '../src/services/leadIntake.js';
import { logger } from '../src/lib/logger.js';
import { truncateAll } from './setup.js';
import { makeAccount, makeWorkspace } from './helpers.js';

/**
 * The shared lead intake: a campaign's mapping read on the keyed route, the
 * captured sample a mapping is built from, and the delivery log that answers
 * "my lead never arrived".
 *
 * The properties it protects: a mapped campaign reads its own payload shape
 * and a stored mapping that no longer validates refuses clearly rather than
 * guessing; the sample is the latest body, bounded in size; the log keeps the
 * newest twenty, never a whole phone number; and neither the sample nor the
 * log can fail a push whose leads are already in.
 */

vi.mock('../src/adapter/vocobase.js', () => ({
  voicelinkCallReady: vi.fn(async () => ({ ready: true, readiness: { state: 'READY', issues: [] } })),
  startCall: vi.fn(),
  getConcurrency: vi.fn(),
  getCall: vi.fn(),
  listExtractionSets: vi.fn(async () => ({ extraction_sets: [] })),
  createExtractionSet: vi.fn(),
  listAgentExtractionSets: vi.fn(async () => ({ extraction_sets: [] })),
  attachAgentExtractionSet: vi.fn(),
  detachAgentExtractionSet: vi.fn(),
  getAgent: vi.fn(async () => ({ extraction_enabled: true })),
  updateAgent: vi.fn(),
}));

const app = createApp();

const fixture = JSON.parse(
  readFileSync(new URL('./fixtures/crm-lead-webhook.json', import.meta.url), 'utf8'),
) as Record<string, Record<string, unknown>>;

const CRM_MAPPING = {
  listPath: null,
  fields: { phone: ['Current.Phone', 'Current.Mobile'], name: ['Current.FirstName'] },
  variables: { crm_id: ['Current.ProspectID'] },
  skipIf: [{ path: 'Current.DoNotCall', op: 'equals', value: '1' }],
};

beforeEach(async () => {
  await truncateAll();
  vi.clearAllMocks();
});

async function keyFor(workspace: Workspace) {
  const { key, keyHash, lastFour } = generateApiKey();
  await prisma.apiKey.create({
    data: {
      workspaceId: workspace.id,
      name: 'Integration',
      keyHash,
      lastFour,
      createdByAccountId: workspace.ownerAccountId,
    },
  });
  return key;
}

async function setup(
  campaign: {
    status?: CampaignStatus;
    type?: CampaignType;
    stoppedAt?: Date;
    leadMapping?: Prisma.InputJsonValue;
  } = {},
  name = 'alice',
) {
  const owner = await makeAccount(name);
  const ws = await makeWorkspace(owner, `${name} Co`);
  const key = await keyFor(ws);
  const row = await prisma.campaign.create({
    data: { workspaceId: ws.id, name: 'Intake target', status: 'RUNNING', ...campaign },
  });
  return { ws, key, campaign: row };
}

function push(key: string, campaignId: string, body: unknown) {
  return request(app)
    .post(`/api/v1/campaigns/${campaignId}/leads`)
    .set('Authorization', `Bearer ${key}`)
    .send(body as object);
}

function deliveries(campaignId: string) {
  return prisma.leadDelivery.findMany({
    where: { campaignId },
    orderBy: [{ receivedAt: 'desc' }, { id: 'desc' }],
  });
}

/** Gives a campaign an intake URL, which is one reason it keeps a sample. */
async function hookRow(campaignId: string) {
  const { workspace } = await prisma.campaign.findUniqueOrThrow({
    where: { id: campaignId },
    include: { workspace: true },
  });
  const { tokenHash, lastFour } = generateHookToken();
  return prisma.campaignLeadHook.create({
    data: { campaignId, tokenHash, lastFour, createdByAccountId: workspace.ownerAccountId },
  });
}

describe('a mapped campaign on the keyed route', () => {
  it('reads a CRM webhook body through the mapping', async () => {
    const { ws, key, campaign } = await setup({ leadMapping: CRM_MAPPING });

    const res = await push(key, campaign.id, fixture);

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ added: 1, duplicates: 0, skipped: 0, invalid: [] });
    const contact = await prisma.contact.findUniqueOrThrow({
      where: { workspaceId_phone: { workspaceId: ws.id, phone: '+919000000001' } },
    });
    expect(contact.name).toBe('Test Person');
    expect(contact.metadata).toEqual({ crm_id: String(fixture.Current!.ProspectID) });
    const link = await prisma.campaignContact.findFirstOrThrow({ where: { campaignId: campaign.id } });
    expect(link.source).toBe('API');
  });

  it('counts a lead a skip rule matched as skipped, and still lists it with its rule', async () => {
    const { key, campaign } = await setup({ leadMapping: CRM_MAPPING });
    const flagged = { ...fixture, Current: { ...fixture.Current, DoNotCall: '1' } };

    const res = await push(key, campaign.id, flagged);

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      added: 0,
      skipped: 1,
      invalid: [{ index: 0, reason: 'SKIPPED_BY_RULE', rule: 0 }],
    });
    expect(await prisma.contact.count()).toBe(0);
  });

  it('reads a bare array body as a list of leads', async () => {
    const { key, campaign } = await setup({ leadMapping: { fields: { phone: ['mobile'] } } });

    const res = await push(key, campaign.id, [{ mobile: '9876543210' }, { mobile: '9876543211' }]);

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ added: 2, invalid: [] });
  });

  it('answers 400 when listPath names something that is not a list', async () => {
    const { key, campaign } = await setup({
      leadMapping: { listPath: 'data.leads', fields: { phone: ['p'] } },
    });

    const res = await push(key, campaign.id, { data: { leads: { p: '9876543210' } } });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.message).toMatch(/data\.leads/);
    expect(await prisma.contact.count()).toBe(0);
  });

  it('logs an unreadable mapped body under its precise code, once', async () => {
    const { key, campaign } = await setup({
      leadMapping: { listPath: 'data.leads', fields: { phone: ['p'] } },
    });

    const missing = await push(key, campaign.id, { data: {} });
    const tooMany = await push(key, campaign.id, {
      data: { leads: Array.from({ length: 1001 }, () => ({ p: '9876543210' })) },
    });

    // The integration is still told to fix its payload; the log says how.
    expect(missing.status).toBe(400);
    expect(missing.body.error.code).toBe('VALIDATION_ERROR');
    expect(tooMany.status).toBe(400);
    const rows = await prisma.leadDelivery.findMany({
      where: { campaignId: campaign.id },
      orderBy: [{ receivedAt: 'asc' }, { id: 'asc' }],
    });
    expect(rows.map((row) => [row.via, row.firstReason])).toEqual([
      ['KEY', 'NO_LEADS'],
      ['KEY', 'TOO_MANY_LEADS'],
    ]);
  });

  it('refuses with 409 when the stored mapping no longer validates', async () => {
    // Written straight to the column, past the route that validates it: the
    // schema can tighten after a mapping was saved under the older rule.
    const { key, campaign } = await setup({ leadMapping: { fields: { phone: [] } } });

    const res = await push(key, campaign.id, { phone: '9876543210' });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('LEAD_MAPPING_INVALID');
    expect(res.body.error.message).not.toMatch(/vocobase/i);
    expect(await prisma.contact.count()).toBe(0);
  });

  it('reads the fixed format when the campaign has no mapping', async () => {
    const { key, campaign } = await setup();

    const res = await push(key, campaign.id, { leads: [{ phone: '9876543210' }] });

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ added: 1, skipped: 0 });
  });
});

describe('the captured sample', () => {
  it('stores the body a campaign received, and overwrites it with the next', async () => {
    const { key, campaign } = await setup();
    await hookRow(campaign.id);

    await push(key, campaign.id, { leads: [{ phone: '9876543210' }], first: true });
    const first = await prisma.campaignLeadSample.findUniqueOrThrow({ where: { campaignId: campaign.id } });
    expect(first.body).toEqual({ leads: [{ phone: '9876543210' }], first: true });

    await push(key, campaign.id, { leads: [{ phone: '9876543211' }], second: true });
    const second = await prisma.campaignLeadSample.findUniqueOrThrow({ where: { campaignId: campaign.id } });
    expect(second.body).toEqual({ leads: [{ phone: '9876543211' }], second: true });
    expect(second.receivedAt.getTime()).toBeGreaterThanOrEqual(first.receivedAt.getTime());
    expect(await prisma.campaignLeadSample.count()).toBe(1);
  });

  it('stores a body even when nothing in it could be read', async () => {
    // The case a sample exists for: the sender's shape is not one the campaign
    // reads yet, and the mapping is built from what arrived.
    const { key, campaign } = await setup({
      leadMapping: { listPath: 'data.leads', fields: { phone: ['p'] } },
    });

    const res = await push(key, campaign.id, { something: 'else' });

    expect(res.status).toBe(400);
    const sample = await prisma.campaignLeadSample.findUniqueOrThrow({ where: { campaignId: campaign.id } });
    expect(sample.body).toEqual({ something: 'else' });
  });

  it('does not store a body over 64 KB, and keeps the sample it had', async () => {
    const { key, campaign } = await setup();
    await hookRow(campaign.id);
    await push(key, campaign.id, { leads: [{ phone: '9876543210' }] });

    const res = await push(key, campaign.id, {
      leads: [{ phone: '9876543211' }],
      padding: 'x'.repeat(64 * 1024),
    });

    expect(res.status).toBe(200);
    const sample = await prisma.campaignLeadSample.findUniqueOrThrow({ where: { campaignId: campaign.id } });
    expect(sample.body).toEqual({ leads: [{ phone: '9876543210' }] });
  });

  it('never keeps an empty body as the sample', async () => {
    const { key, campaign } = await setup({ leadMapping: CRM_MAPPING });
    await push(key, campaign.id, fixture);

    for (const empty of [{}, []]) {
      await push(key, campaign.id, empty);
    }

    const sample = await prisma.campaignLeadSample.findUniqueOrThrow({ where: { campaignId: campaign.id } });
    expect(sample.body).toEqual(fixture);
  });

  it('measures the 64 KB in bytes, not characters', async () => {
    const { key, campaign } = await setup({ leadMapping: CRM_MAPPING });
    await push(key, campaign.id, fixture);

    // 40,000 characters, 80,000 bytes once encoded.
    const res = await push(key, campaign.id, { ...fixture, padding: 'é'.repeat(40_000) });

    expect(res.status).toBe(200);
    const sample = await prisma.campaignLeadSample.findUniqueOrThrow({ where: { campaignId: campaign.id } });
    expect(sample.body).toEqual(fixture);
  });

  /**
   * A sample exists to build a mapping from, and holds a real person's
   * details while it does. A keyed campaign that reads the fixed format and
   * has no intake URL is being configured by nobody, so it keeps none.
   */
  it('stores nothing for a keyed campaign on the fixed format with no intake URL', async () => {
    const { key, campaign } = await setup();

    expect((await push(key, campaign.id, { leads: [{ phone: '9876543210' }] })).status).toBe(200);

    expect(await prisma.campaignLeadSample.count()).toBe(0);
  });

  it('stores one for a keyed campaign with a mapping, or with an intake URL', async () => {
    const mapped = await setup({ leadMapping: CRM_MAPPING });
    await push(mapped.key, mapped.campaign.id, fixture);

    const hooked = await setup({}, 'bob');
    await hookRow(hooked.campaign.id);
    await push(hooked.key, hooked.campaign.id, { leads: [{ phone: '9876543210' }] });

    const samples = await prisma.campaignLeadSample.findMany({ orderBy: { receivedAt: 'asc' } });
    expect(samples.map((sample) => sample.campaignId)).toEqual([mapped.campaign.id, hooked.campaign.id]);
  });

  it('decides a keyed sample off the campaign read, with no second query', async () => {
    const hooked = await setup();
    await hookRow(hooked.campaign.id);
    // Every keyed push on an unmapped campaign asked this question; the
    // answer rides on the campaign read the route already makes.
    const counted = vi.spyOn(prisma.campaignLeadHook, 'count');

    try {
      expect((await push(hooked.key, hooked.campaign.id, { leads: [{ phone: '9876543210' }] })).status).toBe(200);

      expect(await prisma.campaignLeadSample.count({ where: { campaignId: hooked.campaign.id } })).toBe(1);
      expect(counted).not.toHaveBeenCalled();
    } finally {
      counted.mockRestore();
    }
  });

  it('stores one for every request through the intake URL', async () => {
    const { campaign } = await setup();
    const row = await campaignForIntake(campaign.workspaceId, campaign.id);

    await ingestLeads({ campaign: row, body: { leads: [{ phone: '9876543210' }] }, via: 'HOOK' });

    expect(await prisma.campaignLeadSample.count({ where: { campaignId: campaign.id } })).toBe(1);
  });

  it('stores nothing for a campaign that refuses leads', async () => {
    const { key, campaign } = await setup({ type: 'INBOUND' });

    await push(key, campaign.id, { leads: [{ phone: '9876543210' }] });

    expect(await prisma.campaignLeadSample.count()).toBe(0);
  });

  it('does not fail the push when the sample cannot be written', async () => {
    const { key, campaign } = await setup();
    await hookRow(campaign.id);
    const spy = vi
      .spyOn(prisma.campaignLeadSample, 'upsert')
      .mockRejectedValueOnce(new Error('connection reset') as never);

    try {
      const res = await push(key, campaign.id, { leads: [{ phone: '9876543210' }] });

      expect(res.status).toBe(200);
      expect(res.body.data.added).toBe(1);
      expect(spy).toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });
});

describe('the delivery log', () => {
  it('records each request with its counts and only the last four digits of each phone', async () => {
    const { key, campaign } = await setup();
    const leads = [{ phone: '9876543210' }, { phone: '9876543211' }, { phone: 'abc' }];

    await push(key, campaign.id, { leads });
    await push(key, campaign.id, { leads });

    const [second, first] = await deliveries(campaign.id);
    expect(first).toMatchObject({
      via: 'KEY',
      leads: 3,
      added: 2,
      duplicates: 0,
      skipped: 0,
      invalid: 1,
      firstReason: 'INVALID_PHONE',
      maskedPhones: ['3210', '3211'],
    });
    expect(second).toMatchObject({ leads: 3, added: 0, duplicates: 2, invalid: 1 });
  });

  it('counts skipped leads apart from invalid ones', async () => {
    const { key, campaign } = await setup({
      leadMapping: {
        listPath: 'items',
        fields: { phone: ['p'] },
        skipIf: [{ path: 'dnc', op: 'equals', value: 'yes' }],
      },
    });

    const res = await push(key, campaign.id, {
      items: [{ p: '9876543210', dnc: 'yes' }, { p: 'abc' }, { p: '9876543211' }],
    });

    expect(res.body.data).toMatchObject({ added: 1, skipped: 1 });
    expect(res.body.data.invalid).toEqual([
      { index: 0, reason: 'SKIPPED_BY_RULE', rule: 0 },
      { index: 1, reason: 'INVALID_PHONE' },
    ]);
    const [row] = await deliveries(campaign.id);
    expect(row).toMatchObject({
      leads: 3,
      added: 1,
      skipped: 1,
      invalid: 1,
      firstReason: 'SKIPPED_BY_RULE',
      maskedPhones: ['3211'],
    });
  });

  it('keeps at most twenty phones on a row', async () => {
    const { key, campaign } = await setup();
    const leads = Array.from({ length: 25 }, (_, i) => ({ phone: `98765432${String(i).padStart(2, '0')}` }));

    await push(key, campaign.id, { leads });

    const [row] = await deliveries(campaign.id);
    expect(row!.added).toBe(25);
    expect(row!.maskedPhones).toHaveLength(20);
    expect(row!.maskedPhones.every((phone) => /^\d{4}$/.test(phone))).toBe(true);
  });

  it('keeps the newest twenty rows per campaign', async () => {
    const { key, campaign } = await setup();
    const other = await prisma.campaign.create({
      data: { workspaceId: campaign.workspaceId, name: 'Other', status: 'RUNNING' },
    });
    const base = Date.now() - 60 * 60 * 1000;
    const old = (campaignId: string, i: number) => ({
      campaignId,
      via: 'KEY' as const,
      receivedAt: new Date(base + i * 1000),
      leads: i,
      added: 0,
      duplicates: 0,
      skipped: 0,
      invalid: 0,
      maskedPhones: [],
    });
    await prisma.leadDelivery.createMany({
      data: [
        ...Array.from({ length: 22 }, (_, i) => old(campaign.id, i)),
        ...Array.from({ length: 3 }, (_, i) => old(other.id, i)),
      ],
    });

    await push(key, campaign.id, { leads: [{ phone: '9876543210' }] });

    const rows = await deliveries(campaign.id);
    expect(rows).toHaveLength(20);
    expect(rows[0]).toMatchObject({ added: 1, maskedPhones: ['3210'] });
    // The three oldest went: the seeded 0, 1 and 2.
    expect(rows.slice(1).map((row) => row.leads)).toEqual(
      Array.from({ length: 19 }, (_, i) => 21 - i),
    );
    // Another campaign's log is its own.
    expect(await prisma.leadDelivery.count({ where: { campaignId: other.id } })).toBe(3);
  });

  it('does not fail the push when the log cannot be written', async () => {
    const { key, campaign } = await setup();
    const spy = vi.spyOn(prisma.leadDelivery, 'create').mockImplementationOnce((() => {
      throw new Error('connection reset');
    }) as never);

    try {
      const res = await push(key, campaign.id, { leads: [{ phone: '9876543210' }] });

      expect(res.status).toBe(200);
      expect(res.body.data.added).toBe(1);
      expect(spy).toHaveBeenCalled();
      expect(await prisma.campaignContact.count({ where: { campaignId: campaign.id } })).toBe(1);
      expect(await prisma.leadDelivery.count()).toBe(0);
    } finally {
      spy.mockRestore();
    }
  });

  it('records a request the keyed route refuses, and still refuses it', async () => {
    const { key, campaign } = await setup({ stoppedAt: new Date(), status: 'STOPPED' });

    const res = await push(key, campaign.id, { leads: [{ phone: '9876543210' }] });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('CAMPAIGN_CONTACTS_LOCKED');
    const [delivery] = await deliveries(campaign.id);
    expect(delivery).toMatchObject({
      via: 'KEY',
      leads: 0,
      added: 0,
      firstReason: 'CAMPAIGN_CONTACTS_LOCKED',
    });
  });

  it('records an inbound-only refusal by its code', async () => {
    const { key, campaign } = await setup({ type: 'INBOUND' });

    const res = await push(key, campaign.id, { leads: [{ phone: '9876543210' }] });

    expect(res.status).toBe(409);
    const [delivery] = await deliveries(campaign.id);
    expect(delivery).toMatchObject({ via: 'KEY', firstReason: 'CAMPAIGN_INBOUND_ONLY' });
  });

  it('records nothing for a campaign the key cannot see', async () => {
    const { key } = await setup();
    const other = await prisma.campaign.create({
      data: {
        workspaceId: (await makeWorkspace(await makeAccount('bob'), 'B Co')).id,
        name: 'Not yours',
        status: 'RUNNING',
      },
    });

    expect((await push(key, other.id, { leads: [{ phone: '9876543210' }] })).status).toBe(404);
    expect(await prisma.leadDelivery.count()).toBe(0);
  });
});

describe('ingestLeads on the intake URL', () => {
  it('logs a body with no lead list as NO_LEADS and answers the zero result', async () => {
    const { campaign } = await setup({
      leadMapping: { listPath: 'data.leads', fields: { phone: ['p'] } },
    });
    const row = await campaignForIntake(campaign.workspaceId, campaign.id);

    const result = await ingestLeads({ campaign: row, body: { data: {} }, via: 'HOOK' });

    expect(result).toEqual({
      added: 0,
      duplicates: 0,
      skipped: 0,
      invalid: [],
      campaign: { id: campaign.id, status: 'RUNNING' },
      campaign_reopened: false,
      campaign_resumed: false,
      resume_blocked_reason: null,
      error: 'NO_LEADS',
    });
    const [delivery] = await deliveries(campaign.id);
    expect(delivery).toMatchObject({
      via: 'HOOK',
      leads: 0,
      added: 0,
      invalid: 0,
      firstReason: 'NO_LEADS',
      maskedPhones: [],
    });
  });

  it('records a hook delivery the same way as a keyed one', async () => {
    const { campaign } = await setup();
    const row = await campaignForIntake(campaign.workspaceId, campaign.id);

    const result = await ingestLeads({
      campaign: row,
      body: { leads: [{ phone: '9876543210' }] },
      via: 'HOOK',
    });

    expect(result).toMatchObject({ added: 1, skipped: 0 });
    expect(result).not.toHaveProperty('error');
    const [delivery] = await deliveries(campaign.id);
    expect(delivery).toMatchObject({ via: 'HOOK', leads: 1, added: 1, maskedPhones: ['3210'] });
  });
});

/**
 * A storage error can quote the row it failed on — the sample is a payload,
 * a delivery carries masked phones beside it — so an intake failure is logged
 * as the campaign and the error's code, and nothing the error carries.
 */
describe('logging an intake failure', () => {
  function quotingError(): Error {
    return Object.assign(new Error('could not write {"phone":"+919876543210","name":"Ravi"}'), {
      code: 'P2000',
    });
  }

  function loggedLines(spy: { mock: { calls: unknown[][] } }): string {
    return JSON.stringify(spy.mock.calls);
  }

  it('logs a failed sample write by campaign and code only', async () => {
    const { campaign } = await setup();
    await hookRow(campaign.id);
    const row = await campaignForIntake(campaign.workspaceId, campaign.id);
    const write = vi.spyOn(prisma.campaignLeadSample, 'upsert').mockRejectedValueOnce(quotingError() as never);
    const log = vi.spyOn(logger, 'error');

    try {
      await ingestLeads({ campaign: row, body: { leads: [{ phone: '9876543210' }] }, via: 'HOOK' });

      expect(log).toHaveBeenCalledWith({ campaignId: campaign.id, code: 'P2000' }, expect.any(String));
      expect(loggedLines(log)).not.toMatch(/9876543210|Ravi/);
    } finally {
      write.mockRestore();
      log.mockRestore();
    }
  });

  it('logs a failed delivery write by campaign and code only', async () => {
    const { key, campaign } = await setup();
    const write = vi.spyOn(prisma.leadDelivery, 'create').mockImplementationOnce((() => {
      throw quotingError();
    }) as never);
    const log = vi.spyOn(logger, 'error');

    try {
      expect((await push(key, campaign.id, { leads: [{ phone: '9876543210' }] })).status).toBe(200);

      expect(log).toHaveBeenCalledWith({ campaignId: campaign.id, code: 'P2000' }, expect.any(String));
      expect(loggedLines(log)).not.toMatch(/9876543210|Ravi/);
    } finally {
      write.mockRestore();
      log.mockRestore();
    }
  });

  it('logs an error with no code by its name', async () => {
    const { key, campaign } = await setup();
    const write = vi.spyOn(prisma.leadDelivery, 'create').mockImplementationOnce((() => {
      throw new TypeError('bad {"phone":"+919876543210"}');
    }) as never);
    const log = vi.spyOn(logger, 'error');

    try {
      await push(key, campaign.id, { leads: [{ phone: '9876543210' }] });

      expect(log).toHaveBeenCalledWith({ campaignId: campaign.id, code: 'TypeError' }, expect.any(String));
      expect(loggedLines(log)).not.toMatch(/9876543210/);
    } finally {
      write.mockRestore();
      log.mockRestore();
    }
  });
});

describe('sample retention', () => {
  it('deletes samples a day old or older, and keeps younger ones', async () => {
    const alice = await makeAccount('alice');
    const ws = await makeWorkspace(alice, 'A Co');
    const now = new Date('2026-10-21T12:00:00Z');
    const day = 24 * 60 * 60 * 1000;
    const make = (name: string, receivedAt: Date) =>
      prisma.campaign.create({
        data: {
          workspaceId: ws.id,
          name,
          leadSample: { create: { body: { phone: '9876543210' }, receivedAt } },
        },
      });
    const old = await make('old', new Date(now.getTime() - day - 1));
    const edge = await make('edge', new Date(now.getTime() - day));
    const young = await make('young', new Date(now.getTime() - day + 60_000));

    const pruned = await pruneLeadSamples(now);

    expect(pruned).toBe(2);
    const left = await prisma.campaignLeadSample.findMany({ select: { campaignId: true } });
    expect(left).toEqual([{ campaignId: young.id }]);
    expect([old.id, edge.id]).not.toContain(left[0]!.campaignId);
  });
});
