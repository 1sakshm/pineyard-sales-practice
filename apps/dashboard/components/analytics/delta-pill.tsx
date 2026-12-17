import { ArrowDown, ArrowRight, ArrowUp } from 'lucide-react';

/**
 * How a figure moved against the period before it.
 *
 * **The component exists for the cases where it renders nothing.** A delta is
 * the easiest number on an analytics page to invent, and every way of inventing
 * one is a sentence about the reader's business that is not true:
 *
 * - no previous period to compare against — a workspace whose first call is
 *   inside the current window has not grown by 100%, it has just started;
 * - a previous value of zero — the change from nothing to something has no
 *   percentage, and rendering "+100%" or "+∞%" states a rate nobody computed;
 * - the comparison request failed — an absence, and absences do not get pills.
 *
 * All three are `null` here, and a caller that cannot decide passes `null`
 * rather than a zero.
 *
 * **Colour is never the only channel.** The arrow glyph carries the direction
 * in greyscale, in forced-colours mode and for a reader who cannot separate the
 * green from the red; the accessible name says the direction in words. And the
 * period is named in the pill's title rather than left to the range picker,
 * because "+12%" against an unnamed window is not a measurement.
 */
export interface Delta {
  /** Signed percentage change. `null` renders nothing at all. */
  percent: number | null;
  /** What it is a change against, in words: "previous 30 days". */
  comparedTo: string;
}

/**
 * Which way a change should read.
 *
 * Not every metric improves by going up — average duration rising is neither
 * good nor bad without knowing the campaign, and colouring it green would be
 * this page taking a position it has no basis for. `neutral` renders the arrow
 * and the number in plain ink.
 */
export type DeltaTone = 'more-is-better' | 'neutral';

/** Below this, a change is noise on small numbers and reads flat. */
const FLAT = 0.5;

export function DeltaPill({
  delta,
  tone = 'more-is-better',
  label,
}: {
  delta: Delta | null;
  tone?: DeltaTone;
  /** The metric's name, so the pill's accessible sentence stands alone. */
  label: string;
}) {
  if (!delta || delta.percent === null || !Number.isFinite(delta.percent)) return null;

  const value = delta.percent;
  const flat = Math.abs(value) < FLAT;
  const up = value > 0;

  const Arrow = flat ? ArrowRight : up ? ArrowUp : ArrowDown;

  // A flat change is neither good nor bad, and neither is any change on a
  // metric whose direction has no meaning. Both land in plain ink.
  const ink =
    flat || tone === 'neutral'
      ? 'var(--text-muted)'
      : up
        ? 'var(--delta-up)'
        : 'var(--delta-down)';

  const magnitude = flat ? '0%' : `${Math.abs(value) < 1 ? '<1' : Math.round(Math.abs(value))}%`;
  const sign = flat ? '' : up ? '+' : '−';

  const words = flat ? 'unchanged from' : up ? 'up from' : 'down from';

  return (
    <span
      className="inline-flex items-center gap-1 rounded-full border px-1.5 py-px text-[11.5px] font-medium tabular-nums"
      style={{ color: ink, borderColor: 'var(--border)' }}
      // The whole sentence, so a screen reader hears what the pill means rather
      // than "plus twelve percent" with no object and no period.
      aria-label={`${label} ${words} the ${delta.comparedTo}, ${sign}${magnitude}`}
      title={`vs ${delta.comparedTo}`}
    >
      <Arrow size={11} aria-hidden strokeWidth={2.5} />
      <span aria-hidden>
        {sign}
        {magnitude}
      </span>
    </span>
  );
}

/**
 * The change between two figures, or null when there is no honest one.
 *
 * `previous === null` is "we have no previous period", which is different from
 * `previous === 0` — the first has no comparison, the second has one whose
 * denominator is zero. Both produce null, and they are kept separate here so
 * the reason is legible at the call site rather than folded into one guard.
 */
export function changeBetween(current: number | null, previous: number | null): number | null {
  if (current === null || previous === null) return null;
  // A change *from* zero has no percentage. Doubling nothing is still nothing,
  // and any figure printed here would be a rate this page made up.
  if (previous === 0) return null;

  return ((current - previous) / Math.abs(previous)) * 100;
}
