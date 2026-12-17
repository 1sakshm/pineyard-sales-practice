import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import type { Agent } from '@/lib/types';

/**
 * The P1 mark before each agent's name: a live Orb for the first twelve rows,
 * the CSS sphere after that, and the sphere everywhere for a reader who asked
 * for reduced motion. Nothing here reaches WebGL — jsdom has none — so the Orb
 * and drei are stubbed and the assertions are on what the list decided to
 * mount, not on what three drew.
 */

vi.mock('@/components/ui/orb', () => ({
  Orb: () => <div data-testid="orb-stub" />,
}));
const preload = vi.fn();
vi.mock('@react-three/drei', () => ({ useTexture: { preload } }));
// next/dynamic wraps the import in React.lazy + Suspense.
vi.mock('next/dynamic', async () => {
  const React = await import('react');
  return {
    default: (loader: () => Promise<React.ComponentType<Record<string, unknown>>>) => {
      const Lazy = React.lazy(() => loader().then((C) => ({ default: C })));
      return (props: Record<string, unknown>) => (
        <React.Suspense fallback={null}>
          <Lazy {...props} />
        </React.Suspense>
      );
    },
  };
});

function agent(n: number): Agent {
  return {
    id: `a-${n}`,
    name: `Agent ${n}`,
    status: 'ACTIVE',
    agent_type: null,
    voice: null,
    document_count: null,
    last_synced_at: null,
  } as unknown as Agent;
}
const agents = (n: number) => Array.from({ length: n }, (_, i) => agent(i + 1));

/** Swaps matchMedia for one that answers the reduce query as asked. */
function stubMatchMedia(reduce: boolean) {
  const original = globalThis.matchMedia;
  globalThis.matchMedia = ((query: string) => ({
    matches: reduce && query.includes('prefers-reduced-motion: reduce'),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
    onchange: null,
  })) as unknown as typeof globalThis.matchMedia;
  return () => {
    globalThis.matchMedia = original;
  };
}

// The texture is warmed once per page through a module-level promise, so
// every test takes a fresh module to see its own first mount.
async function freshList() {
  vi.resetModules();
  return (await import('@/components/agents/agents-list')).AgentsList;
}

let restore = () => {};
beforeEach(() => {
  preload.mockClear();
  restore = stubMatchMedia(false);
});
afterEach(() => {
  cleanup();
  restore();
});

describe('AgentMark in AgentsList', () => {
  it('draws a mark on every row, before the name', async () => {
    const AgentsList = await freshList();
    render(<AgentsList agents={agents(3)} />);

    const rows = screen.getAllByRole('row').slice(1); // header first
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      const cell = within(row as HTMLElement).getAllByRole('gridcell')[0] as HTMLElement;
      const mark = cell.querySelector('[data-testid^="agent-mark-"]') as HTMLElement;
      expect(mark).not.toBeNull();
      // Decorative: the name beside it is the handle.
      expect(mark.getAttribute('aria-hidden')).toBe('true');
      const link = within(cell).getByRole('link');
      expect(mark.compareDocumentPosition(link) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });

  it('caps live Orbs at the first 12 rows and takes the sphere after that', async () => {
    const AgentsList = await freshList();
    render(<AgentsList agents={agents(15)} />);

    await waitFor(() => expect(screen.getAllByTestId('agent-mark-orb')).toHaveLength(12));
    expect(screen.getAllByTestId('agent-mark-sphere')).toHaveLength(3);
    // The rows past the cap are the last three, not any three.
    const rows = screen.getAllByRole('row').slice(1);
    for (const [i, row] of rows.entries()) {
      const expected = i < 12 ? 'agent-mark-orb' : 'agent-mark-sphere';
      expect(within(row as HTMLElement).getByTestId(expected)).toBeTruthy();
    }
  });

  it('preloads the noise texture once, then mounts the Orb after the stagger', async () => {
    const AgentsList = await freshList();
    render(<AgentsList agents={agents(5)} />);

    await waitFor(() => expect(preload).toHaveBeenCalledWith('/orb-perlin-noise.png'));
    // Five marks share one warm-up; the second mount must not request again.
    expect(preload).toHaveBeenCalledTimes(1);
    // The first Orb lands after the 400ms floor; the rest 180ms apart.
    expect(await screen.findAllByTestId('orb-stub', {}, { timeout: 2000 })).not.toHaveLength(0);
  });

  it('mounts no Orb at all under prefers-reduced-motion', async () => {
    restore();
    restore = stubMatchMedia(true);
    const AgentsList = await freshList();
    render(<AgentsList agents={agents(5)} />);

    await waitFor(() => expect(screen.getAllByTestId('agent-mark-sphere')).toHaveLength(5));
    expect(screen.queryAllByTestId('agent-mark-orb')).toHaveLength(0);
    // Give the stagger floor a chance to fire, then make sure it had nothing to fire.
    await new Promise((r) => setTimeout(r, 600));
    expect(screen.queryAllByTestId('orb-stub')).toHaveLength(0);
    expect(preload).not.toHaveBeenCalled();
  });

  it('leaves the link text and the grid roles as they were', async () => {
    const AgentsList = await freshList();
    render(<AgentsList agents={agents(2)} />);

    const link = screen.getByRole('link', { name: 'Agent 1' });
    expect(link.getAttribute('href')).toBe('/agents/a-1');
    expect(screen.getByRole('grid', { name: 'Agents' })).toBeTruthy();
    expect(screen.getAllByRole('row')).toHaveLength(3);
    // The mark adds nothing to the accessible name of the row's link.
    expect(link.textContent).toBe('Agent 1');
  });
});
