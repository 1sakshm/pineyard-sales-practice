import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

/**
 * Where focus is while the switcher is open, and where it goes after.
 *
 * Both claims here are ones a sighted mouse user never notices being broken.
 * Escape dropped focus onto `<body>`, so a keyboard reader who dismissed the
 * picker was returned to the top of the document with their place lost; and
 * Tab from the last row walked into the page behind, which is still rendered
 * and still clickable, with nothing to say they had left.
 */

const WORKSPACE = { id: 'ws-own', name: 'Mine', color: null, role: 'ADMIN', isOwner: true };

vi.mock('@clerk/nextjs', () => ({ useClerk: () => ({ signOut: vi.fn() }) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
const pickerApi = async () => ({
  items: [
    { id: 'ws-acme', name: 'Acme Dental', slug: 'acme', color: null, createdAt: '', isMember: false,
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
    workspaces: [WORKSPACE],
    activeWorkspace: WORKSPACE,
    switching: null,
    switchWorkspace: vi.fn(),
  }),
}));

const { WorkspaceSwitcher } = await import('@/components/shell/workspace-switcher');

const trigger = () => screen.getByRole('button', { expanded: false });

/** Opens the picker from a focused trigger, the way a keyboard reader does. */
async function openPicker() {
  render(<WorkspaceSwitcher />);
  trigger().focus();
  fireEvent.click(trigger());
  fireEvent.click(screen.getByText('Switch workspace'));
  fireEvent.click(screen.getByText('All accounts…'));
  await act(async () => {});
}

afterEach(() => cleanup());

describe('the switcher dropdown', () => {
  it('hands focus back to the trigger when it is dismissed', async () => {
    await openPicker();
    // The search box takes focus on open, so focus is genuinely inside.
    expect(document.activeElement).toBe(screen.getByRole('searchbox'));

    fireEvent.keyDown(document, { key: 'Escape' });

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger());
  });

  it('cycles Tab from the last row back to the search box', async () => {
    await openPicker();

    const row = screen.getByRole('button', { name: /Acme Dental/ });
    row.focus();
    fireEvent.keyDown(document, { key: 'Tab' });

    expect(document.activeElement).toBe(screen.getByRole('searchbox'));
  });

  it('cycles Shift+Tab from the search box back to the last row', async () => {
    await openPicker();

    screen.getByRole('searchbox').focus();
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });

    expect(document.activeElement).toBe(screen.getByRole('button', { name: /Acme Dental/ }));
  });
});
