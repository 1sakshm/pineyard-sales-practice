import type { CampaignStatus, LeadDeliveryVia, Prisma } from '@prisma/client';
import { ApiError, type ErrorCode } from '../lib/errors.js';
import { logger } from '../lib/logger.js';
import { prisma } from '../lib/prisma.js';
import { CAMPAIGN_INCLUDE, campaignInWorkspace, type CampaignWithAgent } from '../lib/campaign.js';
import {
  addContactsToCampaign,
  REOPENED_HALT_REASON,
  STOPPED_CAMPAIGN_TOPUP_ERROR,
} from '../lib/campaignTopup.js';
import { upsertContactRows } from '../lib/contactLibrary.js';
import type { ParsedContactRow } from '../lib/contacts-csv.js';
import { applyLeadMapping, leadMappingSchema, NoLeadsError } from '../lib/leadMapping.js';
import { isPlainObject, parseLeadPush, type InvalidLead, type ParsedLeadPush } from '../lib/leadPush.js';
import { DEFAULT_COUNTRY, type CountryCode } from '../lib/phone.js';
import { resumeCampaign } from './campaignResume.js';

/**
 * Takes one lead request into one campaign — the whole path after the door
 * has decided which campaign the request names.
 *
 * Shared by both doors, the keyed API route and the secret intake URL, so
 * the two cannot come to disagree about what a lead is, which campaigns take
 * one, or when a finished campaign starts dialing again. A door owns only its
 * own authentication and how it answers a refusal.
 *
 * The same two steps the CSV upload takes, through the same two functions: the
 * leads are upserted into the workspace library by the file's merge rule, then
 * linked through the top-up core, which owns the campaign lock, the dedupe on
 * `(campaignId, contactId)`, `totalContacts` and the re-open of a finished
 * campaign. A third implementation here would be a third set of counters to
 * drift.
 *
 * Refusals are 409 rather than the dashboard's 400: the body is fine, it is
 * the campaign's state that will not take it, and an integration branches on
 * that difference — a 400 says "fix your payload", which is the wrong lesson.
 */
export async function ingestLeads({
  campaign,
  body,
  via,
}: {
  campaign: LeadIntakeCampaign;
  body: unknown;
  via: LeadDeliveryVia;
}): Promise<LeadIntakeResult> {
  // On the column, not the status: `complete` relabels STOPPED to COMPLETED,
  // and a status-keyed rule would be a two-click bypass of itself. Checked
  // here, before a thousand leads become library contacts nothing will
  // dial, and again under the core's lock, which is the authoritative copy.
  if (campaign.stoppedAt !== null) {
    throw new ApiError(409, 'CAMPAIGN_CONTACTS_LOCKED', STOPPED_CAMPAIGN_TOPUP_ERROR);
  }
  if (campaign.type === 'INBOUND') {
    throw new ApiError(
      409,
      'CAMPAIGN_INBOUND_ONLY',
      'This campaign only answers calls, so it does not dial leads. Push them to an outbound campaign.',
    );
  }

  // Before the parse, so a body the campaign cannot read yet — the usual
  // reason anybody looks at the sample — is still the one captured. A replay
  // keeps neither: its body is an old one, which would overwrite the sample
  // somebody is mapping from, and it already has the payload it came from.
  if (via !== 'REPLAY') await storeLeadSample(campaign, body, via);
  const payloadId = via === 'REPLAY' ? null : await keepLeadPayload(campaign.id, body, via);

  // Set by `takeLeads` once the core has committed somebody. A throw after
  // that point (the resume's re-read, the delivery log) did not refuse the
  // request: its leads are in, and replaying it would re-write them from an
  // old body — so it is settled not rejected, whatever the door answers.
  const progress = { tookSomebody: false };
  try {
    const result = await takeLeads(campaign, body, via, progress);
    await settleLeadPayload(payloadId, outcomeOf(result));
    return result;
  } catch (error) {
    await settleLeadPayload(payloadId, { rejected: !progress.tookSomebody, firstReason: refusalReason(error) });
    throw error;
  }
}

/**
 * The parse, the two writes and the auto-resume: everything `ingestLeads` does
 * once it has kept what it keeps. Throws what the door answers with.
 */
