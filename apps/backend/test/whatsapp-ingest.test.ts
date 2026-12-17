import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';

/**
 * WhatsApp messages the voice platform reports, recorded one row per message.
 *
 * Three events describe one message — sent, failed, status_updated — and they
 * can arrive twice, out of order, and at first without the provider's message
 * id. What these cases pin is that all of that lands on one row whose outcome
 * is the newest event's, and that a retried older delivery never rolls it back.
 */
vi.mock('../src/adapter/vocobase.js', () => ({
  voicelinkCallReady: vi.fn(),
  startCall: vi.fn(),
  getConcurrency: vi.fn(),
  getCall: vi.fn(),
}));

const SECRET = 'w'.repeat(48);
process.env.VOCOBASE_WEBHOOK_SECRET = SECRET;

const { createApp } = await import('../src/app.js');
const { prisma } = await import('../src/lib/prisma.js');
const { signWebhook } = await import('../src/lib/webhookSignature.js');
const { HANDLED_WEBHOOK_EVENTS, processWebhookEvent } = await import('../src/services/webhookOutcome.js');
const { handleWhatsappEvent } = await import('../src/services/whatsappIngest.js');
const { webhookProcessingQueue } = await import('../src/lib/queue/queues.js');
const { truncateAll } = await import('./setup.js');
const { makeAccount, makeWorkspace } = await import('./helpers.js');
const { drainWebhooks, clearWebhooks, closeWebhookQueue } = await import('./webhook-pass.js');
const { WhatsappNotCorrelatedError, WHATSAPP_CORRELATION_WINDOW_MS, WHATSAPP_JOB_OPTIONS } = await import(
  '../src/services/whatsappIngest.js'
);
const { runWebhookJob, logWebhookFailure } = await import('../src/lib/queue/workers/webhook-processing.worker.js');

const app = createApp();

const RECEIVED = new Date('2026-09-29T10:00:00.000Z');

function data(over: Record<string, unknown> = {}) {
  return {
    message_id: 'wamid.1',
    session_id: 'sess_1',
    to_number: '+919876543210',
    template_ref: 'rate_list',
    status: 'SENT',
    provider: 'gupshup',
    ts: '2026-09-29T09:00:00.000Z',
    ...over,
  };
}

const rows = () => prisma.whatsappMessage.findMany({ orderBy: { createdAt: 'asc' } });

let fx: { accountId: string; workspaceId: string };

/** A dial of ours whose upstream session is `sessionId`. */
async function ourCall(sessionId: string) {
  return prisma.callAttempt.create({
    data: {
      workspaceId: fx.workspaceId,
      accountId: fx.accountId,
      attemptNo: 1,
      upstreamSessionId: sessionId,
    },
  });
}

/** An inbound call of ours, whose session id is only stamped at settle. */
async function ourInboundCall(sessionId: string | null) {
  const campaign = await prisma.campaign.create({
    data: { workspaceId: fx.workspaceId, name: 'Inbound', status: 'RUNNING', type: 'INBOUND' },
  });
  return prisma.campaignInboundCall.create({
    data: {
      campaignId: campaign.id,
      workspaceId: fx.workspaceId,
      phoneNumberId: 'did-1',
      fromNumber: '+919000000001',
      upstreamSessionId: sessionId,
    },
  });
}

/** Everything written to the console, arguments included, as one string. */
function consoleText(...spies: { mock: { calls: unknown[][] } }[]): string {
  return JSON.stringify(spies.flatMap((spy) => spy.mock.calls), (_k, v) => (v instanceof Error ? v.message : v));
}

beforeEach(async () => {
  await truncateAll();
  await clearWebhooks();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
  const account = await makeAccount('owner');
  const ws = await makeWorkspace(account, 'Mine');
  fx = { accountId: account.id, workspaceId: ws.id };
  await ourCall('sess_1');
});

afterEach(async () => {
  await truncateAll();
  vi.restoreAllMocks();
});

afterAll(closeWebhookQueue);

