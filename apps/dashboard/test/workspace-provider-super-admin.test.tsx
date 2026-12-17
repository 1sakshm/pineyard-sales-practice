import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';

/**
 * A super admin may switch to a workspace `/api/me` never listed. The provider
 * fetches it on demand and holds it as the active workspace; an ordinary
 * account asking for the same id is ignored, as before.
 *
 * The fetch is asynchronous and the switcher is not unmounted between picks,
 * so a slow response for a workspace the reader has since moved away from can
 * land afterwards. Every foreign result is discarded unless the pick it
 * answers is still the latest one.
 */

let isSuperAdmin = false;
let ownWorkspaces: Array<Record<string, unknown>> = [];
/** Foreign fetches the test wants to resolve by hand, keyed by workspace id. */
const deferred = new Map<string, { resolve: (w: unknown) => void; reject: (e: unknown) => void }>();
/** Workspaces deleted since the reader opened them; fetching one 404s. */
const gone = new Set<string>();
/** When set, the next `/api/me` hangs until the test resolves it. */
let holdMe: (() => void) | null = null;

const api = vi.fn(async (path: string) => {
  if (path === '/api/me') {
    if (holdMe) await new Promise<void>((resolve) => { holdMe = resolve; });
    return {
      account: { id: 'acc-1', email: 'me@pineyard.test', isSuperAdmin },
      workspaces: ownWorkspaces,
      pendingInvites: [],
    };
  }
  const m = /^\/api\/workspaces\/(.+)$/.exec(path);
  if (m && gone.has(m[1])) throw new Error('Not found');
  if (m && m[1].startsWith('slow-')) {
    return new Promise((resolve, reject) => deferred.set(m[1], { resolve, reject }));
  }
  if (path === '/api/workspaces/ws-foreign') {
    return { id: 'ws-foreign', name: 'Theirs', role: 'ADMIN', isOwner: true };
  }
  if (path === '/api/workspaces/ws-gone') {
    throw new Error('Not found');
  }
  throw new Error(`unexpected ${path}`);
});

const replace = vi.fn();
const toast = { success: vi.fn(), danger: vi.fn() };
vi.mock('@clerk/nextjs', () => ({ useAuth: () => ({ isLoaded: true, isSignedIn: true }) }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace }),
  usePathname: () => '/',
}));
vi.mock('@/lib/api', () => ({ useApi: () => api }));
vi.mock('@/components/ui/toast', () => ({ toast }));

// Node 25 exposes a `localStorage` global with no methods, and vitest's jsdom
// environment leaves it in place. The provider swallows the resulting throw,
// so without a working store the remembered-workspace path is never exercised.
const store = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
  },
});

const { WorkspaceProvider, useWorkspace } = await import('@/components/workspace-provider');

let switchTo: (id: string) => void = () => {};
let refreshMe: () => Promise<void> = async () => {};
function Probe() {
  const { activeWorkspace, isVisiting, switchWorkspace, refresh, switching } = useWorkspace();
  switchTo = switchWorkspace;
  refreshMe = refresh;
  return (
    <>
      <p>
        {activeWorkspace?.name ?? 'none'}:{isVisiting ? 'visiting' : 'home'}
      </p>
      <p data-testid="switching">{switching ?? 'idle'}</p>
    </>
  );
}

const MINE = { id: 'ws-own', name: 'Mine', role: 'ADMIN', isOwner: true };

async function renderHome() {
  isSuperAdmin = true;
  ownWorkspaces = [MINE];
  render(<WorkspaceProvider><Probe /></WorkspaceProvider>);
  await screen.findByText('Mine:home');
}

/** Let the promise chain behind a resolved deferred fetch run to the end. */
const settle = () => act(() => new Promise<void>((r) => setTimeout(r, 0)));

afterEach(() => {
  cleanup();
  api.mockClear();
  replace.mockClear();
  toast.danger.mockClear();
  deferred.clear();
  gone.clear();
  holdMe = null;
  window.localStorage.clear();
});

