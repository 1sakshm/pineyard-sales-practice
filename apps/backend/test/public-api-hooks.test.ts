import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import pino from 'pino';
import type { CampaignStatus, CampaignType, Prisma, Workspace } from '@prisma/client';
import { createApp } from '../src/app.js';
import { prisma } from '../src/lib/prisma.js';
import { generateApiKey, generateHookToken } from '../src/lib/apiKeys.js';
import { logger } from '../src/lib/logger.js';
import { REOPENED_HALT_REASON } from '../src/lib/campaignTopup.js';
import { truncateAll } from './setup.js';
import { makeAccount, makeAgent, makeDialable, makeWorkspace } from './helpers.js';
import { voicelinkCallReady } from '../src/adapter/vocobase.js';

/**
 * The secret intake URL, `POST /api/v1/hooks/:token`.
 *
 * The properties it protects: the token alone names the campaign — no header
 * is needed and none changes which campaign it is; a token that resolves to
 * nothing the sender may push into is one plain 404; and once it resolves,
 * the answer is 200 whatever became of the leads, with their fate in the
 * delivery log, because a CRM handed a 4xx retries forever or switches the
 * webhook off. It reads a lead by exactly the rule the keyed route does.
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

const NOT_FOUND = { success: false, error: { code: 'NOT_FOUND', message: 'Not found.' } };

beforeEach(async () => {
  await truncateAll();
  vi.clearAllMocks();
});

async function hookFor(campaignId: string, createdByAccountId: string) {
  const { token, tokenHash, lastFour } = generateHookToken();
  const row = await prisma.campaignLeadHook.create({
    data: { campaignId, tokenHash, lastFour, createdByAccountId },
  });
  return { token, row };
}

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
  const row = await prisma.campaign.create({
    data: { workspaceId: ws.id, name: 'Hook target', status: 'RUNNING', ...campaign },
  });
  const { token, row: hook } = await hookFor(row.id, owner.id);
  return { ws, campaign: row, token, hook };
}

function hook(token: string, body: unknown, target = app) {
  return request(target)
    .post(`/api/v1/hooks/${token}`)
    .send(body as object);
}

function deliveries(campaignId: string) {
  return prisma.leadDelivery.findMany({
    where: { campaignId },
    orderBy: [{ receivedAt: 'desc' }, { id: 'desc' }],
  });
}

function zeroResult(campaign: { id: string; status: string }, error: string) {
  return {
    added: 0,
    duplicates: 0,
    skipped: 0,
    invalid: [],
    campaign: { id: campaign.id, status: campaign.status },
    campaign_reopened: false,
    campaign_resumed: false,
    resume_blocked_reason: null,
    error,
  };
}

const ONE = { leads: [{ phone: '9876543210' }] };

describe('resolving the token', () => {
  it('answers a well-shaped token that names nothing with a plain 404', async () => {
    const res = await hook(generateHookToken().token, ONE);

    expect(res.status).toBe(404);
    expect(res.body).toEqual(NOT_FOUND);
  });

  it('answers a malformed token identically', async () => {
    for (const token of ['nope', 'pineyard_hook_short', generateApiKey().key]) {
      const res = await hook(token, ONE);
      expect(res.status).toBe(404);
      expect(res.body).toEqual(NOT_FOUND);
    }
  });

  it('answers 404 for a campaign whose workspace was deleted, and writes nothing', async () => {
    const { ws, token } = await setup();
    await prisma.workspace.update({ where: { id: ws.id }, data: { deletedAt: new Date() } });

    const res = await hook(token, ONE);

    expect(res.status).toBe(404);
    expect(res.body).toEqual(NOT_FOUND);
    expect(await prisma.contact.count()).toBe(0);
    expect(await prisma.leadDelivery.count()).toBe(0);
  });

  it('answers 404 for a stopped campaign, and says why in its delivery log', async () => {
    const { campaign, token } = await setup({ status: 'STOPPED', stoppedAt: new Date() });

    const res = await hook(token, ONE);

    expect(res.status).toBe(404);
    expect(res.body).toEqual(NOT_FOUND);
    expect(await prisma.contact.count()).toBe(0);
    const [delivery] = await deliveries(campaign.id);
    expect(delivery).toMatchObject({ via: 'HOOK', added: 0, firstReason: 'CAMPAIGN_CONTACTS_LOCKED' });
  });

  it('answers 404 for a stopped campaign relabelled COMPLETED, on the column', async () => {
    const { token } = await setup({ status: 'COMPLETED', stoppedAt: new Date() });

    expect((await hook(token, ONE)).status).toBe(404);
    expect(await prisma.contact.count()).toBe(0);
  });

  it('kills the old token the moment the hook is regenerated', async () => {
    const { campaign, token, hook: row } = await setup();
    const next = generateHookToken();
    await prisma.campaignLeadHook.update({
      where: { id: row.id },
      data: { tokenHash: next.tokenHash, lastFour: next.lastFour },
    });

    const old = await hook(token, ONE);
    expect(old.status).toBe(404);
    expect(old.body).toEqual(NOT_FOUND);

    const fresh = await hook(next.token, ONE);
    expect(fresh.status).toBe(200);
    expect(fresh.body.data).toMatchObject({ added: 1, campaign: { id: campaign.id } });
  });

  it('answers an unknown token 404 whatever the body, before reading it', async () => {
    const res = await request(app)
      .post(`/api/v1/hooks/${generateHookToken().token}`)
      .set('Content-Type', 'application/json')
      .send('{"leads": [');

    expect(res.status).toBe(404);
    expect(res.body).toEqual(NOT_FOUND);
  });
});

/**
 * A webhook sender picks its own content type, and many send JSON as
 * `text/plain` or a form as `application/x-www-form-urlencoded`. The intake
 * URL reads either, and a body it cannot read at all is a logged delivery and
 * a 200 like every other refusal past the token.
 */
