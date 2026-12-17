import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

/**
 * The Leads entry, and where it sits.
 *
 * Every member reads leads, so the link is never gated. It sits directly after
 * Calls because the two are read together: Calls is every dial, Leads is each
 * person once.
 */

let role: 'ADMIN' | 'MEMBER' = 'ADMIN';

vi.mock('next/navigation', () => ({ usePathname: () => '/' }));
vi.mock('@/components/shell/workspace-switcher', () => ({
  WorkspaceSwitcher: () => null,
}));
vi.mock('@/components/workspace-provider', () => ({
  useWorkspace: () => ({
    activeWorkspace: { id: 'ws-1', name: 'Acme', role, isOwner: role === 'ADMIN' },
  }),
}));

const { Sidebar } = await import('@/components/shell/sidebar');

afterEach(() => {
  cleanup();
  role = 'ADMIN';
});

describe('the leads nav entry', () => {
  it('points at /leads', () => {
    render(<Sidebar />);

    expect(screen.getByRole('link', { name: 'Leads' }).getAttribute('href')).toBe('/leads');
  });

  it('is shown to a MEMBER', () => {
    role = 'MEMBER';
    render(<Sidebar />);

    expect(screen.queryByRole('link', { name: 'Leads' })).toBeTruthy();
  });

  it('sits directly after Calls', () => {
    render(<Sidebar />);

    const hrefs = screen.getAllByRole('link').map((link) => link.getAttribute('href'));
    expect(hrefs.indexOf('/leads')).toBe(hrefs.indexOf('/calls') + 1);
  });
});
