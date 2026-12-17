'use client';

import { DateRangeField, type DateRangeValue } from '@/components/ui/date-range-field';
import {
  PRESETS,
  localDay,
  rangeSummary,
  type LocalRange,
  type PresetDays,
} from '@/lib/analytics-range';

/**
 * Three presets, a range field for any other window, and the resolved window
 * in words.
 *
 * The summary is the point of the control, not an ornament beside it. A reader
 * who cannot see which days a number covers cannot check it — and the days are
 * genuinely not obvious, since "last 7 days" is resolved against their own
 * midnight rather than the server's.
 *
 * A `radiogroup` rather than buttons: these are one exclusive choice, and the
 * role is what makes arrow keys work and what a screen reader announces as
 * "1 of 3 selected". Buttons would announce three unrelated actions. With a
 * custom window on screen none of the three is checked — the group then says
 * "0 of 3 selected", which is the truth, and the field beside it says which
 * days are.
 *
 * The field always shows the window, preset or not: a preset fills it with the
 * days it resolved to, so the reader can nudge one end rather than start from
 * an empty pair. Editing the field is what clears the preset, through the page
 * — the picker holds no state of its own.
 */
export function RangePicker({
  days,
  range,
  onChange,
  onWindow,
}: {
  /** The active preset, or null when the window is a custom one. */
  days: PresetDays | null;
  range: LocalRange;
  onChange: (days: PresetDays) => void;
  /** Absent, the field is not offered and the control is the presets alone. */
  onWindow?: (next: DateRangeValue) => void;
}) {
  const window: DateRangeValue = { from: localDay(range.from), to: localDay(range.to) };

  return (
    <div className="flex flex-wrap items-center gap-3">
      <div
        role="radiogroup"
        aria-label="Date range"
        className="inline-flex rounded-[var(--radius)] border border-[var(--border-control)] p-0.5"
      >
        {PRESETS.map((preset) => {
          const active = preset === days;

          return (
            <button
              key={preset}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => onChange(preset)}
              className={`h-7 rounded-[5px] px-2.5 text-[12.5px] transition-colors ${
                active
                  ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                  : 'text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]'
              }`}
            >
              {preset} days
            </button>
          );
        })}
      </div>

      {onWindow ? (
        <DateRangeField id="analytics-window" label="Window" hideLabel value={window} onChange={onWindow} />
      ) : null}

      <p className="text-[12.5px] text-[var(--text-faint)]">
        {rangeSummary(range)}
      </p>
    </div>
  );
}
