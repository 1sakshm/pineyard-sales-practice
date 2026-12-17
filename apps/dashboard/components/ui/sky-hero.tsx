'use client';

import dynamic from 'next/dynamic';
import { useEffect, useState } from 'react';
import { cn } from '@/lib/utils';

/**
 * A cloud field tinted from Pineyard's tokens, for the sign-in and onboarding
 * backdrops. The shader itself (raw WebGL, ~12 KB) is loaded lazily and only
 * when motion is allowed, so a route that never shows a sky never ships it,
 * and a reduced-motion visitor gets a static gradient without the module
 * ever being requested.
 */

export type SkyPalette = 'S1' | 'S2' | 'S3' | 'A0';

export type SkyColors = {
  skyTop: string;
  skyBottom: string;
  cloud: string;
  /** Which tokens, mixed how — printed by the lab so a screenshot is self-describing. */
  formula: string;
};

function token(name: string): string {
  if (typeof document === 'undefined') return '';
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

/** Mix a hex token toward white; `toWhite` 0 = the token, 1 = pure white. */
export function tint(hex: string, toWhite: number): string {
  const n = Number.parseInt(hex.replace('#', ''), 16);
  if (hex.length !== 7 || Number.isNaN(n)) return hex;
  const mix = (c: number) => Math.round(c + (255 - c) * toWhite);
  const r = mix((n >> 16) & 255), g = mix((n >> 8) & 255), b = mix(n & 255);
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, '0')}`;
}

/** Resolve a palette from the live token block. Never hardcodes a hex. */
export function resolveSkyPalette(palette: SkyPalette): SkyColors {
  const bg = token('--bg'), surface = token('--surface');
  switch (palette) {
    case 'A0':
      // The library's own defaults, untouched: a blue sky with cream clouds.
      // The one palette that is not derived from the token block; the user
      // asked to see the shader exactly as Aceternity ships it.
      return {
        skyTop: '#3876ba', skyBottom: '#8cbfe8', cloud: '#fbf8f2',
        formula: 'Aceternity defaults: #3876ba → #8cbfe8; cloud #fbf8f2',
      };
    case 'S2':
      return {
        skyTop: surface, skyBottom: tint(token('--chart-3'), 0.8), cloud: bg,
        formula: 'sky --surface → tint(--chart-3, 80% white); cloud --bg',
      };
    case 'S3':
      return {
        skyTop: bg, skyBottom: tint(token('--chart-4'), 0.85), cloud: bg,
        formula: 'sky --bg → tint(--chart-4, 85% white); cloud --bg',
      };
    default:
      return {
        skyTop: bg, skyBottom: surface, cloud: tint(token('--accent'), 0.88),
        formula: 'sky --bg → --surface; cloud tint(--accent, 88% white) = accent 12% into white',
      };
  }
}

// The gradient lives on the wrapper, so the loading stand-in only needs to
// hold the space: whatever is under the canvas is already the right sky.
const CloudShader = dynamic(
  () => import('@/components/ui/cloud-shader').then((m) => m.CloudShader),
  { ssr: false, loading: () => <div aria-hidden className="absolute inset-0" /> },
);

export type SkyHeroProps = {
  palette?: SkyPalette;
  className?: string;
  children?: React.ReactNode;
  speed?: number;
  count?: number;
  /** LAB ONLY: show the reduced-motion fallback regardless of the OS setting. */
  forceReducedMotion?: boolean;
};

export function SkyHero({
  palette = 'S1',
  className,
  children,
  speed = 1,
  count = 6,
  forceReducedMotion = false,
}: SkyHeroProps) {
  const [colors, setColors] = useState<SkyColors | null>(null);
  // null = not yet known (server / first paint): draw the gradient only, so
  // the shader chunk is never requested before the preference is read.
  const [reduced, setReduced] = useState<boolean | null>(null);

  useEffect(() => setColors(resolveSkyPalette(palette)), [palette]);
  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const apply = () => setReduced(mq?.matches ?? false);
    apply();
    mq?.addEventListener?.('change', apply);
    return () => mq?.removeEventListener?.('change', apply);
  }, []);

  const still = forceReducedMotion || reduced !== false;
  const gradient = colors
    ? `linear-gradient(to bottom, ${colors.skyTop}, ${colors.skyBottom})`
    : 'var(--surface)';

  return (
    <div
      data-testid="sky-hero"
      data-palette={palette}
      data-still={still ? 'true' : undefined}
      className={cn('relative h-full w-full overflow-hidden', className)}
      style={{ background: gradient }}
    >
      {!still && colors ? (
        <CloudShader
          className="absolute inset-0 h-full min-h-0 w-full"
          speed={speed}
          count={count}
          cloudColor={colors.cloud}
          skyTopColor={colors.skyTop}
          skyBottomColor={colors.skyBottom}
        />
      ) : null}
      {children ? <div className="relative z-10 h-full w-full">{children}</div> : null}
    </div>
  );
}