describe('handleWhatsappEvent', () => {
  it('records a sent message', async () => {
    await handleWhatsappEvent('whatsapp.message.sent', data(), RECEIVED);

    const [row] = await rows();
    expect(row).toMatchObject({
      dedupeKey: 'wamid.1',
      messageId: 'wamid.1',
      upstreamSessionId: 'sess_1',
      toNumber: '+919876543210',
      templateRef: 'rate_list',
      provider: 'gupshup',
      outcome: 'SENT',
      errorCode: null,
    });
    expect(row!.eventAt.toISOString()).toBe('2026-09-29T09:00:00.000Z');
  });

  it('updates the row when a newer event for the same message arrives', async () => {
    await handleWhatsappEvent('whatsapp.message.sent', data(), RECEIVED);
    await handleWhatsappEvent(
      'whatsapp.message.status_updated',
      data({ status: 'FAILED', error_code: 131026, ts: '2026-09-29T09:05:00.000Z' }),
      RECEIVED,
    );

    const all = await rows();
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ outcome: 'FAILED', errorCode: '131026' });
    expect(all[0]!.eventAt.toISOString()).toBe('2026-09-29T09:05:00.000Z');
  });

  it('ignores an older event that arrives after a newer one', async () => {
    await handleWhatsappEvent(
      'whatsapp.message.failed',
      data({ status: 'FAILED', ts: '2026-09-29T09:05:00.000Z' }),
      RECEIVED,
    );
    // A retried delivery of the earlier "sent": it must not roll the failure back.
    await handleWhatsappEvent('whatsapp.message.sent', data(), RECEIVED);

    const all = await rows();
    expect(all).toHaveLength(1);
    expect(all[0]!.outcome).toBe('FAILED');
    expect(all[0]!.eventAt.toISOString()).toBe('2026-09-29T09:05:00.000Z');
  });

  it('treats delivered and read as sent', async () => {
    await handleWhatsappEvent('whatsapp.message.status_updated', data({ status: 'DELIVERED' }), RECEIVED);
    await handleWhatsappEvent(
      'whatsapp.message.status_updated',
      data({ status: 'READ', ts: '2026-09-29T09:01:00.000Z' }),
      RECEIVED,
    );

    const all = await rows();
    expect(all).toHaveLength(1);
    expect(all[0]!.outcome).toBe('SENT');
  });

  it('records a skipped message', async () => {
    await handleWhatsappEvent(
      'whatsapp.message.status_updated',
      data({ message_id: null, status: 'SKIPPED' }),
      RECEIVED,
    );

    const [row] = await rows();
    expect(row).toMatchObject({
      outcome: 'SKIPPED',
      messageId: null,
      dedupeKey: 'sess_1|rate_list|+919876543210',
    });
  });

  it('maps the failed event to FAILED whatever its status says', async () => {
    await handleWhatsappEvent('whatsapp.message.failed', data({ status: 'QUEUED' }), RECEIVED);

    expect((await rows())[0]!.outcome).toBe('FAILED');
  });

  it('adopts the row an event without a message id wrote, once the id arrives', async () => {
    await handleWhatsappEvent(
      'whatsapp.message.status_updated',
      data({ message_id: null, status: 'QUEUED', ts: '2026-09-29T08:59:00.000Z' }),
      RECEIVED,
    );
    await handleWhatsappEvent('whatsapp.message.sent', data(), RECEIVED);

    const all = await rows();
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ dedupeKey: 'wamid.1', messageId: 'wamid.1', outcome: 'SENT' });
  });

  it('lands an older id-less event on the row its id already made', async () => {
    await handleWhatsappEvent(
      'whatsapp.message.failed',
      data({ status: 'FAILED', ts: '2026-09-29T09:05:00.000Z' }),
      RECEIVED,
    );
    await handleWhatsappEvent(
      'whatsapp.message.status_updated',
      data({ message_id: null, status: 'QUEUED', ts: '2026-09-29T08:59:00.000Z' }),
      RECEIVED,
    );

    const all = await rows();
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ dedupeKey: 'wamid.1', outcome: 'FAILED' });
  });

  it('changes nothing when the same event is delivered again', async () => {
    await handleWhatsappEvent(
      'whatsapp.message.failed',
      data({ status: 'FAILED', error_code: 131026 }),
      RECEIVED,
    );
    const [before] = await rows();

    await handleWhatsappEvent(
      'whatsapp.message.failed',
      data({ status: 'FAILED', error_code: 131026 }),
      new Date(RECEIVED.getTime() + 60_000),
    );

    const all = await rows();
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({
      id: before!.id,
      dedupeKey: 'wamid.1',
      outcome: 'FAILED',
      errorCode: '131026',
      eventAt: before!.eventAt,
    });
  });

  it('writes one row when the same event is delivered twice at once', async () => {
    for (let i = 0; i < 10; i += 1) {
      const id = `wamid.race.${i}`;
      await Promise.all([
        handleWhatsappEvent('whatsapp.message.sent', data({ message_id: id }), RECEIVED),
        handleWhatsappEvent('whatsapp.message.sent', data({ message_id: id }), RECEIVED),
      ]);
    }

    const all = await rows();
    expect(all).toHaveLength(10);
    expect(new Set(all.map((r) => r.dedupeKey)).size).toBe(10);
  });

  it('writes one row when an id-less event and the id race each other', async () => {
    for (let i = 0; i < 10; i += 1) await ourCall(`sess_race_${i}`);
    for (let i = 0; i < 10; i += 1) {
      const scope = { session_id: `sess_race_${i}`, message_id: `wamid.race.${i}` };
      await Promise.all([
        handleWhatsappEvent(
          'whatsapp.message.status_updated',
          data({ ...scope, message_id: null, status: 'QUEUED', ts: '2026-09-29T08:59:00.000Z' }),
          RECEIVED,
        ),
        handleWhatsappEvent('whatsapp.message.sent', data(scope), RECEIVED),
      ]);
    }

    const all = await rows();
    expect(all).toHaveLength(10);
    expect(all.every((r) => r.messageId !== null && r.outcome === 'SENT')).toBe(true);
  });

  it('folds an id-less row written after its id row was created', async () => {
    // The id-less delivery looked for an adopted row before the id's delivery
    // created one, then wrote its own: the end state of losing that race.
    await handleWhatsappEvent('whatsapp.message.sent', data(), RECEIVED);
    const findFirst = prisma.whatsappMessage.findFirst.bind(prisma.whatsappMessage);
    vi.spyOn(prisma.whatsappMessage, 'findFirst').mockImplementationOnce((async () => null) as never);

    await handleWhatsappEvent(
      'whatsapp.message.status_updated',
      data({ message_id: null, status: 'QUEUED', ts: '2026-09-29T08:59:00.000Z' }),
      RECEIVED,
    );
    vi.mocked(prisma.whatsappMessage.findFirst).mockImplementation(findFirst as never);

    const all = await rows();
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ dedupeKey: 'wamid.1', outcome: 'SENT' });
  });

  it('folds an id-less row that landed after the id tried to adopt it', async () => {
    // The id's delivery found no id-less row to adopt, created its own, and
    // the id-less one was written in between. The id-less row is newer here,
    // so its outcome must survive the fold.
    await prisma.whatsappMessage.create({
      data: {
        dedupeKey: 'sess_1|rate_list|+919876543210',
        messageId: null,
        upstreamSessionId: 'sess_1',
        toNumber: '+919876543210',
        templateRef: 'rate_list',
        outcome: 'FAILED',
        errorCode: '470',
        eventAt: new Date('2026-09-29T09:10:00.000Z'),
      },
    });
    const updateMany = prisma.whatsappMessage.updateMany.bind(prisma.whatsappMessage);
    // The adoption ran before the id-less row existed, so it moved nothing.
    vi.spyOn(prisma.whatsappMessage, 'updateMany').mockImplementationOnce((async () => ({ count: 0 })) as never);

    await handleWhatsappEvent('whatsapp.message.failed', data({ status: 'FAILED' }), RECEIVED);
    vi.mocked(prisma.whatsappMessage.updateMany).mockImplementation(updateMany as never);

    const all = await rows();
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ dedupeKey: 'wamid.1', messageId: 'wamid.1', outcome: 'FAILED', errorCode: '470' });
    expect(all[0]!.eventAt.toISOString()).toBe('2026-09-29T09:10:00.000Z');
  });

  it('re-resolves a write whose row another worker renamed between the insert and the update', async () => {
    // Worker X: an id-less failure, keyed on the id-less row that exists, so
    // its insert does nothing. Before its update lands, worker Y's id event
    // adopts that row under the id. X's update then matches no row — and must
    // not be dropped: it looks again and lands on the id row.
    await handleWhatsappEvent(
      'whatsapp.message.status_updated',
      data({ message_id: null, status: 'QUEUED', ts: '2026-09-29T08:59:00.000Z' }),
      RECEIVED,
    );
    const createMany = prisma.whatsappMessage.createMany.bind(prisma.whatsappMessage);
    vi.spyOn(prisma.whatsappMessage, 'createMany').mockImplementationOnce((async (args: never) => {
      const result = await createMany(args);
      await handleWhatsappEvent('whatsapp.message.failed', data({ status: 'FAILED' }), RECEIVED);
      return result;
    }) as never);

    await handleWhatsappEvent(
      'whatsapp.message.status_updated',
      data({ message_id: null, status: 'FAILED', error_code: 131026, ts: '2026-09-29T09:05:00.000Z' }),
      RECEIVED,
    );

    const all = await rows();
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ dedupeKey: 'wamid.1', outcome: 'FAILED', errorCode: '131026' });
    expect(all[0]!.eventAt.toISOString()).toBe('2026-09-29T09:05:00.000Z');
  });

  describe('a thin event missing the template', () => {
    const thin = { status: 'DELIVERED', ts: '2026-09-29T09:01:00.000Z' };

    it('is adopted by the id event when it wrote first', async () => {
      await handleWhatsappEvent('whatsapp.message.status_updated', data({ message_id: null, ...thin }), RECEIVED);
      await handleWhatsappEvent('whatsapp.message.sent', data({ template_ref: undefined }), RECEIVED);

      const all = await rows();
      expect(all).toHaveLength(1);
      expect(all[0]).toMatchObject({ dedupeKey: 'wamid.1', templateRef: 'rate_list', outcome: 'SENT' });
    });

    it('lands on the id row when the id event wrote first', async () => {
      await handleWhatsappEvent('whatsapp.message.sent', data({ template_ref: undefined }), RECEIVED);
      await handleWhatsappEvent('whatsapp.message.status_updated', data({ message_id: null, ...thin }), RECEIVED);

      const all = await rows();
      expect(all).toHaveLength(1);
      expect(all[0]).toMatchObject({ dedupeKey: 'wamid.1', templateRef: 'rate_list', outcome: 'SENT' });
      expect(all[0]!.eventAt.toISOString()).toBe('2026-09-29T09:01:00.000Z');
    });

    it('takes the template from an event too old to change the outcome', async () => {
      await handleWhatsappEvent('whatsapp.message.sent', data({ template_ref: undefined, ts: '2026-09-29T09:05:00.000Z' }), RECEIVED);
      await handleWhatsappEvent('whatsapp.message.status_updated', data({ message_id: null, status: 'QUEUED' }), RECEIVED);

      const all = await rows();
      expect(all).toHaveLength(1);
      expect(all[0]).toMatchObject({ dedupeKey: 'wamid.1', templateRef: 'rate_list', outcome: 'SENT' });
      expect(all[0]!.eventAt.toISOString()).toBe('2026-09-29T09:05:00.000Z');
    });

    it('adopts nothing when two id-less rows could be the one', async () => {
      await handleWhatsappEvent('whatsapp.message.status_updated', data({ message_id: null, status: 'QUEUED' }), RECEIVED);
      await handleWhatsappEvent(
        'whatsapp.message.status_updated',
        data({ message_id: null, status: 'QUEUED', template_ref: 'brochure' }),
        RECEIVED,
      );

      await handleWhatsappEvent('whatsapp.message.sent', data({ template_ref: undefined }), RECEIVED);

      const all = await rows();
      expect(all).toHaveLength(3);
      expect(all.filter((r) => r.messageId === null).map((r) => r.templateRef).sort()).toEqual(['brochure', 'rate_list']);
    });

    it('lands on no id row when two could be the one', async () => {
      await handleWhatsappEvent('whatsapp.message.sent', data(), RECEIVED);
      await handleWhatsappEvent('whatsapp.message.sent', data({ message_id: 'wamid.2', template_ref: 'brochure' }), RECEIVED);

      await handleWhatsappEvent(
        'whatsapp.message.status_updated',
        data({ message_id: null, template_ref: undefined, status: 'READ', ts: '2026-09-29T09:10:00.000Z' }),
        RECEIVED,
      );

      // A receipt the SENT rule would let through: only the ambiguity stops it.
      const all = await rows();
      expect(all).toHaveLength(3);
      expect(all.filter((r) => r.messageId !== null).map((r) => r.eventAt.toISOString())).toEqual([
        '2026-09-29T09:00:00.000Z',
        '2026-09-29T09:00:00.000Z',
      ]);
    });
  });

  describe('an id-less event never rewrites a message the provider accepted', () => {
    // A message with an id and SENT was accepted by the provider, and every
    // later event about an accepted message carries its id. So an id-less
    // SKIPPED or FAILED at or after it is a second message to the same person
    // and template in the same call, and keeps its own row.
    const skipped = () =>
      data({ message_id: null, status: 'SKIPPED', ts: '2026-09-29T09:10:00.000Z' });

    it('keeps a later id-less skip apart from the SENT row', async () => {
      await handleWhatsappEvent('whatsapp.message.sent', data(), RECEIVED);
      await handleWhatsappEvent('whatsapp.message.status_updated', skipped(), RECEIVED);

      const all = await rows();
      expect(all).toHaveLength(2);
      expect(all.find((r) => r.messageId === 'wamid.1')).toMatchObject({ outcome: 'SENT' });
      expect(all.find((r) => r.messageId === null)).toMatchObject({ outcome: 'SKIPPED' });
    });

    it('keeps them apart whichever arrives first', async () => {
      await handleWhatsappEvent('whatsapp.message.status_updated', skipped(), RECEIVED);
      await handleWhatsappEvent('whatsapp.message.sent', data(), RECEIVED);

      const all = await rows();
      expect(all).toHaveLength(2);
      expect(all.find((r) => r.messageId === 'wamid.1')).toMatchObject({ outcome: 'SENT' });
      expect(all.find((r) => r.messageId === null)).toMatchObject({ outcome: 'SKIPPED' });
    });

    it('keeps them apart when the two race past each other', async () => {
      // The skip's row landed after the id tried to adopt: the fold must apply
      // the same rule.
      await handleWhatsappEvent('whatsapp.message.status_updated', skipped(), RECEIVED);
      const findUnique = prisma.whatsappMessage.findUnique.bind(prisma.whatsappMessage);
      // No held row, and no id-less row seen: the id event creates its own.
      vi.spyOn(prisma.whatsappMessage, 'findUnique')
        .mockImplementationOnce((async () => null) as never)
        .mockImplementationOnce((async () => null) as never);
      vi.spyOn(prisma.whatsappMessage, 'findMany').mockResolvedValueOnce([]);

      await handleWhatsappEvent('whatsapp.message.sent', data(), RECEIVED);
      vi.mocked(prisma.whatsappMessage.findUnique).mockImplementation(findUnique as never);

      expect((await rows()).map((r) => r.outcome).sort()).toEqual(['SENT', 'SKIPPED']);
    });

    it('holds the rule when the row turns SENT between the lookup and the write', async () => {
      // The skip looked up an id row that was FAILED — not accepted, so it may
      // land there — and before its update, another worker's id event made
      // that row SENT. The update must refuse, and the skip keep its own row.
      await handleWhatsappEvent('whatsapp.message.failed', data({ status: 'FAILED' }), RECEIVED);
      const createMany = prisma.whatsappMessage.createMany.bind(prisma.whatsappMessage);
      vi.spyOn(prisma.whatsappMessage, 'createMany').mockImplementationOnce((async (args: never) => {
        const result = await createMany(args);
        await handleWhatsappEvent(
          'whatsapp.message.status_updated',
          data({ status: 'DELIVERED', ts: '2026-09-29T09:05:00.000Z' }),
          RECEIVED,
        );
        return result;
      }) as never);

      await handleWhatsappEvent('whatsapp.message.status_updated', skipped(), RECEIVED);

      const all = await rows();
      expect(all).toHaveLength(2);
      expect(all.find((r) => r.messageId === 'wamid.1')).toMatchObject({ outcome: 'SENT' });
      expect(all.find((r) => r.messageId === null)).toMatchObject({ outcome: 'SKIPPED' });
    });

    it('does not let a later event on the id row swallow the message kept apart', async () => {
      await handleWhatsappEvent('whatsapp.message.sent', data(), RECEIVED);
      await handleWhatsappEvent('whatsapp.message.status_updated', skipped(), RECEIVED);
      // The accepted message fails later; it is no longer SENT, but the skip
      // was already judged a different message.
      await handleWhatsappEvent(
        'whatsapp.message.failed',
        data({ status: 'FAILED', ts: '2026-09-29T09:20:00.000Z' }),
        RECEIVED,
      );

      expect((await rows()).map((r) => r.outcome).sort()).toEqual(['FAILED', 'SKIPPED']);
    });

    it('still takes an id-less delivery receipt onto the SENT row', async () => {
      await handleWhatsappEvent('whatsapp.message.sent', data(), RECEIVED);
      await handleWhatsappEvent(
        'whatsapp.message.status_updated',
        data({ message_id: null, status: 'READ', ts: '2026-09-29T09:10:00.000Z' }),
        RECEIVED,
      );

      const all = await rows();
      expect(all).toHaveLength(1);
      expect(all[0]!.eventAt.toISOString()).toBe('2026-09-29T09:10:00.000Z');
    });

    it('still folds an older id-less failure into the SENT row', async () => {
      await handleWhatsappEvent('whatsapp.message.sent', data(), RECEIVED);
      await handleWhatsappEvent(
        'whatsapp.message.failed',
        data({ message_id: null, status: 'FAILED', ts: '2026-09-29T08:59:00.000Z' }),
        RECEIVED,
      );

      expect(await rows()).toMatchObject([{ dedupeKey: 'wamid.1', outcome: 'SENT' }]);
    });
  });

  it('keeps two different messages apart', async () => {
    await handleWhatsappEvent('whatsapp.message.sent', data(), RECEIVED);
    await handleWhatsappEvent('whatsapp.message.sent', data({ message_id: 'wamid.2', template_ref: 'brochure' }), RECEIVED);

    expect(await rows()).toHaveLength(2);
  });

  it('dates an event with no usable ts at the moment it was received', async () => {
    await handleWhatsappEvent('whatsapp.message.sent', data({ ts: 'not a date' }), RECEIVED);
    await handleWhatsappEvent('whatsapp.message.sent', data({ message_id: 'wamid.2', ts: undefined }), RECEIVED);

    const all = await rows();
    expect(all.map((r) => r.eventAt.toISOString())).toEqual([RECEIVED.toISOString(), RECEIVED.toISOString()]);
  });

  it('records a skip that names no recipient, when it is one of our calls', async () => {
    // A missing number is the likeliest reason a message was skipped at all,
    // and the lead should say "skipped" rather than nothing.
    await handleWhatsappEvent(
      'whatsapp.message.status_updated',
      data({ message_id: null, to_number: undefined, status: 'SKIPPED' }),
      RECEIVED,
    );
    await handleWhatsappEvent(
      'whatsapp.message.status_updated',
      data({ message_id: null, to_number: undefined, status: 'SKIPPED' }),
      RECEIVED,
    );

    expect(await rows()).toMatchObject([
      { dedupeKey: 'sess_1|rate_list|', toNumber: null, outcome: 'SKIPPED', upstreamSessionId: 'sess_1' },
    ]);
  });

  it('keeps the recipient an earlier event recorded when a later one omits it', async () => {
    await handleWhatsappEvent('whatsapp.message.sent', data(), RECEIVED);
    await handleWhatsappEvent(
      'whatsapp.message.status_updated',
      data({ to_number: undefined, status: 'READ', ts: '2026-09-29T09:01:00.000Z' }),
      RECEIVED,
    );

    expect(await rows()).toMatchObject([{ dedupeKey: 'wamid.1', toNumber: '+919876543210' }]);
  });

  it('ignores an empty payload, without throwing', async () => {
    await expect(handleWhatsappEvent('whatsapp.message.sent', {}, RECEIVED)).resolves.toBeUndefined();

    expect(await rows()).toHaveLength(0);
  });

  it('never writes the phone number into a log line, message or argument', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const long = new Date(RECEIVED.getTime() + 2 * WHATSAPP_CORRELATION_WINDOW_MS);

    await handleWhatsappEvent('whatsapp.message.sent', data({ to_number: undefined }), RECEIVED);
    await handleWhatsappEvent('whatsapp.message.sent', data(), RECEIVED);
    await handleWhatsappEvent('whatsapp.message.sent', data({ session_id: 'sess_foreign' }), RECEIVED, { now: long });
    await handleWhatsappEvent('whatsapp.message.sent', data({ session_id: undefined }), RECEIVED);
    await handleWhatsappEvent('whatsapp.message.sent', data({ session_id: 'sess_foreign' }), RECEIVED).catch(
      (err: unknown) => logWebhookFailure({ id: '1', attemptsMade: 1, data: { event: 'whatsapp.message.sent' } }, err),
    );

    expect(warn.mock.calls.length + log.mock.calls.length).toBeGreaterThan(0);
    expect(consoleText(warn, log, error)).not.toContain('9876543210');
  });
});

