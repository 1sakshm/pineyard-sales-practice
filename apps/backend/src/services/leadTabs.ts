import { ApiError } from '../lib/errors.js';
import type { Tier } from '../lib/campaignInsights/core.js';

/**
 * The Leads page's tabs, from counts.
 *
 * Shared by both ways the page is read — the in-memory index and the stored
 * summary table — so the two cannot order, name or count a tab differently.
 */

export interface LeadTab {
  key: string;
  name: string;
  won: boolean;
  count: number;
}

/** The three tabs every workspace has, after its tiers, in this order. */
export const STATE_TABS = [
  { key: 'reached_unbucketed', name: 'Reached, no bucket' },
  { key: 'not_connected', name: 'Not connected' },
  { key: 'not_dialled', name: 'Not dialled' },
] as const;

export const TIER_PREFIX = 't:';

/** Leads of one campaign under one tab key (`t:<tier>` or a state). */
export interface BucketCount {
  campaignId: string;
  bucket: string;
  count: number;
}

/** Most votes wins; a tie goes to byte order, which prefers the capitalised
 *  spelling — the rule the campaign's own bucket chips use. */
function mostCommon(votes: Map<string, number>): string {
  let best = '';
  let bestCount = -1;
  for (const [name, count] of [...votes.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (count > bestCount) {
      best = name;
      bestCount = count;
    }
  }
  return best;
}

/**
 * The tabs, counted over the leads in scope and never over the search.
 *
 * A tier is one tab across every campaign that produced it, keyed by its
 * folded name. It is won when any of those campaigns wins it, and ranks at
 * the best rank any of them gives it — won tabs first, because a won lead is
 * the one somebody should be calling back, then by that rank, then by size.
 * The name shown is the spelling most of its leads carry.
 *
 * `counts` are the leads in the direction asked for. `reachedAnywhere` is
 * asked of the campaign scope, whatever the direction: a workspace that
 * buckets nothing would otherwise always show an empty tab naming a state it
 * cannot be in, and the tab set must not change under the reader when all
 * they did was switch direction — the tab stays, counting zero.
 */
export function buildTabsFromCounts(
  tiersByCampaign: ReadonlyMap<string, readonly Tier[]>,
  campaignIds: ReadonlySet<string>,
  counts: readonly BucketCount[],
  reachedAnywhere: boolean,
): LeadTab[] {
  const byBucket = new Map<string, number>();
  for (const c of counts) byBucket.set(c.bucket, (byBucket.get(c.bucket) ?? 0) + c.count);

  const tiers = new Map<string, { won: boolean; rank: number; names: Map<string, number> }>();
  for (const [campaignId, list] of tiersByCampaign) {
    if (!campaignIds.has(campaignId)) continue;
    for (const tier of list) {
      const entry = tiers.get(tier.key) ?? { won: false, rank: Number.POSITIVE_INFINITY, names: new Map() };
      entry.won ||= tier.won;
      entry.rank = Math.min(entry.rank, tier.rank);
      entry.names.set(tier.name, entry.names.get(tier.name) ?? 0);
      tiers.set(tier.key, entry);
    }
  }
  // Each campaign votes with its own spelling, once per lead it holds there.
  for (const c of counts) {
    if (!c.bucket.startsWith(TIER_PREFIX)) continue;
    const key = c.bucket.slice(TIER_PREFIX.length);
    const tier = tiersByCampaign.get(c.campaignId)?.find((t) => t.key === key);
    const entry = tiers.get(key);
    if (tier && entry) entry.names.set(tier.name, (entry.names.get(tier.name) ?? 0) + c.count);
  }

  const tierTabs = [...tiers.entries()]
    .map(([key, t]) => ({
      tab: { key: `${TIER_PREFIX}${key}`, name: mostCommon(t.names), won: t.won, count: byBucket.get(`${TIER_PREFIX}${key}`) ?? 0 },
      rank: t.rank,
    }))
    .sort(
      (x, y) =>
        Number(y.tab.won) - Number(x.tab.won) ||
        x.rank - y.rank ||
        y.tab.count - x.tab.count ||
        (x.tab.key < y.tab.key ? -1 : 1),
    )
    .map((x) => x.tab);

  const stateTabs = STATE_TABS.map((s) => ({ key: s.key, name: s.name, won: false, count: byBucket.get(s.key) ?? 0 }))
    .filter((t) => t.key !== 'reached_unbucketed' || reachedAnywhere);

  return [...tierTabs, ...stateTabs];
}

/** A bucket names a tab that exists, or one of the fixed states. Anything else
 *  is a stale or mistyped link, and an empty page would read as "no leads". */
export function assertBucket(bucket: string, tabs: readonly LeadTab[], allowAll: boolean): void {
  const known =
    (allowAll && bucket === 'all') ||
    STATE_TABS.some((s) => s.key === bucket) ||
    tabs.some((t) => t.key === bucket);
  if (!known) throw new ApiError(400, 'VALIDATION_ERROR', `Unknown bucket: ${bucket}.`);
}

/** The tab a request lands on when it names none: the first with leads. */
export function defaultBucket(tabs: readonly LeadTab[]): string {
  return (tabs.find((t) => t.count > 0) ?? tabs[0])!.key;
}
