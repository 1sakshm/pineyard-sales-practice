import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

/**
 * The members page, whose feedback channel after invite, revoke, remove and
 * a role change is a HeroUI Toast rather than an inline notice. A failed
 * load is the exception: it stays on the page with a way to try again, since
 * a toast would fade and leave nothing under the header.
 *
 * `fetch` is the spy here, not `useApi`: the requests the page sends are
 * meant to be byte-identical to what shipped before the toast, and only the
 * wire shows that. The toast helper is mocked so a test reads the sentence
 * the page chose without React Aria's region in the way.
 */

const activeWorkspace = {
  current: {
    id: 'ws-1',
    name: 'Workspace One',
    role: 'ADMIN' as 'ADMIN' | 'MEMBER',
    slug: 'workspace-one',
    color: null,
    isOwner: true,
    createdAt: '2026-01-01T00:00:00.000Z',
  },
};

const me = {
  account: {
    id: 'acc-self',
    email: 'self@acme.example',
    name: 'Self Person',
    imageUrl: null,
    credits: '0',
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  workspaces: [],
  pendingInvites: [],
};

const refreshMe = vi.fn(async () => {});
const replace = vi.fn();

// Stable identity on purpose: `useApi()` memoises on `getToken`, and a fresh
// function per render would re-run the page's load effect forever.
const auth = { getToken: async () => 'token' };
vi.mock('@clerk/nextjs', () => ({
  useAuth: () => auth,
}));

vi.mock('@/components/workspace-provider', () => ({
  useWorkspace: () => ({ activeWorkspace: activeWorkspace.current, me, refresh: refreshMe }),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace }),
}));

const toast = { success: vi.fn(), danger: vi.fn() };
vi.mock('@/components/ui/toast', () => ({ toast }));

const { default: MembersPage } = await import('@/app/(dash)/settings/members/page');

type Sent = { url: string; method: string; body: string | undefined };
const sent: Sent[] = [];

/** One handler per request, keyed by `METHOD path`; GET members is always answered. */
const replies = new Map<string, () => Response>();

function envelope(data: unknown, status = 200) {
  return new Response(JSON.stringify({ success: true, data }), { status });
}

function refusal(code: string, message: string, status = 409) {
  return new Response(JSON.stringify({ success: false, error: { code, message } }), { status });
}

const members = {
  members: [
    {
      id: 'm-self',
      role: 'ADMIN',
      isOwner: true,
      createdAt: '2026-01-01T00:00:00.000Z',
      account: { id: 'acc-self', email: 'self@acme.example', name: 'Self Person', imageUrl: null },
    },
    {
      id: 'm-priya',
      role: 'MEMBER',
      isOwner: false,
      createdAt: '2026-01-02T00:00:00.000Z',
      account: { id: 'acc-priya', email: 'priya@acme.example', name: 'Priya Shah', imageUrl: null },
    },
  ],
  pendingInvites: [
    {
      id: 'inv-1',
      email: 'pending@acme.example',
      role: 'MEMBER',
      status: 'PENDING',
      createdAt: '2026-01-03T00:00:00.000Z',
    },
  ],
};

