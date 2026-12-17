import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { CampaignStatus, CampaignType, Workspace } from '@prisma/client';
import { createApp } from '../src/app.js';
import { prisma } from '../src/lib/prisma.js';
import { generateApiKey } from '../src/lib/apiKeys.js';
import { truncateAll } from './setup.js';
import { as, makeAccount, makeAgent, makeDialable, makeWorkspace } from './helpers.js';
import { voicelinkCallReady } from '../src/adapter/vocobase.js';
import { ApiError } from '../src/lib/errors.js';
import { flushNotifications } from '../src/lib/notify.js';
import { REOPENED_HALT_REASON } from '../src/lib/campaignTopup.js';

/**
 * Pushing leads into a campaign over the public API.
 *
 * The properties it protects: a pushed lead lands in the workspace library by
 * the CSV path's merge rule and on the campaign through the same core every
 * other top-up uses, so repeats are duplicates rather than second calls; a
 * campaign in another workspace is invisible; and a stopped or answer-only
 * campaign refuses leads it would never dial.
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

beforeEach(async () => {
  await truncateAll();
  // Calls only; the mocked implementations stay. Several cases assert the
  // upstream readiness call was or was not made by THIS push.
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
  campaign: { status?: CampaignStatus; type?: CampaignType; stoppedAt?: Date } = {},
) {
  const alice = await makeAccount('alice');
  const ws = await makeWorkspace(alice, 'A Co');
  const key = await keyFor(ws);
  const row = await prisma.campaign.create({
    data: { workspaceId: ws.id, name: 'Push target', status: 'RUNNING', ...campaign },
  });
  return { alice, ws, key, campaign: row };
}

function push(key: string, campaignId: string, body: unknown) {
  return request(app)
    .post(`/api/v1/campaigns/${campaignId}/leads`)
    .set('Authorization', `Bearer ${key}`)
    .send(body as object);
}

const THREE = [
  { phone: '9876543210', name: 'Ravi', metadata: { city: 'Pune', score: 42 } },
  { phone: '+919876543211', tags: ['vip'] },
  { phone: 9876543212 },
];

describe('POST /api/v1/campaigns/:campaignId/leads', () => {
  it('adds the good leads, reports the bad one by index, and tags them API', async () => {
    const { ws, key, campaign } = await setup();

    const res = await push(key, campaign.id, { leads: [...THREE, { phone: 'not a phone' }] });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      success: true,
      data: {
        added: 3,
        duplicates: 0,
        skipped: 0,
        invalid: [{ index: 3, reason: 'INVALID_PHONE' }],
        campaign: { id: campaign.id, status: 'RUNNING' },
        campaign_reopened: false,
        campaign_resumed: false,
        resume_blocked_reason: null,
      },
    });

    const links = await prisma.campaignContact.findMany({ where: { campaignId: campaign.id } });
    expect(links).toHaveLength(3);
    expect(links.every((l) => l.source === 'API')).toBe(true);

    const ravi = await prisma.contact.findUniqueOrThrow({
      where: { workspaceId_phone: { workspaceId: ws.id, phone: '+919876543210' } },
    });
    expect(ravi.name).toBe('Ravi');
    expect(ravi.metadata).toEqual({ city: 'Pune', score: '42' });

    const after = await prisma.campaign.findUniqueOrThrow({ where: { id: campaign.id } });
    expect(after.totalContacts).toBe(3);
  });

  it('counts a second push of the same leads as duplicates', async () => {
    const { key, campaign } = await setup();
    await push(key, campaign.id, { leads: THREE });

    const res = await push(key, campaign.id, { leads: THREE });

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ added: 0, duplicates: 3 });
    expect(await prisma.campaignContact.count({ where: { campaignId: campaign.id } })).toBe(3);
  });

  it('cannot see a campaign in another workspace', async () => {
    const { alice, key } = await setup();
    const other = await makeWorkspace(alice, 'B Co');
    const theirs = await prisma.campaign.create({
      data: { workspaceId: other.id, name: 'Theirs', status: 'RUNNING' },
    });

    const res = await push(key, theirs.id, { leads: THREE });

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
    expect(await prisma.contact.count()).toBe(0);
  });

  it('refuses a stopped campaign with 409 and writes nothing', async () => {
    const { key, campaign } = await setup({ status: 'STOPPED', stoppedAt: new Date() });

    const res = await push(key, campaign.id, { leads: THREE });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('CAMPAIGN_CONTACTS_LOCKED');
    expect(await prisma.contact.count()).toBe(0);
  });

  it('answers 409 when the campaign is stopped after the pre-check, under the core\'s lock', async () => {
    const { key, campaign } = await setup();
    // Every transaction the push opens runs after the route's pre-check, so
    // stopping the campaign as the first one opens is a stop that lands
    // between that check and the core's lock — the refusal has to come from
    // the core, and the route has to say 409 rather than the core's 400.
    const real = prisma.$transaction.bind(prisma) as (...args: unknown[]) => Promise<unknown>;
    const spy = vi.spyOn(prisma, '$transaction').mockImplementation((async (...args: unknown[]) => {
      await prisma.campaign.update({
        where: { id: campaign.id },
        data: { status: 'STOPPED', stoppedAt: new Date() },
      });
      return real(...args);
    }) as never);

    try {
      const res = await push(key, campaign.id, { leads: THREE });

      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('CAMPAIGN_CONTACTS_LOCKED');
      expect(spy).toHaveBeenCalled();
      expect(await prisma.campaignContact.count({ where: { campaignId: campaign.id } })).toBe(0);
    } finally {
      spy.mockRestore();
    }
  });

  it('lands two concurrent pushes of one new phone as one contact and one queue row', async () => {
    const { ws, key, campaign } = await setup();
    // Both pushes run at once, and the race is forced rather than hoped for:
    // whichever reaches the library insert first is held there until the
    // other has answered, so its `createManyAndReturn` meets a row the other
    // push created after its own lookup found none. That is the window
    // `upsertContactRows` recovers through `skipDuplicates`, and the core's
    // campaign lock then has to call the late arrival a duplicate.
    let otherAnswered!: () => void;
    const answered = new Promise<void>((resolve) => {
      otherAnswered = resolve;
    });
    const real = prisma.contact.createManyAndReturn.bind(prisma.contact) as (
      ...args: unknown[]
    ) => Promise<unknown>;
    let heldInsertCreated = -1;
    const spy = vi.spyOn(prisma.contact, 'createManyAndReturn').mockImplementationOnce((async (
      ...args: unknown[]
    ) => {
      await answered;
      const created = (await real(...args)) as unknown[];
      heldInsertCreated = created.length;
      return created;
    }) as never);

    try {
      const lead = { phone: '9876543210', name: 'Ravi' };
      const [first, second] = await Promise.all([
        push(key, campaign.id, { leads: [lead] }).then((res) => (otherAnswered(), res)),
        push(key, campaign.id, { leads: [lead] }).then((res) => (otherAnswered(), res)),
      ]);

      expect(first.status).toBe(200);
      expect(second.status).toBe(200);
      expect(first.body.data.added + second.body.data.added).toBe(1);
      expect(first.body.data.duplicates + second.body.data.duplicates).toBe(1);
      expect(first.body.data.invalid).toEqual([]);
      expect(second.body.data.invalid).toEqual([]);
      expect(spy).toHaveBeenCalledTimes(2);
      // The held insert really did meet the other push's row: it created
      // nothing, and the push still answered with the contact linked.
      expect(heldInsertCreated).toBe(0);

      expect(await prisma.contact.count({ where: { workspaceId: ws.id } })).toBe(1);
      expect(await prisma.campaignContact.count({ where: { campaignId: campaign.id } })).toBe(1);
      const after = await prisma.campaign.findUniqueOrThrow({ where: { id: campaign.id } });
      expect(after.totalContacts).toBe(1);
    } finally {
      spy.mockRestore();
    }
  });

  it('counts the same phone twice in one request as one lead, not a duplicate', async () => {
    const { key, campaign } = await setup();

    const res = await push(key, campaign.id, {
      leads: [{ phone: '9876543210' }, { phone: '+919876543210', name: 'Ravi' }],
    });

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ added: 1, duplicates: 0, invalid: [] });
    expect(await prisma.campaignContact.count({ where: { campaignId: campaign.id } })).toBe(1);
  });

  it('refuses a stopped campaign relabelled COMPLETED, on the column', async () => {
    const { key, campaign } = await setup({ status: 'COMPLETED', stoppedAt: new Date() });

    const res = await push(key, campaign.id, { leads: THREE });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('CAMPAIGN_CONTACTS_LOCKED');
  });

  it('refuses an inbound-only campaign', async () => {
    const { key, campaign } = await setup({ type: 'INBOUND' });

    const res = await push(key, campaign.id, { leads: THREE });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('CAMPAIGN_INBOUND_ONLY');
    expect(res.body.error.message).not.toMatch(/vocobase/i);
    expect(await prisma.contact.count()).toBe(0);
  });

  it('accepts leads into a DRAFT and leaves it a DRAFT', async () => {
    const { key, campaign } = await setup({ status: 'DRAFT' });

    const res = await push(key, campaign.id, { leads: THREE });

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ added: 3, campaign: { id: campaign.id, status: 'DRAFT' } });
  });

  it('links a lead already in the library rather than duplicating it', async () => {
    const { ws, key, campaign } = await setup();
    const existing = await prisma.contact.create({
      data: { workspaceId: ws.id, phone: '+919876543210', name: 'Old name', metadata: { plan: 'gold' } },
    });

    const res = await push(key, campaign.id, {
      leads: [{ phone: '9876543210', metadata: { city: 'Pune' } }],
    });

    expect(res.status).toBe(200);
    expect(res.body.data.added).toBe(1);
    expect(await prisma.contact.count({ where: { workspaceId: ws.id } })).toBe(1);
    const link = await prisma.campaignContact.findFirstOrThrow({ where: { campaignId: campaign.id } });
    expect(link.contactId).toBe(existing.id);
    // The CSV merge rule: a push updates what it carries and leaves the rest.
    const after = await prisma.contact.findUniqueOrThrow({ where: { id: existing.id } });
    expect(after.name).toBe('Old name');
    expect(after.metadata).toEqual({ plan: 'gold', city: 'Pune' });
  });

  it('re-opens a COMPLETED campaign with no agent to PAUSED, and says why it stayed there', async () => {
    const { key, campaign } = await setup({ status: 'COMPLETED' });

    const res = await push(key, campaign.id, { leads: [{ phone: '9876543210' }] });

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      added: 1,
      campaign: { id: campaign.id, status: 'PAUSED' },
      campaign_reopened: true,
      campaign_resumed: false,
      resume_blocked_reason: 'CAMPAIGN_AGENT_REQUIRED',
    });
  });

  it('answers 200 with nothing added when every lead is invalid', async () => {
    const { key, campaign } = await setup();

    const res = await push(key, campaign.id, {
      leads: [{ phone: 'abc' }, { phone: '9876543210', metadata: { pineyard_contact_id: 'x' } }],
    });

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      added: 0,
      duplicates: 0,
      invalid: [
        { index: 0, reason: 'INVALID_PHONE' },
        { index: 1, reason: 'RESERVED_METADATA_KEY' },
      ],
      campaign: { id: campaign.id, status: 'RUNNING' },
    });
    expect(await prisma.contact.count()).toBe(0);
  });

  it('refuses a body that is not a lead list', async () => {
    const { key, campaign } = await setup();

    const res = await push(key, campaign.id, { leads: [] });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('rejects a request with no key', async () => {
    const { campaign } = await setup();

    const res = await request(app).post(`/api/v1/campaigns/${campaign.id}/leads`).send({ leads: THREE });

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_API_KEY');
  });
});

/**
 * The push spends its own write budget, not the dashboard's: an integration
 * stuck in a loop must not lock the workspace's admins out of their own
 * writes.
 */
