'use client';

import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { SkyHero, type SkyPalette } from '@/components/ui/sky-hero';
import { AuthCard, Divider, GoogleButton } from '@/components/auth/auth-card';
import { Button, Input, Label } from '@/components/ui/primitives';

/**
 * Surface lab: sign-in / sign-up. "Current" is the AuthCard as it ships,
 * centred on --bg; "Proposed" is the split panel from /labs/sky#signin with
 * the same AuthCard, unchanged, on the right. Clerk's hooks need a live
 * ClerkProvider, so the interactive form is either mirrored statically
 * (Current) or stood in for by a labelled box (Proposed).
 */

// ---- shared lab chrome (also used by the onboarding and home surfaces) ------

export function LabFrame({
  label,
  children,
  className = '',
}: {
  label: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className="mb-8 w-full max-w-[1100px]" data-lab-frame={label}>
      <h2 className="mb-2 text-[12px] font-medium uppercase tracking-wide text-[var(--text-faint)]">
        {label}
      </h2>
      <div
        className={`overflow-hidden rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--bg)] ${className}`}
      >
        {children}
      </div>
    </section>
  );
}

export type Decision = { components: string; changes: string; stays: string };

export function LabDecisions({ components, changes, stays }: Decision) {
  return (
    <dl
      data-testid="lab-decisions"
      className="-mt-4 mb-10 grid w-full max-w-[1100px] grid-cols-[140px_1fr] gap-x-4 gap-y-1.5 text-[13px]"
    >
      <dt className="text-[var(--text-faint)]">Components used</dt>
      <dd className="m-0 text-[var(--text)]">{components}</dd>
      <dt className="text-[var(--text-faint)]">What changes</dt>
      <dd className="m-0 text-[var(--text)]">{changes}</dd>
      <dt className="text-[var(--text-faint)]">What stays</dt>
      <dd className="m-0 text-[var(--text)]">{stays}</dd>
    </dl>
  );
}

export function LabPage({
  title,
  note,
  children,
}: {
  title: string;
  note: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <main className="mx-auto max-w-[1180px] px-8 py-7">
      <h1 className="mb-1 text-[16px] font-semibold tracking-[-0.01em]">{title}</h1>
      <p className="mb-8 max-w-[80ch] text-[13px] text-[var(--text-muted)]">{note}</p>
      {children}
    </main>
  );
}

// ---- auth ----------------------------------------------------------------------

const PALETTES: SkyPalette[] = ['S1', 'S2', 'S3'];

function isPalette(v: string | null): v is SkyPalette {
  return v === 'S1' || v === 'S2' || v === 'S3';
}

/** The AuthCard's `main` is min-h-screen; inside a frame it fills the frame instead. */
const CARD_HOST = 'h-[600px] [&>main]:h-full [&>main]:min-h-0';

/** app/(auth)/sign-in/[[...sign-in]]/page.tsx, `step === 'email'`, without Clerk's hooks. */
function SignInEmailStep() {
  return (
    <>
      <GoogleButton onClick={() => {}} label="Continue with Google" />
      <Divider />
      <form onSubmit={(e) => e.preventDefault()} noValidate>
        <Label htmlFor="lab-signin-email">Email</Label>
        <Input
          id="lab-signin-email"
          type="email"
          autoComplete="email"
          defaultValue=""
          placeholder="you@company.com"
        />
        <Button type="submit" variant="primary" className="mt-3 w-full">
          Continue
        </Button>
      </form>
    </>
  );
}

/** Stand-in for Clerk's form: same height as the email step, labelled so nobody mistakes it. */
function ClerkPlaceholder({ label }: { label: string }) {
  return (
    <div className="flex h-[214px] items-center justify-center rounded-[var(--radius)] border border-dashed border-[var(--border-strong)] bg-[var(--surface)] text-[12.5px] text-[var(--text-faint)]">
      {label}
    </div>
  );
}

/** Wordmark + tagline over the sky, on an --bg/85 chip so it reads on any palette. */
function SkyBrand() {
  return (
    <div className="flex h-full items-center justify-center">
      <div className="rounded-[var(--radius-lg)] bg-[var(--bg)]/85 px-5 py-4 text-center backdrop-blur-[2px]">
        <div className="text-[19px] font-semibold tracking-[-0.02em] text-[var(--text)]">Pineyard</div>
        <p className="mt-1 text-[13px] text-[var(--text-muted)]">
          Voice agents that call, qualify and book — at scale.
        </p>
      </div>
    </div>
  );
}

