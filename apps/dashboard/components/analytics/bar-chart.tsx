import type { AnalyticsPoint } from '@/lib/types';
import { Legend } from './legend';
import { formatShare, share } from '@/lib/analytics-palette';

/**
 * A daily series, as bars.
 *
 * **HTML rather than SVG, and that is the whole reason this file was rewritten.**
 * An SVG that fills a panel of unknown width has to stretch — `viewBox` plus
 * `preserveAspectRatio="none"` — and stretching does two things that cannot
 * both be fixed: a bar's width becomes whatever the container divided by the
 * day count happens to be (seven days in a wide panel produced 160px slabs,
 * which is the "thick saturated blocks" that reads loud and childish at any
 * size), and every glyph inside the drawing stretches with it. Flex items give
 * real pixel control over both: bars are capped, gapped, and their labels are
 * ordinary text.
 *
 * No charting library, and none is added: this page needs bars, a ring and a
 * stacked track, which are between them a few dozen boxes. What a library would
 * actually have given us is the accessibility, so it is built rather than
 * inherited:
 *
 * - one `role="img"` whose `aria-label` **says what the chart says**, not
 *   merely what it is;
 * - **the numbers are also a table**, visually hidden. A chart whose values
 *   exist only as geometry is one blind readers cannot read;
 * - nothing is encoded by colour alone — the legend names both series with
 *   their counts and shares, and every bar carries its own tooltip.
 *
 * **Each bar is one day, split rather than doubled.** The filled lower portion
 * is the calls that connected and the lighter upper portion is the rest, so the
 * bar's full height stays the day's call volume and the fill is the day's
 * answer rate — one mark carrying two facts that belong together. Two adjacent
 * bars per day would have made the reader add them back up to get the volume.
 *
 * The series arrives **dense** from the backend: a day with no calls is a zero
 * rather than a missing point. That is what keeps a quiet week a visible gap
 * instead of a line sloping smoothly through it.
 */

const PLOT_HEIGHT = 150;

/**
 * The widest a single bar gets, however few days are on screen.
 *
 * A week in a wide panel would otherwise draw seven slabs the width of a
 * sidebar. Thin marks are a legibility rule, not a stylistic preference: a
 * saturated fill reads as an accent at this width and as a wall at four times
 * it.
 */
const MAX_BAR = 34;

/** The smallest bar we draw for a non-zero value, so `1` is not invisible. */
const MIN_BAR = 2;

/** The surface gap between a bar's two segments, when both are present. */
const SPLIT_GAP = 2;

/**
 * Past this many bars, values are labelled selectively rather than on each one.
 *
 * A number on every data point is chaos and goes unread — at ninety days the
 * callouts collide into a grey band before they inform anybody. Under the
 * threshold they all fit and reading a value off the chart beats hovering for
 * it, so they are all drawn. Above it, the peak is labelled and the axis, the
 * tooltips and the table carry the rest.
 */
const CALLOUT_LIMIT = 14;

function summarise(points: AnalyticsPoint[], label: string): string {
  const calls = points.reduce((sum, point) => sum + point.calls, 0);
  const connected = points.reduce((sum, point) => sum + point.connected, 0);
  const peak = points.reduce((best, point) => (point.calls > best.calls ? point : best), points[0]!);

  return (
    `${label}: ${calls.toLocaleString()} calls over ${points.length} days, ` +
    `${connected.toLocaleString()} connected. Busiest day ${peak.date} with ${peak.calls}.`
  );
}