beforeEach(() => {
  sent.length = 0;
  replies.clear();
  toast.success.mockReset();
  toast.danger.mockReset();
  refreshMe.mockClear();
  replace.mockClear();
  activeWorkspace.current = { ...activeWorkspace.current, role: 'ADMIN', isOwner: true };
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
      if (method === 'GET' && path === '/api/workspaces/ws-1/members') return envelope(members);
      throw new Error(`unexpected request: ${method} ${path}`);
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function renderLoaded() {
  render(<MembersPage />);
  await screen.findByText('Priya Shah');
}

function mutations() {
  return sent.filter((r) => r.method !== 'GET');
}

describe('members page: invite', () => {
  it('sends the invite as before, clears the form and raises a success toast', async () => {
    replies.set('POST /api/workspaces/ws-1/invites', () => envelope({ id: 'inv-2' }));
    await renderLoaded();

    const email = screen.getByLabelText('Email address') as HTMLInputElement;
    fireEvent.change(email, { target: { value: '  new@acme.example ' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Send invite' }));
    });

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Invited new@acme.example.'));
    expect(toast.danger).not.toHaveBeenCalled();
    expect(email.value).toBe('');
    expect(mutations()).toEqual([
      {
        url: 'http://localhost:3001/api/workspaces/ws-1/invites',
        method: 'POST',
        body: JSON.stringify({ email: 'new@acme.example', role: 'MEMBER' }),
      },
    ]);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('carries the server’s sentence into a danger toast and keeps the form', async () => {
    replies.set('POST /api/workspaces/ws-1/invites', () =>
      refusal('ALREADY_MEMBER', 'That person is already a member of this workspace.'),
    );
    await renderLoaded();

    const email = screen.getByLabelText('Email address') as HTMLInputElement;
    fireEvent.change(email, { target: { value: 'priya@acme.example' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Send invite' }));
    });

    await waitFor(() =>
      expect(toast.danger).toHaveBeenCalledWith(
        'Invite failed',
        'That person is already a member of this workspace.',
      ),
    );
    expect(toast.success).not.toHaveBeenCalled();
    expect(email.value).toBe('priya@acme.example');
    expect(screen.queryByRole('status')).toBeNull();
  });

  /** A landed invite clears the form, so an address typed while it was in
   *  flight would vanish with nothing said. The form is held instead. */
  it('holds the form while the invite is in flight', async () => {
    replies.set('POST /api/workspaces/ws-1/invites', (() => new Promise(() => {})) as never);
    await renderLoaded();

    const email = screen.getByLabelText('Email address') as HTMLInputElement;
    fireEvent.change(email, { target: { value: 'new@acme.example' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Send invite' }));
    });

    expect(email.disabled).toBe(true);
    expect((screen.getByLabelText('Role') as HTMLSelectElement).disabled).toBe(true);
  });

  it('keeps the role select native', async () => {
    await renderLoaded();
    const role = screen.getByLabelText('Role');
    expect(role.tagName).toBe('SELECT');
    expect(Array.from((role as HTMLSelectElement).options).map((o) => o.value)).toEqual([
      'MEMBER',
      'ADMIN',
    ]);
  });
});

describe('members page: revoke, remove, role', () => {
  it('revokes the invite and raises a success toast', async () => {
    replies.set('DELETE /api/workspaces/ws-1/invites/inv-1', () => envelope(null));
    await renderLoaded();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Revoke' }));
    });
    // Nothing is sent until the confirmation is accepted.
    expect(mutations()).toEqual([]);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Revoke invite' }));
    });

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Invite revoked.'));
    expect(mutations()).toEqual([
      { url: 'http://localhost:3001/api/workspaces/ws-1/invites/inv-1', method: 'DELETE', body: undefined },
    ]);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('removes the member and raises a success toast', async () => {
    replies.set('DELETE /api/workspaces/ws-1/members/m-priya', () => envelope(null));
    await renderLoaded();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    });
    expect(mutations()).toEqual([]);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Remove member' }));
    });

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Member removed.'));
    expect(mutations()).toEqual([
      { url: 'http://localhost:3001/api/workspaces/ws-1/members/m-priya', method: 'DELETE', body: undefined },
    ]);
  });

  /** Every row action ends by re-reading the list; two in flight race
   *  each other for it, and the second press used to steal the first's
   *  spinner. One at a time. */
  it('holds every other row action while one is in flight', async () => {
    replies.set('DELETE /api/workspaces/ws-1/invites/inv-1', (() => new Promise(() => {})) as never);
    await renderLoaded();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Revoke' }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Revoke invite' }));
    });

    expect((screen.getByRole('button', { name: 'Remove' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect(
      (screen.getByLabelText('Role for priya@acme.example') as HTMLSelectElement).disabled,
    ).toBe(true);
  });

  it('keeps the confirmation open with the server’s sentence when a removal is refused', async () => {
    replies.set('DELETE /api/workspaces/ws-1/members/m-priya', () =>
      refusal('CANNOT_MODIFY_OWNER', 'The owner cannot be removed.', 403),
    );
    await renderLoaded();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Remove member' }));
    });

    await waitFor(() => expect(screen.getByText('The owner cannot be removed.')).toBeTruthy());
    expect(screen.getByRole('button', { name: 'Remove member' })).toBeTruthy();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('sends nothing when the confirmation is cancelled', async () => {
    await renderLoaded();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    });

    expect(mutations()).toEqual([]);
    expect(screen.queryByRole('button', { name: 'Remove member' })).toBeNull();
  });

  it('changes a role through the native select and raises a success toast', async () => {
    replies.set('PATCH /api/workspaces/ws-1/members/m-priya', () => envelope(null));
    await renderLoaded();

    const role = screen.getByLabelText('Role for priya@acme.example');
    expect(role.tagName).toBe('SELECT');
    await act(async () => {
      fireEvent.change(role, { target: { value: 'ADMIN' } });
    });

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Role updated.'));
    expect(mutations()).toEqual([
      {
        url: 'http://localhost:3001/api/workspaces/ws-1/members/m-priya',
        method: 'PATCH',
        body: JSON.stringify({ role: 'ADMIN' }),
      },
    ]);
  });
});

