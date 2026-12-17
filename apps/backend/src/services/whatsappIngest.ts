import { Prisma, type WhatsappMessage, type WhatsappOutcome } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { readIdentifier, readPhoneValue, readString } from '../lib/upstream.js';

/**
 * WhatsApp messages the voice platform reports, one row per message.
 *
 * Three events describe a message — `whatsapp.message.sent`, `.failed` and
 * `.status_updated` — and the payload is `{ message_id, session_id, to_number,
 * template_ref, status, error_code, provider, ts }`. Only whether the message
 * went out is kept: SKIPPED, FAILED, or SENT for everything else, delivered and
 * read included. The row is not keyed to a workspace; a report reaches it
 * through the call whose session it belongs to.
 *
 * **One message, one row, newest event wins.** Events arrive twice (the
 * platform retries) and out of order, so every write is guarded on the stored
 * `eventAt`: a delivery older than the row changes nothing, and a retried
 * "sent" can never roll a failure back.
 *
 * **The key moves once.** A message the provider never accepted has no
 * message id — a skipped one never gets one — so the row is keyed on
 * `session|template|to` until an event carrying the id arrives, which adopts
 * that row rather than starting a second. An id-less event arriving after the
 * id is known lands on the adopted row for the same reason.
 *
 * **Matching tolerates a missing template, when it is unambiguous.** Status
 * events are thin: one may carry the template and not the id, the next the id
 * and not the template. So a row matches an event on session and recipient,
 * with templates equal or either side blank — and a match is taken only when
 * exactly one row qualifies (an exact template wins over a blank one). Two
 * candidates is two messages we cannot tell apart, and the event keeps its own
 * row rather than guessing.
 *
 * **An id-less event never rewrites a message the provider accepted.** A row
 * with an id and outcome SENT was accepted, and every later event about an
 * accepted message carries its id. So an id-less SKIPPED or FAILED dated at or
 * after that row is not news about it: it is a second message to the same
 * person and template in the same call — a resend that was skipped, say — and
 * keeps its own row (`conflicts`). An id-less event that is SENT-class (a
 * delivery receipt missing its id) or older than the row still lands on it.
 * The rule is applied wherever the two meet — the lookup, the adoption, the
 * guarded write and the fold — so the outcome does not depend on which
 * delivery arrived first.
 *
 * **Two deliveries can race past the adoption.** An id-less event that looks
 * for an adopted row before the id's row exists, and an id event that looks
 * for an id-less row before it is written, each write their own row. So both
 * paths check again after writing and fold the id-less row into the id row,
 * newest event winning — whichever of the two writes last sees both rows. The
 * id side folds only when this delivery created or adopted the id row: a row
 * that already existed was there for the id-less event's own check.
 *
 * **A key can move under a write.** An event whose insert found its row
 * already there may see that row renamed by another worker's adoption, or
 * folded away, before its guarded update runs; the update then matches
 * nothing. That is not "older than the row": the write resolves its key again
 * and retries, up to three times, and throws for the queue beyond that.
 *
 * The recipient is stored and never written into a log message: the logger
 * masks phone numbers it can see a field name for, and a sentence is not one.
 *
 * **Only our own calls' messages are recorded.** The endpoint is account-wide
 * on a partner account Pineyard shares, so it hears every other integrator's
 * WhatsApp events as well — recipients included. An event is recorded only
 * when its `session_id` is the upstream session of one of our calls: a
 * `CallAttempt.upstreamSessionId` or a `CampaignInboundCall.upstreamSessionId`.
 * Anything else persists nothing and is logged by id only.
 *
 * The match can lag the message. An inbound call's session id is stamped when
 * its completion settles, and a message the agent sent during the call can be
 * reported first. So an event that matches nothing yet is thrown back to the
 * queue as `WhatsappNotCorrelatedError`, which retries it on
 * `WHATSAPP_JOB_OPTIONS` — a backoff spanning just over
 * `WHATSAPP_CORRELATION_WINDOW_MS` from the delivery — and once the window has
 * passed, or on the queue's last attempt, it is dropped with one line naming
 * the event, the session and the message id. While it waits the payload lives
 * only in the job, in Redis; nothing about it reaches Postgres or a log.
 */

