import type { LucideIcon } from 'lucide-react';
import { DeltaPill, type Delta, type DeltaTone } from './delta-pill';

/**
 * One headline figure, in the heavier layout this page uses.
 *
 * A variant of `StatTile`, not a fork of it — but it does not wrap it,
 * because the two differ in the one thing a wrapper cannot change: where the
 * parts sit. Here the icon chip is a filled 40px square in the top-right and
 * the delta sits inline beside the numeral; there the chip is a 22px square
 * before the label. Everything that is a *rule* rather than a layout is the
 * same and is repeated below rather than inherited, with the same reasons:
 *
 * - **`null` renders an em dash, never `0`.** A tile is a large numeral a
 *   reader believes on sight, so "we measured zero" and "there was nothing
 *   to measure" must not look alike.
 * - **A tile with no value shows no delta**, whatever was passed. A change
 *   against a figure this page is not printing has nothing to check it.
 * - The numeral stays in ink. Colour lives in the chip, because a coloured
 *   number reads as a status and none of these are statuses.
 */
export function MetricTile({
  label,
  value,
  note,
  icon: Icon,
  accent,
  delta,
  deltaTone,
}: {
  label: string;
  /** Pass the formatted string, never a raw number. `null` is an em dash. */
  value: string | null;
  note?: string | null;
  icon?: LucideIcon;
  /** A chart slot, e.g. `var(--chart-2)`. The chip only; never the numeral. */
  accent?: string;
  delta?: Delta | null;
  deltaTone?: DeltaTone;
}) {
  return (
    /*
      A group, named by the metric. The parts only mean anything together:
      "12.3%" and "down 1.4%" read as two unrelated numbers when a screen
      reader meets them as loose text in a grid of eight.
    */
    <div
      role="group"
      aria-label={label}
      className="rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--bg)] px-4 py-3.5"
    >
      <div className="flex items-start justify-between gap-3">
        <span className="text-[12.5px] text-[var(--text-muted)]">{label}</span>
        {Icon ? (
          <span
            aria-hidden
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px]"
            style={{ background: accent ?? 'var(--chart-1)' }}
          >
            {/* The on-fill token, never a hardcoded white: every colour on
                this surface comes from globals.css. Each chart slot is dark
                enough to carry it. */}
            <Icon size={17} strokeWidth={2} style={{ color: 'var(--accent-fg)' }} />
          </span>
        ) : null}
      </div>

      <div className="mt-1 flex flex-wrap items-center gap-2">
        <span className="text-[26px] font-semibold leading-tight tabular-nums">
          {value ?? '—'}
        </span>
        {/* Suppressed with the value, not merely when the delta is absent. */}
        {value !== null && delta ? (
          <DeltaPill delta={delta} tone={deltaTone} label={label} />
        ) : null}
      </div>

      {note ? <p className="mt-1 text-[11.5px] text-[var(--text-faint)]">{note}</p> : null}
    </div>
  );
}
