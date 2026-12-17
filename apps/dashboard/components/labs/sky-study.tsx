'use client';

import { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import {
  SkyHero,
  resolveSkyPalette,
  type SkyColors,
  type SkyPalette,
} from '@/components/ui/sky-hero';
import { Button, Input, Label } from '@/components/ui/primitives';

const PALETTES: SkyPalette[] = ['A0', 'S1', 'S2', 'S3'];

const NAMES: Record<SkyPalette, string> = {
  A0: 'Aceternity defaults, blue sky',
  S1: 'Near-white, indigo-tinted clouds',
  S2: 'Teal horizon, white clouds',
  S3: 'Warm horizon, white clouds',
};

function isPalette(v: string | null): v is SkyPalette {
  return v === 'S1' || v === 'S2' || v === 'S3' || v === 'A0';
}

function Section({
  id, title, note, children,
}: { id: string; title: string; note: string; children: React.ReactNode }) {
  return (
    <section id={id} className="mb-10">
      <h2 className="text-[13.5px] font-semibold">{title}</h2>
      <p className="mb-4 mt-1 text-[13px] text-[var(--text-muted)]">{note}</p>
      {children}
    </section>
  );
}

/** One palette tile with its resolved hex values printed under it. */
function Swatch({ palette }: { palette: SkyPalette }) {
  const [c, setC] = useState<SkyColors | null>(null);
  useEffect(() => setC(resolveSkyPalette(palette)), [palette]);
  return (
    <figure className="m-0">
      <div className="h-[200px] w-[320px] overflow-hidden rounded-[var(--radius-lg)] border border-[var(--border)]">
        <SkyHero palette={palette} />
      </div>
      <figcaption className="mt-2">
        <div className="text-[13px] font-medium">{palette} · {NAMES[palette]}</div>
        <div className="mt-0.5 font-mono text-[11.5px] text-[var(--text-muted)]" data-testid={`swatch-${palette}`}>
          {c ? `top ${c.skyTop}  bottom ${c.skyBottom}  cloud ${c.cloud}` : '…'}
        </div>
        <div className="mt-0.5 text-[11.5px] text-[var(--text-faint)]">{c?.formula}</div>
      </figcaption>
    </figure>
  );
}

/** The sign-in card's chrome, minus Clerk: same widths, same copy, same order. */
function SignInPanel() {
  return (
    <div className="flex h-full items-center justify-center bg-[var(--bg)] px-5 py-12">
      <div className="w-full max-w-[360px]">
        <div className="mb-7 text-center">
          <h1 className="text-[16px] font-semibold tracking-[-0.01em]">Sign in to Pineyard</h1>
          <p className="mt-1 text-[13px] text-[var(--text-muted)]">
            Manage your voice agents and workspaces.
          </p>
        </div>
        <div className="flex h-[214px] items-center justify-center rounded-[var(--radius)] border border-dashed border-[var(--border-strong)] bg-[var(--surface)] text-[12.5px] text-[var(--text-faint)]">
          Clerk sign-in form
        </div>
        <p className="mt-6 text-center text-[13px] text-[var(--text-muted)]">
          New to Pineyard?{' '}
          <span className="text-[var(--text)] underline underline-offset-2">Create an account</span>
        </p>
      </div>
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

/** app/onboarding/page.tsx, first-run branch (no invites), card untouched. */
function OnboardingCard() {
  return (
    <div className="w-full max-w-[420px]">
      <div className="mb-7 text-center">
        <div className="mb-5 text-[19px] font-semibold tracking-[-0.02em]">Pineyard</div>
        <h1 className="text-[16px] font-semibold tracking-[-0.01em]">Create your workspace</h1>
        <p className="mt-1 text-[13px] text-[var(--text-muted)]">
          A workspace holds your agents, campaigns and call history.
        </p>
      </div>
      <form
        onSubmit={(e) => e.preventDefault()}
        className="rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] p-4"
      >
        <Label htmlFor="lab-workspace-name">Workspace name</Label>
        <Input id="lab-workspace-name" defaultValue="" maxLength={64} placeholder="Acme Support" />
        <p className="mt-1.5 text-[12.5px] text-[var(--text-faint)]">
          URL: pineyard.app/<span className="text-[var(--text-muted)]">workspace</span>
        </p>
        <Button type="submit" variant="primary" className="mt-3 w-full">
          Create workspace
        </Button>
      </form>
    </div>
  );
}

function SkyStudyInner() {
  const raw = useSearchParams().get('palette');
  const palette: SkyPalette = isPalette(raw) ? raw : 'S1';

  return (
    <main className="mx-auto max-w-[1040px] px-8 py-7">
      <h1 className="mb-1 text-[16px] font-semibold tracking-[-0.01em]">Sky study</h1>
      <p className="mb-8 text-[13px] text-[var(--text-muted)]">
        Cloud shader retinted from the token block. Compositions use{' '}
        <code className="font-mono">?palette=</code> (
        {PALETTES.map((p, i) => (
          <span key={p}>
            {i ? ' · ' : ''}
            <a href={`?palette=${p}`} className={p === palette ? 'font-semibold text-[var(--text)]' : 'underline underline-offset-2'}>
              {p}
            </a>
          </span>
        ))}
        ), currently <strong className="text-[var(--text)]">{palette}</strong>.
      </p>

      <Section
        id="palettes"
        title="Palettes"
        note="Every value is resolved from globals.css at runtime; tints mix a token toward white by the stated amount. Sun glow mixes toward the cloud colour (upstream used a hardcoded cream)."
      >
        <div className="flex flex-wrap gap-6">
          {PALETTES.map((p) => <Swatch key={p} palette={p} />)}
        </div>
      </Section>

      <Section
        id="signin"
        title="Sign-in split"
        note="Left: SkyHero with wordmark and tagline on an --bg/85 chip. Right: the real AuthCard column (max-w 360, mb-7 header, mt-6 footer) with Clerk's form as a placeholder box."
      >
        <div className="flex h-[560px] w-[960px] overflow-hidden rounded-[var(--radius-lg)] border border-[var(--border)]">
          <div className="h-full w-1/2"><SkyHero palette={palette}><SkyBrand /></SkyHero></div>
          <div className="h-full w-1/2 border-l border-[var(--border)]"><SignInPanel /></div>
        </div>
      </Section>

      <Section
        id="fullbleed"
        title="Sign-in, full-bleed"
        note="The treatment a cinematic cloud hero uses: the sky is the whole page, a scrim fades it into --bg toward the bottom, the wordmark and headline sit directly on the sky, and the card floats over it as a frosted --bg/80 panel with backdrop blur. Light palette kept; nothing goes dark."
      >
        <div className="relative h-[560px] w-[960px] overflow-hidden rounded-[var(--radius-lg)] border border-[var(--border)]">
          <SkyHero palette={palette} count={5} speed={0.7}>
            {/* Scrim: the sky dissolves into the page colour at the bottom third. */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0"
              style={{ background: 'linear-gradient(to bottom, transparent 35%, var(--bg) 92%)' }}
            />
            <div className="relative flex h-full flex-col items-center justify-center px-5 py-10">
              <div className="mb-6 text-center">
                <div className="text-[19px] font-semibold tracking-[-0.02em] text-[var(--text)]">Pineyard</div>
                <h1 className="mt-3 text-[26px] font-semibold tracking-[-0.02em] text-[var(--text)]">Sign in to Pineyard</h1>
                <p className="mt-1 text-[13.5px] text-[var(--text-muted)]">Manage your voice agents and workspaces.</p>
              </div>
              <div className="w-full max-w-[380px] rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--bg)]/80 p-6 shadow-[var(--shadow-menu)] backdrop-blur-[10px]">
                <div className="flex h-[214px] items-center justify-center rounded-[var(--radius)] border border-dashed border-[var(--border-strong)] bg-[var(--surface)]/70 text-[12.5px] text-[var(--text-faint)]">
                  Clerk sign-in form
                </div>
                <p className="mt-5 text-center text-[13px] text-[var(--text-muted)]">
                  New to Pineyard?{' '}
                  <span className="text-[var(--text)] underline underline-offset-2">Create an account</span>
                </p>
              </div>
            </div>
          </SkyHero>
        </div>
      </Section>

      <Section
        id="onboarding"
        title="Onboarding backdrop"
        note="app/onboarding/page.tsx, first-run branch. The card is unchanged; the sky replaces the flat --bg behind it."
      >
        <div className="h-[560px] w-[960px] overflow-hidden rounded-[var(--radius-lg)] border border-[var(--border)]">
          <SkyHero palette={palette} count={4} speed={0.8}>
            <div className="flex h-full flex-col items-center justify-center px-5 py-12">
              <OnboardingCard />
            </div>
          </SkyHero>
        </div>
      </Section>

      <Section
        id="reduced"
        title="Reduced motion"
        note="What a prefers-reduced-motion visitor (or a browser without WebGL) sees: the top→bottom gradient of the same palette, and the shader chunk is never requested."
      >
        <div className="h-[200px] w-[320px] overflow-hidden rounded-[var(--radius-lg)] border border-[var(--border)]">
          <SkyHero palette={palette} forceReducedMotion><SkyBrand /></SkyHero>
        </div>
      </Section>
    </main>
  );
}

export function SkyStudy() {
  return (
    <Suspense fallback={null}>
      <SkyStudyInner />
    </Suspense>
  );
}
