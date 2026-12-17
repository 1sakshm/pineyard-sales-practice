import type { ButtonHTMLAttributes, ReactNode, Ref } from 'react';
import { DIFFICULTY_LABEL } from '@/lib/format';
import type { Difficulty } from '@/lib/types';

type Variant = 'primary' | 'secondary' | 'danger' | 'ghost';

const VARIANTS: Record<Variant, string> = {
  primary:
    'bg-[var(--accent)] text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] border border-transparent',
  secondary:
    'bg-[var(--bg)] text-[var(--text)] border border-[var(--border-control)] hover:bg-[var(--surface-hover)]',
  danger: 'bg-[var(--danger)] text-[var(--accent-fg)] border border-transparent hover:opacity-90',
  ghost: 'bg-transparent text-[var(--text-muted)] border border-transparent hover:text-[var(--text)] hover:bg-[var(--surface-hover)]',
};

export function Button({
  variant = 'secondary',
  className = '',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; ref?: Ref<HTMLButtonElement> }) {
  return (
    <button
      type="button"
      {...props}
      // 44 px on touch-sized screens (a thumb), the dense 36 px from `sm` up.
      className={`inline-flex h-11 items-center justify-center gap-2 rounded-[var(--radius)] px-3.5 text-[13.5px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-55 sm:h-9 ${VARIANTS[variant]} ${className}`}
    />
  );
}

const DIFFICULTY_TONE: Record<Difficulty, string> = {
  EASY: 'border-[var(--success)] text-[var(--success)]',
  MEDIUM: 'border-[var(--warning)] text-[var(--warning)]',
  HARD: 'border-[var(--danger)] text-[var(--danger)]',
};

/** "Easy" / "Medium" / "Hard" — the word carries the meaning, the colour only helps. */
export function DifficultyBadge({ difficulty }: { difficulty: Difficulty }) {
  return (
    <span
      className={`inline-flex h-5 shrink-0 items-center rounded-full border px-2 text-[11.5px] font-medium ${DIFFICULTY_TONE[difficulty]}`}
    >
      {DIFFICULTY_LABEL[difficulty]}
    </span>
  );
}

export function Wordmark() {
  return (
    <span className="text-[17px] font-semibold tracking-[-0.02em]">
      Pineyard <span className="font-normal text-[var(--text-muted)]">Sales Practice</span>
    </span>
  );
}

/** A full-page message: no access, paused, failed to load. */
export function FullPageMessage({
  title,
  children,
  actions,
}: {
  title: string;
  children?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center px-4 py-12">
      <div className="w-full max-w-[400px] text-center">
        <div className="mb-6">
          <Wordmark />
        </div>
        <h1 className="text-[16px] font-semibold">{title}</h1>
        {children ? <div className="mt-2 text-[13.5px] text-[var(--text-muted)]">{children}</div> : null}
        {actions ? <div className="mt-6 flex justify-center gap-2">{actions}</div> : null}
      </div>
    </main>
  );
}
