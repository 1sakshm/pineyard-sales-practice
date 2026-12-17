import { Prisma, type CampaignContactStatus, type WhatsappOutcome } from '@prisma/client';
import { prisma } from '../prisma.js';
import { reachedAttemptSql } from '../campaignOutcomes.js';
import { neverPlacedSql } from '../dialBudget.js';
import { foldBucketName } from '../campaignBuckets.js';
import { CREDIT_MULTIPLIER } from '../credits.js';
import {
  type InsightConfig,
  type LeadField,
  readInsightConfig,
  resolveBucketOrder,
  resolveDisqualified,
  resolveLeadFields,
  themePattern,
  type InsightTheme,
} from '../insightConfig.js';

/**
 * The shared reading behind the campaign Analytics tab, the Calls log and the
 * Leads page.
 *
 * The split is deliberate: SQL fetches LIGHT per-call facts (no transcript, no
 * variables blob beyond one per lead), and the rollups — best-ever tier,
 * attempt ordinals, fresh vs old, local dates — are plain TypeScript over those
 * facts. That keeps every rule in one readable place with pure tests, and keeps
 * the heavy JSON off the wire. The two questions that genuinely need the
 * transcript (themes and quotes) are asked of Postgres directly, below.
 *
 * Every rule here is the platform's existing definition where one exists:
 * `neverPlacedSql` decides whether a dial happened, `reachedAttemptSql`
 * whether a person was on the line, `foldBucketName` whether two answers are
 * one bucket. See docs/plans/2026-09-29-campaign-insights-design.md §1.
 */

export const DEFAULT_TIMEZONE = 'Asia/Kolkata';

/** Transcript roles that are the customer's side of the conversation. */
export const CUSTOMER_ROLES = ['user', 'customer', 'caller', 'human'] as const;

// ---------------------------------------------------------------------------
// Campaigns
// ---------------------------------------------------------------------------

export interface InsightCampaign {
  id: string;
  workspaceId: string;
  name: string;
  type: 'OUTBOUND' | 'INBOUND' | 'BOTH';
  /** IANA zone every local date and hour is read in. Always valid for Intl. */
  timezone: string;
  leadBucketKey: string | null;
  wonBuckets: string[];
  config: InsightConfig;
  /** Variable names this campaign actually sends, in the order first seen. */
  variableKeys: string[];
  /** Which variable fills each lead column, config over guess. */
  fields: Record<LeadField, string | null>;
  /** agent variable → CSV column, for reading a value back out of metadata. */
  columnFor: Record<string, string>;
}

function validZone(zone: string | null | undefined): string {
  if (!zone) return DEFAULT_TIMEZONE;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return zone;
  } catch {
    return DEFAULT_TIMEZONE;
  }
}

/**
 * Loads a workspace's campaigns with everything a report needs to read them.
 * Always scoped by workspace: a campaign id from elsewhere finds nothing.
 */