describe('super admin switching', () => {
  it('fetches and activates a foreign workspace for a super admin', async () => {
    await renderHome();

    act(() => switchTo('ws-foreign'));

    await waitFor(() => expect(screen.getByText('Theirs:visiting')).toBeTruthy());
  });

  it('ignores a foreign id for an ordinary account', async () => {
    isSuperAdmin = false;
    ownWorkspaces = [MINE];
    render(<WorkspaceProvider><Probe /></WorkspaceProvider>);
    await screen.findByText('Mine:home');

    act(() => switchTo('ws-foreign'));

    await new Promise((r) => setTimeout(r, 20));
    expect(screen.getByText('Mine:home')).toBeTruthy();
    expect(api).not.toHaveBeenCalledWith('/api/workspaces/ws-foreign');
  });

  it('switching back to an own workspace clears the visit', async () => {
    await renderHome();
    act(() => switchTo('ws-foreign'));
    await screen.findByText('Theirs:visiting');

    act(() => switchTo('ws-own'));

    await screen.findByText('Mine:home');
  });

  it('restores a remembered foreign workspace on load', async () => {
    isSuperAdmin = true;
    ownWorkspaces = [MINE];
    window.localStorage.setItem('pineyard:lastWorkspace:acc-1', 'ws-foreign');
    render(<WorkspaceProvider><Probe /></WorkspaceProvider>);

    await screen.findByText('Theirs:visiting');
  });
});

describe('a slow foreign fetch', () => {
  it('is discarded when a later pick has since been made', async () => {
    await renderHome();

    act(() => switchTo('slow-a'));
    act(() => switchTo('slow-b'));
    await waitFor(() => expect(deferred.size).toBe(2));

    // B answers first, then A: the last pick must still win.
    deferred.get('slow-b')!.resolve({ id: 'slow-b', name: 'Bravo', role: 'ADMIN', isOwner: true });
    await settle();
    expect(screen.getByText('Bravo:visiting')).toBeTruthy();

    deferred.get('slow-a')!.resolve({ id: 'slow-a', name: 'Alpha', role: 'ADMIN', isOwner: true });
    await settle();
    expect(screen.getByText('Bravo:visiting')).toBeTruthy();
    expect(window.localStorage.getItem('pineyard:lastWorkspace:acc-1')).toBe('slow-b');
  });

  it('cannot pull the reader out of a home workspace picked after it', async () => {
    await renderHome();

    act(() => switchTo('slow-a'));
    await waitFor(() => expect(deferred.size).toBe(1));
    act(() => switchTo('ws-own'));

    deferred.get('slow-a')!.resolve({ id: 'slow-a', name: 'Alpha', role: 'ADMIN', isOwner: true });
    await settle();
    expect(screen.getByText('Mine:home')).toBeTruthy();
    expect(window.localStorage.getItem('pineyard:lastWorkspace:acc-1')).toBe('ws-own');
  });
});

describe('a foreign workspace that cannot be opened', () => {
  it('says so and leaves the active workspace alone', async () => {
    await renderHome();

    act(() => switchTo('ws-gone'));

    await waitFor(() => expect(toast.danger).toHaveBeenCalledTimes(1));
    expect(toast.danger.mock.calls[0][0]).toBe('Could not open that workspace');
    expect(screen.getByText('Mine:home')).toBeTruthy();
  });

  it('is silent when it was only a remembered id on load', async () => {
    isSuperAdmin = true;
    ownWorkspaces = [MINE];
    window.localStorage.setItem('pineyard:lastWorkspace:acc-1', 'ws-gone');
    render(<WorkspaceProvider><Probe /></WorkspaceProvider>);

    await screen.findByText('Mine:home');
    expect(toast.danger).not.toHaveBeenCalled();
  });
});

describe('a super admin with no workspaces of their own', () => {
  it('is not sent to onboarding while visiting a remembered one', async () => {
    isSuperAdmin = true;
    ownWorkspaces = [];
    window.localStorage.setItem('pineyard:lastWorkspace:acc-1', 'ws-foreign');
    render(<WorkspaceProvider><Probe /></WorkspaceProvider>);

    await screen.findByText('Theirs:visiting');
    await new Promise((r) => setTimeout(r, 20));
    expect(replace).not.toHaveBeenCalled();
  });
});