describe('what the intake URL reads', () => {
  const FORM_MAPPING = {
    fields: { phone: ['Phone'], name: ['FirstName'] },
    variables: { city: ['mx_City'] },
  };

  it('reads JSON sent under any content type', async () => {
    const { ws, token } = await setup({ leadMapping: CRM_MAPPING });

    const res = await request(app)
      .post(`/api/v1/hooks/${token}`)
      .set('Content-Type', 'text/plain')
      .send(JSON.stringify(fixture));

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ added: 1, invalid: [] });
    expect(res.body.data).not.toHaveProperty('error');
    expect(
      await prisma.contact.count({ where: { workspaceId: ws.id, phone: '+919000000001' } }),
    ).toBe(1);
  });

  it('reads a form post as one flat lead, its fields at the top level', async () => {
    const { ws, campaign, token } = await setup({ leadMapping: FORM_MAPPING });

    const res = await request(app)
      .post(`/api/v1/hooks/${token}`)
      .type('form')
      .send('Phone=%2B91-9000000001&FirstName=Test+Person&mx_City=Pune');

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ added: 1, invalid: [] });
    const contact = await prisma.contact.findUniqueOrThrow({
      where: { workspaceId_phone: { workspaceId: ws.id, phone: '+919000000001' } },
    });
    expect(contact.name).toBe('Test Person');
    expect(contact.metadata).toEqual({ city: 'Pune' });
    const sample = await prisma.campaignLeadSample.findUniqueOrThrow({ where: { campaignId: campaign.id } });
    expect(sample.body).toEqual({ Phone: '+91-9000000001', FirstName: 'Test Person', mx_City: 'Pune' });
  });

  // `curl -d '{...}'` with no -H labels the body a form, and so do no-code
  // tools with the wrong content type picked. Read as a form, the JSON became
  // one meaningless key: NO_LEADS, and that key stored over the sample. The
  // characters a form decodes — `+`, `&`, `=`, `%` — must survive as written.
  it('reads JSON labelled as a form as the JSON it is', async () => {
    const { ws, campaign, token } = await setup({ leadMapping: FORM_MAPPING });
    const body = { Phone: '+91-9000000001', FirstName: 'A&B = 100% C+D', mx_City: 'Pune' };

    const res = await request(app)
      .post(`/api/v1/hooks/${token}`)
      .set('Content-Type', 'application/x-www-form-urlencoded')
      .send(JSON.stringify(body));

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ added: 1, invalid: [] });
    expect(res.body.data).not.toHaveProperty('error');
    const contact = await prisma.contact.findUniqueOrThrow({
      where: { workspaceId_phone: { workspaceId: ws.id, phone: '+919000000001' } },
    });
    expect(contact.name).toBe('A&B = 100% C+D');
    const sample = await prisma.campaignLeadSample.findUniqueOrThrow({ where: { campaignId: campaign.id } });
    expect(sample.body).toEqual(body);
  });

  // The rule covers a list too, and only text that really is JSON: a form
  // whose first key happens to start with `{` is still the form it was.
  it('reads a JSON list labelled as a form as the leads in it', async () => {
    const { ws, token } = await setup({ leadMapping: FORM_MAPPING });
    const res = await request(app)
      .post(`/api/v1/hooks/${token}`)
      .set('Content-Type', 'application/x-www-form-urlencoded')
      .send(JSON.stringify([{ Phone: '+91-9000000001' }, { Phone: '+91-9000000002' }]));

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ added: 2 });
    expect(await prisma.contact.count({ where: { workspaceId: ws.id } })).toBe(2);
  });

  it('keeps a form that only starts like JSON as the form it is', async () => {
    const { ws, token } = await setup({ leadMapping: FORM_MAPPING });
    const res = await request(app)
      .post(`/api/v1/hooks/${token}`)
      .set('Content-Type', 'application/x-www-form-urlencoded')
      .send('{oops=1&Phone=%2B91-9000000001&FirstName=Test+Person');

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ added: 1 });
    const contact = await prisma.contact.findUniqueOrThrow({
      where: { workspaceId_phone: { workspaceId: ws.id, phone: '+919000000001' } },
    });
    expect(contact.name).toBe('Test Person');
  });

  it('logs an empty body as UNSUPPORTED_BODY, answers 200, and keeps the sample it had', async () => {
    const { campaign, token } = await setup({ leadMapping: CRM_MAPPING });
    expect((await hook(token, fixture)).status).toBe(200);
    const before = await prisma.campaignLeadSample.findUniqueOrThrow({ where: { campaignId: campaign.id } });

    const bodies: [string | undefined, string][] = [
      [undefined, ''],
      ['application/json', ''],
      ['application/json', '{}'],
      ['application/json', '[]'],
      ['application/x-www-form-urlencoded', ''],
    ];
    for (const [type, body] of bodies) {
      const req = request(app).post(`/api/v1/hooks/${token}`);
      const res = await (type ? req.set('Content-Type', type).send(body) : req);

      expect(res.status).toBe(200);
      expect(res.body.data).toEqual(zeroResult(campaign, 'UNSUPPORTED_BODY'));
      const [delivery] = await deliveries(campaign.id);
      expect(delivery).toMatchObject({ via: 'HOOK', leads: 0, firstReason: 'UNSUPPORTED_BODY' });
    }

    const after = await prisma.campaignLeadSample.findUniqueOrThrow({ where: { campaignId: campaign.id } });
    expect(after.body).toEqual(before.body);
    expect(after.receivedAt.getTime()).toBe(before.receivedAt.getTime());
  });

  it('logs a body that is not JSON at all as UNSUPPORTED_BODY, with a 200', async () => {
    const { campaign, token } = await setup();

    for (const [type, body] of [
      ['application/json', '{"leads": ['],
      ['text/plain', 'phone 9876543210 please'],
    ]) {
      const res = await request(app).post(`/api/v1/hooks/${token}`).set('Content-Type', type!).send(body);

      expect(res.status).toBe(200);
      expect(res.body.data).toEqual(zeroResult(campaign, 'UNSUPPORTED_BODY'));
    }
    expect(await prisma.contact.count()).toBe(0);
    expect(await prisma.campaignLeadSample.count()).toBe(0);
    expect((await deliveries(campaign.id)).map((row) => row.firstReason)).toEqual([
      'UNSUPPORTED_BODY',
      'UNSUPPORTED_BODY',
    ]);
  });
});

