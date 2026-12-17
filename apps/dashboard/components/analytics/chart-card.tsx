import type { ReactNode } from 'react';

/**
 * The chrome every chart on this page sits in.
 *
 * Title, a line saying what it shows, and — the part that earns the
 * component — a **denominator in the corner**. Every ring and bar here is
 * drawn over the leads that were reached, which is not the same population
 * as the tiles above them, and a card that does not print its own total
 * leaves the reader to discover that by subtracting. One component so no
 * card can forget.
 */
export function ChartCard({
  title,
  subtitle,
  total,
  totalLabel,
  note,
  children,
}: {
  title: string;
  subtitle?: string;
  /** The denominator this card's figures are shares of. */
  total?: number;
  totalLabel?: string;
  /**
   * A qualifier on what the card is showing — the pooled-key caption, a
   * truncation notice. Rendered under the chart, in the faint tone, because
   * it is a caveat on the figures rather than a heading for them.
   */
  note?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--bg)] px-4 py-4">
      <div className="mb-3 flex items-start justify-between gap-4">
        <div>
          <h2 className="text-[13px] font-medium">{title}</h2>
          {subtitle ? (
            <p className="mt-0.5 text-[11.5px] text-[var(--text-faint)]">{subtitle}</p>
          ) : null}
        </div>
        {total !== undefined ? (
          <div className="shrink-0 text-right">
            <p className="text-[19px] font-semibold leading-none tabular-nums">
              {total.toLocaleString()}
            </p>
            <p className="mt-1 text-[11px] text-[var(--text-faint)]">
              {totalLabel ?? 'Total'}
            </p>
          </div>
        ) : null}
      </div>

      {children}

      {note ? <div className="mt-3 text-[11.5px] text-[var(--text-faint)]">{note}</div> : null}
    </section>
  );
}
