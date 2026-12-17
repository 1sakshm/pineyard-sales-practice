import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';

/**
 * The two agents-surface labs: each renders its Current and Proposed frames
 * with a decision list under every Proposed one, and nothing in either reaches
 * the network, the microphone, or WebGL.
 */

// jsdom has no WebGL, so the Orb (three) never gets to mount here.
vi.mock('@/components/ui/orb', () => ({
  Orb: () => <div data-testid="orb-stub" />,
}));
// The staggered mount preloads the noise texture through drei; stubbed so
// three is never imported in jsdom.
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

const WORKSPACE = {
  id: 'ws_lab',
  name: 'Acme Renewals',
  slug: 'acme-renewals',
  color: null,
  role: 'ADMIN',
  isOwner: true,
  createdAt: '2026-06-01T09:00:00.000Z',
};
vi.mock('@/components/workspace-provider', () => ({
  WorkspaceProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
  useWorkspace: () => ({
    loading: false,
    error: null,
    me: { account: { id: 'acc', email: 'dev@vocobase.com' }, workspaces: [WORKSPACE], pendingInvites: [] },
    workspaces: [WORKSPACE],
    activeWorkspace: WORKSPACE,
    switchWorkspace: vi.fn(),
    refresh: vi.fn(),
  }),
}));
vi.mock('@clerk/nextjs', () => ({
  useAuth: () => ({ isLoaded: true, isSignedIn: true, getToken: async () => null }),
  useClerk: () => ({ signOut: vi.fn() }),
}));
vi.mock('next/navigation', () => ({
  usePathname: () => '/labs/surfaces/agents',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  notFound: vi.fn(),
}));

/** The only request the labs make on mount: the Settings tab's voice catalogue. */
const apiMock = vi.fn(async (path: string) => {
  if (path.endsWith('/voices')) {
    const { VOICES } = await import('@/components/labs/surfaces/agent-fixtures');
    return VOICES;
  }
  throw new Error(`unexpected api call: ${path}`);
});
vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return { ...actual, useApi: () => apiMock };
});

// The panel imports these lazily inside start(); the lab must never get there.
const pipecatTouched = vi.fn();
vi.mock('@pipecat-ai/client-js', () => ({
  RTVIEvent: {},
  PipecatClient: class {
    constructor() {
      pipecatTouched();
    }
  },
}));
vi.mock('@pipecat-ai/daily-transport', () => ({ DailyTransport: class {} }));

const getUserMedia = vi.fn(async () => {
  throw new Error('getUserMedia must not run in the lab');
});
const fetchSpy = vi.fn(async () => {
  throw new Error('fetch must not run in the lab');
});

beforeEach(() => {
  vi.stubGlobal('fetch', fetchSpy);
  Object.defineProperty(HTMLMediaElement.prototype, 'duration', { configurable: true, get: () => 3 });
  HTMLCanvasElement.prototype.getContext = vi.fn(() => null) as unknown as typeof HTMLCanvasElement.prototype.getContext;
  class FakeAudioContext {
    state = 'running';
    createAnalyser() {
      return { fftSize: 0, smoothingTimeConstant: 0, frequencyBinCount: 16, getByteFrequencyData: () => {}, getByteTimeDomainData: () => {} };
    }
    createMediaStreamSource() {
      return { connect: () => {} };
    }
    close() {
      return Promise.resolve();
    }
  }
  vi.stubGlobal('AudioContext', FakeAudioContext);
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: {
      getUserMedia,
      enumerateDevices: vi.fn(async () => []),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    },
  });
  globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => setTimeout(() => cb(0), 16)) as unknown as typeof requestAnimationFrame;
  globalThis.cancelAnimationFrame = ((id: number) => clearTimeout(id)) as unknown as typeof cancelAnimationFrame;
  if (!window.ResizeObserver) {
    window.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
  }
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  getUserMedia.mockClear();
  fetchSpy.mockClear();
  apiMock.mockClear();
  pipecatTouched.mockClear();
  preload.mockClear();
});

