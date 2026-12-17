import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { CallsPage } from '@/lib/types';

/**
 * The overview page's status strip. Three counts from the three list
 * endpoints, drawn in the same slots whether they are loading, failed or
 * settled — so the strip never shifts — and the empty workspace is the same
 * strip at zero with its one action promoted.
 */

let activeWorkspace = {
  id: 'ws_1',
  name: 'Acme Support',
  color: '#4f46e5',
  role: 'ADMIN',
  isOwner: true,
};
vi.mock('@/components/workspace-provider', () => ({
  useWorkspace: () => ({ activeWorkspace, me: { account: { email: 'dev@vocobase.com' } } }),
}));

const api = vi.fn();
vi.mock('@/lib/api', () => ({
  useApi: () => api,
  API_BASE: 'http://backend.test',
  ApiError: class ApiError extends Error {
    constructor(
      readonly code: string,
      message: string,
      readonly status: number,
    ) {
      super(message);
    }
  },
}));

const { default: OverviewPage } = await import('@/app/(dash)/page');

const calls = (n: number, overrides: Partial<CallsPage> = {}): CallsPage => ({
  items: Array.from({ length: n }, (_, i) => ({
    id: `call_${i}`,
    direction: 'outbound',
    fromNumber: null,
    toNumber: null,
    status: 'completed',
    disposition: null,
    answeredBy: null,
    durationSeconds: 30,
    startedAt: '2026-09-01T10:00:00.000Z',
    endedAt: null,
    agent: null,
    campaign: null,
  })),
  page: 1,
  limit: 100,
  hasMore: false,
  truncated: false,
  scanned: n,
  ...overrides,
});

type Answers = {
  agents?: Promise<unknown>;
  campaigns?: Promise<unknown>;
  calls?: Promise<unknown>;
};

/** Answers each of the three listings; anything unset resolves empty. */
function serve({ agents, campaigns, calls: callsAnswer }: Answers) {
  api.mockImplementation((path: string) => {
    if (path.includes('/calls?')) return callsAnswer ?? Promise.resolve(calls(0));
    if (path.includes('/campaigns')) return campaigns ?? Promise.resolve({ campaigns: [] });
    if (path.includes('/agents')) return agents ?? Promise.resolve([]);
    return Promise.reject(new Error(`unexpected ${path}`));
  });
}

const agentsOf = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `agt_${i}`, name: `A${i}` }));
const campaignsOf = (n: number) => ({
  campaigns: Array.from({ length: n }, (_, i) => ({ id: `cmp_${i}`, status: 'RUNNING' })),
});

const numbers = () =>
  within(screen.getByTestId('status-strip'))
    .getAllByText(/^(…|—|[\d,]+\+?)$/)
    .map((el) => el.textContent);

beforeEach(() => {
  vi.clearAllMocks();
  activeWorkspace = { id: 'ws_1', name: 'Acme Support', color: '#4f46e5', role: 'ADMIN', isOwner: true };
});

afterEach(cleanup);