/**
 * The visit has to end when the workspace does.
 *
 * `load()` restores a remembered foreign workspace, and when that fetch fails
 * it falls through to the ordinary resolution — which picks from the account's
 * own memberships. For the shape this feature added support for, staff with no
 * workspaces of their own, that list is empty, so there is nothing to fall
 * through to: `activeWorkspace` goes null while `visiting` still holds the
 * workspace that has gone. The layout renders null on a null active workspace,
 * the switcher renders null, and the onboarding redirect is gated on not
 * visiting behind a ref that only fires once — so nothing renders and nothing
 * ever will. A white page, and no way out of it but a sign-out.
 */
describe('a visited workspace deleted under the reader', () => {
  it('lets a super admin with none of their own reach onboarding', async () => {
    isSuperAdmin = true;
    ownWorkspaces = [];
    window.localStorage.setItem('pineyard:lastWorkspace:acc-1', 'ws-foreign');
    render(<WorkspaceProvider><Probe /></WorkspaceProvider>);
    await screen.findByText('Theirs:visiting');
    expect(replace).not.toHaveBeenCalled();

    gone.add('ws-foreign');
    await act(() => refreshMe());

    expect(screen.getByText('none:home')).toBeTruthy();
    expect(replace).toHaveBeenCalledWith('/onboarding');
  });
});

/**
 * A background reload must not spend the counter a reader's pick is waiting on.
 *
 * `load()`'s restore takes a number from the same sequence that user picks
 * take, and it takes it after awaiting `/api/me`. A `refresh()` whose account
 * payload happens to land while a pick is in flight therefore bumps the
 * counter past that pick, and the answer to it is discarded on arrival — the
 * guard cannot tell a stale pick from a live one. Nothing is said, nothing is
 * logged, and the operator's click simply did not happen.
 */
describe('a refresh that lands while a pick is in flight', () => {
  it('yields to the pick instead of discarding it', async () => {
    isSuperAdmin = true;
    ownWorkspaces = [MINE];
    window.localStorage.setItem('pineyard:lastWorkspace:acc-1', 'ws-foreign');
    render(<WorkspaceProvider><Probe /></WorkspaceProvider>);
    await screen.findByText('Theirs:visiting');

    // A background refresh, held at `/api/me`.
    holdMe = () => {};
    let refreshing!: Promise<void>;
    await act(async () => { refreshing = refreshMe(); });

    // The reader picks while it is out there.
    act(() => switchTo('slow-a'));
    await waitFor(() => expect(deferred.size).toBe(1));

    // The account payload lands, and the restore branch runs on its heels.
    await act(async () => { holdMe!(); });
    await settle();

    deferred.get('slow-a')!.resolve({ id: 'slow-a', name: 'Alpha', role: 'ADMIN', isOwner: true });
    await settle();

    expect(screen.getByText('Alpha:visiting')).toBeTruthy();
    expect(window.localStorage.getItem('pineyard:lastWorkspace:acc-1')).toBe('slow-a');
    await refreshing;
  });
});

/**
 * A foreign switch is a network round trip, and the surface that starts one
 * needs to be able to say so.
 *
 * Without a pending state the switcher closed its menu on the click and the
 * operator went back to reading the page they were on — which then swapped
 * underneath them, seconds later, to a customer's. Or it did not swap, and the
 * failure toast arrived over a menu that had already gone, nowhere near where
 * they were looking.
 */
describe('the pending state of a switch', () => {
  it('names the workspace being opened, and clears when it lands', async () => {
    await renderHome();
    expect(screen.getByTestId('switching').textContent).toBe('idle');

    act(() => switchTo('slow-a'));
    await waitFor(() => expect(deferred.size).toBe(1));
    expect(screen.getByTestId('switching').textContent).toBe('slow-a');

    deferred.get('slow-a')!.resolve({ id: 'slow-a', name: 'Alpha', role: 'ADMIN', isOwner: true });
    await settle();
    expect(screen.getByTestId('switching').textContent).toBe('idle');
  });

  it('clears when the switch fails, so the menu is not left pending forever', async () => {
    await renderHome();

    act(() => switchTo('ws-gone'));

    await waitFor(() => expect(toast.danger).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId('switching').textContent).toBe('idle');
  });

  it('is never pending for an own workspace, which needs no request', async () => {
    await renderHome();

    act(() => switchTo('ws-own'));

    expect(screen.getByTestId('switching').textContent).toBe('idle');
  });
});