/** How long an event that matches none of our calls is waited on, from its delivery. */
export const WHATSAPP_CORRELATION_WINDOW_MS = 60 * 60_000;

/**
 * The queue options a WhatsApp delivery is enqueued with, in place of the
 * webhook queue's five attempts over a few minutes: eleven retries on the same
 * exponential curve wait 2 s … 34 min, about 68 min in all, which is the first
 * attempt past the window. `removeOnComplete` and `removeOnFail` because a
 * finished job still holds the payload — another integrator's recipient, for a
 * dropped one — and a job that fails its last attempt has already been logged.
 *
 * **`priority` keeps it out of the way of the calls.** The webhook lane runs
 * one job at a time, and `session.completed` / `call.status.updated` behind it
 * carry the charge and the contact's settle. BullMQ moves a job to active from
 * the plain wait list first and from the prioritized set only when that list
 * is empty, and a job with no priority (every call event) goes on the list —
 * so any priority at all puts these behind every call event waiting, however
 * they were ordered on arrival. A retry keeps its priority when its backoff
 * promotes it. It never preempts: a WhatsApp job already running finishes.
 */
export const WHATSAPP_JOB_OPTIONS = {
  attempts: 12,
  backoff: { type: 'exponential' as const, delay: 2_000 },
  priority: 10,
  removeOnComplete: true,
  removeOnFail: true,
};

/** Retryable: this event's session is none of our calls, yet. Names only the session. */
export class WhatsappNotCorrelatedError extends Error {
  constructor(readonly sessionId: string) {
    super(`whatsapp event for session ${sessionId} matches no call of ours yet`);
    this.name = 'WhatsappNotCorrelatedError';
  }
}

/** Whether `sessionId` is the upstream session of a call of ours. Both columns are unique. */
async function isOurSession(sessionId: string): Promise<boolean> {
  const [attempt, inbound] = await Promise.all([
    prisma.callAttempt.findUnique({ where: { upstreamSessionId: sessionId }, select: { id: true } }),
    prisma.campaignInboundCall.findUnique({ where: { upstreamSessionId: sessionId }, select: { id: true } }),
  ]);
  return attempt !== null || inbound !== null;
}

interface Parsed {
  messageId: string | null;
  sessionId: string | null;
  /** Null when the event named none; see `parse`. */
  toNumber: string | null;
  templateRef: string | null;
  provider: string | null;
  outcome: WhatsappOutcome;
  errorCode: string | null;
  eventAt: Date;
}

function outcomeOf(event: string, status: string | null): WhatsappOutcome {
  if (status === 'SKIPPED') return 'SKIPPED';
  if (status === 'FAILED' || event.endsWith('.failed')) return 'FAILED';

  return 'SENT';
}

/** `data.ts`, or the moment the delivery arrived when it is missing or unreadable. */
function eventAtOf(data: Record<string, unknown>, receivedAt: Date): Date {
  const ts = readString(data, ['ts']);
  const parsed = ts ? new Date(ts) : null;

  return parsed && !Number.isNaN(parsed.getTime()) ? parsed : receivedAt;
}

/**
 * The event, read. The recipient may be missing — a message skipped for want
 * of a number names none — and that event is still recorded, keyed on
 * `session|template|` with a null recipient: by the time this runs the event
 * is known to belong to one of our calls, and "skipped" on the lead is the
 * fact the operator needs. A thin status event with an id and no recipient
 * lands on its id row and leaves the stored recipient alone.
 */
function parse(event: string, data: Record<string, unknown>, receivedAt: Date): Parsed {
  const toNumber = readPhoneValue(data, ['to_number', 'toNumber']);

  return {
    messageId: readIdentifier(data, ['message_id', 'messageId']),
    sessionId: readIdentifier(data, ['session_id', 'sessionId']),
    toNumber,
    templateRef: readString(data, ['template_ref', 'templateRef'])?.trim() ?? null,
    provider: readString(data, ['provider'])?.trim() ?? null,
    outcome: outcomeOf(event, readString(data, ['status'])?.trim().toUpperCase() ?? null),
    errorCode: readIdentifier(data, ['error_code', 'errorCode']),
    eventAt: eventAtOf(data, receivedAt),
  };
}