describe('the public API write budget', () => {
  it('runs out without rate-limiting a dashboard write in the same workspace', async () => {
    // A fresh app, so the per-address limiter in front of /api/v1 is this
    // case's own; the write budgets are per workspace, and the workspace is new.
    const fresh = createApp();
    const { ws, key, campaign } = await setup();
    const send = () =>
      request(fresh)
        .post(`/api/v1/campaigns/${campaign.id}/leads`)
        .set('Authorization', `Bearer ${key}`)
        // Every lead invalid: the cheapest push that still spends the budget.
        .send({ leads: [{ phone: 'x' }] });

    for (let i = 0; i < 120; i += 1) {
      expect((await send()).status).toBe(200);
    }
    const blocked = await send();
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('RATE_LIMITED');

    const dashboard = await request(fresh)
      .post(`/api/workspaces/${ws.id}/api-keys`)
      .set(...as('user_alice', 'alice@pineyard.test'))
      .send({ name: 'Another' });

    expect(dashboard.status).toBe(201);
  });
});

/**
 * A re-open the push caused is followed by a resume, through the gates the
 * Resume button runs. An integration pushing at 2am has nobody to press it;
 * a campaign a PERSON paused is not the push's to overrule, and a gate that
 * refuses leaves the leads in and the campaign PAUSED with its reason.
 */
