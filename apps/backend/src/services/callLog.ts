import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { ApiError } from '../lib/errors.js';
import { agentIsUsable } from '../lib/agentVisibility.js';
import { foldBucketName } from '../lib/campaignBuckets.js';
import { reachedAttemptSql } from '../lib/campaignOutcomes.js';
import { NEVER_PLACED, neverPlacedSql } from '../lib/dialBudget.js';
import { escapeLike, phoneMatchSql, phoneSearch } from '../lib/contactSearch.js';
import { createPromiseCache } from '../lib/promiseCache.js';
import { OPEN_CALL_WINDOW_MS } from './campaignInbound.js';
import { CALL_OUTCOME_REASON_KEY, NEXT_CALL_INSTRUCTIONS_KEY } from '../lib/extractionConfig.js';
import { readInsightConfig, type LeadField } from '../lib/insightConfig.js';
import { normalizeTranscript, type Transcript } from '../lib/serialize.js';
import {
  isRecord,
  loadInsightCampaigns,
  loadThemeMatches,
  readLeadFields,
  type InsightCampaign,
} from '../lib/campaignInsights/core.js';

/**
 * The Calls log: every call a workspace's campaigns placed or received, read
 * from this service's own tables.
 *
 * Two sources, one list. Campaign dials are `CallAttempt` rows with a contact,
 * and a claim the platform refused (`neverPlacedSql`) is not a dial — no
 * telephone rang, so it has no place in a call log. A dial still ringing IS
 * here, unlike in the insight rollups: this is the page an operator watches a
 * running campaign on, and a live call missing from it reads as a dialer that
 * stopped. Inbound calls are `CampaignInboundCall` rows, prefixed `in_` so the
 * two id spaces can share one list and one detail route.
 *
 * Both are scoped through the CAMPAIGN's workspace, not the row's own
 * `workspaceId` snapshot. A staff campaign transfer moves the campaign and
 * leaves those snapshots behind, and the Leads page and the campaign's own
 * pages already follow the campaign — a call log that disagreed with them
 * about whose calls these are would be the one surface telling a different
 * story.
 *
 * The listing is paged in SQL with an exact total from a COUNT under the same
 * filters: unlike the platform-backed call history there is no walk and no
 * budget, so there is no reason to answer anything but the real number. The
 * heavy columns — transcript and extraction — are never read by the list; the
 * detail route fetches them for one call at a time.
 */

export const DEFAULT_PAGE_SIZE = 50;
export const MAX_PAGE_SIZE = 100;
export const MAX_QUERY_CHARS = 80;
const MAX_PAGE = 1_000_000;

/** The prefix that marks an inbound call's id in this surface. */
const INBOUND_PREFIX = 'in_';

export interface CallLogQuery {
  page: number;
  pageSize: number;
  q: string | null;
  campaignId: string | null;
  agentId: string | null;
  from: Date | null;
  to: Date | null;
  /** Lower-cased; matched against the status and the disposition. */
  status: string | null;
  /** Inclusive bounds on the call's own duration, in seconds. */
  minDurationSecs: number | null;
  maxDurationSecs: number | null;
}

type LeadFields = Record<LeadField, string | null>;

export interface CallLogRow {
  id: string;
  direction: 'outbound' | 'inbound';
  startedAt: string | null;
  campaign: { id: string; name: string } | null;
  agent: { id: string; name: string } | null;
  phone: string;
  fields: LeadFields;
  attemptOrdinal: number | null;
  durationSecs: number | null;
  status: string;
  disposition: string | null;
  tier: { key: string; name: string; won: boolean } | null;
  whatsapp: 'sent' | 'skipped' | 'failed' | null;
  hasRecording: boolean;
  upstreamCallId: string | null;
}