function fallbackKey(m: Pick<Parsed, 'sessionId' | 'templateRef' | 'toNumber'>): string {
  return `${m.sessionId ?? ''}|${m.templateRef ?? ''}|${m.toNumber ?? ''}`;
}

/**
 * The fields an event may write over an existing row. A value this event did
 * not carry is left out rather than written as null, so a thin status event
 * cannot blank the template or session an earlier one recorded.
 */
function changes(m: Parsed): Prisma.WhatsappMessageUpdateManyMutationInput {
  return {
    outcome: m.outcome,
    eventAt: m.eventAt,
    ...(m.toNumber ? { toNumber: m.toNumber } : {}),
    // The error belongs to the outcome: a later SENT clears a stale code.
    errorCode: m.errorCode,
    ...(m.messageId ? { messageId: m.messageId } : {}),
    ...(m.sessionId ? { upstreamSessionId: m.sessionId } : {}),
    ...(m.templateRef ? { templateRef: m.templateRef } : {}),
    ...(m.provider ? { provider: m.provider } : {}),
  };
}

const STORED = {
  id: true,
  dedupeKey: true,
  messageId: true,
  upstreamSessionId: true,
  toNumber: true,
  templateRef: true,
  outcome: true,
  eventAt: true,
} as const;

type Stored = Pick<
  WhatsappMessage,
  'id' | 'dedupeKey' | 'messageId' | 'upstreamSessionId' | 'toNumber' | 'templateRef' | 'outcome' | 'eventAt'
>;

/** What a lookup needs about the message an event or a row describes. */
interface Probe {
  sessionId: string | null;
  toNumber: string | null;
  templateRef: string | null;
  outcome: WhatsappOutcome;
  eventAt: Date;
}

/**
 * The rule that keeps two messages apart: an id-less event (or row) may not
 * change an id row the provider accepted, unless it is SENT-class too or
 * older. See the module comment.
 */
function conflicts(idRow: Pick<Probe, 'outcome' | 'eventAt'>, idless: Pick<Probe, 'outcome' | 'eventAt'>): boolean {
  return idRow.outcome === 'SENT' && idless.outcome !== 'SENT' && idless.eventAt >= idRow.eventAt;
}

/** Rows of this session and recipient whose template agrees, or where either side has none. */
function sameMessage(p: Probe, withId: boolean): Prisma.WhatsappMessageWhereInput {
  return {
    upstreamSessionId: p.sessionId,
    toNumber: p.toNumber,
    messageId: withId ? { not: null } : null,
    ...(p.templateRef ? { OR: [{ templateRef: p.templateRef }, { templateRef: null }] } : {}),
  };
}

/** The single candidate, an exact template beating a blank one; null when none or ambiguous. */
function theOne(rows: Stored[], templateRef: string | null): Stored | null {
  if (templateRef) {
    const exact = rows.filter((r) => r.templateRef === templateRef);
    if (exact.length > 0) return exact.length === 1 ? exact[0]! : null;
  }
  return rows.length === 1 ? rows[0]! : null;
}

/** The id row an id-less event or row belongs on, if exactly one qualifies and the rule allows it. */
async function idRowFor(p: Probe): Promise<Stored | null> {
  const rows = await prisma.whatsappMessage.findMany({ where: sameMessage(p, true), select: STORED });
  const one = theOne(rows, p.templateRef);
  return one && !conflicts(one, p) ? one : null;
}

/** The id-less row this event describes: its exact key, else the single tolerant match. */
async function idlessRowFor(p: Probe): Promise<Stored | null> {
  const exact = await prisma.whatsappMessage.findUnique({ where: { dedupeKey: fallbackKey(p) }, select: STORED });
  if (exact) return exact.messageId === null ? exact : null;

  const rows = await prisma.whatsappMessage.findMany({ where: sameMessage(p, false), select: STORED });
  return theOne(rows, p.templateRef);
}

