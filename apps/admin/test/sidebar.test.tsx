import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

/**
 * The nav marks exactly one row.
 *
 * Nesting the two account-write pages under Accounts broke the old
 * `startsWith` rule: on `/accounts/onboard` both Accounts and Onboard customer
 * claimed to be the current page. On a console whose job includes telling the
 * operator which account they are about to write to, two rows claiming to be
 * the page is not a cosmetic problem.
 */

let pathname = '/';
vi.mock('next/navigation', () => ({
  usePathname: () => pathname,
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

const { Sidebar } = await import('@/components/shell/sidebar');

afterEach(cleanup);

function currentPage(at: string): string[] {
  pathname = at;
  render(<Sidebar />);
  return screen
    .getAllByRole('link')
    .filter((link) => link.getAttribute('aria-current') === 'page')
    .map((link) => link.textContent ?? '');
}

describe('Sidebar', () => {
  it.each([
    ['/', ['Overview']],
    ['/accounts', ['Accounts']],
    ['/accounts/abc123', ['Accounts']],
    ['/accounts/onboard', ['Onboard customer']],
    ['/accounts/transfer', ['Transfer account']],
    ['/workspaces/ws-1', ['Workspaces']],
    ['/billing', ['Billing']],
  ])('marks exactly one row on %s', (at, expected) => {
    expect(currentPage(at)).toEqual(expected);
  });

  it('marks Super admin activity as the page on its route', () => {
    expect(currentPage('/super-admin-activity')).toEqual(['Super admin activity']);
    expect(screen.getByRole('link', { name: 'Super admin activity' })).toHaveAttribute(
      'href',
      '/super-admin-activity',
    );
  });

  it('does not mark Overview on every page', () => {
    // `/` is a prefix of everything, so it matches only itself.
    expect(currentPage('/tiers')).toEqual(['Tiers']);
  });

  it('offers both account-write pages', () => {
    pathname = '/accounts';
    render(<Sidebar />);

    expect(screen.getByRole('link', { name: 'Onboard customer' })).toHaveAttribute(
      'href',
      '/accounts/onboard',
    );
    expect(screen.getByRole('link', { name: 'Transfer account' })).toHaveAttribute(
      'href',
      '/accounts/transfer',
    );
  });
});