export interface CallLogPage {
  items: CallLogRow[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface CallLogDetail {
  id: string;
  summary: { source: 'extraction' | 'call_note'; text: string } | null;
  transcript: Transcript;
  themes: string[];
  extraction: Record<string, unknown> | null;
  recordingAvailable: boolean;
  upstreamCallId: string | null;
}

// ---------------------------------------------------------------------------
// Query parsing
// ---------------------------------------------------------------------------

/**
 * A timestamp with an explicit zone, the rule the call history holds: a naive
 * `2026-09-01T10:00` means a different instant on every server it reaches.
 */
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;

function invalid(message: string): ApiError {
  return new ApiError(400, 'VALIDATION_ERROR', message);
}

/** One string or nothing; a repeated parameter has no single right answer. */
function single(name: string, raw: unknown): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'string') throw invalid(`${name} must be given at most once.`);
  const trimmed = raw.trim();
  return trimmed === '' ? null : trimmed;
}

/**
 * A whole number of at least 1. Bad input is refused rather than defaulted — a
 * page that quietly answers page 1 under page x's heading is worse than a 400.
 * The ceiling is applied by the caller.
 */
export function positiveParam(name: string, raw: unknown, fallback: number, max = Number.MAX_SAFE_INTEGER): number {
  const value = single(name, raw);
  if (value === null) return fallback;
  if (!/^\d+$/.test(value)) throw invalid(`${name} must be a whole number of at least 1.`);
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 1 || n > max) {
    throw invalid(`${name} must be a whole number between 1 and ${max}.`);
  }
  return n;
}

function instant(name: string, raw: unknown): Date | null {
  const value = single(name, raw);
  if (value === null) return null;
  const at = TIMESTAMP.test(value) ? new Date(value) : null;
  if (!at || Number.isNaN(at.getTime())) {
    throw invalid(`${name} must be an ISO 8601 timestamp with a timezone.`);
  }
  return at;
}

/** A day; no call this platform places runs longer. */
const MAX_DURATION_SECS = 86_400;

function durationParam(name: string, raw: unknown): number | null {
  const value = single(name, raw);
  if (value === null) return null;
  const n = /^\d+$/.test(value) ? Number(value) : NaN;
  if (!Number.isSafeInteger(n) || n > MAX_DURATION_SECS) {
    throw invalid(`${name} must be a whole number of seconds between 0 and ${MAX_DURATION_SECS}.`);
  }
  return n;
}

/**
 * `minDurationSecs` / `maxDurationSecs`, both inclusive. Shared by the call log
 * and the leads list so the two refuse the same input the same way. A bound
 * excludes a call with no duration yet — one still in flight has no length to
 * compare, and counting it as zero would put it under every "under 30s".
 */
export function durationRangeParams(query: Record<string, unknown>): {
  minDurationSecs: number | null;
  maxDurationSecs: number | null;
} {
  const minDurationSecs = durationParam('minDurationSecs', query.minDurationSecs);
  const maxDurationSecs = durationParam('maxDurationSecs', query.maxDurationSecs);
  if (minDurationSecs !== null && maxDurationSecs !== null && minDurationSecs > maxDurationSecs) {
    throw invalid('minDurationSecs must not be more than maxDurationSecs.');
  }
  return { minDurationSecs, maxDurationSecs };
}

/** Both bounds against one seconds column, as SQL clauses. */
export function durationRangeSql(
  column: Prisma.Sql,
  range: { minDurationSecs: number | null; maxDurationSecs: number | null },
): Prisma.Sql[] {
  const clauses: Prisma.Sql[] = [];
  if (range.minDurationSecs !== null) clauses.push(Prisma.sql`${column} >= ${range.minDurationSecs}`);
  if (range.maxDurationSecs !== null) clauses.push(Prisma.sql`${column} <= ${range.maxDurationSecs}`);
  return clauses;
}

/** The free-text search, trimmed and bounded. */
export function searchParam(raw: unknown): string | null {
  const q = single('q', raw);
  if (q !== null && q.length > MAX_QUERY_CHARS) {
    throw invalid(`q must be at most ${MAX_QUERY_CHARS} characters.`);
  }
  return q;
}

