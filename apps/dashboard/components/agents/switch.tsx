'use client';

import { Spinner } from '@/components/ui/primitives';

/**
 * On or off — as against the checkbox's "which of these".
 *
 * A real `<input type="checkbox" role="switch">` rather than a styled button,
 * so the keyboard and screen-reader behaviour a checkbox already has is not
 * reimplemented and then got subtly wrong.
 *
 * `pending` shows on the row that changed, never page-wide: several tools can
 * be toggled in a row, and a global spinner would make it impossible to tell
 * which one is still in flight. It is announced as well as drawn — the spinner
 * itself is decorative, so `aria-busy` is what carries it to a reader who
 * cannot see it spin.
 */
export function Switch({
  checked,
  onChange,
  disabled,
  pending,
  label,
  id,
  'aria-describedby': describedBy,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  pending?: boolean;
  label: string;
  /** When given, the caller has rendered a real `<label for>`, so the control
   *  must not also carry an `aria-label` competing to name it. */
  id?: string;
  'aria-describedby'?: string;
}) {
  return (
    <span className="inline-flex items-center gap-2">
      {pending ? <Spinner /> : null}
      <input
        id={id}
        type="checkbox"
        role="switch"
        aria-label={id ? undefined : label}
        aria-describedby={describedBy}
        aria-busy={pending || undefined}
        checked={checked}
        disabled={disabled || pending}
        onChange={(event) => onChange(event.target.checked)}
        className={`relative h-[21px] w-9 shrink-0 cursor-pointer appearance-none rounded-full outline-[var(--accent)] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-55
          ${checked ? 'bg-[var(--accent)]' : 'bg-[var(--border-control)]'}
          after:absolute after:top-[3px] after:left-[3px] after:h-[15px] after:w-[15px] after:rounded-full after:bg-white after:transition-transform
          ${checked ? 'after:translate-x-[15px]' : ''}`}
      />
    </span>
  );
}