async function takeLeads(
  campaign: LeadIntakeCampaign,
  body: unknown,
  via: LeadDeliveryVia,
  progress: { tookSomebody: boolean } = { tookSomebody: false },
): Promise<LeadIntakeResult> {
  let parsed: ParsedLeadPush;
  try {
    parsed = readLeads(campaign, body);
  } catch (error) {
    if (!(error instanceof NoLeadsError)) throw error;
    // Logged under the reader's own code on both doors: `VALIDATION_ERROR`
    // says only that something was wrong, and the log is where a customer
    // looks to learn what.
    // A replay logs one row for its whole batch (`replayLeadPayloads`): a row
    // per payload would prune every real delivery out of the twenty kept.
    if (via !== 'REPLAY') await recordLeadDelivery({ campaignId: campaign.id, via, firstReason: error.code });
    // The keyed caller is an integration that can fix its payload, so it is
    // told to. Marked as logged, so the door does not log it a second time
    // under the generic code. The intake URL answers 200 whatever happens —
    // a sender given a 4xx retries or switches the webhook off.
    if (via === 'KEY') throw markLogged(new ApiError(400, 'VALIDATION_ERROR', error.message), error.code);
    return {
      ...NOTHING_ADDED,
      campaign: { id: campaign.id, status: campaign.status },
      error: error.code,
    };
  }
  const { rows, invalid } = parsed;
  // A stop landing between the check above and the core's lock leaves these
  // upserted library contacts behind; harmless — library rows, not queue rows.
  const contactIds = rows.length > 0 ? await upsertContactRows(campaign.workspaceId, rows) : [];
  const outcome = await addContactsToCampaign({ campaignId: campaign.id, contactIds, source: 'API' });

  // The core's refusal for a stop that landed between the check above and
  // its lock. It answers 400 for the dashboard; the public API says 409.
  if (!outcome.ok) {
    throw new ApiError(
      outcome.code === 'CAMPAIGN_CONTACTS_LOCKED' ? 409 : outcome.status,
      outcome.code,
      outcome.message,
    );
  }
  progress.tookSomebody = outcome.result.added + outcome.result.duplicates > 0;

  /**
   * A finished campaign the push re-opened is resumed, through the gates the
   * Resume button runs.
   *
   * The core re-opens to PAUSED, deliberately: start and resume are the only
   * doors into RUNNING and both re-check the agent, the numbers, the window
   * and the balance. An operator uploading a CSV is present to press Resume;
   * an integration pushing at 2am is not, so the push presses it — through
   * `resumeCampaign`, the same routine, and never around it.
   */
  let resumed = false;
  let resumeBlockedReason: ErrorCode | null = null;

  // Only a campaign THIS request re-opened. One somebody paused stays paused:
  // a pushed lead is not a reason to overrule a person.
  if (outcome.result.reopened) {
    // Re-read: the row the door resolved is COMPLETED, and
    // the gates must judge the campaign the core just left behind.
    const fresh = await campaignInWorkspace(campaign.workspaceId, campaign.id);

    try {
      await resumeCampaign({
        campaign: fresh,
        workspaceId: fresh.workspaceId,
        // Nobody pressed anything, so the feed says what did.
        notice: `${arrivedVia(via)}, so this campaign started dialing again.`,
        // The push has no concurrency to change; the stored pair stands.
        concurrency: {},
      });
      resumed = true;
    } catch (error) {
      // The leads are already in. A refused resume leaves the campaign
      // PAUSED with the top-up's reason, and the caller learns why in the
      // same response — a 4xx here would read as a push that failed, and the
      // retry it provokes re-opens nothing, so nothing would ever resume it.
      //
      // Anything else that throws is caught for the same reason: a 500 after
      // the commit is the same false "it failed". Logged by campaign id and
      // the error's code only, since the error may carry the upstream's text
      // or a lead's number, and answered with a generic code and sentence.
      const known = error instanceof ApiError;
      if (!known) {
        logger.error(
          { campaignId: campaign.id, code: errorCode(error) },
          'public api: resume after a lead push failed unexpectedly',
        );
      }
      resumeBlockedReason = known ? error.code : 'INTERNAL_ERROR';

      // The top-up's sentence tells the reader to press Resume, which is
      // what was just refused. Replaced with the refusal itself, so the page
      // names the thing to fix — but only over that exact sentence on a
      // campaign still PAUSED: a person who paused, stopped or resumed it
      // in the meantime wrote a newer answer, and this one must not win.
      //
      // Guarded on its own: this write runs after the commit too, so a
      // dropped connection here would be the very 500 the block above
      // exists to avoid — and on the intake URL a 500 is the one answer
      // that makes a CRM retry, pushing the same leads again. Lost, the
      // page keeps the top-up's sentence, which is still true — the
      // campaign is paused, and Resume is the remedy.
      try {
        await prisma.campaign.updateMany({
          where: { id: campaign.id, status: 'PAUSED', haltReason: REOPENED_HALT_REASON },
          data: {
            haltReason: known
              ? `${arrivedVia(via)}, but the campaign could not start dialing ` +
                `again: ${resumeRefusalSentence(error)}`
              : `${arrivedVia(via)}, but the campaign could not start dialing ` +
                'again. Resume it to try again.',
          },
        });
      } catch (writeError) {
        logger.error(
          { campaignId: campaign.id, code: errorCode(writeError) },
          'public api: could not record why the campaign stayed paused after a lead push',
        );
      }
    }
  }

  // Re-read rather than inferred from `reopened` or `resumed`: the status the
  // caller is told is the one the row holds after the push and the resume,
  // whoever moved it.
  const current = await prisma.campaign.findUniqueOrThrow({
    where: { id: campaign.id },
    select: { id: true, status: true },
  });

  // A refusal on a campaign that is RUNNING anyway is no refusal. The one
  // way to get here is a person pressing Resume between the core's re-open
  // and the push's own attempt: the from-state-guarded write then matches
  // nothing and `resumeCampaign` throws INVALID_CAMPAIGN_TRANSITION, which
  // is true of the attempt and false of the campaign. `campaign_resumed`
  // stays false, since the push did not do it; the reason is cleared, since
  // nothing stands in the way. (The haltReason rewrite above already
  // matched nothing, by its `status: 'PAUSED'` guard.)
  if (!resumed && current.status === 'RUNNING') resumeBlockedReason = null;

  // After everything, so a delivery describes what the request actually did.
  // Not for a replay, which logs its batch as one row.
  if (via !== 'REPLAY') await recordLeadDelivery({
    campaignId: campaign.id,
    via,
    rows,
    invalid,
    added: outcome.result.added,
    duplicates: outcome.result.duplicates,
  });

  return {
    added: outcome.result.added,
    // Counted by the core over distinct people: a phone sent twice in
    // one request was folded into one lead by the parser.
    duplicates: outcome.result.duplicates,
    skipped: countSkipped(invalid),
    // Skipped leads stay listed, with the rule that matched, so a caller can
    // see which of its leads the campaign chose not to call.
    invalid,
    campaign: current,
    campaign_reopened: outcome.result.reopened,
    campaign_resumed: resumed,
    // The refusal's code, so an integration can branch on it; the
    // campaign page carries the sentence for the people who can fix it.
    resume_blocked_reason: resumeBlockedReason,
  };
}

