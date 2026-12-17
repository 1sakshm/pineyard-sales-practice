import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';

/**
 * The three call-shaped surface labs: calls list, call detail, analytics.
 * Each must render a Current frame, a Proposed frame and a decision list
 * under every Proposed frame, from fixtures alone — no provider, no fetch.
 */

// The export button reads the session token from Clerk; it only fetches on
// click, but the hook has to exist to mount.
vi.mock('@clerk/nextjs', () => ({
  useAuth: () => ({ getToken: async () => 'token' }),
}));

const fetchSpy = vi.fn(async () => {
  throw new Error('the labs must never call the backend');
});

// React Aria measures overlays and escapes ids with CSS.escape; the canvas
// waveform and the audio player need media and 2D-context stubs; jsdom has
// none of these.
beforeAll(() => {
  if (!globalThis.CSS) {
    globalThis.CSS = {
      escape: (value: string) => value.replace(/[^a-zA-Z0-9_-]/g, (c) => `\\${c}`),
    } as unknown as typeof CSS;
  }
  if (!globalThis.ResizeObserver) {
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
  }
  if (!globalThis.IntersectionObserver) {
    globalThis.IntersectionObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
      takeRecords() {
        return [];
      }
      root = null;
      rootMargin = '';
      thresholds = [];
    } as unknown as typeof IntersectionObserver;
  }
  if (!globalThis.matchMedia) {
    globalThis.matchMedia = ((query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
      onchange: null,
    })) as unknown as typeof globalThis.matchMedia;
  }
});

beforeEach(() => {
  // jsdom reports NaN for media duration; the player feeds that into the
  // slider's max, and calc(NaN%) crashes jsdom's CSS parser.
  Object.defineProperty(HTMLMediaElement.prototype, 'duration', { configurable: true, get: () => 3 });
  HTMLMediaElement.prototype.load = vi.fn();
  HTMLMediaElement.prototype.play = vi.fn(async () => {});
  HTMLMediaElement.prototype.pause = vi.fn();
  HTMLCanvasElement.prototype.getContext = vi.fn(() => null) as unknown as typeof HTMLCanvasElement.prototype.getContext;
  globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => setTimeout(() => cb(0), 16)) as unknown as typeof requestAnimationFrame;
  globalThis.cancelAnimationFrame = ((id: number) => clearTimeout(id)) as unknown as typeof cancelAnimationFrame;
  globalThis.fetch = fetchSpy as unknown as typeof fetch;
});

afterEach(() => {
  cleanup();
  fetchSpy.mockClear();
});

function frames(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll('[data-lab-frame]')).map(
    (el) => el.getAttribute('data-lab-frame') ?? '',
  );
}

function expectDecisionList(dl: HTMLElement) {
  const terms = within(dl).getAllByRole('term').map((t) => t.textContent);
  expect(terms).toEqual(['Components used', 'What changes', 'What stays']);
}

describe('CallsSurface', () => {
  it('renders Current and Proposed frames with decision lists, from fixtures', async () => {
    const { CallsSurface } = await import('@/components/labs/surfaces/calls');
    const { container } = render(<CallsSurface />);

    const labels = frames(container);
    expect(labels).toContain('Current');
    expect(labels).toContain('Proposed');

    const lists = screen.getAllByTestId('lab-decisions');
    expect(lists.length).toBeGreaterThanOrEqual(2);
    lists.forEach(expectDecisionList);

    // Eight fixture rows in each table, and the sidebar shell around both.
    expect(screen.getAllByRole('link', { name: /as a page$/ })).toHaveLength(16);
    expect(screen.getAllByRole('link', { name: 'Calls' })).toHaveLength(2);

    // Both tables mark the live row with text, never a visualizer — the
    // shipped CallsTable carries the marker now too.
    expect(screen.getAllByTestId('in-progress-marker')).toHaveLength(2);
    expect(container.querySelector('[data-slot="bar-visualizer"]')).toBeNull();

    // The date filter is HeroUI's, the pager is HeroUI's, the agent select is native.
    expect(screen.getByTestId('proposed-range-start')).toBeTruthy();
    expect(screen.getByRole('navigation', { name: 'Pages' })).toBeTruthy();
    expect(container.querySelector('select#proposed-agent')).not.toBeNull();

    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('CallSurface', () => {
  it('renders Current, Proposed and the pending state, with decision lists', async () => {
    const { CallSurface } = await import('@/components/labs/surfaces/call');
    const { container } = render(<CallSurface />);

    const labels = frames(container);
    expect(labels).toContain('Current');
    expect(labels).toContain('Proposed');
    expect(labels.some((l) => l.startsWith('Proposed — transcript'))).toBe(true);

    const lists = screen.getAllByTestId('lab-decisions');
    expect(lists).toHaveLength(3);
    lists.forEach(expectDecisionList);

    // Both transcript variants, the shipped replica, and the pills in every frame.
    expect(screen.getByTestId('transcript-variant-timed')).toBeTruthy();
    expect(screen.getByTestId('transcript-variant-turns')).toBeTruthy();
    expect(screen.getByTestId('shipped-player-replica')).toBeTruthy();
    expect(screen.getAllByTestId('call-pills')).toHaveLength(3);
    expect(screen.getByText('Transcript still being written…')).toBeTruthy();

    // Every audio element points at the lab clip, never at the backend.
    const sources = Array.from(container.querySelectorAll('audio')).map((a) => a.getAttribute('src'));
    expect(sources.length).toBeGreaterThan(0);
    sources.forEach((src) => expect(src ?? '/labs/sample.wav').toContain('/labs/sample.wav'));

    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('AnalyticsSurface', () => {
  it('renders Current and Proposed frames with decision lists and the charts', async () => {
    const { AnalyticsSurface } = await import('@/components/labs/surfaces/analytics');
    const { container } = render(<AnalyticsSurface />);

    const labels = frames(container);
    expect(labels).toEqual(['Current', 'Proposed']);

    const lists = screen.getAllByTestId('lab-decisions');
    expect(lists).toHaveLength(2);
    lists.forEach(expectDecisionList);

    // The presets survive in both frames; the range field is HeroUI's in the proposal only.
    expect(screen.getAllByRole('radio', { name: '30 days' })).toHaveLength(2);
    expect(screen.getByTestId('analytics-range-start')).toBeTruthy();
    expect(screen.getAllByRole('img', { name: /Calls per day/ }).length).toBeGreaterThanOrEqual(2);

    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
