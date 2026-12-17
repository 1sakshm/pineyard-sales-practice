import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

/**
 * Settings → General: the workspace's name, and the only control in this app
 * that destroys a workspace.
 *
 * `fetch` is the spy rather than `useApi`, following the members page: the
 * PATCH this page sends has never had another caller, so the only thing worth
 * asserting about it is what actually goes on the wire.
 *
 * The claim these tests exist for is the one a green suite cannot see by
 * accident: a 409's `details` is a **sibling** of `error`, not a field inside
 * it. The refusal fixtures below carry a decoy list at `error.details` and the
 * real one at the top level, so an implementation reading the wrong one renders
 * the wrong numbers rather than passing.
 */

const activeWorkspace = {
  current: {
    id: 'ws-1',
    name: 'Workspace One',
    slug: 'workspace-one',
    color: null,
    role: 'ADMIN' as 'ADMIN' | 'MEMBER',
    isOwner: true,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
};

const refresh = vi.fn(async () => {});
const push = vi.fn();
const replace = vi.fn();

// Stable identity on purpose: `useApi()` memoises on `getToken`, and a fresh
// function per render would re-run the page's load effect forever.
const auth = { getToken: async () => 'token' };
vi.mock('@clerk/nextjs', () => ({ useAuth: () => auth }));

vi.mock('@/components/workspace-provider', () => ({
  useWorkspace: () => ({ activeWorkspace: activeWorkspace.current, refresh }),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace }),
}));

vi.mock('next/link', () => ({
  default: ({ children, ...rest }: { children: React.ReactNode }) => <a {...rest}>{children}</a>,
}));

const toast = { success: vi.fn(), danger: vi.fn() };
vi.mock('@/components/ui/toast', () => ({ toast }));

const { default: GeneralPage } = await import('@/app/(dash)/settings/general/page');

type Sent = { url: string; method: string; body: string | undefined };
const sent: Sent[] = [];

/** One handler per request, keyed by `METHOD path`; the campaigns read is
 *  always answered. */
const replies = new Map<string, () => Response>();

function envelope(data: unknown, status = 200) {
  return new Response(JSON.stringify({ success: true, data }), { status });
}

function refusal(code: string, message: string, status = 409) {
  return new Response(JSON.stringify({ success: false, error: { code, message } }), { status });
}

/**
 * A 409 shaped the way the backend actually sends one — `details` beside
 * `error` — with a **decoy** of the same shape nested inside `error`. A reader
 * that reaches for `error.details` gets the decoy, which no assertion here
 * accepts.
 */
function blocked(code: string, message: string, details: unknown, decoy: unknown) {
  return new Response(
    JSON.stringify({ success: false, error: { code, message, details: decoy }, details }),
    { status: 409 },
  );
}

const campaign = (id: string, totalContacts: number) => ({ id, name: id, totalContacts });