/** How the campaign feed says leads came in, for the auto-resume's sentences. */
function arrivedVia(via: LeadDeliveryVia): string {
  return via === 'REPLAY'
    ? 'Leads an admin replayed were added'
    : 'New leads arrived through the API';
}

/**
 * The campaign row a door hands `ingestLeads`: the dashboard's shape plus
 * whether the campaign has an intake URL, which decides whether a keyed push
 * keeps a sample. Carried on the read the door already makes rather than
 * asked in a query of its own: every keyed push on an unmapped campaign
 * asked, and the answer was one more statement per push. Required, not
 * optional, so a door that reads the campaign without it fails to compile
 * rather than silently keeping no sample.
 */
export const LEAD_INTAKE_CAMPAIGN_INCLUDE = {
  include: { ...CAMPAIGN_INCLUDE.include, leadHook: { select: { id: true } } },
} satisfies Prisma.CampaignDefaultArgs;

export type LeadIntakeCampaign = Prisma.CampaignGetPayload<typeof LEAD_INTAKE_CAMPAIGN_INCLUDE>;

/**
 * `campaignInWorkspace`, with the intake include: the keyed door's read. The
 * same 404 for another workspace's id as for a nonsense one.
 */
export async function campaignForIntake(workspaceId: string, campaignId: string): Promise<LeadIntakeCampaign> {
  const campaign = await prisma.campaign.findFirst({
    where: { id: campaignId, workspaceId },
    ...LEAD_INTAKE_CAMPAIGN_INCLUDE,
  });
  if (!campaign) throw new ApiError(404, 'NOT_FOUND', 'Campaign not found.');
  return campaign;
}