export function parseCallLogQuery(query: Record<string, unknown>): CallLogQuery {
  const page = positiveParam('page', query.page, 1, MAX_PAGE);
  // Clamped rather than refused above the cap, the convention every paged
  // listing here follows: wanting more is reasonable, the cap is ours.
  const pageSize = Math.min(positiveParam('pageSize', query.pageSize, DEFAULT_PAGE_SIZE), MAX_PAGE_SIZE);
  const from = instant('from', query.from);
  const to = instant('to', query.to);
  if (from && to && from > to) throw invalid('from must not be later than to.');

  return {
    page,
    pageSize,
    q: searchParam(query.q),
    campaignId: single('campaignId', query.campaignId),
    agentId: single('agentId', query.agentId),
    from,
    to,
    status: single('status', query.status)?.toLowerCase() ?? null,
    ...durationRangeParams(query),
  };
}

/**
 * A filter id that names nothing in this workspace is a 404, never an empty
 * list: the empty answer would begin returning rows the day the resource
 * moved, which makes the filter an existence oracle. The rule the call
 * history's filters already hold.
 */
export async function assertCallLogFilters(workspaceId: string, query: CallLogQuery): Promise<void> {
  if (query.campaignId) {
    const found = await prisma.campaign.findFirst({ where: { id: query.campaignId, workspaceId }, select: { id: true } });
    if (!found) throw new ApiError(404, 'NOT_FOUND', 'Campaign not found.');
  }
  if (query.agentId) {
    const found = await prisma.agent.findFirst({ where: { id: query.agentId, workspaceId }, select: { id: true } });
    if (!found) throw new ApiError(404, 'NOT_FOUND', 'Agent not found.');
  }
}

// ---------------------------------------------------------------------------
// Campaign mappings, cached
// ---------------------------------------------------------------------------

/**
 * The campaigns' field mappings and won buckets, per workspace, for 30 s.
 *
 * The page polls every 12 s, and resolving a mapping reads each campaign's
 * latest 200 dials for the variable names it actually sends. Those names
 * change when a campaign's list or agent changes, not between two polls.
 */
const campaignCache = createPromiseCache<Map<string, InsightCampaign>>({ ttlMs: 30_000, maxEntries: 500 });

async function campaignsOf(workspaceId: string): Promise<Map<string, InsightCampaign>> {
  return campaignCache.get(workspaceId, () =>
    loadInsightCampaigns(workspaceId, { includeInboundOnly: true }).then((list) => new Map(list.map((c) => [c.id, c]))),
  );
}

/** Test seam: forget every cached mapping. */
export function clearCallLogCache(): void {
  campaignCache.clear();
}

// ---------------------------------------------------------------------------
// The listing
// ---------------------------------------------------------------------------

/**
 * Both sources as one relation of the columns the filters read, workspace
 * scoped. `variables` rides along only for the search; the page itself is
 * enriched from the source tables afterwards, by id.
 */
function callsRelation(workspaceId: string, openSince: Date): Prisma.Sql {
  return Prisma.sql`
    SELECT 'outbound'::text        AS direction,
           a.id                    AS id,
           a."startedAt"           AS started_at,
           a."campaignId"          AS campaign_id,
           k."agentId"             AS agent_id,
           c.name                  AS contact_name,
           c.phone                 AS phone,
           LOWER(a.status::text)   AS status,
           a.disposition           AS disposition,
           a."durationSecs"        AS duration_secs,
           a.variables             AS variables
    FROM "CallAttempt" a
    JOIN "Campaign" k        ON k.id = a."campaignId" AND k."workspaceId" = ${workspaceId}
    JOIN "CampaignContact" cc ON cc.id = a."campaignContactId"
    JOIN "Contact" c         ON c.id = cc."contactId"
    WHERE a."campaignContactId" IS NOT NULL
      AND NOT ${neverPlacedSql('a')}
    UNION ALL
    SELECT 'inbound'::text         AS direction,
           i.id                    AS id,
           i."arrivedAt"           AS started_at,
           i."campaignId"          AS campaign_id,
           k."agentId"             AS agent_id,
           c.name                  AS contact_name,
           i."fromNumber"          AS phone,
           ${inboundStatusSql(openSince)} AS status,
           i.disposition           AS disposition,
           i."durationSecs"        AS duration_secs,
           NULL::jsonb             AS variables
    FROM "CampaignInboundCall" i
    JOIN "Campaign" k             ON k.id = i."campaignId" AND k."workspaceId" = ${workspaceId}
    LEFT JOIN "CampaignContact" cc ON cc.id = i."campaignContactId"
    LEFT JOIN "Contact" c         ON c.id = COALESCE(cc."contactId", i."contactId")`;
}

