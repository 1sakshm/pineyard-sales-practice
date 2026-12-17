'use client';

import {
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
  forwardRef,
} from 'react';

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  loading?: boolean;
};

// A bordered button's fill barely separates from the white canvas, so the
// border is what makes it a control — it uses the 3:1 token. `ghost` is a
// text button and relies on text contrast instead.
const VARIANTS: Record<string, string> = {
  primary:
    'bg-[var(--accent)] text-[var(--accent-fg)] border-[var(--accent)] hover:bg-[var(--accent-hover)]',
  secondary:
    'bg-[var(--surface)] text-[var(--text)] border-[var(--border-control)] hover:bg-[var(--surface-hover)]',
  ghost: 'bg-transparent text-[var(--text-muted)] border-transparent hover:text-[var(--text)] hover:bg-[var(--surface-hover)]',
  danger:
    'bg-transparent text-[var(--danger)] border-[var(--border-control)] hover:border-[var(--danger)] hover:bg-[var(--surface-hover)]',
};

/**
 * The shape every control shares, extracted so a link that acts as a button
 * can look like one without a second copy of the class list drifting from
 * this one.
 */
const BUTTON_SHAPE =
  'inline-flex h-9 items-center justify-center gap-2 rounded-[var(--radius)] border px-3 text-[13.5px] font-medium transition-colors';

export function buttonClass(variant: keyof typeof VARIANTS = 'secondary'): string {
  return `${BUTTON_SHAPE} ${VARIANTS[variant]}`;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', loading, className = '', children, disabled, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      disabled={disabled || loading}
      // Said as well as drawn: the spinner is decorative, so without this a
      // screen reader hears a button go dead with no reason given.
      aria-busy={loading || undefined}
      className={`${BUTTON_SHAPE} disabled:cursor-not-allowed disabled:opacity-55 ${VARIANTS[variant]} ${className}`}
      {...rest}
    >
      {/* The spinner joins the label rather than replacing it — a button that
          loses its text mid-action leaves sighted users guessing what it was. */}
      {loading ? <Spinner /> : null}
      {children}
    </button>
  );
});

export function Spinner() {
  return (
    <span
      aria-hidden
      className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent opacity-70"
    />
  );
}

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(
  function Input({ className = '', ...rest }, ref) {
    return (
      <input
        ref={ref}
        className={`h-9 w-full rounded-[var(--radius)] border border-[var(--border-control)] bg-[var(--bg)] px-3 text-[13.5px] placeholder:text-[var(--text-faint)] focus:border-[var(--accent)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--accent)] ${className}`}
        {...rest}
      />
    );
  },
);

export function FieldError({ id, children }: { id?: string; children?: string | null }) {
  if (!children) return null;
  return (
    <p id={id} role="alert" className="mt-1.5 text-[12.5px] text-[var(--danger)]">
      {children}
    </p>
  );
}

export function Label({ htmlFor, children }: { htmlFor: string; children: React.ReactNode }) {
  return (
    <label
      htmlFor={htmlFor}
      className="mb-1.5 block text-[12px] font-medium text-[var(--text-muted)]"
    >
      {children}
    </label>
  );
}

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(
  function Textarea({ className = '', ...rest }, ref) {
    return (
      <textarea
        ref={ref}
        className={`w-full rounded-[var(--radius)] border border-[var(--border-control)] bg-[var(--bg)] px-3 py-2 text-[13.5px] leading-[1.6] placeholder:text-[var(--text-faint)] focus:border-[var(--accent)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--accent)] ${className}`}
        {...rest}
      />
    );
  },
);

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(
  function Select({ className = '', children, ...rest }, ref) {
    return (
      <select
        ref={ref}
        className={`h-9 w-full rounded-[var(--radius)] border border-[var(--border-control)] bg-[var(--bg)] px-2.5 text-[13.5px] focus:border-[var(--accent)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--accent)] ${className}`}
        {...rest}
      >
        {children}
      </select>
    );
  },
);

/**
 * A selection from a set — "which of these", as against the switch's "on or
 * off". Same input element underneath, different question asked, and the two
 * are kept visually distinct so a row never has to be read twice.
 */
export const Checkbox = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(
  function Checkbox({ className = '', ...rest }, ref) {
    return (
      <input
        ref={ref}
        type="checkbox"
        className={`h-4 w-4 shrink-0 cursor-pointer rounded-[3px] border-[var(--border-control)] accent-[var(--accent)] ${className}`}
        {...rest}
      />
    );
  },
);
