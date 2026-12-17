import { Legend, type LegendRow } from './legend';
import { formatShare, share } from '@/lib/analytics-palette';

/**
 * A part-to-whole breakdown as a ring, with the total in the middle.
 *
 * **A donut is only ever half of this component.** Part-to-whole at a glance is
 * all a ring is good for — it cannot be read for a value and it cannot separate
 * two close slices — so the legend beside it is the reading, and the sr-only
 * table below is the exact one. The ring is the summary of a thing already
 * stated in full.
 *
 * Drawn with `stroke-dasharray` on one circle per segment rather than with arc
 * paths: the arithmetic is a running offset instead of trigonometry, and a
 * rounding error can only ever make a gap, never an overlap that would let one
 * segment paint over another's share.
 *
 * A **2px gap** separates neighbouring segments, and it is the surface showing
 * through rather than a stroke drawn around each one. A border around a mark
 * adds a colour the palette did not authorise and reads as a fourteenth thing
 * on a chart with thirteen.
 */

const SIZE = 132;
const THICKNESS = 15;
const RADIUS = (SIZE - THICKNESS) / 2;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;
/** The surface gap between neighbours, in user units along the circumference. */
const GAP = 2;

export interface DonutSegment {
  id: string;
  label: string;
  count: number;
  color: string;
}

export function Donut({
  segments,
  total,
  centerLabel,
  title,
  emptyNote,
  legend = true,
}: {
  /** Every segment, zeros included. Zero-count ones are listed, not drawn. */
  segments: DonutSegment[];
  /** The denominator. Rendered in the middle, and every share is of it. */
  total: number;
  /** What the centre number counts: "calls". */
  centerLabel: string;
  /** What the whole chart says, for its accessible name and the table caption. */
  title: string;
  /** Shown instead of the ring when the total is zero. */
  emptyNote?: string;
  /**
   * Whether the ring carries its own legend rows.
   *
   * Off where a full table follows immediately. The legend and that table say
   * the same four things — dot, label, count, share — and printing both puts
   * the identical list on screen twice, which reads as a page that has
   * duplicated itself rather than as two readings. Each element gets one job:
   * the ring is the shape, and whichever list is present is the reading.
   */
  legend?: boolean;
}) {
  const drawable = segments.filter((segment) => segment.count > 0);

  const rows: LegendRow[] = segments.map((segment) => ({
    id: segment.id,
    label: segment.label,
    count: segment.count,
    color: segment.color,
  }));

  /**
   * The sentence the ring makes, for a reader who cannot see it.
   *
   * What the chart *says*, not what it is: "a donut chart of outcomes" tells a
   * screen-reader user that a chart exists and nothing else.
   */
  const summary =
    total === 0
      ? `${title}: nothing to show.`
      : `${title}: ${total.toLocaleString()} ${centerLabel}. ` +
        drawable
          .slice(0, 4)
          .map((s) => `${s.label} ${s.count.toLocaleString()} (${formatShare(share(s.count, total))})`)
          .join(', ') +
        '.';

  let offset = 0;

  return (
    <div className="flex flex-wrap items-center gap-x-7 gap-y-4">
      <div className="relative shrink-0" style={{ width: SIZE, height: SIZE }}>
        <svg width={SIZE} height={SIZE} role="img" aria-label={summary}>
          {/* The track, so a ring with one small segment still reads as a ring
              with a small segment rather than as a chart that failed to draw. */}
          <circle
            cx={SIZE / 2}
            cy={SIZE / 2}
            r={RADIUS}
            fill="none"
            stroke="var(--chart-track)"
            strokeWidth={THICKNESS}
          />
          {total === 0
            ? null
            : drawable.map((segment) => {
                const length = (segment.count / total) * CIRCUMFERENCE;
                // Never below zero: a segment thinner than the gap would
                // otherwise get a negative dash and paint the whole ring.
                const drawn = Math.max(length - GAP, 0.5);
                const dash = `${drawn} ${CIRCUMFERENCE - drawn}`;
                const rotation = (offset / CIRCUMFERENCE) * 360 - 90;
                offset += length;

                return (
                  <circle
                    key={segment.id}
                    cx={SIZE / 2}
                    cy={SIZE / 2}
                    r={RADIUS}
                    fill="none"
                    stroke={segment.color}
                    strokeWidth={THICKNESS}
                    strokeDasharray={dash}
                    transform={`rotate(${rotation} ${SIZE / 2} ${SIZE / 2})`}
                  >
                    <title>{`${segment.label}: ${segment.count.toLocaleString()} (${formatShare(
                      share(segment.count, total),
                    )})`}</title>
                  </circle>
                );
              })}
        </svg>

        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-[19px] font-semibold tabular-nums tracking-[-0.02em]">
            {total.toLocaleString()}
          </span>
          <span className="text-[11px] text-[var(--text-faint)]">{centerLabel}</span>
        </div>
      </div>

      {legend || (total === 0 && emptyNote) ? (
        <div className="min-w-[220px] flex-1">
          {total === 0 && emptyNote ? (
            <p className="text-[13px] text-[var(--text-muted)]">{emptyNote}</p>
          ) : (
            <Legend rows={rows} total={total} />
          )}
        </div>
      ) : null}

      {/*
        The data, for anyone the picture does not serve. `sr-only` rather than
        hidden — a hidden table is not read either, and this is the only exact
        statement of what the ring shows.
      */}
      <table className="sr-only">
        <caption>{title}</caption>
        <thead>
          <tr>
            <th scope="col">Category</th>
            <th scope="col">Count</th>
            <th scope="col">Share</th>
          </tr>
        </thead>
        <tbody>
          {segments.map((segment) => (
            <tr key={segment.id}>
              <th scope="row">{segment.label}</th>
              <td>{segment.count}</td>
              <td>{formatShare(share(segment.count, total))}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
