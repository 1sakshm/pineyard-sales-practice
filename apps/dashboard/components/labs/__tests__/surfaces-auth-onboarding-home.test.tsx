import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, within } from '@testing-library/react';

/**
 * The surface labs are design canvases: what these tests guard is that each
 * page shows both a Current and a Proposed frame with a decision list under
 * every Proposed, that the sky appears only where it was decided (auth and
 * onboarding, never home), and that nothing reaches the backend — the
 * workspace provider is mocked and the pages never call it.
 */

const shader = vi.fn(() => <div data-testid="cloud-shader-mock" />);
vi.mock('@/components/ui/cloud-shader', () => ({ CloudShader: shader }));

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
const notFound = vi.fn();
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(search),
  usePathname: () => '/labs/surfaces',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  notFound: () => notFound(),
}));

const useWorkspace = vi.fn(() => {
  throw new Error('a surface lab must not read the workspace provider');
});
vi.mock('@/components/workspace-provider', () => ({
  useWorkspace: () => useWorkspace(),
  WorkspaceProvider: ({ children }: { children: React.ReactNode }) => children,
}));

const fetchSpy = vi.fn();

beforeEach(() => {
  search = '';
  shader.mockClear();
  notFound.mockClear();
  useWorkspace.mockClear();
  fetchSpy.mockClear();
  vi.stubGlobal('fetch', fetchSpy);
  for (const [k, v] of Object.entries({
    '--bg': '#ffffff', '--surface': '#f7f7f9', '--accent': '#4f46e5',
    '--chart-3': '#0d9488', '--chart-4': '#b45309',
  })) document.documentElement.style.setProperty(k, v);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const PAGES = {
  auth: () => import('@/app/labs/surfaces/auth/page'),
  onboarding: () => import('@/app/labs/surfaces/onboarding/page'),
  home: () => import('@/app/labs/surfaces/home/page'),
};

async function renderPage(path: keyof typeof PAGES) {
  const Page = (await PAGES[path]()).default;
  await act(async () => { render(<Page />); });
  await act(async () => { await Promise.resolve(); });
}

function frames(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>('[data-lab-frame]'));
}
function labels(): string[] {
  return frames().map((f) => f.dataset.labFrame ?? '');
}

describe('surface labs: auth, onboarding, home', () => {
  it('auth renders Current, a Proposed frame per auth page, and a decision list under each', async () => {
    await renderPage('auth');
    expect(labels()).toEqual(['Current', 'Proposed · sign-in', 'Proposed · sign-up']);
    expect(screen.getAllByTestId('lab-decisions')).toHaveLength(2);
    for (const dl of screen.getAllByTestId('lab-decisions')) {
      expect(within(dl).getByText('Components used')).toBeTruthy();
      expect(within(dl).getByText('What changes')).toBeTruthy();
      expect(within(dl).getByText('What stays')).toBeTruthy();
    }
    // the real AuthCard, in every frame, with each page's own copy
    expect(screen.getAllByRole('heading', { name: 'Sign in to Pineyard' })).toHaveLength(2);
    expect(screen.getByRole('heading', { name: 'Create your Pineyard account' })).toBeTruthy();
    expect(screen.getByText('Clerk sign-in form')).toBeTruthy();
    expect(screen.getByText('Clerk sign-up form')).toBeTruthy();
    // sky only in the Proposed frames, defaulting to S1
    const heroes = screen.getAllByTestId('sky-hero');
    expect(heroes).toHaveLength(2);
    expect(heroes.every((h) => h.dataset.palette === 'S1')).toBe(true);
    expect(within(frames()[0]).queryByTestId('sky-hero')).toBeNull();
    expect(shader).toHaveBeenCalled();
  });

  it('auth follows ?palette=', async () => {
    search = 'palette=S3';
    await renderPage('auth');
    expect(screen.getAllByTestId('sky-hero').every((h) => h.dataset.palette === 'S3')).toBe(true);
  });

  it('onboarding renders both Current branches and a Proposed frame with the sky', async () => {
    await renderPage('onboarding');
    expect(labels()).toEqual(['Current', 'Current · with invites', 'Proposed']);
    expect(screen.getAllByTestId('lab-decisions')).toHaveLength(1);
    expect(screen.getAllByRole('heading', { name: 'Create your workspace' })).toHaveLength(2);
    expect(screen.getByRole('heading', { name: 'Join a workspace' })).toBeTruthy();
    expect(screen.getByText('Northwind Sales')).toBeTruthy();
    const hero = screen.getByTestId('sky-hero');
    expect(hero.dataset.palette).toBe('S1');
    expect(frames()[2].contains(hero)).toBe(true);
    // the card is the same inside the sky
    expect(within(hero).getByRole('heading', { name: 'Create your workspace' })).toBeTruthy();
  });

  it('home renders the shell in every frame, a status strip in Proposed, and no sky', async () => {
    await renderPage('home');
    expect(labels()).toEqual(['Current', 'Proposed', 'Proposed · empty workspace']);
    expect(screen.getAllByTestId('lab-decisions')).toHaveLength(2);
    // shell: the switcher trigger and nav in all three frames
    for (const f of frames()) {
      expect(within(f).getByRole('button', { name: /Acme Support/ })).toBeTruthy();
      expect(within(f).getByRole('link', { name: 'Overview' }).getAttribute('aria-current')).toBe('page');
      expect(within(f).getByRole('link', { name: 'Billing' })).toBeTruthy();
      expect(within(f).getByRole('button', { name: 'Notifications' })).toBeTruthy();
    }
    expect(screen.getByText('Workspace ready')).toBeTruthy();
    const strips = screen.getAllByTestId('status-strip');
    expect(strips).toHaveLength(2);
    expect(within(strips[0]).getByText('318')).toBeTruthy();
    expect(within(strips[0]).getByText('Active campaigns')).toBeTruthy();
    expect(within(strips[1]).getByRole('button', { name: 'Create an agent' })).toBeTruthy();
    expect(screen.queryByTestId('sky-hero')).toBeNull();
    expect(shader).not.toHaveBeenCalled();
  });

  it('never reads the workspace provider or calls the backend', async () => {
    for (const p of ['auth', 'onboarding', 'home'] as const) {
      await renderPage(p);
      cleanup();
    }
    expect(useWorkspace).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(notFound).not.toHaveBeenCalled();
  });
});