/** What either door answers a lead request with, inside `{ success, data }`. */
export interface LeadIntakeResult {
  added: number;
  duplicates: number;
  /** Leads a skip rule of the campaign's mapping matched; listed in `invalid` too. */
  skipped: number;
  invalid: InvalidLead[];
  campaign: { id: string; status: CampaignStatus };
  campaign_reopened: boolean;
  campaign_resumed: boolean;
  resume_blocked_reason: ErrorCode | null;
  /** Set only when nothing in the request could be read as leads (intake URL). */
  error?: string;
}

const NOTHING_ADDED = {
  added: 0,
  duplicates: 0,
  skipped: 0,
  invalid: [],
  campaign_reopened: false,
  campaign_resumed: false,
  resume_blocked_reason: null,
} as const satisfies Omit<LeadIntakeResult, 'campaign' | 'error'>;

/**
 * The campaign's own reader: its mapping when it has one, the fixed
 * `{ "leads": [...] }` format otherwise.
 *
 * The stored mapping is validated again here rather than trusted, because it
 * is JSON in a column and the schema can tighten after it was saved. One that
 * no longer validates is refused by name: reading a payload through half a
 * mapping would call the wrong field a phone number, and falling back to the
 * fixed format would answer a customer who configured a mapping with errors
 * about a format they never chose. Logged, since it is ours to notice.
 */
function readLeads(campaign: CampaignWithAgent, body: unknown): ParsedLeadPush {
  // A campaign that names no country reads bare numbers as India, as the
  // CSV upload does.
  const country = (campaign.defaultCountry ?? DEFAULT_COUNTRY) as CountryCode;
  if (campaign.leadMapping === null) return parseLeadPush(body, country);

  const mapping = leadMappingSchema.safeParse(campaign.leadMapping);
  if (!mapping.success) {
    logger.error(
      { campaignId: campaign.id, issues: mapping.error.issues.map((issue) => issue.path.join('.')) },
      'lead intake: stored lead mapping no longer validates',
    );
    throw new ApiError(
      409,
      'LEAD_MAPPING_INVALID',
      "This campaign's lead format can no longer be read. Open the campaign's lead intake " +
        'settings and save the format again.',
    );
  }
  return applyLeadMapping(body, mapping.data, country);
}

/**
 * Bodies larger than this, serialized, are not kept as the campaign's sample.
 * Bytes of UTF-8, not characters: a payload in Devanagari is three bytes a
 * character, and a cap in characters would let one reach three times what the
 * column was sized for.
 */
export const MAX_LEAD_SAMPLE_BYTES = 64 * 1024;

/** Whether a serialized body is within the sample cap, measured as stored. */
export function fitsLeadSample(serialized: string): boolean {
  return Buffer.byteLength(serialized, 'utf8') <= MAX_LEAD_SAMPLE_BYTES;
}

/**
 * How long a captured sample is kept. A day: long enough to build a mapping
 * from this morning's test, short enough that a person's details captured in
 * passing do not sit in a column for good. Reads ignore an older one, so the
 * prune running late cannot stretch it.
 */
export const LEAD_SAMPLE_TTL_MS = 24 * 60 * 60 * 1000;

/** The oldest `receivedAt` a sample may have and still be read. */
export function leadSampleCutoff(now: Date): Date {
  return new Date(now.getTime() - LEAD_SAMPLE_TTL_MS);
}

/**
 * Deletes every sample a day old or older, the reads' own boundary, so what
 * the dashboard can no longer show is not kept either. Run by an always-on
 * maintenance pass; returns how many went.
 */
export async function pruneLeadSamples(now: Date): Promise<number> {
  const { count } = await prisma.campaignLeadSample.deleteMany({
    where: { receivedAt: { lte: leadSampleCutoff(now) } },
  });
  return count;
}

/** How long a kept lead payload is replayable. */
export const LEAD_PAYLOAD_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/** Payloads one replay request re-runs; `remaining` says whether to ask again. */
export const LEAD_REPLAY_BATCH = 200;

/** What a request did, as a kept payload records it. */
interface PayloadOutcome {
  rejected: boolean;
  firstReason: string | null;
}