describe('/labs/surfaces/agents', () => {
  it('renders the Current and Proposed frames, with a decision list under the proposal', async () => {
    const { default: Page } = await import('@/app/labs/surfaces/agents/page');
    render(Page());

    for (const id of ['current-list', 'current-empty', 'proposed-list', 'proposed-empty']) {
      expect(screen.getByTestId(id), id).toBeTruthy();
    }

    // Both lists are the real grid with the five fixtures; the empty states are the real one.
    const current = within(screen.getByTestId('current-list'));
    expect(current.getByRole('grid', { name: 'Agents' })).toBeTruthy();
    expect(current.getAllByRole('link', { name: /Sales — English|Renewals — Hindi|Support line|Collections|Feedback survey/ })).toHaveLength(5);
    expect(within(screen.getByTestId('current-empty')).getByText('No agents yet')).toBeTruthy();
    expect(within(screen.getByTestId('proposed-empty')).getByText('No agents yet')).toBeTruthy();

    const proposed = within(screen.getByTestId('proposed-list'));
    expect(proposed.getAllByTestId('agent-mark-orb')).toHaveLength(5);
    const dl = proposed.getByTestId('decisions');
    expect(dl.tagName).toBe('DL');
    for (const term of ['Components used', 'What changes', 'What stays']) {
      expect(within(dl).getByText(term)).toBeTruthy();
    }

    // The sidebar shell is the real one.
    expect(current.getByRole('link', { name: 'Agents' })).toBeTruthy();

    // The mark is loaded lazily, after the texture preload and a stagger.
    await waitFor(() => expect(preload).toHaveBeenCalledWith('/orb-perlin-noise.png'));
    expect(await proposed.findAllByTestId('orb-stub', {}, { timeout: 2000 })).not.toHaveLength(0);

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(getUserMedia).not.toHaveBeenCalled();
  });

  it('caps live marks at the first 12 rows and falls back to the CSS sphere after that', async () => {
    const { ProposedAgentsList, ORB_ROWS } = await import('@/components/labs/surfaces/agents');
    const { MANY_AGENTS } = await import('@/components/labs/surfaces/agent-fixtures');
    render(<ProposedAgentsList agents={MANY_AGENTS} />);

    expect(ORB_ROWS).toBe(12);
    expect(screen.getAllByTestId('agent-mark-orb')).toHaveLength(12);
    expect(screen.getAllByTestId('agent-mark-sphere')).toHaveLength(MANY_AGENTS.length - 12);
  });
});

describe('/labs/surfaces/agent', () => {
  it('renders the Current and Proposed frames, with a decision list under each proposal', async () => {
    const { default: Page } = await import('@/app/labs/surfaces/agent/page');
    render(Page());

    for (const id of ['current-settings', 'current-test', 'current-test-live', 'proposed-settings', 'proposed-test-idle', 'proposed-test-live']) {
      expect(screen.getByTestId(id), id).toBeTruthy();
    }

    // Current: the real Settings tab, whose voice catalogue comes from the mocked api.
    const settings = within(screen.getByTestId('current-settings'));
    expect(settings.getByText('Call behaviour')).toBeTruthy();
    expect((await settings.findByRole('combobox', { name: 'Voice' })).textContent).toMatch(/Priya/);
    expect(apiMock).toHaveBeenCalledWith('/api/workspaces/ws_lab/voices');

    // Proposed: three decision lists, one under each proposed frame.
    for (const id of ['proposed-settings', 'proposed-test-idle', 'proposed-test-live']) {
      const dl = within(screen.getByTestId(id)).getByTestId('decisions');
      expect(dl.tagName).toBe('DL');
      for (const term of ['Components used', 'What changes', 'What stays']) {
        expect(within(dl).getByText(term)).toBeTruthy();
      }
    }

    // (a) The picker's trigger shows the selected voice; (b) the hero; (c) the live controls.
    expect(within(screen.getByTestId('proposed-settings')).getByRole('combobox', { name: 'Voice' }).textContent).toMatch(/Priya/);
    expect(within(screen.getByTestId('proposed-test-idle')).getByRole('button', { name: 'Start call' })).toBeTruthy();
    expect(within(screen.getByTestId('proposed-test-idle')).getByRole('tab', { name: 'Voice' })).toBeTruthy();
    expect(within(screen.getByTestId('proposed-test-idle')).queryByRole('combobox')).toBeNull();
    const live = within(screen.getByTestId('proposed-test-live'));
    expect(live.getByRole('button', { name: 'End call' })).toBeTruthy();
    expect(live.getByRole('button', { name: 'Voice Button' })).toBeTruthy();
    expect(live.getByRole('status').textContent).toMatch(/Listening/);
    // The viewer renders one span per word, so a word from the fixture transcript is what can be found.
    expect(live.getAllByText(/renewal/).length).toBeGreaterThan(0);

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(getUserMedia).not.toHaveBeenCalled();
  });

  it('opens the shipping Test panel inside its frame and refuses to start a call', async () => {
    const { AgentSurface } = await import('@/components/labs/surfaces/agent');
    render(<AgentSurface />);
    await waitFor(() => expect(apiMock).toHaveBeenCalled());
    const calls = apiMock.mock.calls.length;

    const frame = within(screen.getByTestId('current-test'));
    fireEvent.click(frame.getByRole('button', { name: /^Test$/ }));
    const dialog = frame.getByRole('dialog');
    expect(dialog.getAttribute('aria-label')).toBe('Test Sales — English');

    fireEvent.click(within(dialog).getByRole('button', { name: /start test/i }));
    const alert = await within(dialog).findByRole('alert');
    expect(alert.textContent).toMatch(/no call is placed/i);

    expect(apiMock.mock.calls.length).toBe(calls);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(pipecatTouched).not.toHaveBeenCalled();
  });

  it("keeps the proposed hero's call button inert", async () => {
    const { AgentCallHero } = await import('@/components/labs/surfaces/agent');
    const { AGENT_DETAIL } = await import('@/components/labs/surfaces/agent-fixtures');
    render(<AgentCallHero agent={AGENT_DETAIL} />);

    fireEvent.click(screen.getByRole('button', { name: 'Start call' }));

    expect(apiMock).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(pipecatTouched).not.toHaveBeenCalled();
  });
});
