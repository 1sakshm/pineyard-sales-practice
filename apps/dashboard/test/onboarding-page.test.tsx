import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { act } from 'react';

/**
 * The onboarding page.
 *
 * The design decision (docs/plans/2026-09-02-dashboard-component-wave-design.md)
 * was: keep the card exactly as it is and put the sky behind it, palette S2,
 * count 4, speed 0.8, on both branches. So these tests pin two things: that
 * every branch — loading, first run, pending invites — sits inside that one
 * SkyHero, and that the card's copy, the invites list, the slug preview and
 * the Create workspace flow read and behave as they did before the sky.
 *
 * SkyHero is mocked: jsdom has no WebGL, and the real one is covered by its
 * own tests. The stub records the props the page hands it.
 */

const skyHero = vi.fn();
vi.mock('@/components/ui/sky-hero', () => ({
  SkyHero: (props: Record<string, unknown> & { children?: React.ReactNode }) => {
    skyHero(props);
    return (
      <div
        data-testid="sky-hero"
        data-palette={String(props.palette)}
        data-count={String(props.count)}
        data-speed={String(props.speed)}
      >
        {props.children}
      </div>
    );
  },
}));

const api = vi.fn();
vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return { ...actual, useApi: () => api };
});

const replace = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace, push: vi.fn() }),
  usePathname: () => '/onboarding',
  useSearchParams: () => new URLSearchParams(),
}));

const refresh = vi.fn(async () => {});
const switchWorkspace = vi.fn();
let loading = false;
let invites: Array<{
  id: string;
  email: string;
  role: 'ADMIN' | 'MEMBER';
  status: 'PENDING';
  createdAt: string;
  workspace?: { id: string; name: string; slug: string; color: string | null };
}> = [];
vi.mock('@/components/workspace-provider', () => ({
  useWorkspace: () => ({
    me: loading ? null : { account: {}, workspaces: [], pendingInvites: invites },
    loading,
    refresh,
    switchWorkspace,
  }),
}));

const { default: OnboardingPage } = await import('@/app/onboarding/page');

const INVITES: typeof invites = [
  {
    id: 'inv-1',
    email: 'dev@example.com',
    role: 'ADMIN',
    status: 'PENDING',
    createdAt: '2026-09-01T00:00:00.000Z',
    workspace: { id: 'ws-1', name: 'Northwind Sales', slug: 'northwind-sales', color: '#0d9488' },
  },
  {
    id: 'inv-2',
    email: 'dev@example.com',
    role: 'MEMBER',
    status: 'PENDING',
    createdAt: '2026-09-01T00:00:00.000Z',
    workspace: { id: 'ws-2', name: 'Acme Support', slug: 'acme-support', color: null },
  },
];

beforeEach(() => {
  loading = false;
  invites = [];
  api.mockReset();
  replace.mockClear();
  refresh.mockClear();
  switchWorkspace.mockClear();
  skyHero.mockClear();
});
afterEach(cleanup);

function sky(): HTMLElement {
  const heroes = screen.getAllByTestId('sky-hero');
  expect(heroes).toHaveLength(1);
  return heroes[0];
}

function expectDecidedSky() {
  const hero = sky();
  expect(hero.dataset.palette).toBe('A0');
  expect(hero.dataset.count).toBe('4');
  expect(hero.dataset.speed).toBe('0.8');
  expect(skyHero).toHaveBeenCalledWith(
    expect.objectContaining({ palette: 'A0', count: 4, speed: 0.8 }),
  );
  return hero;
}

