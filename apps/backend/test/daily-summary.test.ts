import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { Campaign, CampaignStatus, Workspace } from '@prisma/client';

/**
 * The day-end summary: what one campaign did today, in its own timezone,
 * delivered as an in-app notification — on a schedule, at most once per local
 * day, or on demand.
 */
vi.mock('../src/adapter/vocobase.js', () => ({
  voicelinkCallReady: vi.fn(),
  startCall: vi.fn(),
  getConcurrency: vi.fn(),
  getCall: vi.fn(),
}));

const { createApp } = await import('../src/app.js');
const { prisma } = await import('../src/lib/prisma.js');
const { flushNotifications } = await import('../src/lib/notify.js');
const { toInternalCredits } = await import('../src/lib/credits.js');
const { buildDailySummary, sendDailySummary, runDailySummaryPass } = await import(
  '../src/services/dailySummary.js'
);
const { truncateAll } = await import('./setup.js');
const { addMember, as, makeAccount, makeWorkspace } = await import('./helpers.js');

const app = createApp();
const ALICE = as('user_alice', 'alice@pineyard.test');

/** 19:30 in India on 29 September. */
const NOW = new Date('2026-09-29T14:00:00.000Z');
/** Earlier today, local. */
const TODAY = new Date('2026-09-29T06:00:00.000Z');
/** 00:30 local on the 29th — still the 28th in UTC. */
const JUST_AFTER_MIDNIGHT = new Date('2026-09-28T19:00:00.000Z');
/** 23:30 local on the 28th. */
const YESTERDAY = new Date('2026-09-28T18:00:00.000Z');

/**
 * Makes every notification insert fail, in Postgres itself — so the failure
 * reaches whatever transaction the insert is part of, the way a real one
 * would, rather than a mock that only one call site can see.
 */
async function breakNotifications() {
  await prisma.$executeRawUnsafe(
    `CREATE OR REPLACE FUNCTION test_refuse_notification() RETURNS trigger AS $$
     BEGIN RAISE EXCEPTION 'notifications are down'; END $$ LANGUAGE plpgsql`,
  );
  await prisma.$executeRawUnsafe(
    `CREATE TRIGGER test_refuse_notification BEFORE INSERT ON "Notification"
     FOR EACH ROW EXECUTE FUNCTION test_refuse_notification()`,
  );
}