function filterSql(query: CallLogQuery): Prisma.Sql {
  const clauses: Prisma.Sql[] = [];
  if (query.campaignId) clauses.push(Prisma.sql`u.campaign_id = ${query.campaignId}`);
  if (query.agentId) clauses.push(Prisma.sql`u.agent_id = ${query.agentId}`);
  if (query.from) clauses.push(Prisma.sql`u.started_at >= ${query.from}`);
  if (query.to) clauses.push(Prisma.sql`u.started_at <= ${query.to}`);
  if (query.status) {
    clauses.push(Prisma.sql`(u.status = ${query.status} OR LOWER(u.disposition) = ${query.status})`);
  }
  clauses.push(...durationRangeSql(Prisma.sql`u.duration_secs`, query));
  if (query.q) {
    // `%` and `_` typed into the box are text, not wildcards. The CASE, not an
    // AND, guards jsonb_each_text: it raises on a non-object, and Postgres
    // does not promise to evaluate AND's arms in order.
    const like = `%${escapeLike(query.q)}%`;
    const phone = phoneSearch(query.q);
    clauses.push(Prisma.sql`(
      u.contact_name ILIKE ${like}
      OR ${phone ? phoneMatchSql(Prisma.sql`u.phone`, phone) : Prisma.sql`false`}
      OR u.disposition ILIKE ${like}
      OR u.status ILIKE ${like}
      OR CASE WHEN jsonb_typeof(u.variables) = 'object'
              THEN EXISTS (SELECT 1 FROM jsonb_each_text(u.variables) v WHERE v.value ILIKE ${like})
              ELSE false END
    )`);
  }
  return clauses.length ? Prisma.sql`WHERE ${Prisma.join(clauses, ' AND ')}` : Prisma.empty;
}

interface PageKey {
  direction: 'outbound' | 'inbound';
  id: string;
}

/**
 * An inbound call's status. The routing policy writes the row while the phone
 * rings and only the completion webhook stamps `endedAt`, so an open row is a
 * call in progress, not a finished one — until it is older than the settle's
 * own give-up window (`OPEN_CALL_WINDOW_MS`). Nothing reaps these rows, and
 * past that window no completion will ever be matched to one, so "in
 * progress" would stay true forever of a call that ended long ago. It reads
 * `abandoned` instead: the word the outbound reaper writes for a call whose
 * outcome was never learned, and one the dashboard's status filter already
 * offers. A completion that does land later still settles it to `completed`.
 *
 * `openSince` is computed once per request and shared by every statement
 * that reads it, so the list, its COUNT and the page's rows agree.
 */
function inboundStatusSql(openSince: Date): Prisma.Sql {
  return Prisma.sql`CASE WHEN i."endedAt" IS NOT NULL THEN 'completed'
                         WHEN i."arrivedAt" < ${openSince} THEN 'abandoned'
                         ELSE 'in_progress' END`;
}

/** The instant before which an open inbound row is abandoned. */
function openCallCutoff(now = Date.now()): Date {
  return new Date(now - OPEN_CALL_WINDOW_MS);
}

interface AttemptRow {
  id: string;
  started_at: Date;
  campaign_id: string;
  campaign_name: string;
  agent_id: string | null;
  agent_name: string | null;
  agent_status: string | null;
  agent_workspace_id: string | null;
  phone: string;
  contact_name: string | null;
  metadata: unknown;
  variables: unknown;
  ordinal: bigint | null;
  duration_secs: number | null;
  status: string;
  disposition: string | null;
  bucket: string | null;
  whatsapp: string | null;
  recording: boolean | null;
  call_id: string | null;
}

