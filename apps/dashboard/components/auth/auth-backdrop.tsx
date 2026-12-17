'use client';

import { SkyHero } from '@/components/ui/sky-hero';

/**
 * The full-bleed auth page: the A0 sky (the library's own colours) is the whole page, a scrim dissolves
 * it into --bg toward the bottom, the wordmark, heading and subtitle sit
 * directly on the sky, and the form floats over it in a frosted --bg/80
 * panel. Composition and spacing follow /labs/sky#fullbleed; the decision
 * (palette A0 after S2, full-bleed over split) is recorded in
 * docs/plans/2026-09-02-dashboard-component-wave-design.md, row 3.
 *
 * The sky is lazy and degrades to a static gradient under reduced motion or
 * without WebGL (see SkyHero), so this shell never blocks the sign-in flow.
 * Light only: every colour is a token, nothing goes dark.
 */
export function AuthBackdrop({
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
    <SkyHero palette="A0" count={5} speed={0.7} className="min-h-screen">
      {/* Scrim: the sky dissolves into the page colour at the bottom third. */}
      <div
        aria-hidden="true"
        data-testid="auth-scrim"
        className="pointer-events-none absolute inset-0"
        style={{ background: 'linear-gradient(to bottom, transparent 35%, var(--bg) 92%)' }}
      />
      <main className="relative flex min-h-screen flex-col items-center justify-center px-5 py-10">
        <div className="mb-6 text-center">
          <div className="text-[19px] font-semibold tracking-[-0.02em] text-[var(--text)]">Pineyard</div>
          <h1 className="mt-3 text-[22px] font-semibold tracking-[-0.02em] text-[var(--text)] md:text-[26px]">
            {title}
          </h1>
          {subtitle ? (
            <p className="mt-1 text-[13.5px] text-[var(--text-muted)]">{subtitle}</p>
          ) : null}
        </div>
        <div
          data-testid="auth-panel"
          className="w-full max-w-[380px] rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--bg)]/80 p-6 shadow-[var(--shadow-menu)] backdrop-blur-[10px]"
        >
          {children}
          {footer ? (
            <p className="mt-5 text-center text-[13px] text-[var(--text-muted)]">{footer}</p>
          ) : null}
        </div>
      </main>
    </SkyHero>
  );
}
