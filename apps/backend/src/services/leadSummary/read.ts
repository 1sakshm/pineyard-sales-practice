import { Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma.js';
import { campaignInWorkspace } from '../../lib/campaign.js';
import { escapeLike, phoneMatchSql, phoneSearch } from '../../lib/contactSearch.js';
import { neverPlacedSql } from '../../lib/dialBudget.js';
import { latestWhatsapp, loadWhatsapp, type Tier, type WhatsappFact } from '../../lib/campaignInsights/core.js';
import {
  TIER_PREFIX,
  assertBucket,
  buildTabsFromCounts,
  defaultBucket,
  type BucketCount,
} from '../leadTabs.js';
import type { LeadTab } from '../leadTabs.js';
import type { LeadRow, LeadSummary, LeadsFilter, LeadsPage, LeadsQuery } from '../leads.js';
import { durationRangeSql } from '../callLog.js';

/**
 * The Leads page read from `CampaignLeadSummary`: counts and one page asked of
 * Postgres, nothing held per lead in this process.
 *
 * It must serve exactly what the in-memory index serves (`listLeadsFromIndex`)
 * — the parity test runs both over every bucket, direction, search and page.
 * Every rule here is that path's, restated in SQL:
 *
 * - a lead's tab is its best-ranked answer under the campaign's stored tiers,
 *   else its state (reached / any call / none), as `rollupLeads` decides;
 * - outbound is a campaign that dials or a lead that was dialled, inbound a
 *   lead that called in (`inDirection`);
 * - search is the phone rule (`phoneMatchSql`, twin of `phoneMatches`) or a
 *   substring of a text field, lower-cased by JS at write time (`matchesQuery`);
 * - the duration bounds read `longestReachedSecs`, and a bound leaves out a
 *   lead nobody reached (`matchesDuration`);
 * - worked tabs newest call first, "Not dialled" by enrolment, id breaking ties
 *   in byte order (`sortLeads`).
 *
 * Scope is always the live `Campaign` row, so a transferred campaign's leads
 * move with it on the next request.
 */

interface ScopedRow {
  campaignContactId: string;
  campaignId: string;
  campaign_name: string;
  phone: string;
  name: string | null;
  business: string | null;
  city: string | null;
  category: string | null;
  volume: string | null;
  placed: number;
  inboundCalls: number;
  longestReachedSecs: number | null;
  enrolledAt: Date;
  importedHistory: boolean;
  lastPlacedAt: Date | null;
  lastInboundAt: Date | null;
  bucket: string;
  tier_key: string | null;
  tier_name: string | null;
  tier_won: boolean | null;
  tier_disqualified: boolean | null;
  tier_rank: number | null;
}

function scopeSql(workspaceId: string, campaignId: string | null, alias = 'k'): Prisma.Sql {
  const k = Prisma.raw(`"${alias}"`);
  return campaignId
    ? Prisma.sql`${k}."workspaceId" = ${workspaceId} AND ${k}.id = ${campaignId}`
    : Prisma.sql`${k}."workspaceId" = ${workspaceId}`;
}

/**
 * Every summary in scope, with its tab, its best tier and its directions.
 *
 * A lead's best tier is the first of its campaign's tier keys, in rank order,
 * that is among its answers: each campaign's keys are folded into one ordered
 * array, and the lookup is a scalar per lead, skipped for a lead with no
 * answer. Joining every lead's answers to the tier table instead let the
 * planner pair each campaign's leads with all its tiers, and in the export
 * rescan the whole join per row.
 *
 * `checkContact` keeps only rows whose enrolment still points at the contact
 * they were read under (see `CampaignLeadSummary.contactId`). Every query that
 * returns a lead's data asks for it; the counts do not, since a number shows
 * nobody's name and the check is a lookup per row.
 */
function scoped(workspaceId: string, campaignId: string | null, checkContact: boolean): Prisma.Sql {
  return Prisma.sql`
    SELECT v.*,
           t.name AS tier_name, t.won AS tier_won, t.disqualified AS tier_disqualified, t.rank AS tier_rank,
           CASE WHEN v.tier_key IS NOT NULL THEN ${TIER_PREFIX} || v.tier_key
                WHEN v.reached THEN 'reached_unbucketed'
                WHEN v.placed + v."inboundCalls" > 0 THEN 'not_connected'
                ELSE 'not_dialled' END AS bucket
    FROM (
      SELECT s.*,
             k.name AS campaign_name,
             (k.type::text <> 'INBOUND' OR s.placed > 0) AS is_out,
             (s."inboundCalls" > 0) AS is_in,
             CASE WHEN cardinality(s.answers) = 0 OR rk.keys IS NULL THEN NULL
                  ELSE (SELECT a FROM unnest(s.answers) AS a
                        WHERE array_position(rk.keys, a) IS NOT NULL
                        ORDER BY array_position(rk.keys, a)
                        LIMIT 1) END AS tier_key
      FROM "CampaignLeadSummary" s
      JOIN "Campaign" k ON k.id = s."campaignId" AND ${scopeSql(workspaceId, campaignId)}
      ${checkContact ? Prisma.sql`JOIN "CampaignContact" cc ON cc.id = s."campaignContactId" AND cc."contactId" = s."contactId"` : Prisma.empty}
      LEFT JOIN (
        SELECT t0."campaignId", array_agg(t0.key ORDER BY t0.rank) AS keys
        FROM "CampaignLeadTier" t0
        JOIN "Campaign" k0 ON k0.id = t0."campaignId" AND ${scopeSql(workspaceId, campaignId, 'k0')}
        GROUP BY t0."campaignId"
      ) rk ON rk."campaignId" = s."campaignId"
      -- A fence: inlined, the planner evaluates tier_key once per use.
      OFFSET 0
    ) v
    LEFT JOIN "CampaignLeadTier" t ON t."campaignId" = v."campaignId" AND t.key = v.tier_key`;
}

function searchSql(q: string | null): Prisma.Sql {
  if (!q) return Prisma.sql`true`;
  const phone = phoneSearch(q);
  const like = `%${escapeLike(q)}%`;
  return Prisma.sql`(
    ${phone ? phoneMatchSql(Prisma.sql`u.phone`, phone) : Prisma.sql`false`}
    OR EXISTS (SELECT 1 FROM unnest(u."searchText") AS f(text) WHERE f.text LIKE ${like})
  )`;
}

/** The search and the duration bounds: what narrows a tab without moving its count. */
function filterSql(f: LeadsFilter): Prisma.Sql {
  // A NULL compares as unknown, so a bound already leaves out the unreached.
  const clauses = [searchSql(f.q), ...durationRangeSql(Prisma.sql`u."longestReachedSecs"`, f)];
  return Prisma.join(clauses, ' AND ');
}

/** Whether anything narrows the list, so the counts must be asked rather than summed. */
function filtering(f: LeadsFilter): boolean {
  return f.q !== null || f.minDurationSecs !== null || f.maxDurationSecs !== null;
}

function directionSql(direction: LeadsQuery['direction']): Prisma.Sql {
  if (direction === 'outbound') return Prisma.sql`u.is_out`;
  if (direction === 'inbound') return Prisma.sql`u.is_in`;
  return Prisma.sql`true`;
}

async function tiersOf(workspaceId: string, campaignId: string | null): Promise<Map<string, Tier[]>> {
  const rows = await prisma.$queryRaw<(Tier & { campaignId: string })[]>`
    SELECT t."campaignId", t.key, t.name, t.won, t.disqualified, t.rank
    FROM "CampaignLeadTier" t
    JOIN "Campaign" k ON k.id = t."campaignId" AND ${scopeSql(workspaceId, campaignId)}
    ORDER BY t."campaignId", t.rank`;
  const out = new Map<string, Tier[]>();
  for (const { campaignId: id, ...tier } of rows) {
    const list = out.get(id);
    if (list) list.push(tier);
    else out.set(id, [tier]);
  }
  return out;
}

interface Group {
  campaignId: string;
  bucket: string;
  is_out: boolean;
  is_in: boolean;
  n: bigint;
}

/** The tabs of a scope and direction, and the counts they came from. */
async function tabsOf(
  workspaceId: string,
  query: Pick<LeadsQuery, 'campaignId' | 'direction'>,
): Promise<{ tabs: LeadTab[]; groups: Group[] }> {
  const base = scoped(workspaceId, query.campaignId, false);
  const [campaigns, tiers, groups] = await Promise.all([
    prisma.$queryRaw<{ id: string }[]>`SELECT k.id FROM "Campaign" k WHERE ${scopeSql(workspaceId, query.campaignId)}`,
    tiersOf(workspaceId, query.campaignId),
    prisma.$queryRaw<Group[]>`
      SELECT u."campaignId", u.bucket, u.is_out, u.is_in, COUNT(*) AS n
      FROM (${base}) u
      GROUP BY u."campaignId", u.bucket, u.is_out, u.is_in`,
  ]);
  const counts: BucketCount[] = groups
    .filter((g) => inDirectionOf(query.direction, g))
    .map((g) => ({ campaignId: g.campaignId, bucket: g.bucket, count: Number(g.n) }));
  const tabs = buildTabsFromCounts(
    tiers,
    new Set(campaigns.map((c) => c.id)),
    counts,
    groups.some((g) => g.bucket === 'reached_unbucketed'),
  );
  return { tabs, groups };
}

function inDirectionOf(direction: LeadsQuery['direction'], g: Pick<Group, 'is_out' | 'is_in'>): boolean {
  return direction === 'all' || (direction === 'outbound' ? g.is_out : g.is_in);
}

function orderSqlFor(alias: string, bucket: string): Prisma.Sql {
  const t = Prisma.raw(alias);
  return bucket === 'not_dialled'
    ? Prisma.sql`${t}."enrolledAt" DESC, ${t}."campaignContactId" COLLATE "C"`
    : Prisma.sql`${t}."lastCallAt" DESC NULLS LAST, ${t}."campaignContactId" COLLATE "C"`;
}

function orderSql(bucket: string): Prisma.Sql {
  return orderSqlFor('u', bucket);
}

export async function listLeadsFromSummary(workspaceId: string, query: LeadsQuery): Promise<LeadsPage> {
  if (query.campaignId) await campaignInWorkspace(workspaceId, query.campaignId);
  const base = scoped(workspaceId, query.campaignId, false);

  // Without a search or duration, the direction counts and the page's total
  // are sums of the tab counts: two statements a page instead of four.
  const narrowed = filtering(query);
  const [{ tabs, groups }, searched] = await Promise.all([
    tabsOf(workspaceId, query),
    narrowed
      ? prisma.$queryRaw<{ total: bigint; outbound: bigint; inbound: bigint }[]>`
          SELECT COUNT(*) AS total,
                 COUNT(*) FILTER (WHERE u.is_out) AS outbound,
                 COUNT(*) FILTER (WHERE u.is_in) AS inbound
          FROM (${base}) u
          WHERE ${filterSql(query)}`
      : null,
  ]);

  let bucket = query.bucket;
  if (bucket) assertBucket(bucket, tabs, false);
  else bucket = defaultBucket(tabs);

  const sum = (pick: (g: Group) => boolean) => groups.filter(pick).reduce((n, g) => n + Number(g.n), 0);
  const directions = searched
    ? { all: Number(searched[0]!.total), outbound: Number(searched[0]!.outbound), inbound: Number(searched[0]!.inbound) }
    : { all: sum(() => true), outbound: sum((g) => g.is_out), inbound: sum((g) => g.is_in) };

  const where = Prisma.sql`u.bucket = ${bucket} AND ${directionSql(query.direction)} AND ${filterSql(query)}`;
  const [rows, total] = await Promise.all([
    // The contact check on the page's rows only, after the limit.
    prisma.$queryRaw<ScopedRow[]>`
      SELECT p.* FROM (
        SELECT * FROM (${base}) u
        WHERE ${where}
        ORDER BY ${orderSql(bucket)}
        LIMIT ${query.pageSize} OFFSET ${(query.page - 1) * query.pageSize}
      ) p
      JOIN "CampaignContact" cc ON cc.id = p."campaignContactId" AND cc."contactId" = p."contactId"
      ORDER BY ${orderSqlFor('p', bucket)}`,
    narrowed
      ? prisma.$queryRaw<{ n: bigint }[]>`SELECT COUNT(*) AS n FROM (${base}) u WHERE ${where}`.then((r) => Number(r[0]?.n ?? 0))
      : Promise.resolve(sum((g) => g.bucket === bucket && inDirectionOf(query.direction, g))),
  ]);

  const whatsapp = await whatsappOf(rows.map((r) => r.campaignContactId));

  return {
    tabs,
    directions,
    bucket,
    items: rows.map((r) => shapeRow(r, whatsapp.get(r.campaignContactId) ?? null)),
    page: query.page,
    pageSize: query.pageSize,
    total,
    totalPages: Math.ceil(total / query.pageSize),
  };
}

/**
 * Every lead of a bucket (or `all`), in the list's order, as the summaries
 * hold it: what the export writes its rows from. The bucket is checked against
 * the summaries' own tabs, as the list checks it.
 */
export async function selectFromSummary(
  workspaceId: string,
  query: Pick<LeadsQuery, 'campaignId' | 'direction'> & LeadsFilter,
  bucket: string,
): Promise<{ tabs: LeadTab[]; leads: LeadSummary[]; campaignNames: Map<string, string> }> {
  if (query.campaignId) await campaignInWorkspace(workspaceId, query.campaignId);
  const { tabs } = await tabsOf(workspaceId, query);
  assertBucket(bucket, tabs, true);

  const base = scoped(workspaceId, query.campaignId, true);
  const inBucket = bucket === 'all' ? Prisma.sql`true` : Prisma.sql`u.bucket = ${bucket}`;
  const [rows, names] = await Promise.all([
    prisma.$queryRaw<ScopedRow[]>`
      SELECT * FROM (${base}) u
      WHERE ${inBucket} AND ${directionSql(query.direction)} AND ${filterSql(query)}
      ORDER BY ${orderSql(bucket)}`,
    prisma.$queryRaw<{ id: string; name: string }[]>`SELECT k.id, k.name FROM "Campaign" k WHERE k."workspaceId" = ${workspaceId}`,
  ]);
  return { tabs, leads: rows.map(toSummary), campaignNames: new Map(names.map((c) => [c.id, c.name])) };
}

/** The campaign of one of this workspace's leads, as the summaries hold it; null when it is not one. */
export async function summaryLeadCampaign(workspaceId: string, campaignContactId: string): Promise<string | null> {
  // One row by key: membership needs no tier, and the shared scope's fence
  // would keep this filter from reaching the primary key.
  const [row] = await prisma.$queryRaw<{ campaignId: string }[]>`
    SELECT s."campaignId"
    FROM "CampaignLeadSummary" s
    JOIN "Campaign" k ON k.id = s."campaignId" AND k."workspaceId" = ${workspaceId}
    JOIN "CampaignContact" cc ON cc.id = s."campaignContactId" AND cc."contactId" = s."contactId"
    WHERE s."campaignContactId" = ${campaignContactId}`;
  return row?.campaignId ?? null;
}

/** Every stored tier of this workspace's campaigns (or one campaign). */
export function storedTiers(workspaceId: string, campaignId: string | null = null): Promise<Map<string, Tier[]>> {
  return tiersOf(workspaceId, campaignId);
}

function toSummary(r: ScopedRow): LeadSummary {
  const tier: Tier | null = r.tier_key
    ? { key: r.tier_key, name: r.tier_name!, won: r.tier_won!, disqualified: r.tier_disqualified!, rank: r.tier_rank! }
    : null;
  return {
    id: r.campaignContactId,
    campaignId: r.campaignId,
    phone: r.phone,
    fields: { name: r.name, business: r.business, city: r.city, category: r.category, volume: r.volume },
    placed: r.placed,
    inboundCalls: r.inboundCalls,
    lastPlacedAt: r.lastPlacedAt,
    lastInboundAt: r.lastInboundAt,
    enrolledAt: r.enrolledAt,
    longestReachedSecs: r.longestReachedSecs,
    tier,
    state: tier ? 'tier' : (r.bucket as LeadSummary['state']),
    importedHistory: r.importedHistory,
  };
}

function shapeRow(r: ScopedRow, wa: WhatsappFact | null): LeadRow {
  return {
    id: r.campaignContactId,
    campaign: { id: r.campaignId, name: r.campaign_name },
    phone: r.phone,
    fields: { name: r.name, business: r.business, city: r.city, category: r.category, volume: r.volume },
    attempts: r.placed,
    inboundCalls: r.inboundCalls,
    longestCallSecs: r.longestReachedSecs,
    tier: r.tier_key ? { key: r.tier_key, name: r.tier_name!, won: r.tier_won! } : null,
    whatsapp: wa ? { status: wa.outcome.toLowerCase() as 'sent' | 'skipped' | 'failed', at: wa.at.toISOString() } : null,
    enrolledAt: r.enrolledAt.toISOString(),
    importedHistory: r.importedHistory,
  };
}

/**
 * Each lead's latest WhatsApp message across its calls — the session ids the
 * rollup would collect (placed dials, then inbound calls), read for these
 * leads only.
 */
async function whatsappOf(leadIds: readonly string[]): Promise<Map<string, WhatsappFact>> {
  const out = new Map<string, WhatsappFact>();
  if (leadIds.length === 0) return out;
  const ids = [...leadIds];
  const sessions = await prisma.$queryRaw<{ lead: string; session: string }[]>`
    SELECT x.lead, x.session FROM (
      SELECT a."campaignContactId" AS lead, a."upstreamSessionId" AS session, 0 AS src, a."attemptNo" AS n, NULL::timestamp AS at
      FROM "CallAttempt" a
      WHERE a."campaignContactId" = ANY(${ids}::text[])
        AND a."resolvedAt" IS NOT NULL
        AND NOT ${neverPlacedSql('a')}
        AND a."upstreamSessionId" IS NOT NULL
      UNION ALL
      SELECT i."campaignContactId", i."upstreamSessionId", 1, 0, i."arrivedAt"
      FROM "CampaignInboundCall" i
      WHERE i."campaignContactId" = ANY(${ids}::text[]) AND i."upstreamSessionId" IS NOT NULL
    ) x
    ORDER BY x.lead, x.src, x.n, x.at, x.session`;

  const byLead = new Map<string, string[]>();
  for (const s of sessions) {
    const list = byLead.get(s.lead);
    if (list) list.push(s.session);
    else byLead.set(s.lead, [s.session]);
  }
  const facts = await loadWhatsapp(sessions.map((s) => s.session));
  for (const [lead, sessionIds] of byLead) {
    const latest = latestWhatsapp({ sessionIds }, facts);
    if (latest) out.set(lead, latest);
  }
  return out;
}
