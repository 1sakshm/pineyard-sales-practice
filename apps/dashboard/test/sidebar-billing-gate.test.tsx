import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

/**
 * Billing is the first settings entry that is hidden rather than read-only.
 *
 * The other two are shown to every member deliberately: a MEMBER can read the
 * member list and the workspace's numbers, so gating those links would make a
 * readable page unreachable. The billing page has no readable half — every one
 * of its routes is ADMIN and answers a MEMBER with 403 — so a visible link
 * would lead only to a dead end.
 *
 * The third case below is the one that matters: it guards the entries that
 * must stay visible, so somebody following this pattern does not gate them too.
 */

let role: 'ADMIN' | 'MEMBER' = 'ADMIN';
/** No workspace has resolved yet — the state the shell renders in first. */
let signedOut = false;

vi.mock('next/navigation', () => ({ usePathname: () => '/' }));
vi.mock('@/components/shell/workspace-switcher', () => ({
  WorkspaceSwitcher: () => null,
}));
vi.mock('@/components/workspace-provider', () => ({
  useWorkspace: () => ({
    activeWorkspace: signedOut
      ? null
      : { id: 'ws-1', name: 'Acme', role, isOwner: role === 'ADMIN' },
  }),
}));

const { Sidebar } = await import('@/components/shell/sidebar');

const billingLink = () => screen.queryByRole('link', { name: 'Billing' });

afterEach(() => {
  cleanup();
  signedOut = false;
});

describe('the billing nav entry', () => {
  it('is shown to an ADMIN', () => {
    role = 'ADMIN';
    render(<Sidebar />);

    expect(billingLink()?.getAttribute('href')).toBe('/settings/billing');
  });

  it('is hidden from a MEMBER', () => {
    role = 'MEMBER';
    render(<Sidebar />);

    expect(billingLink()).toBeNull();
  });

  it('does not take Members or Phone numbers with it', () => {
    role = 'MEMBER';
    render(<Sidebar />);

    expect(screen.getByRole('link', { name: 'Members' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Phone numbers' })).toBeTruthy();
  });

  // Before a workspace resolves there is no role to gate on, and guessing
  // ADMIN would flash a link the reader may not be entitled to.
  it('is hidden while no workspace is active', () => {
    role = 'ADMIN';
    signedOut = true;
    render(<Sidebar />);

    expect(billingLink()).toBeNull();
    // With no workspace the voice-agent entries are not drawn at all — the
    // only person who reaches the shell without one is a sales lead, who sees
    // Sales Practice alone. The aside rendering proves the null case reached
    // the component rather than the render failing outright.
    expect(document.querySelector('aside')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Members' })).toBeNull();
  });
});
