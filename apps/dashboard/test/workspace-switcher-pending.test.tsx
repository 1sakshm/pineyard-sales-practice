import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

/**
 * What the switcher does between the click and the switch.
 *
 * An own workspace is already in hand and switches within the render, so
 * closing on the click is the truth. A foreign one is a request with a 20
 * second ceiling behind it, and closing on that click told the operator it was
 * done. They went back to reading the page they were on — a customer's, which
 * then swapped underneath them seconds later — or the switch failed and the
 * toast saying so arrived over a menu that had already gone, nowhere near
 * where they were looking.
 */

const OWN = { id: 'ws-own', name: 'Mine', color: null, role: 'ADMIN', isOwner: true };
const ACME = { id: 'ws-acme', name: 'Acme Dental', color: null, role: 'ADMIN', isOwner: true };

let activeWorkspace = OWN;
let switching: string | null = null;

/** As much of the provider's `switchWorkspace` as the switcher can observe. */
const switchWorkspace = vi.fn((id: string) => {
  // An own workspace lands in the same render; a foreign one is marked
  // pending before its request goes out, and stays that way until it answers.
  if (id === OWN.id) activeWorkspace = OWN;
  else switching = id;
});

vi.mock('@clerk/nextjs', () => ({ useClerk: () => ({ signOut: vi.fn() }) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
// One stable function: the picker's effect keys on it, and a fresh one loops.
const pickerApi = async () => ({
  items: [
    { id: ACME.id, name: ACME.name, slug: 'acme', color: null, createdAt: '', isMember: false,
      account: { id: 'a1', email: 'owner@acme.test', name: 'Owner' } },
  ],
  page: 1,
  limit: 20,
  total: 1,
});
vi.mock('@/lib/api', () => ({ useApi: () => pickerApi }));
vi.mock('@/components/workspace-provider', () => ({
  useWorkspace: () => ({
    me: { account: { email: 'staff@pineyard.test', isSuperAdmin: true } },
    workspaces: [OWN],
    activeWorkspace,
    switching,
    switchWorkspace,
  }),
}));

const { WorkspaceSwitcher } = await import('@/components/shell/workspace-switcher');

/** Trigger → "Switch workspace" → "All accounts…", with the search settled. */
async function openPicker() {
  const view = render(<WorkspaceSwitcher />);
  fireEvent.click(screen.getByRole('button', { expanded: false }));
  fireEvent.click(screen.getByText('Switch workspace'));
  fireEvent.click(screen.getByText('All accounts…'));
  await act(async () => {});
  return view;
}

const row = () => screen.getByRole('button', { name: /Acme Dental/ });

afterEach(() => {
  cleanup();
  switchWorkspace.mockClear();
  activeWorkspace = OWN;
  switching = null;
});

describe('picking a foreign workspace', () => {
  it('holds the picker open, with the row marked, while it is in flight', async () => {
    await openPicker();

    fireEvent.click(screen.getByText('Acme Dental'));

    expect(switchWorkspace).toHaveBeenCalledWith(ACME.id);
    expect(screen.getByRole('dialog', { name: 'All accounts' })).toBeTruthy();
    expect(row().getAttribute('aria-busy')).toBe('true');
    expect(screen.getByText('Opening…')).toBeTruthy();
  });

  it('closes once the switch has actually landed', async () => {
    const { rerender } = await openPicker();
    fireEvent.click(screen.getByText('Acme Dental'));
    expect(screen.getByRole('dialog', { name: 'All accounts' })).toBeTruthy();

    switching = null;
    activeWorkspace = ACME;
    rerender(<WorkspaceSwitcher />);

    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('stays open when the switch fails, where the toast will be read', async () => {
    const { rerender } = await openPicker();
    fireEvent.click(screen.getByText('Acme Dental'));

    // Answered, and the active workspace did not move: it failed.
    switching = null;
    rerender(<WorkspaceSwitcher />);

    expect(screen.getByRole('dialog', { name: 'All accounts' })).toBeTruthy();
    expect(row().getAttribute('aria-busy')).toBe('false');
    expect(screen.queryByText('Opening…')).toBeNull();
  });
});

describe('picking an own workspace', () => {
  it('closes at once, because there is nothing to wait for', () => {
    render(<WorkspaceSwitcher />);
    fireEvent.click(screen.getByRole('button', { expanded: false }));
    fireEvent.click(screen.getByText('Switch workspace'));

    fireEvent.click(screen.getByRole('menuitem', { name: /Mine/ }));

    expect(switchWorkspace).toHaveBeenCalledWith(OWN.id);
    expect(screen.queryByRole('menu')).toBeNull();
  });
});
