
import { prisma } from '../../lib/prisma.js';
import type { Tier } from '../../lib/campaignInsights/core.js';
import type { LeadSummaryRow } from './rollup.js';

/** Rows per statement: one round trip each, small enough to stay well inside a bind. */
const WRITE_CHUNK = 1_000;

export interface WriteResult {
  /** Rows that did not exist. */
  inserted: string[];
  /** Rows that existed with different content. A row written unchanged is neither. */
  updated: string[];
  /**
   * Rows, inserted or updated, whose `answers` are not what was stored (a new
   * row counts from none). Only these can move a campaign's tier ranks, which
   * count leads per answer.
   */
  answersChanged: string[];
}

/**
 * Stores these summaries, one statement per thousand rows.
 *
 * A row whose stored content is already identical is not rewritten, and
 * `refreshedAt` therefore says when a lead's row last CHANGED. That is also
 * what lets the job tell a sweep that found nothing from one that found a row
 * nobody marked as changed — the drift it logs.
 *
 * A row whose contact was removed after it was read is skipped rather than
 * failing the statement on the foreign key.
 */
export async function writeSummaries(rows: readonly LeadSummaryRow[], now: Date): Promise<WriteResult> {
  const result: WriteResult = { inserted: [], updated: [], answersChanged: [] };

  for (let start = 0; start < rows.length; start += WRITE_CHUNK) {
    const chunk = rows.slice(start, start + WRITE_CHUNK);
    const written = await prisma.$queryRaw<{ id: string; inserted: boolean; answers_changed: boolean }[]>`
      WITH before AS (
        SELECT "campaignContactId", answers FROM "CampaignLeadSummary"
        WHERE "campaignContactId" = ANY(${chunk.map((r) => r.campaignContactId)}::text[])
      )
      INSERT INTO "CampaignLeadSummary" AS s (
        "campaignContactId", "campaignId", "contactId", phone, name, business, city, category, volume,
        placed, "inboundCalls", reached, "lastPlacedAt", "lastInboundAt", "lastCallAt",
        "enrolledAt", "longestReachedSecs", "importedHistory", answers, "searchText", "refreshedAt"
      )
      SELECT v."campaignContactId", v."campaignId", v."contactId", v.phone, v.name, v.business, v.city, v.category, v.volume,
             v.placed, v."inboundCalls", v.reached, v."lastPlacedAt", v."lastInboundAt", v."lastCallAt",
             v."enrolledAt", v."longestReachedSecs", v."importedHistory", v.answers, v."searchText", ${now}
      FROM jsonb_to_recordset(${JSON.stringify(chunk)}::jsonb) AS v(
        "campaignContactId" text, "campaignId" text, "contactId" text, phone text, name text, business text, city text,
        category text, volume text, placed int, "inboundCalls" int, reached boolean,
        "lastPlacedAt" timestamp(3), "lastInboundAt" timestamp(3), "lastCallAt" timestamp(3),
        "enrolledAt" timestamp(3), "longestReachedSecs" int, "importedHistory" boolean, answers text[], "searchText" text[]
      )
      WHERE EXISTS (SELECT 1 FROM "CampaignContact" cc WHERE cc.id = v."campaignContactId")
      ON CONFLICT ("campaignContactId") DO UPDATE SET
        "campaignId" = EXCLUDED."campaignId", "contactId" = EXCLUDED."contactId", phone = EXCLUDED.phone, name = EXCLUDED.name,
        business = EXCLUDED.business, city = EXCLUDED.city, category = EXCLUDED.category,
        volume = EXCLUDED.volume, placed = EXCLUDED.placed, "inboundCalls" = EXCLUDED."inboundCalls",
        reached = EXCLUDED.reached, "lastPlacedAt" = EXCLUDED."lastPlacedAt",
        "lastInboundAt" = EXCLUDED."lastInboundAt", "lastCallAt" = EXCLUDED."lastCallAt",
        "enrolledAt" = EXCLUDED."enrolledAt", "longestReachedSecs" = EXCLUDED."longestReachedSecs",
        "importedHistory" = EXCLUDED."importedHistory", answers = EXCLUDED.answers,
        "searchText" = EXCLUDED."searchText",
        "refreshedAt" = EXCLUDED."refreshedAt"
      WHERE (s."campaignId", s."contactId", s.phone, s.name, s.business, s.city, s.category, s.volume, s.placed,
             s."inboundCalls", s.reached, s."lastPlacedAt", s."lastInboundAt", s."lastCallAt",
             s."enrolledAt", s."longestReachedSecs", s."importedHistory", s.answers, s."searchText")
         IS DISTINCT FROM
            (EXCLUDED."campaignId", EXCLUDED."contactId", EXCLUDED.phone, EXCLUDED.name, EXCLUDED.business, EXCLUDED.city,
             EXCLUDED.category, EXCLUDED.volume, EXCLUDED.placed, EXCLUDED."inboundCalls", EXCLUDED.reached,
             EXCLUDED."lastPlacedAt", EXCLUDED."lastInboundAt", EXCLUDED."lastCallAt", EXCLUDED."enrolledAt",
             EXCLUDED."longestReachedSecs", EXCLUDED."importedHistory", EXCLUDED.answers, EXCLUDED."searchText")
      RETURNING s."campaignContactId" AS id, (xmax = 0) AS inserted,
        COALESCE(s.answers, '{}') IS DISTINCT FROM
          COALESCE((SELECT b.answers FROM before b WHERE b."campaignContactId" = s."campaignContactId"), '{}') AS answers_changed`;

    for (const row of written) {
      (row.inserted ? result.inserted : result.updated).push(row.id);
      if (row.answers_changed) result.answersChanged.push(row.id);
    }
  }
  return result;
}

/**
 * Replaces the stored tiers of exactly these campaigns, each in one
 * transaction so a reader never sees a campaign half-ranked. Campaigns not in
 * the map are left as they are; an empty list clears a campaign's tiers.
 */
export async function storeTiers(tiersByCampaign: ReadonlyMap<string, readonly Tier[]>): Promise<void> {
  for (const [campaignId, tiers] of tiersByCampaign) {
    await prisma.$transaction([
      prisma.campaignLeadTier.deleteMany({ where: { campaignId } }),
      prisma.campaignLeadTier.createMany({
        data: tiers.map((t) => ({
          campaignId,
          key: t.key,
          name: t.name,
          won: t.won,
          disqualified: t.disqualified,
          rank: t.rank,
        })),
      }),
    ]);
  }
}