/**
 * Two credentials, two doors, and neither opens the other: a hook token is
 * no API key and an API key is no hook token. A hook token that did open the
 * keyed API would hand whoever holds a CRM's webhook URL the whole
 * workspace's campaigns.
 */
describe('the token and the API key stay apart', () => {
  it('refuses a hook token as a Bearer key on the keyed API with 401', async () => {
    const { token } = await setup();

    const res = await request(app).get('/api/v1/campaigns').set('Authorization', `Bearer ${token}`);

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_API_KEY');
  });

  it('answers a live API key used as the hook path with a plain 404', async () => {
    const { ws } = await setup();
    const key = await keyFor(ws);
    // The key works where it belongs.
    expect((await request(app).get('/api/v1/campaigns').set('Authorization', `Bearer ${key}`)).status).toBe(200);

    const res = await hook(key, ONE);

    expect(res.status).toBe(404);
    expect(res.body).toEqual(NOT_FOUND);
    expect(await prisma.contact.count()).toBe(0);
  });
});

/**
 * The request log through the real `httpLogger`, not `requestPath` on its
 * own: what is asserted is the line a hook request writes, so a later change
 * to the serializers or the mount order that logged `req.url` raw would fail
 * here.
 */
describe('the request log', () => {
  it('writes the hook path as [redacted], never the token', async () => {
    const { token } = await setup();
    const { logger } = await import('../src/lib/logger.js');
    const stream = (logger as unknown as Record<symbol, { write(chunk: string): unknown }>)[
      pino.symbols.streamSym
    ]!;
    const lines: string[] = [];
    const write = vi.spyOn(stream, 'write').mockImplementation((chunk: string) => {
      lines.push(chunk);
      return true;
    });
    const level = logger.level;
    // Silent under test; the request line is written at info.
    logger.level = 'info';

    try {
      expect((await hook(token, ONE)).status).toBe(200);
    } finally {
      logger.level = level;
      write.mockRestore();
    }

    const requestLines = lines.filter((line) => line.includes('/api/v1/hooks/'));
    expect(requestLines.length).toBeGreaterThan(0);
    for (const line of requestLines) {
      expect(line).toContain('/api/v1/hooks/[redacted]');
    }
    expect(lines.join('\n')).not.toContain(token);
    expect(lines.join('\n')).not.toContain(token.slice('pineyard_hook_'.length));
  });
});