/**
 * Rejected is "this request was refused": as a whole (`error`), or every lead
 * in it refused for a reason other than a skip rule. A skip rule is the
 * campaign choosing not to call somebody, and replaying it would only choose
 * the same again.
 *
 * A request that took somebody is NOT rejected, even when a sibling lead was
 * refused. A replay re-runs the whole body, and the lead it already took would
 * go back through the library upsert with the old body's name and variables —
 * over whatever a later request wrote. A wrong mapping refuses every lead in
 * a request alike, which is the case replay exists for; one bad phone among a
 * thousand is the sender's data, and replaying it changes nothing.
 */
function outcomeOf(result: LeadIntakeResult): PayloadOutcome {
  const refused = result.invalid.find((lead) => lead.reason !== 'SKIPPED_BY_RULE');
  const firstReason = result.error ?? refused?.reason ?? null;
  const tookSomebody = result.added + result.duplicates > 0;
  return { rejected: result.error !== undefined || (refused !== undefined && !tookSomebody), firstReason };
}

/** The reason a thrown refusal is kept under: the precise one when it was logged under one. */
function refusalReason(error: unknown): string {
  if (error instanceof ApiError) return loggedRefusals.get(error) ?? error.code;
  return 'INTERNAL_ERROR';
}

/**
 * Keeps the request body whole, so a lead the campaign refuses can be replayed
 * once it is fixed. Every request that reaches the parse, both doors — what a
 * request did is settled after it, by `settleLeadPayload`.
 *
 * Best effort, like the sample: a push must never fail over its own copy. The
 * failure is logged by campaign and code only, since the error may quote the
 * row it failed on, and that row is somebody's details.
 */
async function keepLeadPayload(campaignId: string, body: unknown, via: LeadDeliveryVia): Promise<string | null> {
  if (body === undefined || body === null || isEmptyBody(body)) return null;
  try {
    const row = await prisma.leadPayload.create({
      data: { campaignId, via, body: body as Prisma.InputJsonValue },
      select: { id: true },
    });
    return row.id;
  } catch (error) {
    logger.error({ campaignId, code: errorCode(error) }, 'lead intake: could not keep the lead payload');
    return null;
  }
}

/** Records what the request did on its kept payload. Best effort: a lost write leaves it rejected, so replayable. */
async function settleLeadPayload(payloadId: string | null, outcome: PayloadOutcome): Promise<void> {
  if (payloadId === null) return;
  try {
    await prisma.leadPayload.update({ where: { id: payloadId }, data: { ...outcome, settledAt: new Date() } });
  } catch (error) {
    logger.error({ payloadId, code: errorCode(error) }, 'lead intake: could not settle the lead payload');
  }
}

/** Deletes every kept payload 30 days old or older. */
export async function pruneLeadPayloads(now: Date): Promise<number> {
  const { count } = await prisma.leadPayload.deleteMany({
    where: { receivedAt: { lte: new Date(now.getTime() - LEAD_PAYLOAD_TTL_MS) } },
  });
  return count;
}

/**
 * How long an unsettled payload is left alone before a replay may take it.
 * A payload is kept `rejected` before its request runs and settled after, so
 * an unsettled one is either a request still running — which a replay must
 * not race — or one that died mid-way (a crash, a lost settle write), which
 * should be replayable. A live push settles in seconds; two minutes tells
 * the two apart.
 */
export const LEAD_PAYLOAD_SETTLE_MS = 2 * 60_000;

/** The rejected payloads a replay may take: settled ones, and unsettled ones old enough to have died. */
function replayableWhere(campaignId: string, since: Date, now = Date.now()): Prisma.LeadPayloadWhereInput {
  return {
    campaignId,
    rejected: true,
    receivedAt: { gte: since },
    OR: [{ settledAt: { not: null } }, { receivedAt: { lt: new Date(now - LEAD_PAYLOAD_SETTLE_MS) } }],
  };
}

/** How many of a campaign's kept payloads since `since` are rejected and replayable. */
export function countRejectedPayloads(campaignId: string, since: Date): Promise<number> {
  return prisma.leadPayload.count({ where: replayableWhere(campaignId, since) });
}

export interface LeadReplayResult {
  replayed: number;
  added: number;
  duplicates: number;
  /** Replayed and refused again — still in the count, for the next fix. */
  stillRejected: number;
  /** Rejected payloads in the window this request did not reach. */
  remaining: number;
}