describe('members page: a failed load', () => {
  it('shows an inline panel with the server’s sentence and no toast', async () => {
    replies.set('GET /api/workspaces/ws-1/members', () =>
      refusal('INTERNAL_ERROR', 'The members list is unavailable right now.', 500),
    );
    render(<MembersPage />);

    await screen.findByText('Could not load members');
    expect(screen.getByText('The members list is unavailable right now.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
    expect(screen.queryByText('Priya Shah')).toBeNull();
    expect(screen.queryByText('pending@acme.example')).toBeNull();
    expect(toast.danger).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('shows the client’s own sentence when the backend could not be reached', async () => {
    replies.set('GET /api/workspaces/ws-1/members', () => {
      throw new TypeError('Failed to fetch');
    });
    render(<MembersPage />);

    await screen.findByText('Could not load members');
    expect(screen.getByText(/Could not reach the API/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
    expect(toast.danger).not.toHaveBeenCalled();
  });

  it('refetches on Try again and replaces the panel with the list', async () => {
    replies.set('GET /api/workspaces/ws-1/members', () => {
      // Fail once; the retry is answered by the default handler.
      replies.delete('GET /api/workspaces/ws-1/members');
      return refusal('INTERNAL_ERROR', 'The members list is unavailable right now.', 500);
    });
    render(<MembersPage />);
    await screen.findByText('Could not load members');
    const loads = () => sent.filter((r) => r.method === 'GET').length;
    expect(loads()).toBe(1);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    });

    await screen.findByText('Priya Shah');
    expect(loads()).toBe(2);
    expect(screen.queryByText('Could not load members')).toBeNull();
    expect(screen.getByText('pending@acme.example')).toBeTruthy();
    expect(toast.danger).not.toHaveBeenCalled();
  });
});

describe('members page: MEMBER view', () => {
  it('shows names and roles as text with no form, no selects and no notice', async () => {
    activeWorkspace.current = { ...activeWorkspace.current, role: 'MEMBER', isOwner: false };
    await renderLoaded();

    expect(screen.getByText('People with access to this workspace. Only admins can make changes.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Send invite' })).toBeNull();
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Revoke' })).toBeNull();
    expect(screen.queryByText('pending@acme.example')).toBeNull();
    const priyaRow = screen.getByText('Priya Shah').closest('tr')!;
    expect(within(priyaRow).getByText('Member')).toBeTruthy();
    expect(screen.queryByRole('status')).toBeNull();
    expect(mutations()).toEqual([]);
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.danger).not.toHaveBeenCalled();
  });
});
