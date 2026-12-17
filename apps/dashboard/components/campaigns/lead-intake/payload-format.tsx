'use client';

export type PayloadFormat = 'standard' | 'custom';

const OPTIONS: { value: PayloadFormat; label: string }[] = [
  { value: 'standard', label: 'Standard' },
  { value: 'custom', label: 'Custom' },
];

/**
 * Standard or Custom — the one exclusive choice of how a payload is read.
 *
 * A `radiogroup`, like the analytics range presets: the role is what a screen
 * reader announces as "1 of 2 selected", where two buttons would announce two
 * unrelated actions. Holds no state; the section decides what a change means,
 * because leaving a saved mapping is a write and choosing Custom is not.
 */
export function PayloadFormatToggle({
  value,
  disabled,
  onChange,
}: {
  value: PayloadFormat;
  disabled: boolean;
  onChange: (next: PayloadFormat) => void;
}) {
  return (
    <div
      role="radiogroup"
      aria-label="Payload format"
      className="inline-flex rounded-[var(--radius)] border border-[var(--border-control)] p-0.5"
    >
      {OPTIONS.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={active}
            disabled={disabled}
            onClick={() => {
              if (!active) onChange(option.value);
            }}
            className={`h-7 rounded-[5px] px-2.5 text-[12.5px] transition-colors disabled:cursor-not-allowed disabled:opacity-55 ${
              active
                ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                : 'text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]'
            }`}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