export async function loadInsightCampaigns(
  workspaceId: string,
  options: { campaignIds?: string[]; includeInboundOnly?: boolean } = {},
): Promise<InsightCampaign[]> {
  const rows = await prisma.campaign.findMany({
    where: {
      workspaceId,
      ...(options.campaignIds ? { id: { in: options.campaignIds } } : {}),
      ...(options.includeInboundOnly ? {} : { type: { not: 'INBOUND' } }),
    },
    select: {
      id: true,
      workspaceId: true,
      name: true,
      type: true,
      timezone: true,
      leadBucketKey: true,
      wonBuckets: true,
      insightConfig: true,
      variableMap: true,
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
  });

  return Promise.all(
    rows.map(async (row) => {
      const map = isRecord(row.variableMap) ? row.variableMap : {};
      const columnFor: Record<string, string> = {};
      const mapped: string[] = [];
      for (const [column, variable] of Object.entries(map)) {
        if (typeof variable !== 'string') continue;
        columnFor[variable] = column;
        mapped.push(variable);
      }

      const variableKeys = unique([...mapped, ...(await recentVariableKeys(row.id))]);
      const config = readInsightConfig(row.insightConfig);

      return {
        id: row.id,
        workspaceId: row.workspaceId,
        name: row.name,
        type: row.type,
        timezone: validZone(row.timezone),
        leadBucketKey: row.leadBucketKey,
        wonBuckets: row.wonBuckets,
        config,
        variableKeys,
        fields: resolveLeadFields(config, variableKeys),
        columnFor,
      };
    }),
  );
}

/** The variable names the latest 200 dials actually carried, in first-seen order. */
async function recentVariableKeys(campaignId: string): Promise<string[]> {
  const rows = await prisma.callAttempt.findMany({
    where: { campaignId, variables: { not: Prisma.AnyNull } },
    select: { variables: true },
    orderBy: [{ startedAt: 'desc' }, { id: 'asc' }],
    take: 200,
  });
  const keys: string[] = [];
  for (const row of rows) {
    if (isRecord(row.variables)) keys.push(...Object.keys(row.variables));
  }
  return unique(keys);
}

// ---------------------------------------------------------------------------
// Call facts
// ---------------------------------------------------------------------------

/** One placed dial, light. `ordinal` counts placed dials only, per lead. */
export interface AttemptFact {
  id: string;
  campaignId: string;
  campaignContactId: string;
  attemptNo: number;
  ordinal: number;
  startedAt: Date;
  durationSecs: number | null;
  status: string;
  disposition: string | null;
  reached: boolean;
  /** Folded bucket answer, only on a reached dial. */
  tier: string | null;
  /** The answer as the model wrote it, for choosing a display spelling. */
  tierRaw: string | null;
  upstreamSessionId: string | null;
  upstreamCallId: string | null;
  recordingAvailable: boolean | null;
  spendInternal: bigint;
}

/** One inbound call to a campaign. Never a dial. */
export interface InboundFact {
  id: string;
  campaignId: string;
  campaignContactId: string | null;
  arrivedAt: Date;
  /**
   * Settled: the call's completion has closed the row. The routing policy
   * writes the row while the phone is still ringing, so an open one is a call
   * still in progress, or one whose completion never arrived — not yet a
   * conversation with anybody. A settled one is: the agent answers every
   * call it is routed, and only an answered call has a session to complete.
   */
  reached: boolean;
  durationSecs: number | null;
  tier: string | null;
  tierRaw: string | null;
  upstreamSessionId: string | null;
  upstreamPhoneCallId: string | null;
  recordingAvailable: boolean | null;
}

export interface CallFacts {
  attempts: AttemptFact[];
  inbound: InboundFact[];
}

interface AttemptRow {
  id: string;
  campaign_id: string;
  cc_id: string;
  attempt_no: number;
  started_at: Date;
  duration_secs: number | null;
  status: string;
  disposition: string | null;
  reached: boolean;
  bucket: string | null;
  session_id: string | null;
  call_id: string | null;
  recording: boolean | null;
  spend: bigint | null;
}

interface InboundRow {
  id: string;
  campaign_id: string;
  cc_id: string | null;
  arrived_at: Date;
  reached: boolean;
  duration_secs: number | null;
  bucket: string | null;
  session_id: string | null;
  phone_call_id: string | null;
  recording: boolean | null;
}

function bucketKeys(campaigns: readonly InsightCampaign[]): Prisma.Sql {
  return Prisma.join(
    campaigns.map((c) => Prisma.sql`(${c.id}::text, ${c.leadBucketKey}::text)`),
  );
}

/**
 * Lead-scoping options shared by the loaders: `contactIds` narrows a read to
 * those campaign contacts, so a caller can walk a workspace a slice at a time
 * instead of holding all of it.
 */
export interface LeadScope {
  contactIds?: readonly string[];
}

/** SQL: `AND <column> = ANY(ids)` when the read is scoped, nothing otherwise. */
function contactFilter(column: Prisma.Sql, scope: LeadScope): Prisma.Sql {
  return scope.contactIds ? Prisma.sql`AND ${column} = ANY(${[...scope.contactIds]}::text[])` : Prisma.empty;
}

/**
 * Every placed dial and inbound call of these campaigns, light — or, scoped,
 * of those contacts only. A scoped read leaves out an inbound call nobody was
 * enrolled for: it belongs to no lead.
 *
 * Placed = a contact's dial that resolved and was not a refused claim — the
 * dial ladder's own rule. A dial still ringing is not yet a fact about anyone.
 */
export async function loadCallFacts(campaigns: readonly InsightCampaign[], scope: LeadScope = {}): Promise<CallFacts> {
  if (campaigns.length === 0 || scope.contactIds?.length === 0) return { attempts: [], inbound: [] };
  const keys = bucketKeys(campaigns);

  const [attemptRows, inboundRows] = await Promise.all([
    prisma.$queryRaw<AttemptRow[]>`
      WITH wanted (campaign_id, bucket_key) AS (VALUES ${keys}),
      spend AS (
        SELECT t."callAttemptId" AS attempt_id, -SUM(t.amount) AS spend
        FROM "CreditTransaction" t
        JOIN "CallAttempt" x ON x.id = t."callAttemptId"
        JOIN wanted w ON w.campaign_id = x."campaignId"
        WHERE t.type = 'CALL_USAGE'
          ${contactFilter(Prisma.sql`x."campaignContactId"`, scope)}
        GROUP BY t."callAttemptId"
      )
      SELECT a.id,
             a."campaignId"          AS campaign_id,
             a."campaignContactId"   AS cc_id,
             a."attemptNo"           AS attempt_no,
             a."startedAt"           AS started_at,
             a."durationSecs"        AS duration_secs,
             a.status::text          AS status,
             a.disposition,
             COALESCE(${reachedAttemptSql('a')}, false) AS reached,
             CASE WHEN w.bucket_key IS NOT NULL AND COALESCE(${reachedAttemptSql('a')}, false)
                  THEN NULLIF(BTRIM(a.extraction ->> w.bucket_key), '') END AS bucket,
             a."upstreamSessionId"   AS session_id,
             a."upstreamCallId"      AS call_id,
             a."recordingAvailable"  AS recording,
             s.spend
      FROM "CallAttempt" a
      JOIN wanted w ON w.campaign_id = a."campaignId"
      LEFT JOIN spend s ON s.attempt_id = a.id
      WHERE a."campaignContactId" IS NOT NULL
        AND a."resolvedAt" IS NOT NULL
        AND NOT ${neverPlacedSql('a')}
        ${contactFilter(Prisma.sql`a."campaignContactId"`, scope)}
      ORDER BY a."campaignContactId", a."attemptNo"`,
    prisma.$queryRaw<InboundRow[]>`
      WITH wanted (campaign_id, bucket_key) AS (VALUES ${keys})
      SELECT i.id,
             i."campaignId"          AS campaign_id,
             i."campaignContactId"   AS cc_id,
             i."arrivedAt"           AS arrived_at,
             (i."endedAt" IS NOT NULL) AS reached,
             i."durationSecs"        AS duration_secs,
             CASE WHEN w.bucket_key IS NOT NULL AND i."endedAt" IS NOT NULL
                  THEN NULLIF(BTRIM(i.extraction ->> w.bucket_key), '') END AS bucket,
             i."upstreamSessionId"   AS session_id,
             i."upstreamPhoneCallId" AS phone_call_id,
             i."recordingAvailable"  AS recording
      FROM "CampaignInboundCall" i
      JOIN wanted w ON w.campaign_id = i."campaignId"
      WHERE true ${contactFilter(Prisma.sql`i."campaignContactId"`, scope)}
      ORDER BY i."arrivedAt", i.id`,
  ]);

  // Rows arrive grouped by contact and ordered by attemptNo, so the ordinal
  // is a running count per contact over PLACED dials only.
  let previous: string | null = null;
  let ordinal = 0;
  const attempts = attemptRows.map((row): AttemptFact => {
    ordinal = row.cc_id === previous ? ordinal + 1 : 1;
    previous = row.cc_id;
    return {
      id: row.id,
      campaignId: row.campaign_id,
      campaignContactId: row.cc_id,
      attemptNo: row.attempt_no,
      ordinal,
      startedAt: row.started_at,
      durationSecs: row.duration_secs,
      status: row.status.toLowerCase(),
      disposition: row.disposition,
      reached: row.reached,
      tier: row.bucket ? foldBucketName(row.bucket) : null,
      tierRaw: row.bucket,
      upstreamSessionId: row.session_id,
      upstreamCallId: row.call_id,
      recordingAvailable: row.recording,
      spendInternal: BigInt(row.spend ?? 0),
    };
  });

  const inbound = inboundRows.map(
    (row): InboundFact => ({
      id: row.id,
      campaignId: row.campaign_id,
      campaignContactId: row.cc_id,
      arrivedAt: row.arrived_at,
      reached: row.reached,
      durationSecs: row.duration_secs,
      tier: row.bucket ? foldBucketName(row.bucket) : null,
      tierRaw: row.bucket,
      upstreamSessionId: row.session_id,
      upstreamPhoneCallId: row.phone_call_id,
      recordingAvailable: row.recording,
    }),
  );

  return { attempts, inbound };
}

/**
 * The answers behind every campaign's tiers, one row per lead and spelling —
 * the same calls `loadCallFacts` reads a bucket off (a reached placed dial, a
 * settled inbound call), without reading every call into memory to count them.
 */
export async function loadTierObservations(campaigns: readonly InsightCampaign[]): Promise<TierObservation[]> {
  const bucketed = campaigns.filter((c) => c.leadBucketKey);
  if (bucketed.length === 0) return [];
  const keys = bucketKeys(bucketed);

  const rows = await prisma.$queryRaw<{ campaign_id: string; lead: string; raw: string; calls: number }[]>`
    WITH wanted (campaign_id, bucket_key) AS (VALUES ${keys})
    SELECT o.campaign_id, o.lead, o.raw, COUNT(*)::int AS calls
    FROM (
      SELECT a."campaignId" AS campaign_id,
             a."campaignContactId" AS lead,
             NULLIF(BTRIM(a.extraction ->> w.bucket_key), '') AS raw
      FROM "CallAttempt" a
      JOIN wanted w ON w.campaign_id = a."campaignId"
      WHERE a."campaignContactId" IS NOT NULL
        AND a."resolvedAt" IS NOT NULL
        AND NOT ${neverPlacedSql('a')}
        AND COALESCE(${reachedAttemptSql('a')}, false)
      UNION ALL
      SELECT i."campaignId",
             COALESCE(i."campaignContactId", i.id),
             NULLIF(BTRIM(i.extraction ->> w.bucket_key), '')
      FROM "CampaignInboundCall" i
      JOIN wanted w ON w.campaign_id = i."campaignId"
      WHERE i."endedAt" IS NOT NULL
    ) o
    WHERE o.raw IS NOT NULL
    GROUP BY o.campaign_id, o.lead, o.raw`;

  return rows.map((r) => ({ campaignId: r.campaign_id, lead: r.lead, raw: r.raw, calls: r.calls }));
}

/** Every campaign's tiers, from `loadTierObservations`. */
export async function loadTiers(campaigns: readonly InsightCampaign[]): Promise<Map<string, Tier[]>> {
  const observations = await loadTierObservations(campaigns);
  return new Map(campaigns.map((c) => [c.id, buildTiersFrom(c, observations)]));
}

// ---------------------------------------------------------------------------
// Tiers
// ---------------------------------------------------------------------------

export interface Tier {
  /** Folded bucket name — the stable identity. */
  key: string;
  /** The spelling most calls used. */
  name: string;
  won: boolean;
  disqualified: boolean;
  /** 0 is best. */
  rank: number;
}

/**
 * A campaign's tiers in rank order, built from what its calls actually
 * answered. A campaign with no bucket key has none.
 */
export function buildTiers(campaign: InsightCampaign, facts: CallFacts): Tier[] {
  const observations: TierObservation[] = [];
  for (const a of facts.attempts) {
    if (a.tierRaw) observations.push({ campaignId: a.campaignId, lead: a.campaignContactId, raw: a.tierRaw, calls: 1 });
  }
  for (const i of facts.inbound) {
    if (i.tierRaw) observations.push({ campaignId: i.campaignId, lead: i.campaignContactId ?? i.id, raw: i.tierRaw, calls: 1 });
  }
  return buildTiersFrom(campaign, observations);
}

/**
 * What a campaign's tiers are built from: a lead's answer as the model wrote
 * it, and how many of that lead's calls gave it. A caller nobody enrolled is a
 * lead of its own, keyed by the inbound call's id.
 */
export interface TierObservation {
  campaignId: string;
  lead: string;
  raw: string;
  calls: number;
}

/** `buildTiers`, over observations rather than every call. */
export function buildTiersFrom(campaign: InsightCampaign, observations: Iterable<TierObservation>): Tier[] {
  if (!campaign.leadBucketKey) return [];

  const spellings = new Map<string, Map<string, number>>();
  const leadsPer = new Map<string, Set<string>>();
  for (const o of observations) {
    if (o.campaignId !== campaign.id) continue;
    const folded = foldBucketName(o.raw);
    if (!folded) continue;
    const s = spellings.get(folded) ?? new Map<string, number>();
    s.set(o.raw, (s.get(o.raw) ?? 0) + o.calls);
    spellings.set(folded, s);
    const l = leadsPer.get(folded) ?? new Set<string>();
    l.add(o.lead);
    leadsPer.set(folded, l);
  }

  const observed = [...leadsPer.entries()].map(([folded, set]) => ({ folded, count: set.size }));
  const order = resolveBucketOrder(campaign.config, campaign.wonBuckets, observed).filter((k) => spellings.has(k));
  const won = new Set(campaign.wonBuckets.map(foldBucketName));
  const disqualified = new Set(resolveDisqualified(campaign.config, order));

  return order.map((key, rank) => ({
    key,
    name: mostCommon(spellings.get(key)!) ?? key,
    won: won.has(key),
    disqualified: disqualified.has(key),
    rank,
  }));
}

function mostCommon(counts: Map<string, number>): string | null {
  let best: string | null = null;
  let bestCount = -1;
  // Ties break on byte order, which prefers the capitalised form — the same
  // rule the bucket chips use, so the two surfaces name a bucket alike.
  for (const [name, count] of [...counts.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (count > bestCount) {
      best = name;
      bestCount = count;
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// Leads
// ---------------------------------------------------------------------------

export type LeadState = 'tier' | 'reached_unbucketed' | 'not_connected' | 'not_dialled';

export interface LeadRollup {
  id: string;
  campaignId: string;
  contactId: string;
  phone: string;
  status: CampaignContactStatus;
  enrolledAt: Date;
  fields: Record<LeadField, string | null>;
  placed: number;
  reached: boolean;
  firstPlacedAt: Date | null;
  lastPlacedAt: Date | null;
  /** When this lead last called the campaign, settled or not. */
  lastInboundAt: Date | null;
  longestReachedSecs: number | null;
  tier: Tier | null;
  state: LeadState;
  /** First placed dial predates enrollment: history imported from elsewhere. */
  importedHistory: boolean;
  representativeCall: { kind: 'attempt' | 'inbound'; id: string } | null;
  spendInternal: bigint;
  /** disposition ?? status of each placed dial, counted. */
  statusMix: Record<string, number>;
  inboundCalls: number;
  /** Every session this lead's calls ran in, for the WhatsApp join. */
  sessionIds: string[];
}

export interface LeadContactRow {
  id: string;
  campaign_id: string;
  contact_id: string;
  phone: string;
  contact_name: string | null;
  metadata: unknown;
  status: CampaignContactStatus;
  created_at: Date;
  variables: unknown;
}

/**
 * The keys `readLeadFields` can read for this campaign: each lead column's
 * variable, and the CSV column it came from as written and lower-cased.
 */
export function readableLeadKeys(campaign: InsightCampaign): string[] {
  const keys = new Set<string>();
  for (const key of Object.values(campaign.fields)) {
    if (!key) continue;
    keys.add(key);
    const column = campaign.columnFor[key];
    if (column) keys.add(column).add(column.toLowerCase());
  }
  return [...keys];
}

/** SQL: `json` cut down to `keys`; NULL when it is not an object, which
 *  `readLeadFields` reads exactly as it reads a non-object. */
function pickKeys(json: Prisma.Sql, keys: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`CASE WHEN jsonb_typeof(${json}) = 'object'
    THEN (SELECT COALESCE(jsonb_object_agg(e.key, e.value), '{}'::jsonb) FROM jsonb_each(${json}) e WHERE e.key = ANY(${keys}))
  END`;
}

/**
 * Every contact of these campaigns, with the variables of its latest dial that
 * carried any.
 *
 * Both blobs come back cut down to the keys a lead column can be read from: a
 * dial's variables carry whatever the agent was sent — on a long-running
 * campaign, kilobytes per lead — and a contact's metadata is its whole CSV row.
 * Read whole, they were most of what a workspace's Leads page held in memory.
 *
 * A contact is read only while its campaign is still in the workspace the
 * campaigns were loaded for. A caller may hold `campaigns` for a while (the
 * Leads page caches them, an export streams for as long as it takes), and a
 * campaign transferred away in the meantime has had its contacts remapped onto
 * the other workspace's — whose names and CSV rows are not this workspace's to
 * read. No contact row, no lead: every reader of the rollup stops there.
 */
export async function loadLeadContacts(campaigns: readonly InsightCampaign[], scope: LeadScope = {}): Promise<LeadContactRow[]> {
  if (campaigns.length === 0 || scope.contactIds?.length === 0) return [];
  const readable = Prisma.join(
    campaigns.map((c) => Prisma.sql`(${c.id}::text, ${c.workspaceId}::text, ${readableLeadKeys(c)}::text[])`),
  );
  return prisma.$queryRaw<LeadContactRow[]>`
    WITH readable (campaign_id, workspace_id, keys) AS (VALUES ${readable})
    SELECT cc.id,
           cc."campaignId" AS campaign_id,
           cc."contactId"  AS contact_id,
           c.phone,
           c.name          AS contact_name,
           ${pickKeys(Prisma.sql`c.metadata`, Prisma.sql`r.keys`)} AS metadata,
           cc.status,
           cc."createdAt"  AS created_at,
           ${pickKeys(Prisma.sql`v.variables`, Prisma.sql`r.keys`)} AS variables
    FROM "CampaignContact" cc
    JOIN readable r ON r.campaign_id = cc."campaignId"
    JOIN "Campaign" k ON k.id = cc."campaignId" AND k."workspaceId" = r.workspace_id
    JOIN "Contact" c ON c.id = cc."contactId"
    LEFT JOIN LATERAL (
      SELECT a.variables
      FROM "CallAttempt" a
      WHERE a."campaignContactId" = cc.id AND a.variables IS NOT NULL
      ORDER BY a."attemptNo" DESC
      LIMIT 1
    ) v ON true
    WHERE true ${contactFilter(Prisma.sql`cc.id`, scope)}
    ORDER BY cc."createdAt" DESC, cc.id ASC`;
}

/** Reads one lead column: the dial's variable, then the contact's own column. */
export function readLeadFields(
  campaign: InsightCampaign,
  row: Pick<LeadContactRow, 'variables' | 'metadata' | 'contact_name'>,
): Record<LeadField, string | null> {
  const variables = isRecord(row.variables) ? row.variables : {};
  const metadata = isRecord(row.metadata) ? row.metadata : {};
  const read = (key: string | null): string | null => {
    if (!key) return null;
    const column = campaign.columnFor[key];
    for (const value of [variables[key], metadata[key], column ? metadata[column] : undefined, column ? metadata[column.toLowerCase()] : undefined]) {
      if (typeof value === 'string' && value.trim()) return value.trim();
      if (typeof value === 'number') return String(value);
    }
    return null;
  };

  const out = Object.fromEntries(
    (Object.keys(campaign.fields) as LeadField[]).map((f) => [f, read(campaign.fields[f])]),
  ) as Record<LeadField, string | null>;
  out.name = out.name ?? (row.contact_name?.trim() || null);
  return out;
}

/**
 * The per-lead rollup. Pure: everything it reads was fetched above.
 */
export function rollupLeads(
  campaigns: readonly InsightCampaign[],
  contacts: readonly LeadContactRow[],
  facts: CallFacts,
  tiersByCampaign: ReadonlyMap<string, Tier[]>,
): LeadRollup[] {
  const byCampaign = new Map(campaigns.map((c) => [c.id, c]));
  const attemptsByLead = groupBy(facts.attempts, (a) => a.campaignContactId);
  const inboundByLead = groupBy(
    facts.inbound.filter((i) => i.campaignContactId),
    (i) => i.campaignContactId!,
  );

  return contacts.flatMap((row): LeadRollup[] => {
    const campaign = byCampaign.get(row.campaign_id);
    if (!campaign) return [];

    const tiers = tiersByCampaign.get(campaign.id) ?? [];
    const rankOf = new Map(tiers.map((t) => [t.key, t]));
    const attempts = attemptsByLead.get(row.id) ?? [];
    const inbound = inboundByLead.get(row.id) ?? [];

    let best: { tier: Tier; call: { kind: 'attempt' | 'inbound'; id: string } } | null = null;
    const consider = (key: string | null, call: { kind: 'attempt' | 'inbound'; id: string }) => {
      const tier = key ? rankOf.get(key) : undefined;
      if (tier && (!best || tier.rank < best.tier.rank)) best = { tier, call };
    };
    for (const a of attempts) consider(a.tier, { kind: 'attempt', id: a.id });
    for (const i of inbound) consider(i.tier, { kind: 'inbound', id: i.id });

    const reachedAttempts = attempts.filter((a) => a.reached);
    const reachedInbound = inbound.filter((i) => i.reached);
    const reached = reachedAttempts.length > 0 || reachedInbound.length > 0;
    const longestReached = [...reachedAttempts, ...reachedInbound].reduce<{ secs: number; call: { kind: 'attempt' | 'inbound'; id: string } } | null>(
      (acc, call) => {
        const secs = call.durationSecs ?? 0;
        const kind = 'attemptNo' in call ? 'attempt' : 'inbound';
        return !acc || secs > acc.secs ? { secs, call: { kind, id: call.id } } : acc;
      },
      null,
    );
    const latest = attempts.length ? attempts[attempts.length - 1] : null;

    const chosen = best as { tier: Tier; call: { kind: 'attempt' | 'inbound'; id: string } } | null;
    // A caller whose only call is still open was never ours to dial, so "not
    // dialled" would be false; nobody has spoken to them yet either, so it is
    // not a reach. It is a call that has not connected — the state a dial that
    // rang out is in.
    const state: LeadState = chosen
      ? 'tier'
      : reached
        ? 'reached_unbucketed'
        : attempts.length > 0 || inbound.length > 0
          ? 'not_connected'
          : 'not_dialled';

    const statusMix: Record<string, number> = {};
    for (const a of attempts) {
      const label = (a.disposition ?? a.status).toLowerCase();
      statusMix[label] = (statusMix[label] ?? 0) + 1;
    }

    const firstPlacedAt = attempts[0]?.startedAt ?? null;

    return [
      {
        id: row.id,
        campaignId: campaign.id,
        contactId: row.contact_id,
        phone: row.phone,
        status: row.status,
        enrolledAt: row.created_at,
        fields: readLeadFields(campaign, row),
        placed: attempts.length,
        reached,
        firstPlacedAt,
        lastPlacedAt: latest?.startedAt ?? null,
        lastInboundAt: inbound.reduce<Date | null>((at, i) => (!at || i.arrivedAt > at ? i.arrivedAt : at), null),
        longestReachedSecs: longestReached ? longestReached.secs : null,
        tier: chosen?.tier ?? null,
        state,
        importedHistory: firstPlacedAt !== null && firstPlacedAt < row.created_at,
        representativeCall:
          chosen?.call ?? longestReached?.call ?? (latest ? { kind: 'attempt', id: latest.id } : null),
        spendInternal: attempts.reduce((sum, a) => sum + a.spendInternal, 0n),
        statusMix,
        inboundCalls: inbound.length,
        sessionIds: [...attempts, ...inbound]
          .map((c) => c.upstreamSessionId)
          .filter((s): s is string => !!s),
      },
    ];
  });
}

// ---------------------------------------------------------------------------
// WhatsApp
// ---------------------------------------------------------------------------

export interface WhatsappFact {
  outcome: WhatsappOutcome;
  at: Date;
  template: string | null;
  sessionId: string;
}

/** Every message recorded against these sessions, newest first per session. */
export async function loadWhatsapp(sessionIds: readonly string[]): Promise<Map<string, WhatsappFact[]>> {
  const out = new Map<string, WhatsappFact[]>();
  if (sessionIds.length === 0) return out;

  const rows = await prisma.whatsappMessage.findMany({
    where: { upstreamSessionId: { in: [...new Set(sessionIds)] } },
    select: { upstreamSessionId: true, outcome: true, eventAt: true, templateRef: true },
    orderBy: [{ eventAt: 'desc' }, { id: 'asc' }],
  });
  for (const r of rows) {
    const list = out.get(r.upstreamSessionId!) ?? [];
    list.push({ outcome: r.outcome, at: r.eventAt, template: r.templateRef, sessionId: r.upstreamSessionId! });
    out.set(r.upstreamSessionId!, list);
  }
  return out;
}

/** A lead's latest message across all of its calls. */
export function latestWhatsapp(
  lead: Pick<LeadRollup, 'sessionIds'>,
  bySession: ReadonlyMap<string, WhatsappFact[]>,
): WhatsappFact | null {
  let latest: WhatsappFact | null = null;
  for (const s of lead.sessionIds) {
    const head = bySession.get(s)?.[0];
    if (head && (!latest || head.at > latest.at)) latest = head;
  }
  return latest;
}

// ---------------------------------------------------------------------------
// Transcript reads: themes and quotes
// ---------------------------------------------------------------------------

/**
 * SQL: the customer turns of a transcript, as rows of `turn`, for a LATERAL.
 *
 * The CASE, not an AND beside it, is what keeps `jsonb_array_elements` off a
 * transcript that is not an array: it raises there, and Postgres does not
 * promise to evaluate a WHERE's arms in the order they are written. A turn
 * that is not an object reads NULL for its role and is dropped by the caller.
 */
function turnsOf(transcript: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`jsonb_array_elements(CASE WHEN jsonb_typeof(${transcript}) = 'array' THEN ${transcript} ELSE '[]'::jsonb END)`;
}

const customerRole = (turn: Prisma.Sql) =>
  Prisma.sql`LOWER(${turn} ->> 'role') IN (${Prisma.join([...CUSTOMER_ROLES])})`;

/**
 * Which themes each reached placed dial of a campaign raised, customer side
 * only. One statement; returns only dials that matched at least one theme.
 *
 * Reached, not merely placed: a voicemail greeting arrives as the customer's
 * turn, so an unreached dial's transcript is a machine talking, and its
 * "rate list" or "bulk" is nobody's request. The placed-dial rule of §1 plus
 * `reachedAttemptSql`, the same filter `loadCallFacts` applies.
 *
 * Each transcript is expanded ONCE: its customer turns are rows, every theme
 * is a `bool_or` over them, and the dial is one group. Before that, each
 * theme carried its own `EXISTS (… jsonb_array_elements(transcript) …)`, so
 * thirty themes detoasted and expanded every transcript thirty times.
 *
 * A turn reaches the per-theme tests only if it matches the union of every
 * theme's keywords — one regex per turn, which almost every turn fails —
 * so the thirty patterns run on the few turns that said something.
 */
export async function loadThemeMatches(
  campaignId: string,
  themes: readonly InsightTheme[],
  options: { attemptIds?: string[] } = {},
): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (themes.length === 0) return out;

  const any = themePattern([...new Set(themes.flatMap((t) => t.keywords))]);
  const cases = Prisma.join(
    themes.map((t) => Prisma.sql`CASE WHEN bool_or(m.content ~* ${themePattern(t.keywords)}) THEN ${t.id}::text END`),
  );

  const rows = await prisma.$queryRaw<{ id: string; themes: string[] }[]>`
    SELECT id, themes FROM (
      SELECT m.id, array_remove(ARRAY[${cases}], NULL) AS themes
      FROM (
        SELECT a.id, turn ->> 'content' AS content
        FROM "CallAttempt" a
        CROSS JOIN LATERAL ${turnsOf(Prisma.sql`a.transcript`)} turn
        WHERE a."campaignId" = ${campaignId}
          AND a.transcript IS NOT NULL
          AND a."campaignContactId" IS NOT NULL
          AND a."resolvedAt" IS NOT NULL
          AND NOT ${neverPlacedSql('a')}
          AND COALESCE(${reachedAttemptSql('a')}, false)
          ${options.attemptIds ? Prisma.sql`AND a.id = ANY(${options.attemptIds})` : Prisma.empty}
          AND ${customerRole(Prisma.sql`turn`)}
          AND (turn ->> 'content') ~* ${any}
      ) m
      GROUP BY m.id
    ) g
    WHERE cardinality(themes) > 0`;

  for (const r of rows) out.set(r.id, r.themes);
  return out;
}

/** A quote longer than this is cut, so one monologue cannot fill a card. */
export const MAX_QUOTE_CHARS = 400;

/**
 * SQL: `text` cut to at most `MAX_QUOTE_CHARS` characters, ellipsis included.
 *
 * On a word boundary — the last whitespace inside the limit — unless that
 * would keep less than half of it (one enormous token), when the cut is hard.
 * A text that fits is returned whole.
 */
function capQuote(text: Prisma.Sql): Prisma.Sql {
  const keep = MAX_QUOTE_CHARS - 1;
  return Prisma.sql`CASE
    WHEN LENGTH(${text}) <= ${MAX_QUOTE_CHARS}::int THEN ${text}
    ELSE COALESCE(
      (SELECT w FROM (SELECT substring(LEFT(${text}, ${MAX_QUOTE_CHARS}::int) FROM '^(.*\\S)\\s') AS w) cut
        WHERE LENGTH(w) >= ${Math.floor(MAX_QUOTE_CHARS / 2)}::int),
      LEFT(${text}, ${keep}::int)
    ) || '…'
  END`;
}

/**
 * SQL: a LATERAL giving `content`, the longest customer turn of `transcript`,
 * trimmed. Equally long turns go to the earlier one. No row when the customer
 * said nothing.
 */
function longestTurn(transcript: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`CROSS JOIN LATERAL (
    SELECT BTRIM(turn ->> 'content') AS content
    FROM ${turnsOf(transcript)} WITH ORDINALITY AS t(turn, n)
    WHERE ${customerRole(Prisma.sql`turn`)}
      AND LENGTH(BTRIM(turn ->> 'content')) >= 1
    ORDER BY LENGTH(BTRIM(turn ->> 'content')) DESC, n ASC
    LIMIT 1
  )`;
}

/**
 * The longest thing the customer said on each of these calls — the quote a
 * report shows, verbatim and in the language it was spoken. A turn over
 * `MAX_QUOTE_CHARS` is still the one chosen, cut to fit on a word boundary
 * with an ellipsis (see `capQuote`); it is never passed over for a shorter
 * one. Equally long turns go to the earlier one, so the same call always
 * gives the same quote.
 */
export async function loadLongestCustomerTurns(attemptIds: readonly string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (attemptIds.length === 0) return out;

  const rows = await prisma.$queryRaw<{ id: string; quote: string }[]>`
    SELECT a.id, ${capQuote(Prisma.sql`q.content`)} AS quote
    FROM "CallAttempt" a
    ${longestTurn(Prisma.sql`a.transcript`)} q
    WHERE a.id = ANY(${[...attemptIds]})`;

  for (const r of rows) out.set(r.id, r.quote);
  return out;
}

/**
 * The `limit` longest quotes among these calls, longest first, each at least
 * `minChars` long — ranked in Postgres, so only the winners come back rather
 * than one quote per call. A tie goes to the call listed first in
 * `attemptIds`. Every quote is `loadLongestCustomerTurns`' quote of its call.
 */
export async function loadTopQuotes(
  attemptIds: readonly string[],
  options: { minChars: number; limit: number },
): Promise<{ id: string; quote: string }[]> {
  if (attemptIds.length === 0 || options.limit <= 0) return [];

  return prisma.$queryRaw<{ id: string; quote: string }[]>`
    SELECT id, quote FROM (
      SELECT c.id, c.ord, ${capQuote(Prisma.sql`q.content`)} AS quote
      FROM unnest(${[...attemptIds]}::text[]) WITH ORDINALITY AS c(id, ord)
      JOIN "CallAttempt" a ON a.id = c.id
      ${longestTurn(Prisma.sql`a.transcript`)} q
    ) ranked
    WHERE LENGTH(quote) >= ${options.minChars}::int
    ORDER BY LENGTH(quote) DESC, ord ASC
    LIMIT ${options.limit}::int`;
}

// ---------------------------------------------------------------------------
// Small helpers every track needs
// ---------------------------------------------------------------------------

const formatters = new Map<string, Intl.DateTimeFormat>();

/** The local calendar date (YYYY-MM-DD) and hour (0–23) of an instant. */
export function localParts(instant: Date, timezone: string): { date: string; hour: number } {
  let fmt = formatters.get(timezone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      hourCycle: 'h23',
    });
    formatters.set(timezone, fmt);
  }
  const parts = Object.fromEntries(fmt.formatToParts(instant).map((p) => [p.type, p.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) % 24 };
}

/** Internal credits → display credits as a number, two decimals. */
export function displayCredits(internal: bigint): number {
  const hundredths = (internal * 100n) / CREDIT_MULTIPLIER;
  return Number(hundredths) / 100;
}

/** The five connected-call length buckets, in seconds: (0,30] (30,60] (60,120] (120,180] >180. */
export function durationBucket(secs: number | null): 0 | 1 | 2 | 3 | 4 | null {
  if (!secs || secs <= 0) return null;
  if (secs <= 30) return 0;
  if (secs <= 60) return 1;
  if (secs <= 120) return 2;
  if (secs <= 180) return 3;
  return 4;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function unique<T>(values: readonly T[]): T[] {
  return [...new Set(values)];
}

export function groupBy<T, K>(items: readonly T[], key: (item: T) => K): Map<K, T[]> {
  const out = new Map<K, T[]>();
  for (const item of items) {
    const k = key(item);
    const list = out.get(k);
    if (list) list.push(item);
    else out.set(k, [item]);
  }
  return out;
}

/**
 * Everything the three surfaces share, loaded once: campaigns, facts, tiers,
 * leads and their WhatsApp state. The caller caches it.
 */
export interface InsightSnapshot {
  campaigns: InsightCampaign[];
  facts: CallFacts;
  tiers: Map<string, Tier[]>;
  leads: LeadRollup[];
  whatsapp: Map<string, WhatsappFact[]>;
}

/**
 * `includeInboundOnly` is the Leads page's alone: an INBOUND campaign's
 * callers are leads somebody works, but it has no dialling for a report or a
 * day-end summary to describe, so every other reader keeps the default.
 */
export async function loadInsightSnapshot(
  workspaceId: string,
  options: { campaignIds?: string[]; includeInboundOnly?: boolean } = {},
): Promise<InsightSnapshot> {
  const campaigns = await loadInsightCampaigns(workspaceId, options);
  const [facts, contacts] = await Promise.all([loadCallFacts(campaigns), loadLeadContacts(campaigns)]);
  const tiers = new Map(campaigns.map((c) => [c.id, buildTiers(c, facts)]));
  const leads = rollupLeads(campaigns, contacts, facts, tiers);
  const whatsapp = await loadWhatsapp(leads.flatMap((l) => l.sessionIds));
  return { campaigns, facts, tiers, leads, whatsapp };
}

/**
 * The full rollup of some leads, and their WhatsApp messages: what the
 * snapshot says about them, read without the rest of the workspace.
 *
 * `tiers` are the campaigns' own (`loadTiers`), never built from these leads
 * alone: a tier's rank is a fact about the whole campaign. A contact outside
 * `campaigns` reads nothing.
 */
export async function loadLeadRollups(
  campaigns: readonly InsightCampaign[],
  tiers: ReadonlyMap<string, Tier[]>,
  contactIds: readonly string[],
): Promise<{ leads: LeadRollup[]; whatsapp: Map<string, WhatsappFact[]> }> {
  const scope = { contactIds };
  const [facts, contacts] = await Promise.all([loadCallFacts(campaigns, scope), loadLeadContacts(campaigns, scope)]);
  const leads = rollupLeads(campaigns, contacts, facts, tiers);
  return { leads, whatsapp: await loadWhatsapp(leads.flatMap((l) => l.sessionIds)) };
}
