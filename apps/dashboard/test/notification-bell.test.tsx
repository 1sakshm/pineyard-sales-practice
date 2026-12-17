import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

/**
 * The bell must reflect the **active workspace only**.
 *
 * This is the claim most easily broken and least reachable by hand: switching
 * workspaces does not navigate, so the bell is never unmounted by it. State
 * left behind stays on screen, and a count request for the workspace the
 * reader just left can resolve afterwards and paint over the new one — the
 * isolation the backend enforces, undone in the browser.
 */

async function settle() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

const activeWorkspace = { current: { id: 'ws-1', name: 'Workspace One' } as { id: string; name: string } | null };
const apiCalls: string[] = [];
const responses: Array<{ promise: Promise<unknown> }> = [];

vi.mock('@clerk/nextjs', () => ({
  useAuth: () => ({ getToken: async () => 'token' }),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => {} }),
}));

vi.mock('@/components/workspace-provider', () => ({
  useWorkspace: () => ({ activeWorkspace: activeWorkspace.current }),
}));

const stableApi = async (path: string) => {
  apiCalls.push(path);
  const next = responses.shift();
  if (!next) throw new Error(`unexpected call: ${path}`);
  return next.promise;
};

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return { ...actual, useApi: () => stableApi };
});

const { NotificationBell } = await import('@/components/shell/notification-bell');

afterEach(() => {
  cleanup();
  apiCalls.length = 0;
  responses.length = 0;
  activeWorkspace.current = { id: 'ws-1', name: 'Workspace One' };
});

const badge = () => screen.queryByTestId('unread-badge');

const bell = () => screen.getByRole('button', { name: /notifications/i });

function row(id: string, title: string, read: boolean) {
  return { id, type: 't', title, body: `${title} body`, href: null, createdAt: NOW, read, readAt: null };
}

/** Fixed so `relativeTime` has nothing to vary on between runs. */
const NOW = '2026-08-26T00:00:00.000Z';

/** Opens the dropdown and answers the list request it fires. */
async function openWith(rows: ReturnType<typeof row>[]) {
  const list = deferred<unknown>();
  responses.push(list);
  await act(async () => {
    fireEvent.click(bell());
  });
  list.resolve({ notifications: rows, nextCursor: null });
  await settle();
}