beforeEach(() => {
  sent.length = 0;
  replies.clear();
  toast.success.mockReset();
  toast.danger.mockReset();
  refresh.mockClear();
  push.mockClear();
  replace.mockClear();
  activeWorkspace.current = {
    ...activeWorkspace.current,
    name: 'Workspace One',
    role: 'ADMIN',
    isOwner: true,
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const body = typeof init?.body === 'string' ? init.body : undefined;
      sent.push({ url, method, body });
      const path = url.replace(/^https?:\/\/[^/]+/, '');
      const reply = replies.get(`${method} ${path}`);
      if (reply) return reply();
      if (method === 'GET' && path === '/api/workspaces/ws-1/campaigns?include=none') {
        return envelope({ campaigns: [campaign('c-1', 120), campaign('c-2', 33)] });
      }
      throw new Error(`unexpected request: ${method} ${path}`);
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** Renders and lets the counts request settle, so the dialog is never opened
 *  over a half-finished load unless a test wants that. */
async function renderLoaded() {
  render(<GeneralPage />);
  await act(async () => {
    await Promise.resolve();
  });
}

function mutations() {
  return sent.filter((r) => r.method !== 'GET');
}

async function openDialog() {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Delete workspace' }));
  });
  return screen.getByRole('dialog');
}

function typeName(value: string) {
  fireEvent.change(screen.getByLabelText('Type Workspace One to confirm'), {
    target: { value },
  });
}

async function confirm(dialog: HTMLElement) {
  await act(async () => {
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete workspace' }));
  });
}

describe('general page: rename', () => {
  it('PATCHes the trimmed name, refreshes and raises a success toast', async () => {
    replies.set('PATCH /api/workspaces/ws-1', () => envelope({ id: 'ws-1', name: 'Renamed' }));
    await renderLoaded();

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: '  Renamed  ' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    });

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Workspace renamed.'));
    expect(mutations()).toEqual([
      {
        url: 'http://localhost:3001/api/workspaces/ws-1',
        method: 'PATCH',
        body: JSON.stringify({ name: 'Renamed' }),
      },
    ]);
    expect(refresh).toHaveBeenCalled();
    expect(toast.danger).not.toHaveBeenCalled();
  });

  it('carries the server’s sentence into a danger toast and keeps what was typed', async () => {
    replies.set('PATCH /api/workspaces/ws-1', () =>
      refusal('NAME_TAKEN', 'Another workspace already uses that name.', 409),
    );
    await renderLoaded();

    const field = screen.getByLabelText('Name') as HTMLInputElement;
    fireEvent.change(field, { target: { value: 'Acme' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    });

    await waitFor(() =>
      expect(toast.danger).toHaveBeenCalledWith(
        'Rename failed',
        'Another workspace already uses that name.',
      ),
    );
    expect(toast.success).not.toHaveBeenCalled();
    expect(field.value).toBe('Acme');
  });

  /**
   * A landed rename sets the field to the name it SENT, so anything typed
   * while it was in flight was wiped with nothing said. The field is held for
   * the wait instead.
   */
  it('holds the field while the rename is in flight', async () => {
    replies.set('PATCH /api/workspaces/ws-1', (() => new Promise(() => {})) as never);
    await renderLoaded();

    const field = screen.getByLabelText('Name') as HTMLInputElement;
    fireEvent.change(field, { target: { value: 'Renamed' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    });

    expect(field.disabled).toBe(true);
  });

  it('disables Save until the name is actually different, and sends nothing meanwhile', async () => {
    await renderLoaded();
    const save = screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement;

    expect(save.disabled).toBe(true);

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: '   ' } });
    expect(save.disabled).toBe(true);

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Workspace One' } });
    expect(save.disabled).toBe(true);

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Workspace Two' } });
    expect(save.disabled).toBe(false);
    expect(mutations()).toEqual([]);
  });

  it('shows a MEMBER the name as text, with no field and no Save', async () => {
    activeWorkspace.current = { ...activeWorkspace.current, role: 'MEMBER', isOwner: false };
    await renderLoaded();

    expect(screen.queryByLabelText('Name')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    expect(screen.getByText('Only admins can rename this workspace.')).toBeTruthy();
    expect(mutations()).toEqual([]);
  });
});