interface InboundRow extends Omit<AttemptRow, 'ordinal' | 'variables' | 'call_id'> {
  phone_call_id: string | null;
}

/**
 * The page's dials, with everything a row draws. The ordinal is counted here,
 * per row of the page, rather than windowed over the workspace: it must count
 * every placed dial of the contact whatever the filters exclude, and a window
 * over the whole history would cost the whole history on every poll.
 */
async function attemptRows(ids: string[]): Promise<AttemptRow[]> {
  if (ids.length === 0) return [];
  return prisma.$queryRaw<AttemptRow[]>`
    SELECT a.id,
           a."startedAt"          AS started_at,
           k.id                   AS campaign_id,
           k.name                 AS campaign_name,
           ag.id                  AS agent_id,
           ag.name                AS agent_name,
           ag.status              AS agent_status,
           ag."workspaceId"       AS agent_workspace_id,
           c.phone,
           c.name                 AS contact_name,
           c.metadata,
           a.variables,
           CASE WHEN a."resolvedAt" IS NULL THEN NULL ELSE (
             SELECT COUNT(*) FROM "CallAttempt" b
             WHERE b."campaignContactId" = a."campaignContactId"
               AND b."resolvedAt" IS NOT NULL
               AND NOT ${neverPlacedSql('b')}
               AND b."attemptNo" <= a."attemptNo"
           ) END                  AS ordinal,
           a."durationSecs"       AS duration_secs,
           a.status::text         AS status,
           a.disposition,
           CASE WHEN k."leadBucketKey" IS NOT NULL AND COALESCE(${reachedAttemptSql('a')}, false)
                THEN NULLIF(BTRIM(a.extraction ->> k."leadBucketKey"), '') END AS bucket,
           (SELECT w.outcome::text FROM "WhatsappMessage" w
             WHERE a."upstreamSessionId" IS NOT NULL AND w."upstreamSessionId" = a."upstreamSessionId"
             ORDER BY w."eventAt" DESC, w.id ASC LIMIT 1) AS whatsapp,
           a."recordingAvailable" AS recording,
           a."upstreamCallId"     AS call_id
    FROM "CallAttempt" a
    JOIN "Campaign" k         ON k.id = a."campaignId"
    JOIN "CampaignContact" cc ON cc.id = a."campaignContactId"
    JOIN "Contact" c          ON c.id = cc."contactId"
    LEFT JOIN "Agent" ag      ON ag.id = k."agentId"
    WHERE a.id = ANY(${ids})`;
}

/** An inbound call's tier is read off its extraction, which only a call that
 *  connected carries — there is no voicemail to guard against here. */
async function inboundRows(ids: string[], openSince: Date): Promise<InboundRow[]> {
  if (ids.length === 0) return [];
  return prisma.$queryRaw<InboundRow[]>`
    SELECT i.id,
           i."arrivedAt"          AS started_at,
           k.id                   AS campaign_id,
           k.name                 AS campaign_name,
           ag.id                  AS agent_id,
           ag.name                AS agent_name,
           ag.status              AS agent_status,
           ag."workspaceId"       AS agent_workspace_id,
           i."fromNumber"         AS phone,
           c.name                 AS contact_name,
           c.metadata,
           i."durationSecs"       AS duration_secs,
           ${inboundStatusSql(openSince)} AS status,
           i.disposition,
           CASE WHEN k."leadBucketKey" IS NOT NULL
                THEN NULLIF(BTRIM(i.extraction ->> k."leadBucketKey"), '') END AS bucket,
           (SELECT w.outcome::text FROM "WhatsappMessage" w
             WHERE i."upstreamSessionId" IS NOT NULL AND w."upstreamSessionId" = i."upstreamSessionId"
             ORDER BY w."eventAt" DESC, w.id ASC LIMIT 1) AS whatsapp,
           i."recordingAvailable" AS recording,
           i."upstreamPhoneCallId" AS phone_call_id
    FROM "CampaignInboundCall" i
    JOIN "Campaign" k             ON k.id = i."campaignId"
    LEFT JOIN "CampaignContact" cc ON cc.id = i."campaignContactId"
    LEFT JOIN "Contact" c         ON c.id = COALESCE(cc."contactId", i."contactId")
    LEFT JOIN "Agent" ag          ON ag.id = k."agentId"
    WHERE i.id = ANY(${ids})`;
}