/**
 * How long one replay request may keep going before it stops and reports
 * `remaining`. Well inside the dashboard's own request timeout, so the reader
 * is never told a replay failed while it is still running — which is what
 * provokes the second press.
 */
export const LEAD_REPLAY_BUDGET_MS = 20_000;

/**
 * Campaigns with a replay running in this process. One at a time per
 * campaign, so a second press is refused rather than racing the first over
 * the same payloads. In-process, like the rate limiters: the service is one
 * instance, and this moves to Redis on the same trigger they do.
 */
const replaying = new Set<string>();

/**
 * Re-runs a campaign's rejected payloads since `since` through `ingestLeads`
 * — the path a live lead takes, so the dedupe, the top-up core and the
 * auto-resume all apply, and a replay never adds anybody twice.
 *
 * Payloads never replayed go first, then the ones replayed longest ago: one
 * refused again keeps its place in the count but goes to the back, so a
 * batch of leads that are simply bad cannot stand in front of the newer
 * ones a fixed mapping would now take. Bounded by `batch` payloads and by
 * `budgetMs` (at least one payload always runs), and the rest is reported as
 * `remaining`.
 *
 * The campaign is re-read for each payload: a replay can re-open a finished
 * campaign, and the next payload must meet the campaign that left behind. A
 * stop or a deletion mid-way ends the batch. A payload that fails
 * unexpectedly is settled `INTERNAL_ERROR` and the batch carries on — logged
 * by payload and code only, since the error may quote the lead. The whole
 * batch is one row of the delivery log.
 */
export async function replayLeadPayloads({
  workspaceId,
  campaignId,
  since,
  batch = LEAD_REPLAY_BATCH,
  budgetMs = LEAD_REPLAY_BUDGET_MS,
}: {
  workspaceId: string;
  campaignId: string;
  since: Date;
  batch?: number;
  budgetMs?: number;
}): Promise<LeadReplayResult> {
  if (replaying.has(campaignId)) {
    throw new ApiError(
      409,
      'LEAD_REPLAY_IN_PROGRESS',
      'A replay of this campaign is already running. Wait for it to finish, then replay again.',
    );
  }
  replaying.add(campaignId);
  try {
    return await replayBatch({ workspaceId, campaignId, since, batch, budgetMs });
  } finally {
    replaying.delete(campaignId);
  }
}

async function replayBatch({
  workspaceId,
  campaignId,
  since,
  batch,
  budgetMs,
}: {
  workspaceId: string;
  campaignId: string;
  since: Date;
  batch: number;
  budgetMs: number;
}): Promise<LeadReplayResult> {
  const started = Date.now();
  const window = replayableWhere(campaignId, since, started);
  const queue = await prisma.leadPayload.findMany({
    where: window,
    orderBy: [{ replayedAt: { sort: 'asc', nulls: 'first' } }, { receivedAt: 'asc' }, { id: 'asc' }],
    take: batch,
    select: { id: true, body: true },
  });

  const totals = { replayed: 0, added: 0, duplicates: 0, stillRejected: 0 };
  const logged = { leads: 0, skipped: 0, invalid: 0, firstReason: null as string | null };
  const reached: string[] = [];

  for (const payload of queue) {
    if (reached.length > 0 && Date.now() - started >= budgetMs) break;

    let outcome: PayloadOutcome;
    try {
      const campaign = await campaignForIntake(workspaceId, campaignId);
      if (campaign.stoppedAt !== null) break;
      const result = await ingestLeads({ campaign, body: payload.body, via: 'REPLAY' });
      totals.added += result.added;
      totals.duplicates += result.duplicates;
      const skipped = countSkipped(result.invalid);
      logged.leads += result.added + result.duplicates + result.invalid.length;
      logged.skipped += skipped;
      logged.invalid += result.invalid.length - skipped;
      outcome = outcomeOf(result);
    } catch (error) {
      if (error instanceof ApiError && error.code === 'NOT_FOUND') break;
      if (!(error instanceof ApiError)) {
        logger.error({ payloadId: payload.id, code: errorCode(error) }, 'lead intake: a replay failed unexpectedly');
      }
      outcome = { rejected: true, firstReason: refusalReason(error) };
    }

    // Guarded: the payload's leads may already be in, and a 500 here would
    // tell the admin the replay failed and lose the batch's delivery row.
    // Lost, the payload keeps its old settle and comes round again — the
    // core dedupes, so that adds nobody twice.
    try {
      await prisma.leadPayload.update({
        where: { id: payload.id },
        data: { ...outcome, settledAt: new Date(), replayedAt: new Date(), replayCount: { increment: 1 } },
      });
    } catch (error) {
      logger.error({ payloadId: payload.id, code: errorCode(error) }, 'lead intake: could not settle a replayed payload');
    }
    reached.push(payload.id);
    totals.replayed += 1;
    if (outcome.rejected) {
      totals.stillRejected += 1;
      logged.firstReason ??= outcome.firstReason;
    }
  }

  // `recordLeadDelivery` guards itself, so a lost log row never fails the replay.
  if (reached.length > 0) {
    await recordLeadDelivery({
      campaignId,
      via: 'REPLAY',
      added: totals.added,
      duplicates: totals.duplicates,
      counts: logged,
      ...(logged.firstReason ? { firstReason: logged.firstReason } : {}),
    });
  }

  // Rows still rejected that this batch did not reach. Counted rather than
  // inferred, so one refused again is not counted as waiting; inferred from
  // the queue only when the count itself fails.
  let remaining: number;
  try {
    remaining = await prisma.leadPayload.count({ where: { ...window, id: { notIn: reached } } });
  } catch (error) {
    logger.error({ campaignId, code: errorCode(error) }, 'lead intake: could not count what a replay left');
    remaining = queue.length - reached.length;
  }
  return { ...totals, remaining };
}