describe('a resolved token', () => {
  it('adds leads with no Authorization header, tagged API', async () => {
    const { ws, campaign, token } = await setup();

    const res = await hook(token, { leads: [{ phone: '9876543210', name: 'Ravi' }] });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      success: true,
      data: {
        added: 1,
        duplicates: 0,
        skipped: 0,
        invalid: [],
        campaign: { id: campaign.id, status: 'RUNNING' },
        campaign_reopened: false,
        campaign_resumed: false,
        resume_blocked_reason: null,
      },
    });
    const contact = await prisma.contact.findUniqueOrThrow({
      where: { workspaceId_phone: { workspaceId: ws.id, phone: '+919876543210' } },
    });
    const link = await prisma.campaignContact.findFirstOrThrow({ where: { campaignId: campaign.id } });
    expect(link.contactId).toBe(contact.id);
    expect(link.source).toBe('API');
    const [delivery] = await deliveries(campaign.id);
    expect(delivery).toMatchObject({ via: 'HOOK', leads: 1, added: 1, maskedPhones: ['3210'] });
  });

  it("ignores an API key for another workspace: the token alone names the campaign", async () => {
    const { ws, campaign, token } = await setup();
    const other = await setup({}, 'bob');
    const otherKey = await keyFor(other.ws);

    const res = await hook(token, ONE).set('Authorization', `Bearer ${otherKey}`);

    expect(res.status).toBe(200);
    expect(res.body.data.campaign.id).toBe(campaign.id);
    expect(await prisma.contact.count({ where: { workspaceId: ws.id } })).toBe(1);
    expect(await prisma.contact.count({ where: { workspaceId: other.ws.id } })).toBe(0);
    expect(await prisma.leadDelivery.count({ where: { campaignId: other.campaign.id } })).toBe(0);
  });

  it('reads a mapped campaign\'s CRM webhook body', async () => {
    const { ws, token } = await setup({ leadMapping: CRM_MAPPING });

    const res = await hook(token, fixture);

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ added: 1, skipped: 0, invalid: [] });
    const contact = await prisma.contact.findUniqueOrThrow({
      where: { workspaceId_phone: { workspaceId: ws.id, phone: '+919000000001' } },
    });
    expect(contact.name).toBe('Test Person');
    expect(contact.metadata).toEqual({ crm_id: String(fixture.Current!.ProspectID) });
  });

  it('answers 200 for a lead a skip rule matched, with the delivery logged', async () => {
    const { campaign, token } = await setup({ leadMapping: CRM_MAPPING });
    const flagged = { ...fixture, Current: { ...fixture.Current, DoNotCall: '1' } };

    const res = await hook(token, flagged);

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      added: 0,
      skipped: 1,
      invalid: [{ index: 0, reason: 'SKIPPED_BY_RULE', rule: 0 }],
    });
    const [delivery] = await deliveries(campaign.id);
    expect(delivery).toMatchObject({
      via: 'HOOK',
      leads: 1,
      skipped: 1,
      invalid: 0,
      firstReason: 'SKIPPED_BY_RULE',
    });
  });

  it('answers 200 when every lead is invalid, with the delivery logged', async () => {
    const { campaign, token } = await setup();

    const res = await hook(token, { leads: [{ phone: 'nope' }, { name: 'no phone' }] });

    expect(res.status).toBe(200);
    expect(res.body.data.added).toBe(0);
    expect(res.body.data.invalid).toHaveLength(2);
    const [delivery] = await deliveries(campaign.id);
    expect(delivery).toMatchObject({ via: 'HOOK', leads: 2, invalid: 2 });
    expect(delivery!.firstReason).not.toBeNull();
  });

  it('answers 200 for an inbound-only campaign, with the refusal as the delivery\'s reason', async () => {
    const { campaign, token } = await setup({ type: 'INBOUND' });

    const res = await hook(token, ONE);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true, data: zeroResult(campaign, 'CAMPAIGN_INBOUND_ONLY') });
    expect(await prisma.contact.count()).toBe(0);
    const [delivery] = await deliveries(campaign.id);
    expect(delivery).toMatchObject({
      via: 'HOOK',
      leads: 0,
      added: 0,
      firstReason: 'CAMPAIGN_INBOUND_ONLY',
    });
  });

  it('answers 200 when the stored mapping no longer validates', async () => {
    const { campaign, token } = await setup({ leadMapping: { fields: { phone: [] } } });

    const res = await hook(token, { phone: '9876543210' });

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual(zeroResult(campaign, 'LEAD_MAPPING_INVALID'));
    const [delivery] = await deliveries(campaign.id);
    expect(delivery).toMatchObject({ via: 'HOOK', firstReason: 'LEAD_MAPPING_INVALID' });
  });

  it('answers 200 for a body the fixed format cannot read, and keeps it as the sample', async () => {
    const { campaign, token } = await setup();

    const res = await hook(token, { lead: { phone: '9876543210' } });

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual(zeroResult(campaign, 'VALIDATION_ERROR'));
    const [delivery] = await deliveries(campaign.id);
    expect(delivery).toMatchObject({ via: 'HOOK', firstReason: 'VALIDATION_ERROR' });
    const sample = await prisma.campaignLeadSample.findUniqueOrThrow({
      where: { campaignId: campaign.id },
    });
    expect(sample.body).toEqual({ lead: { phone: '9876543210' } });
  });

  it('takes the same body to the same counts as the keyed route', async () => {
    const { ws, campaign: hooked, token } = await setup({ leadMapping: CRM_MAPPING });
    const key = await keyFor(ws);
    const keyed = await prisma.campaign.create({
      data: { workspaceId: ws.id, name: 'Keyed', status: 'RUNNING', leadMapping: CRM_MAPPING },
    });
    const body = [
      fixture,
      { ...fixture, Current: { ...fixture.Current, Phone: '9000000002', DoNotCall: '1' } },
      { ...fixture, Current: { ...fixture.Current, Phone: 'nope' } },
    ];

    const viaKey = await request(app)
      .post(`/api/v1/campaigns/${keyed.id}/leads`)
      .set('Authorization', `Bearer ${key}`)
      .send(body);
    const viaHook = await hook(token, body);

    expect(viaKey.status).toBe(200);
    expect(viaHook.status).toBe(200);
    const { campaign: a, ...keyedCounts } = viaKey.body.data;
    const { campaign: b, ...hookCounts } = viaHook.body.data;
    expect(a.id).toBe(keyed.id);
    expect(b.id).toBe(hooked.id);
    expect(hookCounts).toEqual(keyedCounts);
    expect(hookCounts).toMatchObject({ added: 1, skipped: 1 });
  });

  it('resumes a dialable COMPLETED campaign the push re-opened', async () => {
    const { ws, campaign, token } = await setup({ status: 'COMPLETED', type: 'OUTBOUND' });
    const agent = await makeAgent(ws, 'Sales');
    await prisma.campaign.update({ where: { id: campaign.id }, data: { agentId: agent.id } });
    await makeDialable(ws, campaign, agent);

    const res = await hook(token, ONE);

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      added: 1,
      campaign: { id: campaign.id, status: 'RUNNING' },
      campaign_reopened: true,
      campaign_resumed: true,
      resume_blocked_reason: null,
    });
  });

  it('reports no refusal when an operator resumed it first', async () => {
    const { ws, campaign, token } = await setup({ status: 'COMPLETED', type: 'OUTBOUND' });
    const agent = await makeAgent(ws, 'Sales');
    await prisma.campaign.update({ where: { id: campaign.id }, data: { agentId: agent.id } });
    await makeDialable(ws, campaign, agent);
    // A person presses Resume between the core's re-open and the push's own
    // attempt. The push's from-state-guarded write matches nothing, but the
    // campaign is running: nothing blocked it, and the push did not do it.
    vi.mocked(voicelinkCallReady).mockImplementationOnce(async () => {
      await prisma.campaign.update({
        where: { id: campaign.id },
        data: { status: 'RUNNING', pausedAt: null, haltReason: null },
      });
      return { ready: true, readiness: { state: 'READY', issues: [] } };
    });

    const res = await hook(token, ONE);

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      added: 1,
      campaign: { id: campaign.id, status: 'RUNNING' },
      campaign_reopened: true,
      campaign_resumed: false,
      resume_blocked_reason: null,
    });
    const row = await prisma.campaign.findUniqueOrThrow({ where: { id: campaign.id } });
    expect(row.haltReason).toBeNull();
  });

  it('answers 200 with the leads in when a refused resume cannot be written down', async () => {
    const { ws, campaign, token } = await setup({ status: 'COMPLETED', type: 'OUTBOUND' });
    const agent = await makeAgent(ws, 'Sales');
    await prisma.campaign.update({ where: { id: campaign.id }, data: { agentId: agent.id } });
    await makeDialable(ws, campaign, agent);
    await prisma.account.update({ where: { id: ws.ownerAccountId }, data: { credits: 0n } });
    // The resume is refused, then the write that would put the refusal on
    // the campaign page drops. The leads are committed by then, so this is
    // the same 200 the refusal alone would be: a 500 here would make the
    // sender retry a body that is already in, and log a failure that was not
    // one. The refusal throws before the resume's own updateMany, so the
    // rewrite is the one call this rejection lands on.
    const spy = vi.spyOn(prisma.campaign, 'updateMany').mockRejectedValueOnce(new Error('connection reset'));

    try {
      const res = await hook(token, ONE);

      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({
        added: 1,
        campaign: { id: campaign.id, status: 'PAUSED' },
        campaign_reopened: true,
        campaign_resumed: false,
        resume_blocked_reason: 'INSUFFICIENT_CREDITS',
      });
      const row = await prisma.campaign.findUniqueOrThrow({ where: { id: campaign.id } });
      expect(row.haltReason).toBe(REOPENED_HALT_REASON);
      expect(await prisma.campaignContact.count({ where: { campaignId: campaign.id } })).toBe(1);
      // One delivery, the real one: no INTERNAL_ERROR row for a push that landed.
      const rows = await deliveries(campaign.id);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ via: 'HOOK', added: 1, firstReason: null });
    } finally {
      spy.mockRestore();
    }
  });

  it('stamps lastUsedAt on first use, and not again within a minute', async () => {
    const { token, hook: row } = await setup();
    expect(row.lastUsedAt).toBeNull();

    expect((await hook(token, ONE)).status).toBe(200);

    // Fire-and-forget in the route, so the stamp may land after the response.
    const first = await vi.waitFor(async () => {
      const r = await prisma.campaignLeadHook.findUniqueOrThrow({ where: { id: row.id } });
      expect(r.lastUsedAt).not.toBeNull();
      return r.lastUsedAt!;
    });

    expect((await hook(token, ONE)).status).toBe(200);
    await new Promise((resolve) => setTimeout(resolve, 100));

    const after = await prisma.campaignLeadHook.findUniqueOrThrow({ where: { id: row.id } });
    expect(after.lastUsedAt!.getTime()).toBe(first.getTime());
  });
});