const FOOTER_LINK = 'text-[var(--text)] underline underline-offset-2';

function SignInCard({ children }: { children: React.ReactNode }) {
  return (
    <AuthCard
      title="Sign in to Pineyard"
      subtitle="Manage your voice agents and workspaces."
      footer={
        <>
          New to Pineyard? <span className={FOOTER_LINK}>Create an account</span>
        </>
      }
    >
      {children}
    </AuthCard>
  );
}

/** app/(auth)/sign-up/[[...sign-up]]/page.tsx, `step === 'form'` copy. */
function SignUpCard({ children }: { children: React.ReactNode }) {
  return (
    <AuthCard
      title="Create your Pineyard account"
      subtitle="You can invite your team once you are in."
      footer={
        <>
          Already have an account? <span className={FOOTER_LINK}>Sign in</span>
        </>
      }
    >
      {children}
    </AuthCard>
  );
}

function SplitPanel({ palette, children }: { palette: SkyPalette; children: React.ReactNode }) {
  return (
    <div className="flex h-[600px]">
      <div className="h-full w-1/2">
        <SkyHero palette={palette}>
          <SkyBrand />
        </SkyHero>
      </div>
      <div className={`w-1/2 border-l border-[var(--border)] ${CARD_HOST}`}>{children}</div>
    </div>
  );
}

function AuthSurfaceInner() {
  const raw = useSearchParams().get('palette');
  const palette: SkyPalette = isPalette(raw) ? raw : 'S1';

  return (
    <LabPage
      title="Surface: auth"
      note={
        <>
          Sign-in and sign-up. Sky palette from{' '}
          <code className="font-mono">?palette=</code> (
          {PALETTES.map((p, i) => (
            <span key={p}>
              {i ? ' · ' : ''}
              <a
                href={`?palette=${p}`}
                className={p === palette ? 'font-semibold text-[var(--text)]' : 'underline underline-offset-2'}
              >
                {p}
              </a>
            </span>
          ))}
          ), currently <strong className="text-[var(--text)]">{palette}</strong>. Clerk&apos;s
          hooks are not mounted here: Current mirrors the email step statically, Proposed
          stands the form in with a labelled box.
        </>
      }
    >
      <LabFrame label="Current" className={CARD_HOST}>
        <SignInCard>
          <SignInEmailStep />
        </SignInCard>
      </LabFrame>

      <LabFrame label="Proposed · sign-in">
        <SplitPanel palette={palette}>
          <SignInCard>
            <ClerkPlaceholder label="Clerk sign-in form" />
          </SignInCard>
        </SplitPanel>
      </LabFrame>
      <LabDecisions
        components="SkyHero (Cloud Shader, lazy, palette from tokens) on the left half; the existing AuthCard, GoogleButton, Divider and primitives on the right."
        changes="The page becomes a two-column split: sky with the Pineyard wordmark and tagline on an --bg/85 chip at left, the card column at right behind a --border divider. Below the md breakpoint the sky collapses and the card is centred as today."
        stays="AuthCard proportions (max-w 360, mb-7 header, mt-6 footer), every line of copy, the Clerk sign-in flow and its three steps, the captcha slot, the redirect_url handling."
      />

      <LabFrame label="Proposed · sign-up">
        <SplitPanel palette={palette}>
          <SignUpCard>
            <ClerkPlaceholder label="Clerk sign-up form" />
          </SignUpCard>
        </SplitPanel>
      </LabFrame>
      <LabDecisions
        components="Same split as sign-in; the sign-up page's own AuthCard copy."
        changes="Nothing beyond the split. The sign-up card differs from sign-in only in copy: title “Create your Pineyard account”, subtitle “You can invite your team once you are in.”, “Sign up with Google”, an email + password form with “Create account”, and the footer “Already have an account? Sign in”. Its verify step keeps the title “Check your email” with no subtitle or footer."
        stays="The card, its copy, Clerk's sign-up and email verification, the captcha slot."
      />
    </LabPage>
  );
}

export function AuthSurface() {
  return (
    <Suspense fallback={null}>
      <AuthSurfaceInner />
    </Suspense>
  );
}