/**
 * `{}` and `[]`: a body with nothing in it to map, which is what a sender's
 * test button or a content type nobody parsed produces. Kept, it would
 * replace the payload somebody is building a mapping from with nothing.
 */
export function isEmptyBody(body: unknown): boolean {
  return Array.isArray(body) ? body.length === 0 : isPlainObject(body) && Object.keys(body).length === 0;
}

/**
 * Whether this request's body is worth keeping as the sample.
 *
 * A sample is there to build a mapping from, and it holds a real person's
 * details for a day while it is. So it is kept where somebody is building or
 * keeping one: every request through the intake URL — the door whose senders
 * choose their own shape — and a keyed request to a campaign that reads a
 * mapping or has an intake URL. A keyed integration pushing the fixed format
 * into a campaign with neither is configured already, and keeps none.
 */
function keepsLeadSample(campaign: LeadIntakeCampaign, via: LeadDeliveryVia): boolean {
  return via === 'HOOK' || campaign.leadMapping !== null || campaign.leadHook !== null;
}

/**
 * Keeps the request body as the campaign's sample, overwriting the last one,
 * so a mapping can be built from what the sender really sends.
 *
 * Best effort, deliberately: a sample is a convenience for whoever configures
 * the campaign, and a lead push must never fail over it. A body over the cap
 * is not stored and the older sample stays — a mapping is built from a
 * payload's shape, which a 64 KB one already shows.
 */
async function storeLeadSample(
  campaign: LeadIntakeCampaign,
  body: unknown,
  via: LeadDeliveryVia,
): Promise<void> {
  if (!keepsLeadSample(campaign, via)) return;
  if (body === undefined || body === null || isEmptyBody(body)) return;
  const serialized = JSON.stringify(body);
  if (serialized === undefined || !fitsLeadSample(serialized)) return;

  const campaignId = campaign.id;
  const receivedAt = new Date();
  const json = body as Prisma.InputJsonValue;
  try {
    await prisma.campaignLeadSample.upsert({
      where: { campaignId },
      create: { campaignId, body: json, receivedAt },
      update: { body: json, receivedAt },
    });
  } catch (error) {
    // By id and code only: the error may quote the body, which is somebody's lead.
    logger.error({ campaignId, code: errorCode(error) }, 'lead intake: could not store the lead sample');
  }
}

/** A refusal `ingestLeads` already logged, by the precise reason it logged it under. */
const loggedRefusals = new WeakMap<ApiError, string>();

function markLogged(error: ApiError, reason: string): ApiError {
  loggedRefusals.set(error, reason);
  return error;
}

/**
 * Whether `ingestLeads` already wrote this refusal to the delivery log, under
 * a more precise reason than the error's own code. A door that logs the
 * refusals it is handed skips these, so one request is one row.
 */
export function refusalAlreadyLogged(error: ApiError): boolean {
  return loggedRefusals.has(error);
}