/**
 * The endpoint is account-wide on a partner account Pineyard shares, so it hears
 * every other integrator's WhatsApp events too. Only an event whose session is
 * one of our calls is recorded; anything else is waited on for a bounded
 * window — our row can learn its session id after the message went out — and
 * then dropped, persisting nothing and logging only ids.
 */
describe('correlation to our calls', () => {
  const foreign = () => data({ session_id: 'sess_foreign' });
  const within = new Date(RECEIVED.getTime() + 60_000);
  const past = new Date(RECEIVED.getTime() + WHATSAPP_CORRELATION_WINDOW_MS);

  it('records an event whose session is an inbound call of ours', async () => {
    await ourInboundCall('sess_in');

    await handleWhatsappEvent('whatsapp.message.sent', data({ session_id: 'sess_in' }), RECEIVED);

    expect(await rows()).toMatchObject([{ upstreamSessionId: 'sess_in', outcome: 'SENT' }]);
  });

  it('persists nothing for an uncorrelated event, and asks to be retried inside the window', async () => {
    await expect(handleWhatsappEvent('whatsapp.message.sent', foreign(), RECEIVED, { now: within })).rejects.toBeInstanceOf(
      WhatsappNotCorrelatedError,
    );

    expect(await rows()).toHaveLength(0);
  });

  it('drops an uncorrelated event once the window has passed, with one line naming only ids', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});

    await expect(handleWhatsappEvent('whatsapp.message.sent', foreign(), RECEIVED, { now: past })).resolves.toBeUndefined();

    expect(await rows()).toHaveLength(0);
    const lines = log.mock.calls.filter((c) => String(c[0]).includes('[whatsapp]'));
    expect(lines).toHaveLength(1);
    expect(JSON.stringify(lines)).toContain('sess_foreign');
    expect(JSON.stringify(lines)).not.toMatch(/9876543210|rate_list|gupshup/);
  });

  it('drops it on the queue’s last attempt, whatever the clock says', async () => {
    await expect(
      handleWhatsappEvent('whatsapp.message.sent', foreign(), RECEIVED, { now: within, finalAttempt: true }),
    ).resolves.toBeUndefined();

    expect(await rows()).toHaveLength(0);
  });

  it('drops an event that names no session at once: it can never correlate', async () => {
    await expect(
      handleWhatsappEvent('whatsapp.message.sent', data({ session_id: undefined }), RECEIVED, { now: within }),
    ).resolves.toBeUndefined();

    expect(await rows()).toHaveLength(0);
  });

  it('records an event whose inbound call learns its session id after the first try', async () => {
    // The inbound row exists from the routing callback; its session id is
    // stamped by the settle, which can land after the message went out.
    const inbound = await ourInboundCall(null);
    const event = data({ session_id: 'sess_late' });

    await expect(handleWhatsappEvent('whatsapp.message.sent', event, RECEIVED, { now: within })).rejects.toBeInstanceOf(
      WhatsappNotCorrelatedError,
    );
    expect(await rows()).toHaveLength(0);

    await prisma.campaignInboundCall.update({ where: { id: inbound.id }, data: { upstreamSessionId: 'sess_late' } });
    await handleWhatsappEvent('whatsapp.message.sent', event, RECEIVED, { now: new Date(within.getTime() + 60_000) });

    expect(await rows()).toMatchObject([{ upstreamSessionId: 'sess_late', messageId: 'wamid.1', outcome: 'SENT' }]);
  });

  it('retries on a backoff that outlasts the window', () => {
    const { attempts, backoff } = WHATSAPP_JOB_OPTIONS;
    // Exponential: the wait before retry n is delay * 2^(n-1).
    const waited = Array.from({ length: attempts - 1 }, (_, n) => backoff.delay * 2 ** n).reduce((a, b) => a + b, 0);

    expect(waited).toBeGreaterThanOrEqual(WHATSAPP_CORRELATION_WINDOW_MS);
    // ...but not by much: the window is what bounds how long foreign data waits in Redis.
    expect(waited).toBeLessThan(2 * WHATSAPP_CORRELATION_WINDOW_MS);
    expect(WHATSAPP_JOB_OPTIONS.removeOnComplete).toBe(true);
  });

  it('keeps no failed job, and yields the lane to call events', () => {
    // A job that fails its last attempt would otherwise sit in the failed set
    // holding the payload — another integrator's recipient, most likely.
    expect(WHATSAPP_JOB_OPTIONS.removeOnFail).toBe(true);
    // Any priority at all queues the job behind every un-prioritized one, which
    // is what a call event is; `webhook-queue.test.ts` checks the ordering itself.
    expect(WHATSAPP_JOB_OPTIONS.priority).toBeGreaterThan(0);
  });

  it('tells the ingest when the queue is on its last attempt', async () => {
    const job = (attemptsMade: number) => ({
      data: { kind: 'webhook' as const, event: 'whatsapp.message.sent', data: foreign(), receivedAtIso: new Date().toISOString() },
      attemptsMade,
      opts: { attempts: WHATSAPP_JOB_OPTIONS.attempts },
    });

    await expect(runWebhookJob(job(0))).rejects.toBeInstanceOf(WhatsappNotCorrelatedError);
    await expect(runWebhookJob(job(WHATSAPP_JOB_OPTIONS.attempts - 1))).resolves.toBeUndefined();
    expect(await rows()).toHaveLength(0);
  });

  it('does not log a not-yet-correlated retry as a failure', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});

    logWebhookFailure({ id: '1', attemptsMade: 1, data: { event: 'whatsapp.message.sent' } }, new WhatsappNotCorrelatedError('sess_x'));
    expect(error).not.toHaveBeenCalled();

    logWebhookFailure({ id: '2', attemptsMade: 1, data: { event: 'session.completed' } }, new Error('db down'));
    expect(error).toHaveBeenCalledTimes(1);
  });
});

