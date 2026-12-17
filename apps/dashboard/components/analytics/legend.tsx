import { Check } from 'lucide-react';
import { formatShare, share } from '@/lib/analytics-palette';

/**
 * The rows beside a chart: a dot, a name, a count and a share.
 *
 * **This is not decoration around the chart — it is what makes the chart
 * legal.** The palette's own measurement says only its first three slots are
 * reliably told apart by hue when the segments are not adjacent. Past three,
 * the thing that identifies a segment is the row down here with its name and
 * its number on it. Removing the legend to save vertical space does not make
 * the chart terser; it makes it unreadable for a share of readers and
 * unverifiable for the rest.
 *
 * So: every segment gets a row, including the ones too small to see on the
 * chart, and a zero row is rendered rather than dropped — a category that
 * vanished when it emptied would make a reader think it does not exist.
 */
export interface LegendRow {
  /** Stable across renders. Also the React key. */
  id: string;
  label: string;
  count: number;
  /** A chart slot, or a neutral for an "other"/absence segment. */
  color: string;
  /** A ring instead of a fill, for a segment drawn as an absence. */
  hollow?: boolean;
  /** Marked with a check and named as such. Never colour alone. */
  marked?: boolean;
  /** What the mark means, for the accessible name: "counted as won". */
  markLabel?: string;
  /** Overrides the computed share, for a row measured against another total. */
  note?: string;
}

export function Legend({
  rows,
  total,
  /** Rendered when there is nothing to list, rather than an empty <ul>. */
  empty,
}: {
  rows: LegendRow[];
  /** The denominator every share is of. Named by the caller near the list. */
  total: number;
  empty?: string;
}) {
  if (rows.length === 0) {
    return empty ? <p className="text-[13px] text-[var(--text-muted)]">{empty}</p> : null;
  }

  return (
    <ul className="flex flex-col gap-1.5">
      {rows.map((row) => (
        <li key={row.id} className="flex items-center gap-2 text-[12.5px]">
          <span
            aria-hidden
            className="h-2.5 w-2.5 shrink-0 rounded-[3px]"
            style={
              row.hollow
                ? { border: `2px solid ${row.color}`, background: 'transparent' }
                : { background: row.color }
            }
          />
          <span className="min-w-0 flex-1 truncate" title={row.label}>
            {row.label}
          </span>
          {row.marked ? (
            <span
              className="inline-flex items-center gap-0.5 rounded-full border border-[var(--border)] px-1.5 text-[11px] text-[var(--success)]"
              // The word, not just the tick: the mark has to survive greyscale
              // and it has to mean something to a reader who has not been told
              // what a check on a bucket implies.
              title={row.markLabel}
            >
              <Check size={10} strokeWidth={3} aria-hidden />
              <span className="sr-only">{row.markLabel ?? 'marked'}</span>
              <span aria-hidden>Won</span>
            </span>
          ) : null}
          <span className="shrink-0 tabular-nums">{row.count.toLocaleString()}</span>
          <span className="w-[46px] shrink-0 rounded-full bg-[var(--surface)] px-1.5 py-px text-right text-[11.5px] tabular-nums text-[var(--text-faint)]">
            {row.note ?? formatShare(share(row.count, total))}
          </span>
        </li>
      ))}
    </ul>
  );
}