describe('notification bell', () => {
  it('shows the unread count for the active workspace', async () => {
    const count = deferred<unknown>();
    responses.push(count);

    render(<NotificationBell />);
    await waitFor(() => expect(apiCalls).toHaveLength(1));
    expect(apiCalls[0]).toContain('/api/workspaces/ws-1/notifications/unread-count');

    count.resolve({ count: 3 });
    await settle();

    expect(badge()?.textContent).toBe('3');
  });

  it('ignores a count that resolves after the workspace changed', async () => {
    const forOne = deferred<unknown>();
    responses.push(forOne);

    const { rerender } = render(<NotificationBell />);
    await waitFor(() => expect(apiCalls).toHaveLength(1));

    activeWorkspace.current = { id: 'ws-2', name: 'Workspace Two' };
    const forTwo = deferred<unknown>();
    responses.push(forTwo);
    await act(async () => {
      rerender(<NotificationBell />);
    });
    await waitFor(() => expect(apiCalls).toHaveLength(2));

    forTwo.resolve({ count: 1 });
    await settle();
    expect(badge()?.textContent).toBe('1');

    // Workspace one's slow answer lands last and must be discarded.
    forOne.resolve({ count: 9 });
    await settle();

    expect(badge()?.textContent).toBe('1');
  });

  it('clears the previous workspace’s badge the moment the workspace changes', async () => {
    const forOne = deferred<unknown>();
    responses.push(forOne);

    const { rerender } = render(<NotificationBell />);
    await waitFor(() => expect(apiCalls).toHaveLength(1));
    forOne.resolve({ count: 7 });
    await settle();
    expect(badge()?.textContent).toBe('7');

    activeWorkspace.current = { id: 'ws-2', name: 'Workspace Two' };
    responses.push(deferred<unknown>()); // ws-2's count, deliberately unresolved
    await act(async () => {
      rerender(<NotificationBell />);
    });

    // Nothing is known about workspace two yet, so nothing is claimed.
    expect(badge()).toBeNull();
  });

  it('shows no badge when the count could not be loaded', async () => {
    // The component logs the failure on purpose; silenced so the suite's
    // output stays pristine and a real unexpected error still stands out.
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const failing = deferred<unknown>();
    responses.push(failing);

    render(<NotificationBell />);
    await waitFor(() => expect(apiCalls).toHaveLength(1));
    failing.resolve(Promise.reject(new Error('network')));
    await settle();

    // Never a zero: "nothing new" is a claim a failed request cannot make.
    expect(badge()).toBeNull();
    expect(logged).toHaveBeenCalled();
    logged.mockRestore();
  });

  it('does not ask for anything when there is no active workspace', async () => {
    activeWorkspace.current = null;

    render(<NotificationBell />);
    await settle();

    expect(apiCalls).toHaveLength(0);
  });

  it('offers "Mark all as read" whenever the badge is non-zero, even if every visible row is read', async () => {
    const count = deferred<unknown>();
    responses.push(count);
    render(<NotificationBell />);
    await waitFor(() => expect(apiCalls).toHaveLength(1));
    count.resolve({ count: 30 });
    await settle();
    expect(badge()?.textContent).toBe('9+');

    // The newest page is read; the unread ones are older than this window —
    // exactly what reading top-down produces.
    await openWith([row('n1', 'newest', true), row('n2', 'next', true)]);

    // Gating this on the page rather than the count strands the reader: the
    // badge says 9+ and nothing on screen can clear it.
    expect(screen.queryByText('Mark all as read')).not.toBeNull();
  });

  it('keeps "Mark all as read" reachable when the list itself failed to load', async () => {
    const count = deferred<unknown>();
    responses.push(count);
    render(<NotificationBell />);
    await waitFor(() => expect(apiCalls).toHaveLength(1));
    count.resolve({ count: 4 });
    await settle();

    const list = deferred<unknown>();
    responses.push(list);
    await act(async () => {
      fireEvent.click(bell());
    });
    list.resolve(Promise.reject(new Error('network')));
    await settle();

    expect(screen.queryByText('Could not load notifications')).not.toBeNull();
    expect(screen.queryByText('Mark all as read')).not.toBeNull();
  });

  it('does not discard notifications that arrived while a failing mark was in flight', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const count = deferred<unknown>();
    responses.push(count);
    render(<NotificationBell />);
    await waitFor(() => expect(apiCalls).toHaveLength(1));
    count.resolve({ count: 1 });
    await settle();

    await openWith([row('a', 'row a', false)]);

    // Click it: the mark goes out and does not answer yet.
    const mark = deferred<unknown>();
    responses.push(mark);
    await act(async () => {
      fireEvent.click(screen.getByText('row a'));
    });

    // Meanwhile the reader closes and reopens, and the refetch brings a new one.
    await act(async () => {
      fireEvent.click(bell());
    });
    await openWith([row('fresh', 'row fresh', false), row('a', 'row a', true)]);
    expect(screen.queryByText('row fresh')).not.toBeNull();

    // Now the original mark fails. Rolling back a whole-array snapshot would
    // take `row fresh` — a real notification the server sent — off the screen.
    mark.resolve(Promise.reject(new Error('network')));
    await settle();

    expect(screen.queryByText('row fresh')).not.toBeNull();
    expect(screen.queryByRole('alert')?.textContent).toMatch(/could not mark/i);
    logged.mockRestore();
  });

  it('does not let a failed mark for the previous workspace alter the new one’s badge', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const one = deferred<unknown>();
    responses.push(one);
    const { rerender } = render(<NotificationBell />);
    await waitFor(() => expect(apiCalls).toHaveLength(1));
    one.resolve({ count: 5 });
    await settle();

    await openWith([row('a', 'row a', false)]);

    const mark = deferred<unknown>();
    responses.push(mark);
    await act(async () => {
      fireEvent.click(screen.getByText('row a'));
    });

    // Switch away before the mark answers.
    activeWorkspace.current = { id: 'ws-2', name: 'Workspace Two' };
    const two = deferred<unknown>();
    responses.push(two);
    await act(async () => {
      rerender(<NotificationBell />);
    });
    two.resolve({ count: 0 });
    await settle();
    expect(badge()).toBeNull();

    // Workspace one's rollback lands last. Unguarded, it adds its row back to
    // workspace two's count and paints a badge for a workspace it never read.
    mark.resolve(Promise.reject(new Error('network')));
    await settle();

    expect(badge()).toBeNull();
    logged.mockRestore();
  });
});