describe('resuming a campaign the push re-opened', () => {
  async function dialable(status: CampaignStatus, extra: { haltReason?: string } = {}) {
    const ctx = await setup({ status, type: 'OUTBOUND' });
    const agent = await makeAgent(ctx.ws, 'Sales');
    await prisma.campaign.update({
      where: { id: ctx.campaign.id },
      data: { agentId: agent.id, ...extra },
    });
    await makeDialable(ctx.ws, ctx.campaign, agent);
    return ctx;
  }

  it('resumes a dialable COMPLETED campaign and says so in the feed', async () => {
    const { key, campaign } = await dialable('COMPLETED');

    const res = await push(key, campaign.id, { leads: [{ phone: '9876543210' }] });

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      added: 1,
      campaign: { id: campaign.id, status: 'RUNNING' },
      campaign_reopened: true,
      campaign_resumed: true,
      resume_blocked_reason: null,
    });

    const row = await prisma.campaign.findUniqueOrThrow({ where: { id: campaign.id } });
    expect(row.haltReason).toBeNull();

    await flushNotifications();
    const notes = await prisma.notification.findMany({ where: { type: 'campaign.resumed' } });
    expect(notes).toHaveLength(1);
    expect(notes[0]!.title).toBe('Push target was resumed');
    expect(notes[0]!.body).toMatch(/new leads arrived through the API/i);
  });

  it('leaves it PAUSED with the top-up reason when the owner has no credits', async () => {
    const { ws, key, campaign } = await dialable('COMPLETED');
    await prisma.account.update({ where: { id: ws.ownerAccountId }, data: { credits: 0n } });

    const res = await push(key, campaign.id, { leads: [{ phone: '9876543210' }] });

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      added: 1,
      campaign: { id: campaign.id, status: 'PAUSED' },
      campaign_reopened: true,
      campaign_resumed: false,
      resume_blocked_reason: 'INSUFFICIENT_CREDITS',
    });

    // The page names the real blocker rather than telling the reader to press
    // the Resume that was just refused.
    const row = await prisma.campaign.findUniqueOrThrow({ where: { id: campaign.id } });
    expect(row.haltReason).toBe(
      'New leads arrived through the API, but the campaign could not start dialing again: ' +
        'This workspace does not have enough credits to start calling. Top up to continue.',
    );
    expect(await prisma.campaignContact.count({ where: { campaignId: campaign.id } })).toBe(1);
    await flushNotifications();
    expect(await prisma.notification.count({ where: { type: 'campaign.resumed' } })).toBe(0);
  });

  it('does not resume a campaign somebody paused', async () => {
    const { key, campaign } = await dialable('PAUSED', { haltReason: 'Paused by alice@pineyard.test.' });

    const res = await push(key, campaign.id, { leads: [{ phone: '9876543210' }] });

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      added: 1,
      campaign: { id: campaign.id, status: 'PAUSED' },
      campaign_reopened: false,
      campaign_resumed: false,
      resume_blocked_reason: null,
    });
    const row = await prisma.campaign.findUniqueOrThrow({ where: { id: campaign.id } });
    expect(row.haltReason).toBe('Paused by alice@pineyard.test.');
    expect(voicelinkCallReady).not.toHaveBeenCalled();
  });

  it('re-opens and resumes nothing when every lead is a duplicate', async () => {
    const { ws, key, campaign } = await dialable('COMPLETED');
    const contact = await prisma.contact.create({
      data: { workspaceId: ws.id, phone: '+919876543210' },
    });
    await prisma.campaignContact.create({
      data: { campaignId: campaign.id, contactId: contact.id, status: 'COMPLETED' },
    });

    const res = await push(key, campaign.id, { leads: [{ phone: '9876543210' }] });

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      added: 0,
      duplicates: 1,
      campaign: { id: campaign.id, status: 'COMPLETED' },
      campaign_reopened: false,
      campaign_resumed: false,
      resume_blocked_reason: null,
    });
  });

  it('reports a dialer that is switched off', async () => {
    vi.resetModules();
    process.env.DIALER_ENABLED = 'false';
    try {
      const { createApp: build } = await import('../src/app.js');
      const disabledApp = build();
      const { key, campaign } = await dialable('COMPLETED');

      const res = await request(disabledApp)
        .post(`/api/v1/campaigns/${campaign.id}/leads`)
        .set('Authorization', `Bearer ${key}`)
        .send({ leads: [{ phone: '9876543210' }] });

      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({
        added: 1,
        campaign: { id: campaign.id, status: 'PAUSED' },
        campaign_reopened: true,
        campaign_resumed: false,
        resume_blocked_reason: 'DIALER_DISABLED',
      });
    } finally {
      vi.resetModules();
      process.env.DIALER_ENABLED = 'true';
    }
  });

  it('reports an upstream refusal of the caller number, and keeps the leads', async () => {
    const { key, campaign } = await dialable('COMPLETED');
    vi.mocked(voicelinkCallReady).mockRejectedValueOnce(
      new ApiError(502, 'UPSTREAM_ERROR', 'Could not reach the voice platform.'),
    );

    const res = await push(key, campaign.id, { leads: [{ phone: '9876543210' }] });

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      added: 1,
      campaign: { id: campaign.id, status: 'PAUSED' },
      campaign_reopened: true,
      campaign_resumed: false,
      resume_blocked_reason: 'UPSTREAM_ERROR',
    });
    const row = await prisma.campaign.findUniqueOrThrow({ where: { id: campaign.id } });
    expect(row.haltReason).toBe(
      'New leads arrived through the API, but the campaign could not start dialing again: ' +
        'Could not reach the voice platform.',
    );
  });

  it('words an upstream passthrough without the platform\'s own text', async () => {
    const { key, campaign } = await dialable('COMPLETED');
    vi.mocked(voicelinkCallReady).mockRejectedValueOnce(
      new ApiError(400, 'VALIDATION_ERROR', 'VoiceLink add_lead error: did not accepted'),
    );

    const res = await push(key, campaign.id, { leads: [{ phone: '9876543210' }] });

    expect(res.body.data.resume_blocked_reason).toBe('VALIDATION_ERROR');
    const row = await prisma.campaign.findUniqueOrThrow({ where: { id: campaign.id } });
    expect(row.haltReason).toMatch(/^New leads arrived through the API, but .*the voice platform refused/);
    expect(row.haltReason).not.toMatch(/voicelink|vocobase/i);
  });

  it('answers 200 with the leads in when the resume fails unexpectedly', async () => {
    const { key, campaign } = await dialable('COMPLETED');
    // Not an ApiError: a bug or a dropped connection inside the resume. The
    // leads are committed by then, so a 500 would invite a retry that
    // re-opens nothing.
    vi.mocked(voicelinkCallReady).mockRejectedValueOnce(new Error('socket hang up'));

    const res = await push(key, campaign.id, { leads: [{ phone: '9876543210' }] });

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      added: 1,
      campaign: { id: campaign.id, status: 'PAUSED' },
      campaign_reopened: true,
      campaign_resumed: false,
      resume_blocked_reason: 'INTERNAL_ERROR',
    });
    const row = await prisma.campaign.findUniqueOrThrow({ where: { id: campaign.id } });
    expect(row.haltReason).toBe(
      'New leads arrived through the API, but the campaign could not start dialing again. ' +
        'Resume it to try again.',
    );
    expect(row.haltReason).not.toMatch(/socket/);
    expect(await prisma.campaignContact.count({ where: { campaignId: campaign.id } })).toBe(1);
  });

  it('answers 200 with the leads in when the refusal itself cannot be written', async () => {
    const { ws, key, campaign } = await dialable('COMPLETED');
    await prisma.account.update({ where: { id: ws.ownerAccountId }, data: { credits: 0n } });
    // The resume is refused, and then the write that would put the refusal
    // on the campaign page drops too. The leads are committed by then, so
    // this must be the same 200 the refusal alone would be — a 500 here is
    // the exact false "it failed" the catch block exists to avoid. The
    // refusal throws before the resume's own updateMany, so the route's
    // rewrite is the one call this rejection lands on.
    const spy = vi.spyOn(prisma.campaign, 'updateMany').mockRejectedValueOnce(new Error('connection reset'));

    try {
      const res = await push(key, campaign.id, { leads: [{ phone: '9876543210' }] });

      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({
        added: 1,
        campaign: { id: campaign.id, status: 'PAUSED' },
        campaign_reopened: true,
        campaign_resumed: false,
        resume_blocked_reason: 'INSUFFICIENT_CREDITS',
      });
      // The top-up's own sentence stands, since the replacement never landed.
      const row = await prisma.campaign.findUniqueOrThrow({ where: { id: campaign.id } });
      expect(row.haltReason).toBe(REOPENED_HALT_REASON);
      expect(await prisma.campaignContact.count({ where: { campaignId: campaign.id } })).toBe(1);
    } finally {
      spy.mockRestore();
    }
  });

  it('reports no refusal when an operator resumed it first', async () => {
    const { key, campaign } = await dialable('COMPLETED');
    // Between the core's re-open and the push's own resume, a person presses
    // Resume. The push's from-state-guarded write then matches nothing and
    // `resumeCampaign` throws INVALID_CAMPAIGN_TRANSITION, but the row IS
    // running: the push did not resume it, and nothing blocked it either.
    vi.mocked(voicelinkCallReady).mockImplementationOnce(async () => {
      await prisma.campaign.update({
        where: { id: campaign.id },
        data: { status: 'RUNNING', pausedAt: null, haltReason: null },
      });
      return { ready: true, readiness: { state: 'READY', issues: [] } };
    });

    const res = await push(key, campaign.id, { leads: [{ phone: '9876543210' }] });

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      added: 1,
      campaign: { id: campaign.id, status: 'RUNNING' },
      campaign_reopened: true,
      campaign_resumed: false,
      resume_blocked_reason: null,
    });
    // The operator's answer stands: no refusal sentence was written over it.
    const row = await prisma.campaign.findUniqueOrThrow({ where: { id: campaign.id } });
    expect(row.status).toBe('RUNNING');
    expect(row.haltReason).toBeNull();
    await flushNotifications();
    expect(await prisma.notification.count({ where: { type: 'campaign.resumed' } })).toBe(0);
  });

  it('does not overwrite a reason somebody wrote while the resume was being refused', async () => {
    const { key, campaign } = await dialable('COMPLETED');
    vi.mocked(voicelinkCallReady).mockImplementationOnce(async () => {
      // A person pauses it by hand between the re-open and the refusal.
      await prisma.campaign.update({
        where: { id: campaign.id },
        data: { haltReason: 'Paused by alice@pineyard.test.' },
      });
      throw new ApiError(502, 'UPSTREAM_ERROR', 'Could not reach the voice platform.');
    });

    await push(key, campaign.id, { leads: [{ phone: '9876543210' }] });

    const row = await prisma.campaign.findUniqueOrThrow({ where: { id: campaign.id } });
    expect(row.haltReason).toBe('Paused by alice@pineyard.test.');
  });
});
