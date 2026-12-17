import type { InsightTier } from '@/lib/types';

/**
 * Colours for lead-bucket tiers, shared by the Analytics tab, Calls and Leads.
 *
 * Four hand-picked slots (`--tier-1..4` in globals.css). Buckets whose names
 * are the common temperature words pin to a slot, so HOT is always vermilion
 * whatever its volume; every other bucket takes the next free slot in rank
 * order, and past four the categorical chart palette takes over. Colour never
 * carries the meaning alone: every badge prints the bucket's own name.
 */

export interface TierColor {
  /** A fill for bars, dots and heat cells. */
  fill: string;
  /** Text colour, AA on --bg and --surface. */
  ink: string;
}

const PINNED: Record<string, number> = {
  hot: 1,
  warm: 2,
  cold: 3,
  'not interested': 4,
};

/**
 * The fold the backend applies (`foldBucketName`), character for character:
 * case, how the words were joined, and a trailing `lead`/`leads` — so `HOT`
 * and `HOT Lead` are one tier and take one colour. A name that is only `lead`
 * keeps it. `lead-buckets.ts` matches won buckets with this same function.
 */
export function foldTierName(name: string): string {
  return name.toLowerCase().replace(/[\s_-]+/g, ' ').trim().replace(/ leads?$/, '');
}

const slot = (n: number): TierColor =>
  n <= 4
    ? { fill: `var(--tier-${n})`, ink: `var(--tier-${n}-ink)` }
    : { fill: `var(--chart-${((n - 5) % 8) + 1})`, ink: 'var(--text)' };

export const UNBUCKETED_COLOR: TierColor = { fill: 'var(--tier-none)', ink: 'var(--tier-none-ink)' };

/**
 * Colour for every tier of one list, stable by key. Pass the tiers in rank
 * order (the order the backend sends).
 */
export function tierColors(tiers: readonly Pick<InsightTier, 'key'>[]): Map<string, TierColor> {
  const out = new Map<string, TierColor>();
  const taken = new Set<number>();

  for (const t of tiers) {
    const pinned = PINNED[foldTierName(t.key)];
    if (pinned && !taken.has(pinned)) {
      out.set(t.key, slot(pinned));
      taken.add(pinned);
    }
  }

  let next = 1;
  for (const t of tiers) {
    if (out.has(t.key)) continue;
    while (taken.has(next)) next += 1;
    out.set(t.key, slot(next));
    taken.add(next);
  }

  return out;
}

/**
 * One tier's colour when only its key is at hand (a badge in a table row).
 *
 * Against a list, a key the list does not hold is neutral: it is a bucket this
 * campaign does not rank, and slot 1 — where a lone key used to land — is the
 * top tier's colour, so an unknown bucket read as the best one. With no list
 * the temperature words still pin by name, and every other name is neutral.
 */
export function tierColor(key: string, tiers?: readonly Pick<InsightTier, 'key'>[] | null): TierColor {
  if (tiers && tiers.length > 0) return tierColors(tiers).get(key) ?? UNBUCKETED_COLOR;
  const pinned = PINNED[foldTierName(key)];
  return pinned ? slot(pinned) : UNBUCKETED_COLOR;
}