export function BarChart({
  points,
  label,
  /** Days per axis label. Every tick on a 90-day range is unreadable. */
  tickEvery,
}: {
  points: AnalyticsPoint[];
  label: string;
  tickEvery?: number;
}) {
  // No points at all is not a chart of nothing — it is the absence of a chart,
  // and the caller renders its own empty state around this.
  if (points.length === 0) return null;

  const max = Math.max(...points.map((point) => point.calls));
  const ticks = tickEvery ?? Math.max(1, Math.ceil(points.length / 8));

  const totalCalls = points.reduce((sum, point) => sum + point.calls, 0);
  const totalConnected = points.reduce((sum, point) => sum + point.connected, 0);
  const peakIndex = points.reduce(
    (best, point, index) => (point.calls > points[best]!.calls ? index : best),
    0,
  );
  const labelAll = points.length <= CALLOUT_LIMIT;

  return (
    <div>
      <div
        role="img"
        aria-label={summarise(points, label)}
        className="flex items-end gap-[2px] border-b border-[var(--border)]"
        style={{ height: PLOT_HEIGHT + 18 }}
      >
        {points.map((point, index) => {
          // A zero maximum means every bar is zero. Guarded rather than
          // divided: `0/0` is NaN, and a NaN height collapses the row.
          const height =
            max === 0 || point.calls === 0
              ? 0
              : Math.max((point.calls / max) * PLOT_HEIGHT, MIN_BAR);

          // The connected share of THIS bar, so the split is the day's answer
          // rate rather than a share of the busiest day.
          const connectedHeight =
            point.calls === 0 ? 0 : Math.min((point.connected / point.calls) * height, height);

          // Only when both segments are actually present: gapping a bar that is
          // entirely connected would shave a real value off the top.
          const gapped = connectedHeight > SPLIT_GAP && height - connectedHeight > SPLIT_GAP;
          const restHeight = Math.max(height - connectedHeight - (gapped ? SPLIT_GAP : 0), 0);

          const callout = (labelAll || index === peakIndex) && point.calls > 0;

          return (
            <div
              key={point.date}
              // Marked, and rendered even when the day is empty. An all-zero
              // series must read as "these days happened and nothing was
              // dialled" rather than as a chart that failed to draw — so the
              // day's slot exists whether or not it has a segment in it.
              data-bar-slot
              // `min-w-0` so a long series shrinks below its content width
              // instead of overflowing the panel.
              className="flex min-w-0 flex-1 flex-col items-center justify-end"
              title={`${point.date}: ${point.calls} calls, ${point.connected} connected`}
            >
              {/* A zero day gets no callout: "0" floating over an empty slot is
                  the page shouting an absence it has already drawn. */}
              <span
                aria-hidden
                className="mb-1 text-[10px] leading-none tabular-nums text-[var(--text-faint)]"
              >
                {callout ? point.calls : ' '}
              </span>
              <span
                className="flex w-full flex-col justify-end"
                style={{ maxWidth: MAX_BAR, height }}
              >
                {restHeight > 0 ? (
                  <span
                    data-bar
                    className="w-full rounded-t-[2px] bg-[var(--chart-track)]"
                    style={{ height: restHeight }}
                  />
                ) : null}
                {connectedHeight > 0 ? (
                  <span
                    data-bar-connected
                    className="w-full bg-[var(--chart-1)]"
                    style={{
                      height: connectedHeight,
                      // Rounded at the top only when it IS the top, so a split
                      // bar does not read as two separate marks stacked.
                      borderRadius: restHeight > 0 ? '0 0 2px 2px' : '2px',
                      marginTop: gapped ? SPLIT_GAP : 0,
                    }}
                  />
                ) : null}
              </span>
            </div>
          );
        })}
      </div>

      {/*
        One label under its own bar, rather than a row spread across the plot:
        at any tick interval a spread row drifts out of alignment with the bars
        it names, and the last label ends up under nothing.

        The cells are `overflow-visible`, and that is load-bearing rather than
        tidy. At ninety days a cell is about twelve pixels wide, so a label
        constrained to it truncates to "0.." — which is what a per-bar row does
        by default and is worse than no axis at all. Only every `ticks`-th cell
        holds text and the rest are empty, so a label spilling symmetrically
        into its blank neighbours collides with nothing.
      */}
      <div aria-hidden className="mt-1 flex gap-[2px]">
        {points.map((point, index) => (
          <span
            key={point.date}
            className="min-w-0 flex-1 overflow-visible whitespace-nowrap text-center text-[10.5px] leading-none text-[var(--text-faint)]"
          >
            {index % ticks === 0 ? point.date.slice(5) : ''}
          </span>
        ))}
      </div>

      <div className="mt-3 max-w-[360px]">
        <Legend
          rows={[
            {
              id: 'connected',
              label: 'Connected',
              count: totalConnected,
              color: 'var(--chart-1)',
              note: formatShare(share(totalConnected, totalCalls)),
            },
            {
              id: 'rest',
              label: 'Did not connect',
              count: Math.max(totalCalls - totalConnected, 0),
              color: 'var(--chart-track)',
              note: formatShare(share(totalCalls - totalConnected, totalCalls)),
            },
          ]}
          total={totalCalls}
        />
      </div>

      {/*
        The data, for anyone the picture does not serve. `sr-only` rather than
        `display: none` or `aria-hidden` — a hidden table is not read either,
        and this one is the only complete statement of what the chart shows.
      */}
      <table className="sr-only" aria-label={label}>
        <caption>{label}</caption>
        <thead>
          <tr>
            <th scope="col">Date</th>
            <th scope="col">Calls</th>
            <th scope="col">Connected</th>
          </tr>
        </thead>
        <tbody>
          {points.map((point) => (
            <tr key={point.date}>
              <th scope="row">{point.date}</th>
              <td>{point.calls}</td>
              <td>{point.connected}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