/**
 * The one answer past the token that is not 200. A failure nobody planned for
 * — the database dropping mid-request — happens before the leads are
 * committed, so a 500 is what makes the sender retry the same body; a 200
 * would tell it the lead had landed when nothing had.
 */
describe('an unexpected failure', () => {
  it('answers 500, logs the delivery as INTERNAL_ERROR, and logs no payload', async () => {
    const { campaign, token } = await setup();
    const failure = vi
      .spyOn(prisma.contact, 'findMany')
      .mockRejectedValueOnce(new Error('connection reset while reading +919876543210 (Ravi)') as never);
    const logged = vi.spyOn(logger, 'error');
    const printed = vi.spyOn(console, 'error');

    try {
      const res = await hook(token, { leads: [{ phone: '9876543210', name: 'Ravi' }] });

      expect(res.status).toBe(500);
      expect(res.body).toEqual({
        success: false,
        error: { code: 'INTERNAL_ERROR', message: expect.any(String) },
      });
      expect(JSON.stringify(res.body)).not.toMatch(/9876543210|Ravi|connection/);
      expect(await prisma.campaignContact.count({ where: { campaignId: campaign.id } })).toBe(0);
      const [delivery] = await deliveries(campaign.id);
      expect(delivery).toMatchObject({ via: 'HOOK', added: 0, firstReason: 'INTERNAL_ERROR' });
      expect(logged).toHaveBeenCalledWith({ campaignId: campaign.id, code: 'Error' }, expect.any(String));
      const lines = JSON.stringify([...logged.mock.calls, ...printed.mock.calls]);
      expect(lines).not.toMatch(/9876543210|Ravi/);
    } finally {
      failure.mockRestore();
      logged.mockRestore();
      printed.mockRestore();
    }
  });

  it('still answers 500 when the delivery cannot be logged either', async () => {
    const { token } = await setup();
    const failure = vi.spyOn(prisma.contact, 'findMany').mockRejectedValueOnce(new Error('down') as never);
    const log = vi.spyOn(prisma.leadDelivery, 'create').mockImplementationOnce((() => {
      throw new Error('down');
    }) as never);

    try {
      expect((await hook(token, ONE)).status).toBe(500);
    } finally {
      failure.mockRestore();
      log.mockRestore();
    }
  });
});

