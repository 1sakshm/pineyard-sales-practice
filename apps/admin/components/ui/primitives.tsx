'use client';

import {
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
  forwardRef,
} from 'react';

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'danger-solid';
  /** `sm` is for controls that live inside a table row, where a 36px control
   *  sets the row height and halves how many rows fit on a screen. */
  size?: 'md' | 'sm';
  loading?: boolean;
};

// A bordered button's fill barely separates from the white canvas, so the
// border is what makes it a control — it uses the 3:1 token. `ghost` is a
// text button and relies on text contrast instead.
//
// `danger` is the outlined form, for a destructive control sitting in a page
// among others. `danger-solid` is filled, and belongs only in a confirm dialog:
// a filled red button on a listing is a dare, while in a dialog the reader has
// already been told what it does and is choosing.
const VARIANTS: Record<string, string> = {
  primary:
    'bg-[var(--accent)] text-[var(--accent-fg)] border-[var(--accent)] hover:bg-[var(--accent-hover)]',
  secondary:
    'bg-[var(--surface)] text-[var(--text)] border-[var(--border-control)] hover:bg-[var(--surface-hover)]',
  ghost: 'bg-transparent text-[var(--text-muted)] border-transparent hover:text-[var(--text)] hover:bg-[var(--surface-hover)]',
  danger:
    'bg-transparent text-[var(--danger)] border-[var(--border-control)] hover:border-[var(--danger)] hover:bg-[var(--surface-hover)]',
  'danger-solid':
    'bg-[var(--danger)] text-white border-[var(--danger)] hover:brightness-110',
};

const SIZES = {
  md: 'h-9 px-3 text-[13.5px] rounded-[var(--radius)]',
  sm: 'h-[30px] px-2.5 text-[13px] rounded-[var(--radius-sm)]',
} as const;

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', size = 'md', loading, className = '', children, disabled, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      disabled={disabled || loading}
      className={`inline-flex items-center justify-center gap-2 border font-medium whitespace-nowrap transition-colors duration-[var(--dur-fast)] ease-[var(--ease)] disabled:cursor-not-allowed disabled:opacity-55 ${SIZES[size]} ${VARIANTS[variant]} ${className}`}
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
        className={`h-9 w-full rounded-[var(--radius)] border border-[var(--border-control)] bg-[var(--bg)] px-3 text-[13.5px] transition-colors duration-[var(--dur-fast)] ease-[var(--ease)] placeholder:text-[var(--text-faint)] focus:border-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-55 ${className}`}
        {...rest}
      />
    );
  },
);

export function FieldError({ children }: { children?: string | null }) {
  if (!children) return null;
  return (
    <p role="alert" className="mt-1.5 text-[12.5px] text-[var(--danger)]">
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

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(
  function Select({ className = '', children, ...rest }, ref) {
    return (
      <select
        ref={ref}
        className={`h-9 w-full rounded-[var(--radius)] border border-[var(--border-control)] bg-[var(--bg)] px-2.5 text-[13.5px] transition-colors duration-[var(--dur-fast)] ease-[var(--ease)] focus:border-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-55 ${className}`}
        {...rest}
      >
        {children}
      </select>
    );
  },
);

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(
  function Textarea({ className = '', ...rest }, ref) {
    return (
      <textarea
        ref={ref}
        className={`w-full rounded-[var(--radius)] border border-[var(--border-control)] bg-[var(--bg)] px-3 py-2 text-[13.5px] transition-colors duration-[var(--dur-fast)] ease-[var(--ease)] placeholder:text-[var(--text-faint)] focus:border-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-55 ${className}`}
        {...rest}
      />
    );
  },
);

/**
 * A value that may be absent.
 *
 * Absent values are shown, never hidden: a field that disappears when it is
 * unset makes "nobody set this" indistinguishable from "this does not exist",
 * and on an operations console that difference is usually the thing being
 * looked for.
 */
export function Value({ children }: { children: React.ReactNode }) {
  const empty =
    children === null || children === undefined || children === '' || children === false;

  if (empty) return <span className="text-[var(--text-faint)]">Not set</span>;

  return <>{children}</>;
}