/** Rows kept in a campaign's delivery log. */
export const LEAD_DELIVERIES_KEPT = 20;
/** Phones listed on one delivery row. */
const MASKED_PHONES_PER_DELIVERY = 20;

function countSkipped(invalid: readonly InvalidLead[]): number {
  return invalid.filter((lead) => lead.reason === 'SKIPPED_BY_RULE').length;
}

/**
 * Writes one row of the campaign's delivery log and prunes it to the newest
 * twenty, in one transaction, so the log is never longer than it says.
 *
 * Exported for the doors, which record a request `ingestLeads` refused (an
 * inbound-only campaign, a mapping that no longer reads, a stop) the same
 * way, with the refusal's code as its reason.
 *
 * Phones are kept as their last four digits — enough for a person to say
 * "that is the lead I sent", not enough to be a number. No payload is kept.
 *
 * Best effort, like the sample: the leads are committed by the time this
 * runs, and a 500 here would read as a push that failed and provoke a retry
 * that adds nothing.
 */
export async function recordLeadDelivery({
  campaignId,
  via,
  rows = [],
  invalid = [],
  added = 0,
  duplicates = 0,
  firstReason,
  counts,
}: {
  campaignId: string;
  via: LeadDeliveryVia;
  rows?: readonly ParsedContactRow[];
  invalid?: readonly InvalidLead[];
  added?: number;
  duplicates?: number;
  /** The whole request's reason, when it was refused before any lead was read. */
  firstReason?: string;
  /** Totals given outright, for a row that sums many requests (a replay) rather than parsing one. */
  counts?: { leads: number; skipped: number; invalid: number };
}): Promise<void> {
  const skipped = counts?.skipped ?? countSkipped(invalid);

  try {
    await prisma.$transaction([
      prisma.leadDelivery.create({
        data: {
          campaignId,
          via,
          receivedAt: new Date(),
          leads: counts?.leads ?? rows.length + invalid.length,
          added,
          duplicates,
          skipped,
          invalid: counts?.invalid ?? invalid.length - skipped,
          firstReason: firstReason ?? invalid[0]?.reason ?? null,
          maskedPhones: rows.slice(0, MASKED_PHONES_PER_DELIVERY).map((row) => row.phone.slice(-4)),
        },
      }),
      // The id breaks ties, so two requests in one millisecond prune one order.
      //
      // Under READ COMMITTED two concurrent deliveries can each see the
      // other's insert as uncommitted, keep their own twenty and both commit,
      // leaving twenty-one rows until the next insert prunes again. Invisible:
      // the listing takes the newest twenty, and the extra is the oldest.
      prisma.$executeRaw`
        DELETE FROM "LeadDelivery"
        WHERE "campaignId" = ${campaignId}
          AND id NOT IN (
            SELECT id FROM "LeadDelivery"
            WHERE "campaignId" = ${campaignId}
            ORDER BY "receivedAt" DESC, id DESC
            LIMIT ${LEAD_DELIVERIES_KEPT}
          )`,
    ]);
  } catch (error) {
    logger.error({ campaignId, code: errorCode(error) }, 'lead intake: could not record the lead delivery');
  }
}

/**
 * What an intake failure is logged as: the error's code, or its class name
 * when it has none. Never the error itself — a storage error quotes the row it
 * failed on, and on this path that row is a lead's details; the logger's
 * redaction cannot see inside a message.
 */
export function errorCode(error: unknown): string {
  if (typeof error === 'object' && error !== null) {
    const { code, name } = error as { code?: unknown; name?: unknown };
    if (typeof code === 'string' && code) return code;
    if (typeof name === 'string' && name) return name;
  }
  return 'UnknownError';
}

/**
 * A refused resume, in a sentence fit to be stored on the campaign.
 *
 * Every gate `resumeCampaign` runs words its own refusal for a customer, so
 * the message is used as it is — with one exception. `VALIDATION_ERROR` on
 * this path can only be the adapter passing an upstream 400 through, in the
 * platform's own words; that is tolerable in a response read once, and not in
 * a column the campaign page prints until somebody resumes it. The supplier
 * check is the backstop for any other passthrough added later.
 */
function resumeRefusalSentence(error: ApiError): string {
  if (error.code === 'VALIDATION_ERROR' || /vocobase|voicelink/i.test(error.message)) {
    return 'the voice platform refused the request. Try resuming it, and contact support if it is refused again.';
  }
  return error.message;
}
