import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

/**
 * Grouping owned workspaces above shared ones reorders the menu, and the digit
 * shortcuts index into that same order. Rendering the groups without moving the
 * shortcuts with them would leave the number printed beside a row selecting a
 * different workspace than pressing that number does — a defect no type check
 * catches and one that only shows up when the account owns a workspace listed
 * after one it does not.
 */

const switchWorkspace = vi.fn();
let isSuperAdmin = false;

const OWNED_FIRST = { id: 'ws-owned', name: 'Mine', color: null, role: 'ADMIN', isOwner: true };
const SHARED = { id: 'ws-shared', name: 'Theirs', color: null, role: 'MEMBER', isOwner: false };

/** Deliberately shared-first, so a correct implementation must reorder. */
const workspaces = [SHARED, OWNED_FIRST];

vi.mock('@clerk/nextjs', () => ({ useClerk: () => ({ signOut: vi.fn() }) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
// The picker searches on mount; it needs a client, not answers. One stable
// function: the picker's effect keys on it, and a fresh one per render loops.
const pickerApi = async () => ({ items: [], page: 1, limit: 20, total: 0 });
vi.mock('@/lib/api', () => ({ useApi: () => pickerApi }));
vi.mock('@/components/workspace-provider', () => ({
  useWorkspace: () => ({
    me: { account: { email: 'someone@example.com', isSuperAdmin } },
    workspaces,
    activeWorkspace: workspaces[0],
    switchWorkspace,
  }),
}));

const { WorkspaceSwitcher } = await import('@/components/shell/workspace-switcher');

/** Opens the trigger, then the "Switch workspace" submenu. */
function openSwitcher() {
  render(<WorkspaceSwitcher />);
  fireEvent.click(screen.getByRole('button', { expanded: false }));
  fireEvent.click(screen.getByText('Switch workspace'));
}

afterEach(() => {
  cleanup();
  switchWorkspace.mockClear();
});

describe('workspace switcher grouping', () => {
  it('lists owned workspaces before shared ones, under their own headings', () => {
    openSwitcher();

    expect(screen.getByRole('group', { name: 'Your workspaces' })).toBeTruthy();
    expect(screen.getByRole('group', { name: 'Shared with you' })).toBeTruthy();

    const names = screen
      .getAllByRole('menuitem')
      .map((el) => el.textContent ?? '')
      .filter((text) => text.includes('Mine') || text.includes('Theirs'));

    expect(names[0]).toContain('Mine');
    expect(names[1]).toContain('Theirs');
  });

  it('makes each digit shortcut select the workspace whose number is shown', () => {
    openSwitcher();

    // "Mine" is rendered first, so it must carry the 1 and answer to it —
    // even though it is second in the unordered input.
    const rows = screen
      .getAllByRole('menuitem')
      .filter((el) => (el.textContent ?? '').match(/Mine|Theirs/));

    expect(rows[0].textContent).toContain('1');
    expect(rows[1].textContent).toContain('2');

    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: '1', bubbles: true }));
    });

    expect(switchWorkspace).toHaveBeenCalledWith(OWNED_FIRST.id);
    expect(switchWorkspace).not.toHaveBeenCalledWith(SHARED.id);
  });

  it('leaves Cmd/Ctrl/Alt+digit to the browser', () => {
    // Cmd+2 is how people reach their second browser tab. Claiming it — and
    // calling preventDefault on it — meant opening the switcher, changing your
    // mind, pressing Cmd+2, and silently landing in a different workspace with
    // everything on screen now scoped to it.
    openSwitcher();

    for (const modifier of ['metaKey', 'ctrlKey', 'altKey'] as const) {
      act(() => {
        document.dispatchEvent(
          new KeyboardEvent('keydown', { key: '1', bubbles: true, [modifier]: true }),
        );
      });
    }

    expect(switchWorkspace).not.toHaveBeenCalled();
  });

  it('offers "All accounts…" only to a super admin', () => {
    isSuperAdmin = false;
    openSwitcher();
    expect(screen.queryByText('All accounts…')).toBeNull();
    cleanup();

    isSuperAdmin = true;
    openSwitcher();
    expect(screen.getByText('All accounts…')).toBeTruthy();
  });

  it('presents the picker as a dialog, not a menu of menu items', async () => {
    isSuperAdmin = true;
    openSwitcher();
    expect(screen.getByRole('menu')).toBeTruthy();
    fireEvent.click(screen.getByText('All accounts…'));
    expect(screen.queryByRole('menu')).toBeNull();
    expect(screen.getByRole('dialog', { name: 'All accounts' })).toBeTruthy();
    expect(screen.getByRole('button', { expanded: true }).getAttribute('aria-haspopup')).toBe('dialog');
    // Let the picker's mount-time search settle inside act.
    await act(async () => {});
  });
});