const EMPTY_FIELDS: LeadFields = { name: null, business: null, city: null, category: null, volume: null };

function tierOf(campaign: InsightCampaign | undefined, bucket: string | null): CallLogRow['tier'] {
  if (!bucket) return null;
  const key = foldBucketName(bucket);
  const won = new Set((campaign?.wonBuckets ?? []).map(foldBucketName));
  return { key, name: bucket, won: won.has(key) };
}

function whatsappOf(outcome: string | null): CallLogRow['whatsapp'] {
  const lower = outcome?.toLowerCase();
  return lower === 'sent' || lower === 'skipped' || lower === 'failed' ? lower : null;
}

function shapeRow(
  workspaceId: string,
  campaigns: Map<string, InsightCampaign>,
  row: AttemptRow | InboundRow,
  direction: 'outbound' | 'inbound',
): CallLogRow {
  const campaign = campaigns.get(row.campaign_id);
  const agentUsable =
    row.agent_id !== null &&
    agentIsUsable({ status: row.agent_status, workspaceId: row.agent_workspace_id }, workspaceId);
  const outbound = direction === 'outbound' ? (row as AttemptRow) : null;

  return {
    id: outbound ? row.id : `${INBOUND_PREFIX}${row.id}`,
    direction,
    startedAt: row.started_at ? row.started_at.toISOString() : null,
    campaign: { id: row.campaign_id, name: row.campaign_name },
    agent: agentUsable ? { id: row.agent_id!, name: row.agent_name ?? '' } : null,
    phone: row.phone,
    fields: campaign
      ? readLeadFields(campaign, {
          variables: outbound?.variables ?? null,
          metadata: row.metadata,
          contact_name: row.contact_name,
        })
      : { ...EMPTY_FIELDS, name: row.contact_name?.trim() || null },
    attemptOrdinal: outbound?.ordinal != null ? Number(outbound.ordinal) : null,
    durationSecs: row.duration_secs,
    status: row.status.toLowerCase(),
    disposition: row.disposition,
    tier: tierOf(campaign, row.bucket),
    whatsapp: whatsappOf(row.whatsapp),
    hasRecording: row.recording === true,
    upstreamCallId: outbound ? outbound.call_id : (row as InboundRow).phone_call_id,
  };
}

export async function listCallLog(workspaceId: string, query: CallLogQuery): Promise<CallLogPage> {
  const openSince = openCallCutoff();
  const relation = callsRelation(workspaceId, openSince);
  const where = filterSql(query);
  const offset = (query.page - 1) * query.pageSize;

  const [counted, keys, campaigns] = await Promise.all([
    prisma.$queryRaw<{ total: bigint }[]>`SELECT COUNT(*) AS total FROM (${relation}) u ${where}`,
    // Newest first; the id breaks ties so no row lands on two pages.
    prisma.$queryRaw<PageKey[]>`
      SELECT u.direction, u.id FROM (${relation}) u ${where}
      ORDER BY u.started_at DESC, u.id DESC
      LIMIT ${query.pageSize} OFFSET ${offset}`,
    campaignsOf(workspaceId),
  ]);

  const [attempts, inbound] = await Promise.all([
    attemptRows(keys.filter((k) => k.direction === 'outbound').map((k) => k.id)),
    inboundRows(
      keys.filter((k) => k.direction === 'inbound').map((k) => k.id),
      openSince,
    ),
  ]);
  const byAttempt = new Map(attempts.map((r) => [r.id, r]));
  const byInbound = new Map(inbound.map((r) => [r.id, r]));

  const items = keys.flatMap((k): CallLogRow[] => {
    const row = k.direction === 'outbound' ? byAttempt.get(k.id) : byInbound.get(k.id);
    // A row deleted between the two reads is simply absent from the page.
    return row ? [shapeRow(workspaceId, campaigns, row, k.direction)] : [];
  });

  const total = Number(counted[0]?.total ?? 0);
  return {
    items,
    page: query.page,
    pageSize: query.pageSize,
    total,
    totalPages: Math.ceil(total / query.pageSize),
  };
}

