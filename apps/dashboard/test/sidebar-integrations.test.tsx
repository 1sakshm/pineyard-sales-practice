import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

/**
 * The Integrations entry, and where it sits.
 *
 * It is deliberately **not** `adminOnly`. Connecting and disconnecting are
 * ADMIN actions, but *what is connected* is a fact a MEMBER needs: the agent
 * tools tab points at this page to explain why a tool has no connection
 * behind it, and a hidden link would send them to a page they cannot reach.
 * The page itself withholds the controls; the link is not the gate.
 *
 * The position is asserted because it is the ordering the reader learns —
 * the workspace's own settings, then what it has rented or connected, then
 * money — and a nav entry appended to the end would quietly break it.
 */

let role: 'ADMIN' | 'MEMBER' = 'ADMIN';
let pathname = '/';

vi.mock('next/navigation', () => ({ usePathname: () => pathname }));
vi.mock('@/components/shell/workspace-switcher', () => ({
  WorkspaceSwitcher: () => null,
}));
vi.mock('@/components/workspace-provider', () => ({
  useWorkspace: () => ({
    activeWorkspace: { id: 'ws-1', name: 'Acme', role, isOwner: role === 'ADMIN' },
  }),
}));

const { Sidebar } = await import('@/components/shell/sidebar');

const integrationsLink = () => screen.queryByRole('link', { name: 'Integrations' });

afterEach(() => {
  cleanup();
  role = 'ADMIN';
  pathname = '/';
});

describe('the integrations nav entry', () => {
  it('points at the settings page', () => {
    render(<Sidebar />);

    expect(integrationsLink()?.getAttribute('href')).toBe('/settings/integrations');
  });

  it('is shown to a MEMBER, who may read what is connected', () => {
    role = 'MEMBER';
    render(<Sidebar />);

    expect(integrationsLink()).toBeTruthy();
  });

  it('sits between Phone numbers and API keys', () => {
    render(<Sidebar />);

    const settings = screen
      .getAllByRole('link')
      .map((link) => link.getAttribute('href'))
      .filter((href): href is string => Boolean(href?.startsWith('/settings/')));

    expect(settings).toEqual([
      '/settings/general',
      '/settings/members',
      '/settings/phone-numbers',
      '/settings/integrations',
      '/settings/api-keys',
      '/settings/billing',
    ]);
  });

  it('is the one current page while the reader is on it', () => {
    pathname = '/settings/integrations';
    render(<Sidebar />);

    expect(integrationsLink()?.getAttribute('aria-current')).toBe('page');
    const current = screen
      .getAllByRole('link')
      .filter((link) => link.getAttribute('aria-current') === 'page');
    expect(current).toHaveLength(1);
  });

  it('is not current on a neighbouring settings page', () => {
    pathname = '/settings/billing';
    render(<Sidebar />);

    expect(integrationsLink()?.getAttribute('aria-current')).toBeNull();
  });
});

/**
 * API keys is `adminOnly`, like Billing and for the same reason: every route
 * the page reads is ADMIN and answers a MEMBER with 403, so a visible link
 * would lead only to a refusal.
 */
describe('the API keys nav entry', () => {
  const apiKeysLink = () => screen.queryByRole('link', { name: 'API keys' });

  it('points at the settings page for an ADMIN', () => {
    render(<Sidebar />);

    expect(apiKeysLink()?.getAttribute('href')).toBe('/settings/api-keys');
  });

  it('is hidden from a MEMBER', () => {
    role = 'MEMBER';
    render(<Sidebar />);

    expect(apiKeysLink()).toBeNull();
  });
});
