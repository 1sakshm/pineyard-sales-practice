export function AuthCard({
  title,
  subtitle,
  children,
  footer,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
}) {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center px-5 py-12">
      <div className="w-full max-w-[360px]">
        <div className="mb-7 text-center">
          <div className="mb-5 text-[19px] font-semibold tracking-[-0.02em]">Pineyard</div>
          <h1 className="text-[16px] font-semibold tracking-[-0.01em]">{title}</h1>
          {subtitle ? (
            <p className="mt-1 text-[13px] text-[var(--text-muted)]">{subtitle}</p>
          ) : null}
        </div>
        {children}
        {footer ? (
          <p className="mt-6 text-center text-[13px] text-[var(--text-muted)]">{footer}</p>
        ) : null}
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
      className="inline-flex h-9 w-full items-center justify-center gap-2.5 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3 text-[13.5px] font-medium transition-colors hover:bg-[var(--surface-hover)] hover:border-[var(--border-strong)] disabled:opacity-55"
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
    <div className="my-4 flex items-center gap-3">
      <span className="h-px flex-1 bg-[var(--border)]" />
      <span className="text-[11.5px] uppercase tracking-[0.08em] text-[var(--text-faint)]">or</span>
      <span className="h-px flex-1 bg-[var(--border)]" />
    </div>
  );
}

/** Clerk returns an array of errors; surface the first message plainly. */
export function clerkMessage(err: unknown, fallback = 'Something went wrong. Try again.'): string {
  const errors = (err as { errors?: { longMessage?: string; message?: string }[] })?.errors;
  return errors?.[0]?.longMessage ?? errors?.[0]?.message ?? fallback;
}
