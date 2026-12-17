import { formatShare, share } from '@/lib/analytics-palette';

/**
 * One track, divided into ranked segments.
 *
 * The shape the lead buckets take: a single horizontal bar whose whole width is
 * the denominator, so the segments are read against each other *and* against
 * what they are a share of. A row of separate bars would have lost the second
 * reading, which is the one an operator wants — "how much of my list is this".
 *
 * **Every segment is a share of the SAME total, and the total is the caller's.**
 * A bar that normalised itself to the sum of its own segments would always
 * reach the end, which would say the segments account for everything. They do
 * not: a campaign's contacts divide into the buckets, the ones never dialled,
 * and the ones dialled that never answered the question — and the third is the
 * one that would quietly vanish.
 *
 * **A hatched segment is an absence, not a category.** `hatched` draws
 * tone-on-tone diagonals instead of a fill, which is what stops "we never
 * called these" reading as one more place the leads landed. It survives
 * greyscale, print and forced-colours, where a pale grey fill does not.
 */
export interface StackedSegment {
  id: string;
  label: string;
  count: number;
  color: string;
  /** Drawn as diagonals rather than a fill. For absences only. */
  hatched?: boolean;
  /** A hairline outline, for a segment the legend also marks. */
  outlined?: boolean;
}

/** The smallest visible slice, so a bucket of one is not a bar of zero. */
const MIN_PERCENT = 1.2;

export function StackedBar({
  segments,
  total,
  label,
}: {
  segments: StackedSegment[];
  /** The denominator. The bar is full only when the segments sum to it. */
  total: number;
  /** What the bar says, for its accessible name. */
  label: string;
}) {
  const drawn = segments.filter((segment) => segment.count > 0);

  if (total <= 0 || drawn.length === 0) return null;

  const summary =
    `${label}: ` +
    drawn
      .map((s) => `${s.label} ${s.count.toLocaleString()} (${formatShare(share(s.count, total))})`)
      .join(', ') +
    '.';

  return (
    <div
      role="img"
      aria-label={summary}
      // `gap` rather than a border on each segment: a 2px surface gap separates
      // neighbours without introducing a colour the palette did not authorise.
      className="flex h-7 w-full gap-[2px] overflow-hidden rounded-[5px]"
    >
      {drawn.map((segment) => {
        const percent = Math.max((segment.count / total) * 100, MIN_PERCENT);

        return (
          <span
            key={segment.id}
            title={`${segment.label}: ${segment.count.toLocaleString()} (${formatShare(
              share(segment.count, total),
            )})`}
            className="h-full min-w-[3px] first:rounded-l-[5px] last:rounded-r-[5px]"
            style={{
              // Basis rather than width, so the segments share the track's
              // width and the gaps come out of it — a bar of widths plus gaps
              // overflows by 2px per segment and the last one gets clipped.
              flex: `0 1 ${percent}%`,
              background: segment.hatched
                ? `repeating-linear-gradient(45deg, ${segment.color} 0 4px, color-mix(in srgb, ${segment.color} 55%, var(--bg)) 4px 8px)`
                : segment.color,
              boxShadow: segment.outlined
                ? 'inset 0 0 0 1.5px color-mix(in srgb, var(--text) 32%, transparent)'
                : undefined,
            }}
          />
        );
      })}
    </div>
  );
}