describe('onboarding page: the sky behind the card', () => {
  it('first run renders the card inside a SkyHero with palette S2, count 4, speed 0.8', () => {
    render(<OnboardingPage />);
    const hero = expectDecidedSky();
    const main = within(hero).getByRole('main');
    expect(main.className).toBe(
      'flex min-h-screen flex-col items-center justify-center px-5 py-12',
    );
    expect(within(main).getByText('Pineyard')).toBeTruthy();
    expect(within(main).getByRole('heading', { name: 'Create your workspace' })).toBeTruthy();
    expect(
      within(main).getByText('A workspace holds your agents, campaigns and call history.'),
    ).toBeTruthy();
    expect(within(main).queryByText('Pending invites')).toBeNull();
    expect(within(main).getByLabelText('Workspace name')).toBeTruthy();
    expect(within(main).getByRole('button', { name: 'Create workspace' })).toBeTruthy();
    // nothing of the page escapes the sky
    expect(document.querySelectorAll('main')).toHaveLength(1);
  });

  it('the pending-invites branch renders inside the same S2 sky, card unchanged', () => {
    invites = INVITES;
    render(<OnboardingPage />);
    const hero = expectDecidedSky();
    const main = within(hero).getByRole('main');
    expect(within(main).getByRole('heading', { name: 'Join a workspace' })).toBeTruthy();
    expect(
      within(main).getByText(
        'You have been invited. Accept an invite, or start your own workspace.',
      ),
    ).toBeTruthy();
    expect(within(main).getByText('Pending invites')).toBeTruthy();
    expect(within(main).getByText('Northwind Sales')).toBeTruthy();
    expect(within(main).getByText('Invited as Admin')).toBeTruthy();
    expect(within(main).getByText('Acme Support')).toBeTruthy();
    expect(within(main).getByText('Invited as Member')).toBeTruthy();
    expect(within(main).getAllByRole('button', { name: 'Accept' })).toHaveLength(2);
    expect(within(main).getAllByRole('button', { name: 'Decline' })).toHaveLength(2);
    // the create form stays under the invites
    expect(within(main).getByRole('button', { name: 'Create workspace' })).toBeTruthy();
  });

  it('the loading state sits on the same sky so the backdrop never flashes', () => {
    loading = true;
    render(<OnboardingPage />);
    const hero = expectDecidedSky();
    expect(within(hero).getByText('Loading…')).toBeTruthy();
    expect(screen.queryByRole('heading')).toBeNull();
  });
});

describe('onboarding page: the card still works', () => {
  it('previews the slug as the name is typed', () => {
    render(<OnboardingPage />);
    expect(screen.getByText('workspace')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Workspace name'), {
      target: { value: '  Acme Support & Co.  ' },
    });
    expect(screen.getByText('acme-support-co')).toBeTruthy();
  });

  it('refuses an empty name without calling the API', () => {
    render(<OnboardingPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Create workspace' }));
    expect(screen.getByRole('alert').textContent).toBe('Give your workspace a name.');
    expect(api).not.toHaveBeenCalled();
  });

  it('creates the workspace, refreshes, switches to it and goes home', async () => {
    api.mockResolvedValueOnce({ id: 'ws-new', name: 'Acme Support', slug: 'acme-support' });
    render(<OnboardingPage />);
    fireEvent.change(screen.getByLabelText('Workspace name'), {
      target: { value: ' Acme Support ' },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Create workspace' }));
    });
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/'));
    expect(api).toHaveBeenCalledWith('/api/workspaces', {
      method: 'POST',
      body: { name: 'Acme Support' },
    });
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(switchWorkspace).toHaveBeenCalledWith('ws-new');
  });

  it('shows the API message when creation fails and stays on the page', async () => {
    const { ApiError } = await import('@/lib/api');
    api.mockRejectedValueOnce(new ApiError('CONFLICT', 'Slug already taken', 409));
    render(<OnboardingPage />);
    fireEvent.change(screen.getByLabelText('Workspace name'), { target: { value: 'Acme' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Create workspace' }));
    });
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Slug already taken'));
    expect(replace).not.toHaveBeenCalled();
    expect(switchWorkspace).not.toHaveBeenCalled();
  });

  it('accepts an invite and goes home; declining stays', async () => {
    invites = INVITES;
    api.mockResolvedValue({});
    render(<OnboardingPage />);
    await act(async () => {
      fireEvent.click(screen.getAllByRole('button', { name: 'Decline' })[1]);
    });
    await waitFor(() => expect(api).toHaveBeenCalledWith('/api/invites/inv-2/decline', { method: 'POST' }));
    expect(replace).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(screen.getAllByRole('button', { name: 'Accept' })[0]);
    });
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/'));
    expect(api).toHaveBeenCalledWith('/api/invites/inv-1/accept', { method: 'POST' });
    expect(refresh).toHaveBeenCalledTimes(2);
  });
});

describe('onboarding page: while an answer is in flight', () => {
  /**
   * Declining used to spin the Accept button beside it — the one control the
   * reader did not press — and left every other invite and the create form
   * live, each of which ends by refreshing the same list and navigating.
   */
  it('spins the button that was pressed and holds everything else', async () => {
    invites = INVITES;
    api.mockReturnValue(new Promise(() => {}));
    render(<OnboardingPage />);

    await act(async () => {
      fireEvent.click(screen.getAllByRole('button', { name: 'Decline' })[0]);
    });

    const [accept] = screen.getAllByRole('button', { name: 'Accept' });
    const [decline] = screen.getAllByRole('button', { name: 'Decline' });
    expect(decline.getAttribute('aria-busy')).toBe('true');
    expect(accept.hasAttribute('aria-busy')).toBe(false);
    expect((accept as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getAllByRole('button', { name: 'Accept' })[1] as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect(
      (screen.getByRole('button', { name: 'Create workspace' }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });
});