/**
 * Which row this event belongs to, as a dedupe key — and, for an id event,
 * whether this call adopted an id-less row under the id.
 *
 * With an id: the id — after adopting the id-less row a previous event wrote
 * for the same message, if there is one, nothing holds the id yet, and the
 * rule allows it. Without one: the id row it belongs on, else the id-less row
 * it matches, else its own fallback key.
 */
async function resolveKey(m: Parsed): Promise<{ key: string; adopted: boolean }> {
  if (!m.messageId) {
    const idRow = await idRowFor(m);
    if (idRow) return { key: idRow.dedupeKey, adopted: false };

    const idless = await idlessRowFor(m);
    return { key: idless?.dedupeKey ?? fallbackKey(m), adopted: false };
  }

  const held = await prisma.whatsappMessage.findUnique({ where: { dedupeKey: m.messageId }, select: { id: true } });
  if (held) return { key: m.messageId, adopted: false };

  const candidate = await idlessRowFor(m);
  if (!candidate || conflicts(m, candidate)) return { key: m.messageId, adopted: false };

  try {
    // Conditional on the row still being id-less, so two deliveries racing to
    // adopt one row cannot both move it.
    const moved = await prisma.whatsappMessage.updateMany({
      where: { id: candidate.id, messageId: null },
      data: { dedupeKey: m.messageId, messageId: m.messageId },
    });
    return { key: m.messageId, adopted: moved.count === 1 };
  } catch (error) {
    // A concurrent delivery created the id's row between the read and the
    // adoption. The write below lands on that row; the id-less one stays.
    if ((error as { code?: string }).code !== 'P2002') throw error;
    return { key: m.messageId, adopted: false };
  }
}

/**
 * Records one verified WhatsApp event of ours. Never throws on a payload it
 * cannot use — the platform would retry it into an incident — only on a
 * database failure, which the queue's retries exist for, and with
 * `WhatsappNotCorrelatedError` for an event that may yet turn out to be ours.
 *
 * `now` is the job's clock (a test seam); `finalAttempt` is the queue saying
 * no retry follows this one.
 */
export async function handleWhatsappEvent(
  event: string,
  data: Record<string, unknown>,
  receivedAt: Date,
  options: { now?: Date; finalAttempt?: boolean } = {},
): Promise<void> {
  const sessionId = readIdentifier(data, ['session_id', 'sessionId']);
  const messageId = readIdentifier(data, ['message_id', 'messageId']);

  // No session, no call it could belong to — now or later.
  if (!sessionId) {
    console.log('[whatsapp] event names no session; dropped', { event, messageId });

    return;
  }

  if (!(await isOurSession(sessionId))) {
    const waited = (options.now ?? new Date()).getTime() - receivedAt.getTime();

    if (options.finalAttempt || waited >= WHATSAPP_CORRELATION_WINDOW_MS) {
      console.log('[whatsapp] event matched no call of ours; dropped', { event, sessionId, messageId });

      return;
    }

    throw new WhatsappNotCorrelatedError(sessionId);
  }

  const m = parse(event, data, receivedAt);

  for (let tries = 0; tries < 3; tries += 1) {
    const { key, adopted } = await resolveKey(m);

    /**
     * Insert-if-absent, then a guarded update: `ON CONFLICT DO NOTHING` makes
     * the first write safe against a concurrent one, and the `eventAt` guard in
     * the update's own `where` is what keeps an older delivery from winning.
     * An id-less event's update also carries the accepted-message rule, since
     * the row may have turned SENT since it was looked up.
     */
    const created = await prisma.whatsappMessage.createMany({
      data: [
        {
          dedupeKey: key,
          messageId: m.messageId,
          upstreamSessionId: m.sessionId,
          toNumber: m.toNumber,
          templateRef: m.templateRef,
          provider: m.provider,
          outcome: m.outcome,
          errorCode: m.errorCode,
          eventAt: m.eventAt,
        },
      ],
      skipDuplicates: true,
    });

    if (created.count === 1) {
      await closeRace(m, key, true);
      return;
    }

    const acceptedGuard: Prisma.WhatsappMessageWhereInput =
      !m.messageId && m.outcome !== 'SENT' ? { NOT: { messageId: { not: null }, outcome: 'SENT' } } : {};
    const updated = await prisma.whatsappMessage.updateMany({
      where: { dedupeKey: key, eventAt: { lte: m.eventAt }, ...acceptedGuard },
      data: changes(m),
    });

    const row = await prisma.whatsappMessage.findUnique({ where: { dedupeKey: key }, select: STORED });

    // Written, or refused because the row is newer: either way the row holds
    // the newest word, less any blank this event can fill.
    if (row && (updated.count === 1 || row.eventAt > m.eventAt || m.messageId)) {
      await fillBlanks(key, m);
      await closeRace(m, key, adopted);
      return;
    }

    // Zero rows, and not because this event is older: the key was renamed by
    // an adoption or folded away since it was resolved, or the row turned
    // SENT under an id-less event. Look again.
  }

  throw new Error('[whatsapp] the message row kept moving under the write; the queue will retry it');
}

