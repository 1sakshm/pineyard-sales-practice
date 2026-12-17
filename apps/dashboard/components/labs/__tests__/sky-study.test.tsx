import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';

/**
 * The sky is decoration; what these tests guard is that it stays *only*
 * decoration: a reduced-motion visitor gets a gradient and never pays for
 * the WebGL chunk, and every colour on it is one the token block owns.
 */

const shader = vi.fn(() => <div data-testid="cloud-shader-mock" />);
vi.mock('@/components/ui/cloud-shader', () => ({ CloudShader: shader }));

// next/dynamic wraps the import in React.lazy + Suspense; in jsdom that
// resolves through the mocked module above, so the spy sees every render.
vi.mock('next/dynamic', async () => {
  const React = await import('react');
  return {
    default: (loader: () => Promise<React.ComponentType<Record<string, unknown>>>) => {
      const Lazy = React.lazy(() => loader().then((C) => ({ default: C })));
      return (props: Record<string, unknown>) => (
        <React.Suspense fallback={null}><Lazy {...props} /></React.Suspense>
      );
    },
  };
});

let search = '';
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(search),
}));

function setReducedMotion(matches: boolean) {
  globalThis.matchMedia = ((query: string) => ({
    matches, media: query, onchange: null,
    addEventListener: () => {}, removeEventListener: () => {},
    addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
  })) as unknown as typeof globalThis.matchMedia;
}

const TOKENS: Record<string, string> = {
  '--bg': '#ffffff', '--surface': '#f7f7f9', '--accent': '#4f46e5',
  '--chart-3': '#0d9488', '--chart-4': '#b45309',
};

beforeEach(() => {
  search = '';
  shader.mockClear();
  setReducedMotion(false);
  for (const [k, v] of Object.entries(TOKENS)) document.documentElement.style.setProperty(k, v);
});
afterEach(() => cleanup());

async function renderStudy() {
  const { SkyStudy } = await import('@/components/labs/sky-study');
  await act(async () => { render(<SkyStudy />); });
  await act(async () => { await Promise.resolve(); });
}

describe('sky study', () => {
  it('renders every section', async () => {
    await renderStudy();
    for (const id of ['palettes', 'signin', 'onboarding', 'reduced']) {
      expect(document.getElementById(id)).not.toBeNull();
    }
  });

  it('defaults the compositions to S1 and follows ?palette=', async () => {
    await renderStudy();
    const heroes = screen.getAllByTestId('sky-hero');
    // four swatches (A0, S1, S2, S3) + sign-in + onboarding + reduced, all S1
    expect(heroes.slice(4).every((h) => h.dataset.palette === 'S1')).toBe(true);
    cleanup();

    search = 'palette=S3';
    await renderStudy();
    expect(screen.getAllByTestId('sky-hero').slice(4).every((h) => h.dataset.palette === 'S3')).toBe(true);
  });

  it('prints hex values mixed from the tokens, never a foreign colour', async () => {
    await renderStudy();
    expect(screen.getByTestId('swatch-S1').textContent).toBe('top #ffffff  bottom #f7f7f9  cloud #eae9fc');
    expect(screen.getByTestId('swatch-S2').textContent).toBe('top #f7f7f9  bottom #cfeae7  cloud #ffffff');
    expect(screen.getByTestId('swatch-S3').textContent).toBe('top #ffffff  bottom #f4e5da  cloud #ffffff');
  });

  it('mounts the shader when motion is allowed', async () => {
    await renderStudy();
    expect(shader).toHaveBeenCalled();
    // #reduced is forced still even here: it shows the fallback, not a canvas
    const reduced = document.getElementById('reduced')!.querySelector('[data-testid="sky-hero"]')!;
    expect(reduced.getAttribute('data-still')).toBe('true');
    expect(reduced.querySelector('[data-testid="cloud-shader-mock"]')).toBeNull();
  });

  it('renders the gradient and never imports the shader under reduced motion', async () => {
    setReducedMotion(true);
    await renderStudy();
    const heroes = screen.getAllByTestId('sky-hero');
    expect(heroes.length).toBeGreaterThan(0);
    for (const h of heroes) {
      expect(h.getAttribute('data-still')).toBe('true');
      expect((h as HTMLElement).style.background).toContain('linear-gradient');
    }
    expect(screen.queryByTestId('cloud-shader-mock')).toBeNull();
    expect(shader).not.toHaveBeenCalled();
  });
});