describe('the webhook pipeline', () => {
  it('handles the three WhatsApp events', () => {
    for (const event of ['whatsapp.message.sent', 'whatsapp.message.failed', 'whatsapp.message.status_updated']) {
      expect(HANDLED_WEBHOOK_EVENTS.has(event)).toBe(true);
    }
  });

  it('routes a WhatsApp event to the ingest from the worker', async () => {
    await processWebhookEvent({
      kind: 'webhook',
      event: 'whatsapp.message.sent',
      data: data(),
      receivedAtIso: RECEIVED.toISOString(),
    });

    expect(await rows()).toHaveLength(1);
  });

  it('accepts and enqueues a signed WhatsApp delivery, and the worker records it', async () => {
    const body = JSON.stringify({ event: 'whatsapp.message.sent', data: data() });
    const timestamp = new Date().toISOString();

    const res = await request(app)
      .post('/webhooks/vocobase')
      .set('Content-Type', 'application/json')
      .set('X-Webhook-Timestamp', timestamp)
      .set('X-Webhook-Signature', signWebhook(body, timestamp, SECRET))
      .send(body);

    expect(res.status).toBe(200);

    const jobs = await webhookProcessingQueue.getJobs(['waiting', 'delayed', 'prioritized'], 0, -1);
    expect(jobs.map((j) => j.data.event)).toEqual(['whatsapp.message.sent']);
    // Its own retry policy: long enough to wait out a late session id.
    expect(jobs[0]!.opts).toMatchObject({ attempts: WHATSAPP_JOB_OPTIONS.attempts, backoff: WHATSAPP_JOB_OPTIONS.backoff });

    await drainWebhooks();
    expect((await rows())[0]).toMatchObject({ messageId: 'wamid.1', outcome: 'SENT' });
  });

  it('records a redelivered WhatsApp event once', async () => {
    const body = JSON.stringify({ event: 'whatsapp.message.sent', data: data() });

    for (let i = 0; i < 2; i += 1) {
      const timestamp = new Date().toISOString();
      const res = await request(app)
        .post('/webhooks/vocobase')
        .set('Content-Type', 'application/json')
        .set('X-Webhook-Timestamp', timestamp)
        .set('X-Webhook-Signature', signWebhook(body, timestamp, SECRET))
        .send(body);
      expect(res.status).toBe(200);
      await drainWebhooks();
    }

    const all = await rows();
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ messageId: 'wamid.1', outcome: 'SENT' });
  });
});