/**
 * The per-address cap in front of the token lookup. A refused token is a 404
 * here, deliberately the same answer a wrong campaign gets, so it is the 404
 * that spends the failure budget, as the 401 does on the keyed side. The two
 * budgets are separate: a hook guesser must not lock a neighbour's keyed
 * integration out, nor a broken key the neighbour's CRM.
 */
describe('the per-address token budget', () => {
  it('turns one address away after too many unknown tokens, and leaves the keyed API alone', async () => {
    const fresh = createApp();
    const { ws } = await setup();
    const key = await keyFor(ws);
    const { token: unknown } = generateHookToken();

    // Sixty refusals are spent; the limiter learns each on the way out, so
    // the sixty-first request is the first it can refuse.
    for (let i = 0; i < 60; i += 1) {
      expect((await hook(unknown, ONE, fresh)).status).toBe(404);
    }
    const blocked = await hook(unknown, ONE, fresh);

    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('RATE_LIMITED');
    // The keyed side keeps its own window.
    const keyed = await request(fresh).get('/api/v1/campaigns').set('Authorization', `Bearer ${key}`);
    expect(keyed.status).toBe(200);
  });

  it('does not spend the token budget on rejected keys, nor the key budget on tokens', async () => {
    const fresh = createApp();
    const { token } = await setup();
    const { token: unknown } = generateHookToken();

    for (let i = 0; i < 60; i += 1) {
      const res = await request(fresh).get('/api/v1/campaigns').set('Authorization', 'Bearer x');
      expect(res.status).toBe(401);
    }
    for (let i = 0; i < 30; i += 1) {
      expect((await hook(unknown, ONE, fresh)).status).toBe(404);
    }
    // The keyed window is closed; the hook's is not, and a real token still lands.
    expect((await request(fresh).get('/api/v1/campaigns').set('Authorization', 'Bearer x')).status).toBe(429);
    expect((await hook(token, ONE, fresh)).status).toBe(200);
  });
});

