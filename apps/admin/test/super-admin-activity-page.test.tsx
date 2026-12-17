import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import type { Page, SuperAdminActionRow } from '@/lib/types';

/**
 * The audit page, against the answers the API actually gives.
 *
 * The one that hurts is a refused filter. `q` is capped at 200 characters by
 * the backend, and staff searching this page are pasting log lines — so the
 * over-long term is not a hypothetical. A 400 escaping an async server
 * component replaces the whole page with the error boundary, and the search box
 * goes with it: the reader is left on a page with no way to correct the search
 * that broke it, short of hand-editing the URL.
 */

const staffFetch = vi.fn();

vi.mock('server-only', () => ({}));
vi.mock('@/lib/staff', () => ({ staffFetch: (...args: unknown[]) => staffFetch(...args) }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

const { ApiError, RouteNotServedError } = await import('@/lib/api');
const ActivityPage = (await import('@/app/(console)/super-admin-activity/page')).default;

const ROW: SuperAdminActionRow = {
  id: 'act-1',
  method: 'POST',
  path: '/api/campaigns',
  status: 200,
  created_at: '2026-09-10T08:30:00.000Z',
  account: { id: 'acc-1', email: 'alice@pineyard.test', name: 'Alice' },
  workspace: { id: 'ws-1', name: 'Moomba Foods', slug: 'moomba-foods' },
};

const PAGE: Page<SuperAdminActionRow> = { items: [ROW], page: 1, limit: 20, total: 1 };

async function renderPage(searchParams: Record<string, string> = {}) {
  render(await ActivityPage({ searchParams: Promise.resolve(searchParams) }));
}

beforeEach(() => {
  cleanup();
  staffFetch.mockReset();
});

describe('the super admin activity page', () => {
  it('lists what the API returned', async () => {
    staffFetch.mockResolvedValue(PAGE);

    await renderPage();

    expect(screen.getByText('alice@pineyard.test')).toBeInTheDocument();
    expect(screen.getByText('Moomba Foods')).toBeInTheDocument();
  });

  /**
   * The zone is named once, in the column header, because this is a table
   * staff read against a log line and against the account page — which renders
   * the same instant in a client component. Both are UTC; a column that does
   * not say so leaves the reader to assume it is theirs.
   */
  it('names the zone its timestamps are in', async () => {
    staffFetch.mockResolvedValue(PAGE);

    await renderPage();

    expect(screen.getByRole('columnheader', { name: /UTC/ })).toBeInTheDocument();
    expect(screen.getByText(/08:30/)).toBeInTheDocument();
  });

  /**
   * A term the API will not accept is a filter that matched nothing, not a
   * broken console. The page has to survive it *with its search box*, because
   * the search box is the only way to type a shorter term.
   */
  it('keeps the page and the search box when the API refuses the search term', async () => {
    staffFetch.mockRejectedValue(
      new ApiError(
        'VALIDATION_ERROR',
        'q: Too big: expected string to have <=200 characters',
        400,
      ),
    );

    await renderPage({ q: 'x'.repeat(201) });

    // The reason is the API's own sentence: the reader is the person who
    // operates that API, and "something went wrong" would not say what to fix.
    expect(screen.getByText(/<=200 characters/)).toBeInTheDocument();
    expect(screen.getByRole('searchbox')).toBeInTheDocument();
    // And a way back to the unfiltered listing without editing the URL — the
    // toolbar's and the empty row's, as on any other filtered view.
    expect(screen.getAllByRole('link', { name: 'Show all activity' })).not.toHaveLength(0);
  });

  /** Only the refused filter is caught. Anything else is a fault, and a fault
   *  belongs on the error boundary rather than under an empty table. */
  it('lets an unrelated failure reach the error boundary', async () => {
    staffFetch.mockRejectedValue(new ApiError('INTERNAL_ERROR', 'Unexpected response.', 500));

    await expect(renderPage({ q: 'alice' })).rejects.toThrow('Unexpected response.');
  });

  it('says the route is unserved rather than showing an empty table', async () => {
    staffFetch.mockRejectedValue(new RouteNotServedError('/api/admin/super-admin-actions'));

    await renderPage();

    expect(screen.getByText('Pending backend')).toBeInTheDocument();
    // Nothing to search when the route is not there at all.
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
  });
});

/**
 * A grant has no actor and a bypassed request has no subject.
 *
 * `accountId` on the audit row means WHO ACTED, and the staff console
 * authenticates with one shared token — so a grant records a null actor
 * rather than naming the account that received the flag, which is what it
 * used to do. Read as an actor, that rendered "alice@pineyard.test" in the Who
 * column of a GRANT row Alice had nothing to do with: the single most
 * privileged operation in the product, attributed to its beneficiary.
 */
describe('a grant row', () => {
  const GRANT: SuperAdminActionRow = {
    id: 'act-2',
    method: 'GRANT',
    path: '/api/admin/accounts/acc-9/super-admin',
    status: 200,
    created_at: '2026-09-10T08:30:00.000Z',
    account: null,
    subject_account: { id: 'acc-9', email: 'bob@pineyard.test', name: 'Bob' },
    workspace: null,
  };

  it('names the account the flag was given to, and does not call it the actor', async () => {
    staffFetch.mockResolvedValue({ items: [GRANT], page: 1, limit: 20, total: 1 });
    await renderPage();

    const row = screen.getByRole('row', { name: /GRANT/ });
    expect(row).toHaveTextContent('bob@pineyard.test');
    // The whole point: it is not presented as something bob@pineyard.test did.
    expect(row).toHaveTextContent(/granted to|to bob@pineyard\.test/i);
  });

  it('renders a null actor without crashing', async () => {
    staffFetch.mockResolvedValue({ items: [GRANT], page: 1, limit: 20, total: 1 });
    await renderPage();
    expect(screen.getByRole('row', { name: /GRANT/ })).toBeInTheDocument();
  });
});
