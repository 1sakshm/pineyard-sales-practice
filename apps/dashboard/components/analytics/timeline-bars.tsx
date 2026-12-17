export interface TimelinePoint {
  /** `YYYY-MM-DD`. */
  date: string;
  /** The quantity, already parsed. */
  value: number;
  /** What to print in the accessible table — the source string, unrounded. */
  display: string;
}

/**
 * One quantity per day.
 *
 * **Deliberately not `BarChart`.** That one draws calls against the share of
 * them that connected, and its legend, its summary sentence and its
 * screen-reader table all say "Connected" and "Did not connect" in so many
 * words. Handed credits it renders a true picture under false labels —
 * *Did not connect 102, 100%* beneath a chart of money — which is worse
 * than no chart, and it is used by three other surfaces that rely on those
 * labels being right. A second series this chart does not have is not a
 * prop; it is a different chart.
 *
 * The accessibility is built rather than inherited, following the rule the
 * existing chart set: one `role="img"` whose label says what the chart
 * *says*, and every value also present as a visually-hidden table, because
 * a chart whose numbers exist only as geometry is one a blind reader cannot
 * read.
 */
export function TimelineBars({
  points,
  label,
  unit,
}: {
  points: TimelinePoint[];
  /** What the series is, e.g. "Credits per day". */
  label: string;
  /** Column heading for the hidden table, e.g. "Credits". */
  unit: string;
}) {
  if (points.length === 0) return null;

  const max = Math.max(...points.map((point) => point.value));
  const peak = points.reduce((best, point) => (point.value > best.value ? point : best), points[0]!);
  const ticks = Math.max(1, Math.ceil(points.length / 8));

  return (
    <div>
      <div
        role="img"
        aria-label={`${label}. ${points.length} days, highest ${peak.display} on ${peak.date}.`}
        className="flex h-[150px] items-end gap-[3px] border-b border-[var(--border)]"
      >
        {points.map((point) => (
          <span
            key={point.date}
            title={`${point.date} — ${point.display}`}
            className="flex-1 rounded-t-[2px]"
            style={{
              background: 'var(--chart-4)',
              // An all-zero series draws flat rather than dividing by zero
              // and vanishing: "nothing was charged on any day" is a real
              // answer and must not look like a chart that failed.
              height: max === 0 ? 2 : `${Math.max(2, (point.value / max) * 140)}px`,
              // A day with no charge is a gap in the row, not a bar of
              // nothing — drawn at the floor it would read as a small spend.
              opacity: point.value === 0 ? 0.25 : 1,
            }}
          />
        ))}
      </div>

      <div className="mt-1 flex gap-[3px] text-[10.5px] text-[var(--text-faint)]">
        {points.map((point, index) => (
          <span key={point.date} className="flex-1 text-center">
            {index % ticks === 0 ? point.date.slice(5) : ''}
          </span>
        ))}
      </div>

      <table className="sr-only" aria-label={label}>
        <caption>{label}</caption>
        <thead>
          <tr>
            <th scope="col">Day</th>
            <th scope="col">{unit}</th>
          </tr>
        </thead>
        <tbody>
          {points.map((point) => (
            <tr key={point.date}>
              <th scope="row">{point.date}</th>
              <td>{point.display}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