async function mendNotifications() {
  await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS test_refuse_notification ON "Notification"`);
  await prisma.$executeRawUnsafe(`DROP FUNCTION IF EXISTS test_refuse_notification()`);
}

beforeEach(async () => {
  await mendNotifications();
  await truncateAll();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(async () => {
  await flushNotifications();
  await mendNotifications();
  vi.restoreAllMocks();
});

let seq = 0;

async function setup(fields: Partial<Campaign> = {}) {
  const alice = await makeAccount('alice');
  const ws = await makeWorkspace(alice, 'Moomba');
  const campaign = await prisma.campaign.create({
    data: {
      workspaceId: ws.id,
      name: 'Outbound',
      status: 'RUNNING',
      timezone: 'Asia/Kolkata',
      leadBucketKey: 'disposition',
      wonBuckets: ['HOT', 'WARM'],
      ...fields,
    },
  });
  return { alice, ws, campaign };
}

async function lead(ws: Workspace, campaign: Campaign) {
  seq += 1;
  const contact = await prisma.contact.create({
    data: { workspaceId: ws.id, phone: `+9198765${String(10000 + seq).padStart(5, '0')}` },
  });
  return prisma.campaignContact.create({ data: { campaignId: campaign.id, contactId: contact.id } });
}

async function dial(
  ws: Workspace,
  accountId: string,
  cc: { id: string; campaignId: string },
  attemptNo: number,
  at: Date,
  fields: { disposition?: string; bucket?: string; refused?: boolean; spend?: string } = {},
) {
  const attempt = await prisma.callAttempt.create({
    data: {
      workspaceId: ws.id,
      accountId,
      campaignId: cc.campaignId,
      campaignContactId: cc.id,
      attemptNo,
      startedAt: at,
      resolvedAt: at,
      status: fields.refused ? 'FAILED' : 'COMPLETED',
      launchError: fields.refused ? 'refused' : null,
      disposition: fields.refused ? null : (fields.disposition ?? 'completed'),
      durationSecs: 60,
      extraction: fields.bucket ? { disposition: fields.bucket } : undefined,
    },
  });
  if (fields.spend) {
    await prisma.creditTransaction.create({
      data: {
        accountId,
        workspaceId: ws.id,
        callAttemptId: attempt.id,
        amount: -toInternalCredits(fields.spend),
        type: 'CALL_USAGE',
        reference: attempt.id,
      },
    });
  }
  return attempt;
}

/** A day of dialling with every case the stats have to tell apart. */
async function seedDay() {
  const ctx = await setup();
  const { alice, ws, campaign } = ctx;

  // A: first dialled yesterday, reached today as HOT — dialled, not fresh, won.
  const a = await lead(ws, campaign);
  await dial(ws, alice.id, a, 1, YESTERDAY, { disposition: 'no_answer', spend: '10' });
  await dial(ws, alice.id, a, 2, TODAY, { bucket: 'HOT', spend: '1.5' });

  // B: first dial today, WARM — fresh and won.
  const b = await lead(ws, campaign);
  await dial(ws, alice.id, b, 1, TODAY, { bucket: 'WARM', spend: '2.25' });

  // C: first dial just after local midnight, unanswered — fresh, not picked up.
  const c = await lead(ws, campaign);
  await dial(ws, alice.id, c, 1, JUST_AFTER_MIDNIGHT, { disposition: 'no_answer' });

  // D: only dialled yesterday.
  const d = await lead(ws, campaign);
  await dial(ws, alice.id, d, 1, YESTERDAY, { disposition: 'no_answer' });

  // E: a refused claim today is not a dial.
  const e = await lead(ws, campaign);
  await dial(ws, alice.id, e, 1, YESTERDAY, { disposition: 'no_answer' });
  await dial(ws, alice.id, e, 2, TODAY, { refused: true });

  // F: first dial today, COLD — fresh and picked up, not won.
  const f = await lead(ws, campaign);
  await dial(ws, alice.id, f, 1, TODAY, { bucket: 'COLD' });

  return ctx;
}

describe('buildDailySummary', () => {
  it('counts today in the campaign’s own timezone', async () => {
    const { ws, campaign } = await seedDay();

    const summary = await buildDailySummary(ws.id, campaign.id, NOW);

    expect(summary.localDate).toBe('2026-09-29');
    expect(summary.stats).toMatchObject({
      leadsDialled: 4,
      // B, C and F; A was first dialled yesterday.
      fresh: 3,
      pickedUp: 3,
      won: 2,
      spendCredits: 3.75,
    });
    expect(summary.stats.wonByTier).toEqual([
      { key: 'hot', name: 'HOT', count: 1 },
      { key: 'warm', name: 'WARM', count: 1 },
    ]);
    expect(summary.title).toBe('Outbound · day-end summary');
    expect(summary.body).toBe(
      'Today: 4 leads dialled (3 fresh), 3 picked up, 2 won (HOT 1, WARM 1), 3.75 credits.',
    );
  });

  it('refuses an inbound-only campaign, even one whose callers are on the Leads page', async () => {
    const { ws, campaign } = await setup({ type: 'INBOUND' });
    const cc = await lead(ws, campaign);
    await prisma.campaignInboundCall.create({
      data: {
        campaignId: campaign.id,
        campaignContactId: cc.id,
        workspaceId: ws.id,
        phoneNumberId: 'pn_help',
        fromNumber: '+919000000001',
        arrivedAt: TODAY,
        endedAt: new Date(TODAY.getTime() + 60_000),
        durationSecs: 60,
        extraction: { disposition: 'HOT' },
      },
    });

    await expect(buildDailySummary(ws.id, campaign.id, NOW)).rejects.toThrow(/not a dialling campaign/);
  });

  it('counts a lead won twice today once, under its best tier', async () => {
    const { alice, ws, campaign } = await setup();
    const a = await lead(ws, campaign);
    await dial(ws, alice.id, a, 1, TODAY, { bucket: 'WARM' });
    await dial(ws, alice.id, a, 2, NOW, { bucket: 'HOT' });

    const summary = await buildDailySummary(ws.id, campaign.id, NOW);

    expect(summary.stats.won).toBe(1);
    expect(summary.stats.wonByTier).toEqual([{ key: 'hot', name: 'HOT', count: 1 }]);
    expect(summary.body).toBe('Today: 1 lead dialled (1 fresh), 1 picked up, 1 won (HOT 1), 0 credits.');
  });

  it('leaves the won clause out when the campaign sorts no leads', async () => {
    const { alice, ws, campaign } = await setup({ leadBucketKey: null, wonBuckets: [] });
    const a = await lead(ws, campaign);
    await dial(ws, alice.id, a, 1, TODAY, { spend: '0.333' });

    const summary = await buildDailySummary(ws.id, campaign.id, NOW);

    expect(summary.body).toBe('Today: 1 lead dialled (1 fresh), 1 picked up, 0.33 credits.');
  });

  it('says nothing was dialled on a quiet day', async () => {
    const { ws, campaign } = await setup();

    const summary = await buildDailySummary(ws.id, campaign.id, NOW);

    expect(summary.body).toBe('Today: 0 leads dialled (0 fresh), 0 picked up, 0 won, 0 credits.');
  });
});

describe('sendDailySummary', () => {
  const notifications = (workspaceId: string) =>
    prisma.notification.findMany({ where: { workspaceId, type: 'campaign.daily_summary' } });

  it('notifies every member with a link to the analytics tab, and records the send', async () => {
    const { ws, campaign } = await seedDay();

    const result = await sendDailySummary({ workspaceId: ws.id, campaignId: campaign.id }, 'SCHEDULED', NOW);
    await flushNotifications();

    expect(result).toMatchObject({ delivery: 'sent', sentAt: NOW.toISOString() });
    const [n] = await notifications(ws.id);
    expect(n).toMatchObject({
      scope: 'ALL_MEMBERS',
      title: 'Outbound · day-end summary',
      body: 'Today: 4 leads dialled (3 fresh), 3 picked up, 2 won (HOT 1, WARM 1), 3.75 credits.',
      href: `/campaigns/${campaign.id}?tab=analytics`,
    });
    expect(
      await prisma.campaignDailySummary.findMany({ where: { campaignId: campaign.id } }),
    ).toMatchObject([{ localDate: '2026-09-29', trigger: 'SCHEDULED' }]);
  });

  it('sends a scheduled summary at most once per local day', async () => {
    const { ws, campaign } = await setup();

    await sendDailySummary({ workspaceId: ws.id, campaignId: campaign.id }, 'SCHEDULED', NOW);
    const again = await sendDailySummary(
      { workspaceId: ws.id, campaignId: campaign.id },
      'SCHEDULED',
      new Date(NOW.getTime() + 60 * 60_000),
    );
    await flushNotifications();

    expect(again).toMatchObject({ delivery: 'sent', skipped: true, sentAt: NOW.toISOString() });
    expect(await notifications(ws.id)).toHaveLength(1);
  });

  it('sends once when two scheduled sends for the same day overlap', async () => {
    // Two worker processes ticking on the same quarter-hour.
    const { ws, campaign } = await seedDay();
    const target = { workspaceId: ws.id, campaignId: campaign.id };

    const results = await Promise.all([
      sendDailySummary(target, 'SCHEDULED', NOW),
      sendDailySummary(target, 'SCHEDULED', new Date(NOW.getTime() + 1000)),
      sendDailySummary(target, 'SCHEDULED', new Date(NOW.getTime() + 2000)),
    ]);
    await flushNotifications();

    expect(results.filter((r) => !r.skipped)).toHaveLength(1);
    expect(results.every((r) => r.delivery === 'sent')).toBe(true);
    expect(await notifications(ws.id)).toHaveLength(1);
    expect(await prisma.campaignDailySummary.count({ where: { campaignId: campaign.id } })).toBe(1);
  });

  it('sends a manual summary every time it is asked, keeping one row', async () => {
    const { ws, campaign } = await setup();
    const later = new Date(NOW.getTime() + 10 * 60_000);

    await sendDailySummary({ workspaceId: ws.id, campaignId: campaign.id }, 'SCHEDULED', NOW);
    await sendDailySummary({ workspaceId: ws.id, campaignId: campaign.id }, 'MANUAL', NOW);
    const second = await sendDailySummary({ workspaceId: ws.id, campaignId: campaign.id }, 'MANUAL', later);
    await flushNotifications();

    expect(second).toEqual({ delivery: 'sent', sentAt: later.toISOString() });
    expect(await notifications(ws.id)).toHaveLength(3);
    const manual = await prisma.campaignDailySummary.findMany({
      where: { campaignId: campaign.id, trigger: 'MANUAL' },
    });
    expect(manual).toHaveLength(1);
    expect(manual[0]!.createdAt.toISOString()).toBe(later.toISOString());
  });

  it('reports a summary it could not build as failed, and leaves the day open', async () => {
    const { campaign } = await setup();
    const other = await makeWorkspace(await makeAccount('bob'), 'Other');

    const result = await sendDailySummary({ workspaceId: other.id, campaignId: campaign.id }, 'SCHEDULED', NOW);

    expect(result).toEqual({ delivery: 'failed', sentAt: null });
    expect(await prisma.campaignDailySummary.count()).toBe(0);
    expect(await prisma.notification.count()).toBe(0);
  });
});

describe('a summary whose notification cannot be written', () => {
  it('reports a scheduled send as failed and gives the day back', async () => {
    const { ws, campaign } = await seedDay();
    await breakNotifications();

    const result = await sendDailySummary({ workspaceId: ws.id, campaignId: campaign.id }, 'SCHEDULED', NOW);
    await flushNotifications();

    expect(result).toEqual({ delivery: 'failed', sentAt: null });
    expect(await prisma.campaignDailySummary.count()).toBe(0);
  });

  it('is sent by the next pass once notifications work again', async () => {
    await setup({ insightConfig: { dailySummary: { enabled: true, hour: 19 } } });
    await breakNotifications();

    expect(await runDailySummaryPass(NOW)).toMatchObject({ sent: 0, failed: 1 });

    await mendNotifications();
    expect(await runDailySummaryPass(new Date(NOW.getTime() + 15 * 60_000))).toMatchObject({ sent: 1, failed: 0 });
    await flushNotifications();
    expect(await prisma.notification.count({ where: { type: 'campaign.daily_summary' } })).toBe(1);
  });

  it('answers "send now" with a failed delivery, and records no send', async () => {
    const { ws, campaign } = await seedDay();
    await breakNotifications();

    const res = await request(app).post(`/api/workspaces/${ws.id}/campaigns/${campaign.id}/daily-summary`).set(...ALICE);
    await flushNotifications();

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ delivery: 'failed', sentAt: null });
    expect(await prisma.campaignDailySummary.count({ where: { trigger: 'MANUAL' } })).toBe(0);
  });
});

describe('a deleted workspace', () => {
  it.each<'SCHEDULED' | 'MANUAL'>(['SCHEDULED', 'MANUAL'])('gets no %s summary', async (trigger) => {
    const { ws, campaign } = await seedDay();
    await prisma.workspace.update({ where: { id: ws.id }, data: { deletedAt: YESTERDAY } });

    const result = await sendDailySummary({ workspaceId: ws.id, campaignId: campaign.id }, trigger, NOW);
    await flushNotifications();

    expect(result).toEqual({ delivery: 'failed', sentAt: null });
    expect(await prisma.notification.count()).toBe(0);
    expect(await prisma.campaignDailySummary.count()).toBe(0);
  });

  it('is refused on "send now" by the membership guard, before anything is built', async () => {
    const { ws, campaign } = await setup();
    await prisma.workspace.update({ where: { id: ws.id }, data: { deletedAt: YESTERDAY } });

    const res = await request(app).post(`/api/workspaces/${ws.id}/campaigns/${campaign.id}/daily-summary`).set(...ALICE);
    await flushNotifications();

    expect(res.status).toBe(403);
    expect(await prisma.notification.count()).toBe(0);
    expect(await prisma.campaignDailySummary.count()).toBe(0);
  });
});

describe('a scheduled summary that cannot be built', () => {
  it('gives the day back, so a later pass can try again', async () => {
    // An inbound-only campaign has no dialling to summarise: the build refuses
    // it after the day was claimed, and the claim must not outlive the refusal.
    const { ws, campaign } = await setup({ type: 'INBOUND' });

    const result = await sendDailySummary({ workspaceId: ws.id, campaignId: campaign.id }, 'SCHEDULED', NOW);

    expect(result).toEqual({ delivery: 'failed', sentAt: null });
    expect(await prisma.campaignDailySummary.count()).toBe(0);
  });
});

describe('runDailySummaryPass', () => {
  const at19 = { dailySummary: { enabled: true, hour: 19 } };
  const sent = async () => {
    await flushNotifications();
    return prisma.notification.count({ where: { type: 'campaign.daily_summary' } });
  };

  it('sends once the local hour is reached, and only once that day', async () => {
    await setup({ insightConfig: at19 });

    expect(await runDailySummaryPass(NOW)).toMatchObject({ sent: 1 });
    expect(await runDailySummaryPass(new Date(NOW.getTime() + 15 * 60_000))).toMatchObject({ sent: 0 });
    expect(await sent()).toBe(1);
  });

  it('skips a pass that starts while another is running in the same process', async () => {
    // The in-process guard: the second call returns at once, having read
    // nothing. What stops a second PROCESS is the unique row, tested below.
    await setup({ insightConfig: at19 });

    const [a, b] = await Promise.all([runDailySummaryPass(NOW), runDailySummaryPass(NOW)]);

    expect(b).toEqual({ considered: 0, sent: 0, failed: 0, skipped: true });
    expect(a.sent).toBe(1);
    expect(await sent()).toBe(1);
  });

  it('sends once when another process’s pass read the day as open before this one claimed it', async () => {
    // Two processes, each with its own in-process guard, ticking on the same
    // quarter-hour: B read "nothing sent today" before A wrote its row. Played
    // step by step so the only thing between B and a second notification is
    // the unique row — the guard is not involved, A has finished.
    const { campaign } = await setup({ insightConfig: at19 });

    expect(await runDailySummaryPass(NOW)).toMatchObject({ sent: 1 });
    const done = vi.spyOn(prisma.campaignDailySummary, 'findMany').mockResolvedValueOnce([]);

    const b = await runDailySummaryPass(new Date(NOW.getTime() + 1000));

    expect(done).toHaveBeenCalledTimes(1);
    expect(b).toMatchObject({ considered: 1, sent: 0, failed: 0 });
    expect(await sent()).toBe(1);
    expect(await prisma.campaignDailySummary.count({ where: { campaignId: campaign.id } })).toBe(1);
  });

  it('keys the day by the campaign’s local date, not UTC', async () => {
    // 05:00 in India on the 29th is still the 28th in UTC; a summary at hour 5
    // sent then is the 29th's, and a pass later that local day sends nothing.
    const { campaign } = await setup({ insightConfig: { dailySummary: { enabled: true, hour: 5 } } });

    await runDailySummaryPass(new Date('2026-09-28T23:30:00.000Z'));
    await runDailySummaryPass(NOW);

    expect(await sent()).toBe(1);
    expect(
      (await prisma.campaignDailySummary.findFirstOrThrow({ where: { campaignId: campaign.id } })).localDate,
    ).toBe('2026-09-29');
  });

  it('summarises the day that just ended when the hour is midnight', async () => {
    // Hour 0 is due the moment a local day starts, when that day is empty. The
    // day worth reading is the one that just ended: at 00:30 on the 29th, the
    // 28th — A, D and E's first dials, none answered, A's 10 credits.
    const { campaign } = await seedDay();
    await prisma.campaign.update({
      where: { id: campaign.id },
      data: { insightConfig: { dailySummary: { enabled: true, hour: 0 } } },
    });

    expect(await runDailySummaryPass(JUST_AFTER_MIDNIGHT)).toMatchObject({ sent: 1 });
    expect(await runDailySummaryPass(NOW)).toMatchObject({ sent: 0 });

    expect(await sent()).toBe(1);
    expect(await prisma.notification.findFirstOrThrow({ where: { type: 'campaign.daily_summary' } })).toMatchObject({
      body: 'Yesterday: 3 leads dialled (3 fresh), 0 picked up, 0 won, 10 credits.',
    });
    expect(
      (await prisma.campaignDailySummary.findFirstOrThrow({ where: { campaignId: campaign.id } })).localDate,
    ).toBe('2026-09-28');
  });

  it('sends again the next local day', async () => {
    await setup({ insightConfig: at19 });

    await runDailySummaryPass(NOW);
    await runDailySummaryPass(new Date(NOW.getTime() + 24 * 60 * 60_000));

    expect(await sent()).toBe(2);
  });

  it('waits for the configured hour', async () => {
    await setup({ insightConfig: { dailySummary: { enabled: true, hour: 20 } } });

    expect(await runDailySummaryPass(NOW)).toMatchObject({ sent: 0 });
    expect(await sent()).toBe(0);
  });

  it('reads the hour in the campaign’s timezone', async () => {
    // 10:00 in New York.
    await setup({ timezone: 'America/New_York', insightConfig: at19 });
    await runDailySummaryPass(NOW);
    expect(await sent()).toBe(0);

    await truncateAll();
    const { campaign } = await setup({
      timezone: 'America/New_York',
      insightConfig: { dailySummary: { enabled: true, hour: 9 } },
    });
    await runDailySummaryPass(NOW);
    expect(await sent()).toBe(1);
    expect((await prisma.campaignDailySummary.findFirstOrThrow({ where: { campaignId: campaign.id } })).localDate).toBe(
      '2026-09-29',
    );
  });

  it('defaults a campaign with no timezone to India', async () => {
    await setup({ timezone: null, insightConfig: at19 });

    await runDailySummaryPass(NOW);

    expect(await sent()).toBe(1);
  });

  it('skips a campaign whose summary is off or was never configured', async () => {
    await setup({ insightConfig: { dailySummary: { enabled: false, hour: 0 } } });
    await prisma.campaign.create({
      data: { workspaceId: (await prisma.workspace.findFirstOrThrow()).id, name: 'Plain', status: 'RUNNING' },
    });

    await runDailySummaryPass(NOW);

    expect(await sent()).toBe(0);
  });

  it.each<[CampaignStatus, number]>([
    ['RUNNING', 1],
    ['PAUSED', 1],
    ['CREDIT_EXHAUSTED', 1],
    ['DRAFT', 0],
    ['COMPLETED', 0],
    ['STOPPED', 0],
  ])('on a %s campaign sends %i', async (status, expected) => {
    await setup({ status, insightConfig: at19 });

    await runDailySummaryPass(NOW);

    expect(await sent()).toBe(expected);
  });

  it.each<CampaignStatus>(['RUNNING', 'PAUSED', 'CREDIT_EXHAUSTED'])(
    'never sends for a %s campaign of a deleted workspace',
    async (status) => {
      // Deleting a workspace leaves a paused or credit-exhausted campaign in
      // that status — neither blocks the delete — and a pass that did not look
      // at the workspace would notify its former members every day, forever.
      const { ws } = await setup({ status, insightConfig: at19 });
      await prisma.workspace.update({ where: { id: ws.id }, data: { deletedAt: YESTERDAY } });

      expect(await runDailySummaryPass(NOW)).toMatchObject({ considered: 0, sent: 0 });
      expect(await sent()).toBe(0);
      expect(await prisma.campaignDailySummary.count()).toBe(0);
    },
  );
});

describe('POST /campaigns/:cid/daily-summary', () => {
  const post = (ws: string, id: string, who = ALICE) =>
    request(app).post(`/api/workspaces/${ws}/campaigns/${id}/daily-summary`).set(...who);

  it('sends today’s summary now and says so', async () => {
    const { ws, campaign } = await seedDay();

    const res = await post(ws.id, campaign.id);
    await flushNotifications();

    expect(res.status).toBe(200);
    expect(res.body.data.delivery).toBe('sent');
    expect(typeof res.body.data.sentAt).toBe('string');
    const n = await prisma.notification.findFirstOrThrow({ where: { type: 'campaign.daily_summary' } });
    expect(n.href).toBe(`/campaigns/${campaign.id}?tab=analytics`);
    expect(await prisma.campaignDailySummary.count({ where: { trigger: 'MANUAL' } })).toBe(1);
  });

  it('answers every click of a double click', async () => {
    // Both requests find no MANUAL row for today and both try to write one.
    const { ws, campaign } = await setup();

    const results = await Promise.all([post(ws.id, campaign.id), post(ws.id, campaign.id), post(ws.id, campaign.id)]);
    await flushNotifications();

    expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(results.map((r) => r.body.data.delivery)).toEqual(['sent', 'sent', 'sent']);
    expect(await prisma.campaignDailySummary.count({ where: { trigger: 'MANUAL' } })).toBe(1);
  });

  it('is ADMIN only', async () => {
    const { ws, campaign } = await setup();
    await addMember(ws, await makeAccount('bob'), 'MEMBER');

    const res = await post(ws.id, campaign.id, as('user_bob', 'bob@pineyard.test'));

    expect(res.status).toBe(403);
    expect(await prisma.notification.count()).toBe(0);
  });

  it('is a 404 for another workspace’s campaign', async () => {
    const { campaign } = await setup();
    const bob = await makeAccount('bob');
    const other = await makeWorkspace(bob, 'Other');

    const res = await post(other.id, campaign.id, as('user_bob', 'bob@pineyard.test'));

    expect(res.status).toBe(404);
  });
});

/**
 * The schedule reaches the pass. Registration itself (id and interval) is
 * `test/queue-repeatable.test.ts`'s; this is the other half — that the job it
 * registers is one the maintenance worker answers by sending.
 */
describe('the schedule', () => {
  it('runs a pass when the maintenance worker receives the daily-summary job', async () => {
    // Hour 0: due whatever the wall clock says, since the worker passes no clock.
    await setup({ insightConfig: { dailySummary: { enabled: true, hour: 0 } } });
    const { dispatch } = await import('../src/lib/queue/workers/maintenance.worker.js');

    await dispatch('daily-summary');
    await flushNotifications();

    expect(await prisma.notification.count({ where: { type: 'campaign.daily_summary' } })).toBe(1);
    expect(await prisma.campaignDailySummary.count({ where: { trigger: 'SCHEDULED' } })).toBe(1);
  });
});
