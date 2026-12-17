import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import type { AccountDetail } from '@/lib/types';

/**
 * The Super admin section of the account page, rendered against the payload the
 * backend actually sent.
 *
 * This console deploys on Vercel ahead of the backend on Render routinely, so
 * "the field is absent" is an ordinary Tuesday rather than a corrupt response.
 * An absent flag must not be rendered as `false`: "this account has the same
 * access as any customer" is a confident claim about platform-wide permissions,
 * and an API that did not send the field is not in a position to make it.
 */

const staffFetch = vi.fn();

vi.mock('server-only', () => ({}));
vi.mock('@/lib/staff', () => ({ staffFetch: (...args: unknown[]) => staffFetch(...args) }));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('notFound');
  },
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));

const { RouteNotServedError } = await import('@/lib/api');
const AccountPage = (await import('@/app/(console)/accounts/[id]/page')).default;

const ACCOUNT: AccountDetail = {
  id: 'acc-1',
  clerk_user_id: 'user_123',
  email: 'alice@pineyard.test',
  name: 'Alice',
  image_url: null,
  credits: '1200',
  workspace_count: 0,
  membership_count: 0,
  is_super_admin: false,
  created_at: '2026-01-01T00:00:00.000Z',
  owned_workspaces: [],
  memberships: [],
  recent_transactions: [],
};

/** The tier routes are answered as unserved so the page renders in one shape
 *  regardless; this file is about the account payload alone. */
function serve(account: Partial<AccountDetail>) {
  staffFetch.mockImplementation(async (path: string) => {
    if (path === '/api/admin/accounts/acc-1') return { ...ACCOUNT, ...account };
    throw new RouteNotServedError(path);
  });
}

async function renderPage() {
  render(await AccountPage({ params: Promise.resolve({ id: 'acc-1' }) }));
}

beforeEach(() => {
  cleanup();
  staffFetch.mockReset();
});

describe('the account page’s Super admin section', () => {
  it('claims nothing about permissions when the backend did not send the flag', async () => {
    // An older backend: `is_super_admin` is simply not in the payload.
    const withoutTheFlag: AccountDetail = { ...ACCOUNT };
    delete withoutTheFlag.is_super_admin;
    staffFetch.mockImplementation(async (path: string) => {
      if (path === '/api/admin/accounts/acc-1') return withoutTheFlag;
      throw new RouteNotServedError(path);
    });

    await renderPage();

    expect(
      screen.queryByText('This account has the same access as any customer.'),
    ).not.toBeInTheDocument();
    // And no control offering to grant a flag whose current value is unknown.
    expect(screen.queryByRole('button', { name: 'Grant super admin' })).not.toBeInTheDocument();
    expect(screen.getByText(/has no .*is_super_admin/)).toBeInTheDocument();
  });

  it('renders the form when the backend did send the flag', async () => {
    serve({ is_super_admin: false });

    await renderPage();

    expect(
      screen.getByText('This account has the same access as any customer.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Grant super admin' })).toBeInTheDocument();
  });

  it('renders the granted state when the flag is on', async () => {
    serve({ is_super_admin: true, super_admin_granted_at: '2026-09-10T08:30:00.000Z' });

    await renderPage();

    expect(screen.getByText('super admin')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Revoke' })).toBeInTheDocument();
  });
});