// ---------------------------------------------------------------------------
// One call, in full
// ---------------------------------------------------------------------------

function blankToNull(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

/**
 * What the call was about, in one sentence.
 *
 * The campaign's own summary answer first — the first extraction key named
 * like a summary that carries text. Failing that, the platform's call note:
 * why the call ended as it did, then what the next call should do. Neither is
 * invented from the other, and a call with neither has no summary.
 */
export function summaryOf(extraction: Record<string, unknown> | null): CallLogDetail['summary'] {
  if (!extraction) return null;
  for (const [key, value] of Object.entries(extraction)) {
    const text = /summary/i.test(key) ? blankToNull(value) : null;
    if (text) return { source: 'extraction', text };
  }
  const note = [blankToNull(extraction[CALL_OUTCOME_REASON_KEY]), blankToNull(extraction[NEXT_CALL_INSTRUCTIONS_KEY])]
    .filter((part): part is string => part !== null)
    .join('. ');
  return note ? { source: 'call_note', text: note } : null;
}

/**
 * One call's heavy half — summary, transcript, themes, extraction — for the
 * row a reader expanded. Workspace-scoped through the campaign, so a foreign
 * id and a nonexistent one are the same 404.
 *
 * Exported for the Leads page, which shows a lead's representative call
 * through exactly this shape.
 */
export async function callLogDetail(workspaceId: string, id: string): Promise<CallLogDetail> {
  const notFound = new ApiError(404, 'NOT_FOUND', 'Call not found.');

  if (id.startsWith(INBOUND_PREFIX)) {
    const call = await prisma.campaignInboundCall.findUnique({
      where: { id: id.slice(INBOUND_PREFIX.length) },
      select: { campaignId: true, extraction: true, transcript: true, recordingAvailable: true, upstreamPhoneCallId: true },
    });
    const owned = call && (await prisma.campaign.findFirst({ where: { id: call.campaignId, workspaceId }, select: { id: true } }));
    if (!call || !owned) throw notFound;

    const extraction = isRecord(call.extraction) ? call.extraction : null;
    return {
      id,
      summary: summaryOf(extraction),
      transcript: normalizeTranscript(call.transcript),
      // Themes are counted over dials; an inbound call is not one.
      themes: [],
      extraction,
      recordingAvailable: call.recordingAvailable === true,
      upstreamCallId: call.upstreamPhoneCallId,
    };
  }

  // A refused claim is not a row of the log, so it has no detail either: the
  // same id must not be absent from the list and readable here.
  const attempt = await prisma.callAttempt.findFirst({
    where: { id, campaignContactId: { not: null }, campaign: { workspaceId }, NOT: NEVER_PLACED },
    select: {
      campaignId: true,
      extraction: true,
      transcript: true,
      recordingAvailable: true,
      upstreamCallId: true,
      campaign: { select: { insightConfig: true } },
    },
  });
  if (!attempt || !attempt.campaignId) throw notFound;

  const themes = readInsightConfig(attempt.campaign?.insightConfig).themes ?? [];
  const matched = new Set((await loadThemeMatches(attempt.campaignId, themes, { attemptIds: [id] })).get(id) ?? []);
  const extraction = isRecord(attempt.extraction) ? attempt.extraction : null;

  return {
    id,
    summary: summaryOf(extraction),
    transcript: normalizeTranscript(attempt.transcript),
    themes: themes.filter((t) => matched.has(t.id)).map((t) => t.label),
    extraction,
    recordingAvailable: attempt.recordingAvailable === true,
    upstreamCallId: attempt.upstreamCallId,
  };
}
