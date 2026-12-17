import type { LucideIcon } from 'lucide-react';
import { DeltaPill, type Delta, type DeltaTone } from './delta-pill';

/**
 * One figure, with room for the things that make it readable.
 *
 * The component still exists for its `null` branch. A tile is a large numeral a
 * reader believes on sight, so the difference between "we measured zero" and
 * "there is nothing to measure" has to survive into the markup — a `0` rendered
 * where a null belongs is a measurement of something nobody measured.
 *
 * Three things were added around that rule, none of which may weaken it:
 *
 * - an **icon chip** in one of the chart slots. It carries the metric's
 *   identity so the numeral does not have to; the numeral stays in ink,
 *   because a coloured number reads as a status and these are not statuses.
 * - a **delta pill**, which renders only when a previous period genuinely
 *   exists. See `DeltaPill` for the three ways it declines.
 * - `note`, unchanged: the fraction behind a rate, the reason a value is
 *   absent, the qualifier on a number that is not what it looks like. Not a
 *   caption and not optional decoration.
 *
 * A tile with no value shows no delta either, whatever was passed. A change
 * against a figure this page is not printing is a claim with nothing to check
 * it against.
 */
export function StatTile({
  label,
  value,
  note,
  icon: Icon,
  accent,
  delta,
  deltaTone,
}: {
  label: string;
  /** `null` renders an em dash. Pass the formatted string, never a raw number. */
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
      A group, named by the metric. The tile's four parts — label, figure,
      delta, note — only mean anything together: "42%" and "up 12%" read as two
      unrelated numbers when a screen reader meets them as loose text in a grid
      of twenty. The group is what makes the note a qualifier ON this figure
      rather than a stray sentence after it.
    */
    <div role="group" aria-label={label} className="bg-[var(--bg)] px-4 py-3.5">
      <div className="flex items-center gap-2">
        {Icon ? (
          <span
            aria-hidden
            className="inline-flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-[6px]"
            style={{
              // A tint of the slot, not the slot itself: a saturated 22px block
              // beside 12px type is louder than anything on the tile deserves.
              // `color-mix` keeps it one value rather than sixteen more tokens.
              background: accent
                ? `color-mix(in srgb, ${accent} 13%, transparent)`
                : 'var(--surface-hover)',
              color: accent ?? 'var(--text-muted)',
            }}
          >
            <Icon size={13} strokeWidth={2.25} />
          </span>
        ) : null}
        <p className="text-[12px] text-[var(--text-muted)]">{label}</p>
      </div>

      <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <p className="text-[24px] font-semibold leading-[1.1] tabular-nums tracking-[-0.02em]">
          {value ?? '—'}
        </p>
        {/* No value, no delta. A change against a figure the tile is not
            printing has nothing on screen to check it against. */}
        {value === null ? null : <DeltaPill delta={delta ?? null} tone={deltaTone} label={label} />}
      </div>

      {note ? <p className="mt-0.5 text-[12px] text-[var(--text-faint)]">{note}</p> : null}
    </div>
  );
}
