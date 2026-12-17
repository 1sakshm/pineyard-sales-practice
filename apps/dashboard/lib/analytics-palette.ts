/**
 * Which colour a thing on a chart gets, and the rules that answer it.
 *
 * A module rather than a constant in each component, because the one property
 * that makes a palette readable is that it is applied identically everywhere: a
 * bucket that is teal in the bar and pink in the legend beside it is worse than
 * no colour at all.
 */

/** The categorical slots, as CSS variable references. Order is the palette. */
export const CHART_SLOTS = [
  'var(--chart-1)',
  'var(--chart-2)',
  'var(--chart-3)',
  'var(--chart-4)',
  'var(--chart-5)',
  'var(--chart-6)',
  'var(--chart-7)',
  'var(--chart-8)',
] as const;

/**
 * How many entities get a hue of their own.
 *
 * Eight, and the ninth is not a generated colour. A ninth hue would be
 * indistinguishable from one of these eight under common colour-vision
 * deficiencies, so past this the tail folds into one neutral segment that names
 * how many things it stands for.
 */
export const MAX_SLOTS = CHART_SLOTS.length;

/** The fold-in segment, and the empty remainder of a track. */
export const CHART_OTHER = 'var(--chart-track)';

/**
 * The colour for the entity at `index`.
 *
 * **`index` must be the entity's stable position, never its current rank.** A
 * reader who has learned that "Hot" is indigo has learned something about the
 * bucket, and repainting it because a filter removed the bucket above it makes
 * that knowledge wrong. Callers derive the index once, from the full list, and
 * keep it across renders.
 */
export function slotColor(index: number): string {
  return index < MAX_SLOTS ? CHART_SLOTS[index]! : CHART_OTHER;
}

/**
 * A percentage of a total, or null when there is no total to be a share of.
 *
 * Null rather than zero, and it is the whole reason this is a function. `0%`
 * asserts that a denominator was measured and this was none of it; a campaign
 * with no contacts has measured nothing, and every percentage on these surfaces
 * has to be able to say so.
 */
export function share(count: number, total: number): number | null {
  return total <= 0 ? null : (count / total) * 100;
}

/**
 * A share as text, keeping small non-zero slices visible.
 *
 * `<1%` rather than `0%` for a slice that exists. Rounding a real segment to
 * zero tells the reader a bucket is empty while its own count sits beside the
 * label saying it is not — and that contradiction is read as a broken page
 * rather than as rounding.
 */
export function formatShare(value: number | null): string {
  if (value === null) return '—';
  if (value > 0 && value < 1) return '<1%';
  if (value < 100 && value > 99) return '>99%';
  return `${Math.round(value)}%`;
}
