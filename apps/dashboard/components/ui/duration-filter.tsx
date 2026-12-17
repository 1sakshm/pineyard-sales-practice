'use client';

import { useEffect, useId, useRef, useState } from 'react';
import {
  ANY_DURATION,
  DURATION_PRESETS,
  describeRange,
  hasDuration,
  parseCustom,
  presetKeyOf,
  type DurationRange,
} from '@/lib/duration-filter';

/**
 * A call-duration filter: one closed `<select>` of presets, and "Custom…",
 * which opens a min and a max box in seconds beside it.
 *
 * The boxes commit on Enter or on leaving them, never per keystroke — each
 * commit is a navigation and a request, and "120" typed one digit at a time
 * would filter by 1, then 12, then 120. A pair the API would refuse is said
 * beside the boxes and not sent.
 */
export function DurationFilter({
  value,
  onChange,
  label,
  anyLabel = 'Any length',
  className,
}: {
  value: DurationRange;
  onChange: (next: DurationRange) => void;
  /** The accessible name; the select itself shows only the choice. */
  label: string;
  anyLabel?: string;
  className?: string;
}) {
  const id = useId();
  const key = presetKeyOf(value);
  // Custom is open while the URL holds a custom pair, or once chosen and not
  // yet filled in — a state the URL cannot express, so it is kept here.
  const [customOpen, setCustomOpen] = useState(key === 'custom');
  const [minText, setMinText] = useState(value.min);
  const [maxText, setMaxText] = useState(value.max);
  const [error, setError] = useState<string | null>(null);
  // Set by `commit` just before it hands a pair up, so the effect below can
  // tell the component's own move from one made outside it.
  const ownMove = useRef(false);

  // Back, a shared link or Clear moves the value under the boxes. Keyed on the
  // two strings, not the object, which a parent rebuilds every render — that
  // would wipe the boxes mid-typing.
  useEffect(() => {
    setMinText(value.min);
    setMaxText(value.max);
    setError(null);
    // Fires only when the value moved, so a Custom… just chosen and still
    // empty stays open; a value that moved to a preset or to nothing from
    // outside closes it. A move the boxes made themselves never closes them:
    // "60" typed into Min with Max still blank is the "1 min or more" preset,
    // and closing on it unmounts both boxes under the cursor on the way to Max.
    if (ownMove.current) {
      ownMove.current = false;
      return;
    }
    setCustomOpen(presetKeyOf({ min: value.min, max: value.max }) === 'custom');
  }, [value.min, value.max]);

  const selected = customOpen ? 'custom' : key;

  const choose = (next: string) => {
    setError(null);
    if (next === 'custom') {
      setCustomOpen(true);
      return;
    }
    setCustomOpen(false);
    onChange(next === 'any' ? ANY_DURATION : DURATION_PRESETS.find((p) => p.key === next)!.range);
  };

  const commit = () => {
    const parsed = parseCustom(minText, maxText);
    if ('error' in parsed) {
      setError(parsed.error);
      return;
    }
    setError(null);
    if (parsed.range.min === value.min && parsed.range.max === value.max) return;
    ownMove.current = true;
    onChange(parsed.range);
  };

  const boxClass =
    'h-8 w-[72px] rounded-[var(--radius)] border border-[var(--border-control)] bg-[var(--bg)] px-2 text-[12.5px] tabular-nums focus:border-[var(--accent)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--accent)]';

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <select aria-label={label} className={className} value={selected} onChange={(event) => choose(event.target.value)}>
        <option value="any">{anyLabel}</option>
        {DURATION_PRESETS.map((preset) => (
          <option key={preset.key} value={preset.key}>
            {preset.label}
          </option>
        ))}
        <option value="custom">
          {selected === 'custom' && hasDuration(value) ? `Custom: ${describeRange(value)}` : 'Custom…'}
        </option>
      </select>

      {customOpen ? (
        <>
          <input
            id={`${id}-min`}
            inputMode="numeric"
            aria-label={`${label}: at least (seconds)`}
            placeholder="Min s"
            value={minText}
            onChange={(event) => setMinText(event.target.value)}
            onBlur={commit}
            onKeyDown={(event) => event.key === 'Enter' && commit()}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${id}-error` : undefined}
            className={boxClass}
          />
          <span aria-hidden className="text-[12px] text-[var(--text-faint)]">
            to
          </span>
          <input
            id={`${id}-max`}
            inputMode="numeric"
            aria-label={`${label}: at most (seconds)`}
            placeholder="Max s"
            value={maxText}
            onChange={(event) => setMaxText(event.target.value)}
            onBlur={commit}
            onKeyDown={(event) => event.key === 'Enter' && commit()}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${id}-error` : undefined}
            className={boxClass}
          />
          {error ? (
            <span id={`${id}-error`} role="alert" className="text-[12px] text-[var(--danger)]">
              {error}
            </span>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