describe('OverviewPage', () => {
  it('keeps the header and the signed-in line', async () => {
    serve({});
    render(<OverviewPage />);
    expect(screen.getByRole('heading', { name: 'Acme Support' })).toBeTruthy();
    expect(screen.getByText(/Signed in as dev@vocobase.com · Owner/)).toBeTruthy();
    await waitFor(() => expect(numbers()).toEqual(['0', '0', '0']));
  });

  it('shows "…" in every number slot while the counts load', () => {
    serve({
      agents: new Promise(() => {}),
      campaigns: new Promise(() => {}),
      calls: new Promise(() => {}),
    });
    render(<OverviewPage />);
    expect(numbers()).toEqual(['…', '…', '…']);
    expect(screen.getByText('Agents')).toBeTruthy();
    expect(screen.getByText('Active campaigns')).toBeTruthy();
    expect(screen.getByText('Calls this week')).toBeTruthy();
    // no premature "create your first agent" prompt on a strip that has no facts yet
    expect(screen.queryByRole('link', { name: 'Create an agent' })).toBeNull();
  });

  it('reads the three counts from the list endpoints and shows the working state', async () => {
    serve({
      agents: Promise.resolve(agentsOf(4)),
      campaigns: Promise.resolve(campaignsOf(2)),
      calls: Promise.resolve(calls(100)),
    });
    render(<OverviewPage />);
    await waitFor(() => expect(numbers()).toEqual(['4', '2', '100']));

    expect(screen.getByText(/review this week's calls, or invite your team from Members/)).toBeTruthy();
    const open = screen.getByRole('link', { name: 'Open calls' });
    expect(open.getAttribute('href')).toBe('/calls');
    expect(screen.queryByRole('link', { name: 'Create an agent' })).toBeNull();

    const paths = api.mock.calls.map(([p]) => p as string);
    expect(paths).toContain('/api/workspaces/ws_1/agents');
    expect(paths).toContain('/api/workspaces/ws_1/campaigns?status=RUNNING&include=none');
    const callsPath = paths.find((p) => p.includes('/calls?'))!;
    const query = new URLSearchParams(callsPath.split('?')[1]);
    expect(query.get('page')).toBe('1');
    expect(query.get('limit')).toBe('100');
    const from = new Date(query.get('from')!).getTime();
    const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
    expect(Math.abs(from - weekAgo)).toBeLessThan(60_000);
  });

  it('marks a calls count the page could not finish as a floor', async () => {
    serve({
      agents: Promise.resolve(agentsOf(1)),
      calls: Promise.resolve(calls(100, { hasMore: true })),
    });
    render(<OverviewPage />);
    await waitFor(() => expect(numbers()).toEqual(['1', '0', '100+']));
  });

  it('shows zeros and the primary create action on an empty workspace', async () => {
    serve({ agents: Promise.resolve([]) });
    render(<OverviewPage />);
    await waitFor(() => expect(numbers()).toEqual(['0', '0', '0']));

    expect(screen.getByText(/create your first agent/)).toBeTruthy();
    const create = screen.getByRole('link', { name: 'Create an agent' });
    expect(create.getAttribute('href')).toBe('/agents/new');
    expect(create.className).toContain('bg-[var(--accent)]');
    expect(screen.queryByRole('link', { name: 'Open calls' })).toBeNull();
  });

  it('shows "—" for a count that failed, keeps the others, and retries', async () => {
    serve({
      agents: Promise.reject(new Error('boom')),
      campaigns: Promise.resolve(campaignsOf(3)),
      calls: Promise.resolve(calls(7)),
    });
    render(<OverviewPage />);
    await waitFor(() => expect(numbers()).toEqual(['—', '3', '7']));
    expect(screen.getByRole('alert').textContent).toContain('Could not load this workspace.');
    expect(screen.queryByRole('link', { name: /agent|calls/i })).toBeNull();

    serve({ agents: Promise.resolve(agentsOf(2)), campaigns: Promise.resolve(campaignsOf(3)), calls: Promise.resolve(calls(7)) });
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(numbers()).toEqual(['2', '3', '7']));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('link', { name: 'Open calls' })).toBeTruthy();
  });

  it('shows a MEMBER the same strip', async () => {
    activeWorkspace = { ...activeWorkspace, role: 'MEMBER', isOwner: false };
    serve({ agents: Promise.resolve(agentsOf(4)), campaigns: Promise.resolve(campaignsOf(2)), calls: Promise.resolve(calls(5)) });
    render(<OverviewPage />);
    await waitFor(() => expect(numbers()).toEqual(['4', '2', '5']));
    expect(screen.getByText(/· Member/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open calls' })).toBeTruthy();
  });

  it('never paints a response for the workspace just left', async () => {
    let resolveAgents!: (v: unknown) => void;
    serve({ agents: new Promise((r) => (resolveAgents = r)) });
    const { rerender } = render(<OverviewPage />);

    activeWorkspace = { ...activeWorkspace, id: 'ws_2', name: 'Other' };
    serve({ agents: Promise.resolve(agentsOf(9)) });
    rerender(<OverviewPage />);
    await waitFor(() => expect(numbers()[0]).toBe('9'));

    resolveAgents(agentsOf(1));
    await new Promise((r) => setTimeout(r, 0));
    expect(numbers()[0]).toBe('9');
  });
});