describe('the per-campaign write budget', () => {
  it('runs out at 120 a minute for one campaign, without touching another', async () => {
    // A fresh app, so both windows are this case's own. Inbound-only, so each
    // request is cheap: resolved, refused, logged.
    const fresh = createApp();
    const { token } = await setup({ type: 'INBOUND' });
    const other = await setup({ type: 'INBOUND' }, 'bob');

    for (let i = 0; i < 120; i += 1) {
      expect((await hook(token, {}, fresh)).status).toBe(200);
    }
    const blocked = await hook(token, {}, fresh);

    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('RATE_LIMITED');
    expect((await hook(other.token, {}, fresh)).status).toBe(200);
  });

  it('bounds a stopped campaign too, before its refusal is logged', async () => {
    // The stop is a 404 and a delivery row; a sender hammering that URL must
    // spend the same per-campaign budget, or each request is a database write.
    const fresh = createApp();
    const { campaign, token } = await setup({ status: 'STOPPED', stoppedAt: new Date() });
    // A stopped campaign's 404 is the same refusal an unknown token gets, so
    // from one address the per-address cap (60) would close the window
    // first. Spread over three addresses, each under that cap, so the
    // per-campaign budget is the one this case exercises.
    fresh.set('trust proxy', 1);
    const from = (i: number) => `10.0.0.${(i % 3) + 1}`;

    for (let i = 0; i < 120; i += 1) {
      expect((await hook(token, ONE, fresh).set('X-Forwarded-For', from(i))).status).toBe(404);
    }
    // The newest row, not the count: the log is pruned to twenty, so after
    // 120 refusals a 121st row would leave the count exactly where it was.
    const [before] = await deliveries(campaign.id);
    const blocked = await hook(token, ONE, fresh).set('X-Forwarded-For', from(120));

    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('RATE_LIMITED');
    const [after] = await deliveries(campaign.id);
    expect(after!.id).toBe(before!.id);
    expect(after!.receivedAt.getTime()).toBe(before!.receivedAt.getTime());
  });
});