/**
 * Template, provider and recipient are facts about the message, not about the
 * newest event, so a thin row gains them from whichever event carries them —
 * even one too old to change the outcome.
 */
async function fillBlanks(key: string, m: Parsed): Promise<void> {
  if (m.toNumber) {
    await prisma.whatsappMessage.updateMany({ where: { dedupeKey: key, toNumber: null }, data: { toNumber: m.toNumber } });
  }
  if (m.templateRef) {
    await prisma.whatsappMessage.updateMany({ where: { dedupeKey: key, templateRef: null }, data: { templateRef: m.templateRef } });
  }
  if (m.provider) {
    await prisma.whatsappMessage.updateMany({ where: { dedupeKey: key, provider: null }, data: { provider: m.provider } });
  }
}

/**
 * The second look that closes the adoption race: if this message now has
 * both an id row and an id-less row, the id-less one is merged in and removed.
 *
 * An id event looks only when it made the id row (created or adopted it): a
 * row that was already there was visible to every id-less event's own look.
 */
async function closeRace(m: Parsed, key: string, madeIdRow: boolean): Promise<void> {
  if (m.messageId) {
    if (!madeIdRow) return;
    const orphan = await idlessRowFor(m);
    if (orphan) await fold(orphan.dedupeKey, m.messageId);
    return;
  }

  const row = await prisma.whatsappMessage.findUnique({ where: { dedupeKey: key }, select: STORED });
  if (!row || row.messageId) return;

  const idRow = await idRowFor({ ...row, sessionId: row.upstreamSessionId });
  if (idRow) await fold(row.dedupeKey, idRow.dedupeKey);
}

/**
 * Removes the id-less row and replays it onto the id row under the same
 * newest-wins guard and the accepted-message rule. Both rows are locked first,
 * the id row before the id-less one, so two folds racing each other replay it
 * at most once and the rule is judged on the rows as they are.
 */
async function fold(orphanKey: string, idKey: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const [target] = await tx.$queryRaw<Pick<WhatsappMessage, 'outcome' | 'eventAt'>[]>(Prisma.sql`
      SELECT outcome, "eventAt" FROM "WhatsappMessage"
      WHERE "dedupeKey" = ${idKey} AND "messageId" IS NOT NULL
      FOR UPDATE
    `);
    if (!target) return;

    const [orphan] = await tx.$queryRaw<WhatsappMessage[]>(Prisma.sql`
      SELECT * FROM "WhatsappMessage"
      WHERE "dedupeKey" = ${orphanKey} AND "messageId" IS NULL
      FOR UPDATE
    `);
    if (!orphan || conflicts(target, orphan)) return;

    await tx.whatsappMessage.delete({ where: { id: orphan.id } });
    await tx.whatsappMessage.updateMany({
      where: { dedupeKey: idKey, eventAt: { lt: orphan.eventAt } },
      data: {
        outcome: orphan.outcome,
        eventAt: orphan.eventAt,
        errorCode: orphan.errorCode,
        ...(orphan.provider ? { provider: orphan.provider } : {}),
      },
    });
    if (orphan.templateRef) {
      await tx.whatsappMessage.updateMany({
        where: { dedupeKey: idKey, templateRef: null },
        data: { templateRef: orphan.templateRef },
      });
    }
  });
}
