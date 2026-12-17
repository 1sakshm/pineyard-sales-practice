'use client';

import { Textarea } from '@/components/ui/primitives';

/**
 * One long field, filling its panel, with its count in the corner.
 *
 * The count sits at the bottom-right of the field rather than under a label,
 * because the question it answers — "how much room is left?" — is asked while
 * writing, not before.
 *
 * It turns danger-coloured **at** the limit, never approaching it. A field
 * that goes red at 80% trains the writer to ignore the colour, so by the time
 * it means something it no longer says anything.
 */
export function WritingField({
  id,
  value,
  onChange,
  limit,
  rows,
  placeholder,
  label,
}: {
  id: string;
  value: string;
  onChange: (next: string) => void;
  limit: number;
  rows: number;
  placeholder: string;
  label: string;
}) {
  const full = value.length >= limit;

  return (
    <div className="relative">
      <Textarea
        id={id}
        aria-label={label}
        rows={rows}
        maxLength={limit}
        value={value}
        placeholder={placeholder}
        spellCheck
        onChange={(event) => onChange(event.target.value)}
        className="resize-y pb-7 leading-[1.7]"
      />
      <span
        aria-live="polite"
        className={`pointer-events-none absolute right-3 bottom-2.5 text-[12px] tabular-nums ${
          full ? 'font-medium text-[var(--danger)]' : 'text-[var(--text-faint)]'
        }`}
      >
        {value.length.toLocaleString()} / {limit.toLocaleString()}
      </span>
    </div>
  );
}