describe('general page: who may delete', () => {
  it('disables the button for a non-owner admin and says why, rather than hiding it', async () => {
    activeWorkspace.current = { ...activeWorkspace.current, role: 'ADMIN', isOwner: false };
    await renderLoaded();

    const button = screen.getByRole('button', { name: 'Delete workspace' }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(
      screen.getByText('Only the workspace owner can delete this workspace.'),
    ).toBeTruthy();

    // Disabled in fact, not only in appearance: clicking opens nothing.
    await act(async () => {
      fireEvent.click(button);
    });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('leaves it enabled for the owner, with no such line', async () => {
    await renderLoaded();

    const button = screen.getByRole('button', { name: 'Delete workspace' }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    expect(screen.queryByText('Only the workspace owner can delete this workspace.')).toBeNull();
  });
});

describe('general page: the confirm dialog', () => {
  it('gates the confirm button on typing the workspace name exactly', async () => {
    const dialog = await (async () => {
      await renderLoaded();
      return openDialog();
    })();

    const button = within(dialog).getByRole('button', {
      name: 'Delete workspace',
    }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);

    typeName('Workspace');
    expect(button.disabled).toBe(true);

    typeName('workspace one');
    expect(button.disabled).toBe(true);

    typeName('  Workspace One  ');
    expect(button.disabled).toBe(false);

    expect(mutations()).toEqual([]);
  });

  it('counts campaigns and contacts from the campaigns endpoint, and says This is permanent', async () => {
    await renderLoaded();
    const dialog = await openDialog();

    expect(within(dialog).getByText('2 campaigns')).toBeTruthy();
    expect(within(dialog).getByText('153 contacts')).toBeTruthy();
    expect(within(dialog).getByText('This is permanent.')).toBeTruthy();

    // One read, reused — the dialog adds no endpoint of its own.
    expect(sent.filter((r) => r.method === 'GET')).toHaveLength(1);
  });

  it('says the count could not be read rather than drawing zeroes', async () => {
    replies.set('GET /api/workspaces/ws-1/campaigns?include=none', () =>
      refusal('INTERNAL_ERROR', 'Campaigns are unavailable right now.', 500),
    );
    await renderLoaded();
    const dialog = await openDialog();

    expect(within(dialog).getByText('Campaigns are unavailable right now.')).toBeTruthy();
    expect(within(dialog).queryByText('0 campaigns')).toBeNull();
    expect(within(dialog).queryByText('0 contacts')).toBeNull();
  });
});

describe('general page: a refused delete', () => {
  it('renders the server sentence and the numbers from `details`, and stays open', async () => {
    replies.set('DELETE /api/workspaces/ws-1', () =>
      blocked(
        'WORKSPACE_HAS_PHONE_NUMBERS',
        'This workspace still rents 2 phone numbers. Release them from Settings → Phone numbers first.',
        { phoneNumbers: [{ id: 'pn-1', did: '+919000000001' }, { id: 'pn-2', did: '+919000000002' }] },
        { phoneNumbers: [{ id: 'decoy', did: '+10000000000' }] },
      ),
    );
    await renderLoaded();
    const dialog = await openDialog();
    typeName('Workspace One');
    await confirm(dialog);

    const still = await screen.findByRole('dialog');
    expect(
      within(still).getByText(
        'This workspace still rents 2 phone numbers. Release them from Settings → Phone numbers first.',
      ),
    ).toBeTruthy();
    expect(within(still).getByText('+919000000001')).toBeTruthy();
    expect(within(still).getByText('+919000000002')).toBeTruthy();
    expect(within(still).queryByText('+10000000000')).toBeNull();

    const link = within(still).getByRole('link', { name: 'Release them in Phone numbers' });
    expect(link.getAttribute('href')).toBe('/settings/phone-numbers');

    expect(refresh).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('links each live campaign named in `details`', async () => {
    replies.set('DELETE /api/workspaces/ws-1', () =>
      blocked(
        'WORKSPACE_HAS_LIVE_CAMPAIGNS',
        '2 campaigns are running or scheduled to start. Stop them first.',
        {
          campaigns: [
            { id: 'cmp-a', name: 'Spring outreach', status: 'RUNNING' },
            { id: 'cmp-b', name: 'Renewals', status: 'SCHEDULED' },
          ],
        },
        { campaigns: [{ id: 'decoy', name: 'Decoy campaign', status: 'RUNNING' }] },
      ),
    );
    await renderLoaded();
    const dialog = await openDialog();
    typeName('Workspace One');
    await confirm(dialog);

    const still = await screen.findByRole('dialog');
    expect(
      within(still).getByText('2 campaigns are running or scheduled to start. Stop them first.'),
    ).toBeTruthy();
    expect(
      within(still).getByRole('link', { name: 'Spring outreach' }).getAttribute('href'),
    ).toBe('/campaigns/cmp-a');
    expect(within(still).getByRole('link', { name: 'Renewals' }).getAttribute('href')).toBe(
      '/campaigns/cmp-b',
    );
    expect(within(still).queryByText('Decoy campaign')).toBeNull();
  });

  it('renders a refusal that carries only a count as the server’s sentence', async () => {
    replies.set('DELETE /api/workspaces/ws-1', () =>
      blocked(
        'WORKSPACE_HAS_CALLS_IN_FLIGHT',
        '3 calls are still connected. Wait for them to finish, then try again.',
        { inFlight: 3 },
        { inFlight: 99 },
      ),
    );
    await renderLoaded();
    const dialog = await openDialog();
    typeName('Workspace One');
    await confirm(dialog);

    const still = await screen.findByRole('dialog');
    expect(
      within(still).getByText('3 calls are still connected. Wait for them to finish, then try again.'),
    ).toBeTruthy();
    expect(refresh).not.toHaveBeenCalled();
  });

  it('reports an unexpected failure inside the dialog too', async () => {
    replies.set('DELETE /api/workspaces/ws-1', () =>
      refusal('INTERNAL_ERROR', 'Something went wrong deleting this workspace.', 500),
    );
    await renderLoaded();
    const dialog = await openDialog();
    typeName('Workspace One');
    await confirm(dialog);

    const still = await screen.findByRole('dialog');
    expect(
      within(still).getByText('Something went wrong deleting this workspace.'),
    ).toBeTruthy();
    expect(refresh).not.toHaveBeenCalled();
  });
});

describe('general page: a successful delete', () => {
  it('says the workspace is being deleted while the request is in flight', async () => {
    replies.set('DELETE /api/workspaces/ws-1', (() => new Promise(() => {})) as never);
    await renderLoaded();
    const dialog = await openDialog();
    typeName('Workspace One');
    await confirm(dialog);

    expect(within(dialog).getByRole('status').textContent).toMatch(/deleting the workspace/i);
  });

  it('DELETEs once, refreshes, closes the dialog and navigates nowhere', async () => {
    replies.set('DELETE /api/workspaces/ws-1', () => envelope({ id: 'ws-1' }));
    await renderLoaded();
    const dialog = await openDialog();
    typeName('Workspace One');
    await confirm(dialog);

    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    expect(mutations()).toEqual([
      { url: 'http://localhost:3001/api/workspaces/ws-1', method: 'DELETE', body: undefined },
    ]);
    expect(toast.success).toHaveBeenCalledWith('Workspace One has been deleted.');
    expect(screen.queryByRole('dialog')).toBeNull();

    // The provider picks the next workspace, or sends the reader to
    // /onboarding. A redirect from this page would be a second opinion racing
    // that one.
    expect(push).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
  });
});
