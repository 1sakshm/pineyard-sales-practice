import { CONSENT } from '@/lib/messages';

export { clerkMessage } from './clerk-errors';

export function AuthCard({
  title,
  subtitle,
  children,
  footer,
}: {
  title: string;
  subtitle?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
}) {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center px-4 py-12">
      <div className="w-full max-w-[360px]">
        <div className="mb-7 text-center">
          <div className="mb-5 text-[19px] font-semibold tracking-[-0.02em]">
            Pineyard <span className="font-normal text-[var(--text-muted)]">Sales Practice</span>
          </div>
          <h1 className="text-[16px] font-semibold tracking-[-0.01em]">{title}</h1>
          {subtitle ? <p className="mt-1 text-[13px] text-[var(--text-muted)]">{subtitle}</p> : null}
        </div>
        {children}
        {footer ? <p className="mt-6 text-center text-[13px] text-[var(--text-muted)]">{footer}</p> : null}
        {/* Said before anybody signs in, not only once they reach the call screen. */}
        <p className="mt-8 border-t border-[var(--border)] pt-4 text-center text-[12px] text-[var(--text-faint)]">
          {CONSENT}
        </p>
      </div>
    </main>
  );
}

export function GoogleButton({
  onClick,
  disabled,
  label,
}: {
  onClick: () => void;
  disabled?: boolean;
  label: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="inline-flex h-10 w-full items-center justify-center gap-2.5 rounded-[var(--radius)] border border-[var(--border-control)] bg-[var(--bg)] px-3 text-[13.5px] font-medium transition-colors hover:bg-[var(--surface-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-55"
    >
      <svg width="15" height="15" viewBox="0 0 18 18" aria-hidden>
        <path fill="#4285F4" d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92c1.7-1.57 2.68-3.88 2.68-6.62z"/>
        <path fill="#34A853" d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.8.54-1.84.86-3.04.86-2.34 0-4.32-1.58-5.03-3.7H.96v2.34A9 9 0 0 0 9 18z"/>
        <path fill="#FBBC05" d="M3.97 10.72a5.4 5.4 0 0 1 0-3.44V4.94H.96a9 9 0 0 0 0 8.12l3.01-2.34z"/>
        <path fill="#EA4335" d="M9 3.58c1.32 0 2.5.46 3.44 1.35l2.58-2.58C13.46.9 11.42 0 9 0A9 9 0 0 0 .96 4.94l3.01 2.34C4.68 5.16 6.66 3.58 9 3.58z"/>
      </svg>
      {label}
    </button>
  );
}

export function Divider() {
  return (
    <div className="my-4 flex items-center gap-3" aria-hidden>
      <span className="h-px flex-1 bg-[var(--border)]" />
      <span className="text-[11.5px] uppercase tracking-[0.08em] text-[var(--text-faint)]">or</span>
      <span className="h-px flex-1 bg-[var(--border)]" />
    </div>
  );
}

export function Label({ htmlFor, children }: { htmlFor: string; children: React.ReactNode }) {
  return (
    <label htmlFor={htmlFor} className="mb-1.5 block text-[13px] font-medium">
      {children}
    </label>
  );
}

/**
 * A text input with a visible keyboard focus ring. Pass `invalid` and
 * `errorId` so a screen reader hears the error with the field.
 */
export function Input({
  className = '',
  invalid,
  errorId,
  ...props
}: React.InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean; errorId?: string }) {
  const describedBy = [props['aria-describedby'], invalid && errorId ? errorId : null].filter(Boolean).join(' ') || undefined;
  return (
    <input
      {...props}
      aria-invalid={invalid ? true : undefined}
      aria-describedby={describedBy}
      className={`h-10 w-full rounded-[var(--radius)] border bg-[var(--bg)] px-3 text-[14px] outline-none transition-shadow focus:border-[var(--accent)] focus-visible:ring-2 focus-visible:ring-[var(--accent)]/30 disabled:opacity-60 ${
        invalid ? 'border-[var(--danger)]' : 'border-[var(--border-control)]'
      } ${className}`}
    />
  );
}

export function FieldError({ id, children }: { id?: string; children: React.ReactNode }) {
  if (!children) return null;
  return (
    <p id={id} role="alert" className="mt-2 text-[13px] text-[var(--danger)]">
      {children}
    </p>
  );
}

/** "We sent a code to x · change", above a code or password field. */
export function IdentityLine({ email, onChange, children }: { email: string; onChange?: () => void; children?: React.ReactNode }) {
  return (
    <p className="mb-4 text-[13px] text-[var(--text-muted)]">
      {children ?? <span className="font-medium text-[var(--text)]">{email}</span>}
      {onChange ? (
        <>
          {' '}
          <button
            type="button"
            onClick={onChange}
            className="ml-1 rounded-sm underline underline-offset-2 hover:text-[var(--text)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
          >
            Use a different email
          </button>
        </>
      ) : null}
    </p>
  );
}

/** The 6-digit code field shared by sign-in, sign-up and the second factor. */
export function CodeInput({
  id,
  value,
  onChange,
  invalid,
  errorId,
  disabled,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  invalid?: boolean;
  errorId?: string;
  disabled?: boolean;
}) {
  return (
    <Input
      id={id}
      inputMode="numeric"
      autoComplete="one-time-code"
      pattern="[0-9]*"
      maxLength={6}
      autoFocus
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 6))}
      className="tracking-[0.4em] tabular-nums"
      placeholder="000000"
      invalid={invalid}
      errorId={errorId}
    />
  );
}
