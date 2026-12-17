import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';

const ITEMS = [
  { id: 'ws-1', name: 'Dental', slug: 'dental', color: null, createdAt: '', isMember: false,
    account: { id: 'a1', email: 'alice@pineyard.test', name: 'Alice' } },
  { id: 'ws-2', name: 'Garage', slug: 'garage', color: null, createdAt: '', isMember: true,
    account: { id: 'a2', email: 'bob@pineyard.test', name: null } },
];
/** When set, the next fetch waits for the test to resolve it. */
let hold: ((page: unknown) => void) | null = null;
/** Queries whose search must fail, by the `q=` value the picker sends. */
const failing = new Set<string>();
const api = vi.fn(async (path: string, init?: { signal?: AbortSignal }) => {
  // As `useApi` does: an abort the caller asked for comes back raw.
  if (init?.signal?.aborted) throw new Error('aborted');
  const q = new URLSearchParams(path.slice(path.indexOf('?') + 1)).get('q') ?? '';
  if (failing.has(q)) throw new Error('search exploded');
  const page = { items: ITEMS, page: 1, limit: 20, total: 2, _path: path };
  if (hold === null) return page;
  return new Promise((resolve) => { hold = resolve; });
});
vi.mock('@/lib/api', () => ({ useApi: () => api }));

const { SuperAdminPicker } = await import('@/components/shell/super-admin-picker');

afterEach(() => {
  cleanup();
  api.mockClear();
  hold = null;
  failing.clear();
});

describe('the super admin picker', () => {
  it('lists results grouped under the owner email and picks one', async () => {
    const onPick = vi.fn();
    render(<SuperAdminPicker onPick={onPick} onClose={vi.fn()} />);

    await screen.findByText('Dental');
    expect(screen.getByText('alice@pineyard.test')).toBeTruthy();
    expect(screen.getByText('bob@pineyard.test')).toBeTruthy();
    expect(screen.getByText('member')).toBeTruthy();

    fireEvent.click(screen.getByText('Dental'));
    expect(onPick).toHaveBeenCalledWith('ws-1');
  });

  it('sends the typed query after a pause', async () => {
    vi.useFakeTimers();
    try {
      render(<SuperAdminPicker onPick={vi.fn()} onClose={vi.fn()} />);
      fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'dent' } });
      // The timer sets state; act flushes the re-render and the effect it fires.
      await act(() => vi.advanceTimersByTimeAsync(300));
      expect(api).toHaveBeenLastCalledWith('/api/super-admin/workspaces?q=dent&limit=20', {
        signal: expect.any(AbortSignal),
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('picks the first result on Enter', async () => {
    const onPick = vi.fn();
    render(<SuperAdminPicker onPick={onPick} onClose={vi.fn()} />);
    await screen.findByText('Dental');

    fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'Enter' });
    expect(onPick).toHaveBeenCalledWith('ws-1');
  });

  it('ignores Enter until the typed query has been searched', async () => {
    vi.useFakeTimers();
    try {
      const onPick = vi.fn();
      render(<SuperAdminPicker onPick={onPick} onClose={vi.fn()} />);
      await act(async () => {});
      const input = screen.getByRole('searchbox');

      // Still debouncing: the list on screen answers the previous query.
      fireEvent.change(input, { target: { value: 'gar' } });
      fireEvent.keyDown(input, { key: 'Enter' });
      expect(onPick).not.toHaveBeenCalled();

      await act(() => vi.advanceTimersByTimeAsync(300));
      expect(api).toHaveBeenLastCalledWith('/api/super-admin/workspaces?q=gar&limit=20', {
        signal: expect.any(AbortSignal),
      });
      fireEvent.keyDown(input, { key: 'Enter' });
      expect(onPick).toHaveBeenCalledWith('ws-1');
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not say nothing matches while a search is still running', async () => {
    hold = () => {};
    render(<SuperAdminPicker onPick={vi.fn()} onClose={vi.fn()} />);
    await act(async () => {});

    const results = screen.getByTestId('super-admin-results');
    expect(results.getAttribute('aria-busy')).toBe('true');
    expect(within(results).queryByText('No workspaces match.')).toBeNull();

    await act(async () => { hold!({ items: [], page: 1, limit: 20, total: 0 }); });
    expect(results.getAttribute('aria-busy')).toBe('false');
    expect(within(results).getByText('No workspaces match.')).toBeTruthy();
  });

  it('lays the rows out as plain buttons, not menu items', async () => {
    render(<SuperAdminPicker onPick={vi.fn()} onClose={vi.fn()} />);
    await screen.findByText('Dental');
    expect(screen.queryAllByRole('menuitem')).toHaveLength(0);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('button', { name: /Dental/ })).toBeTruthy();
  });
});

/**
 * A search that fails is not a search that returned the old rows.
 *
 * Staff search "acme", open nothing, type "beta-motors", and that request
 * fails. The rows on screen still answer "acme", and both ways of acting on
 * them — clicking one, and Enter, which takes the first — would drop the
 * reader into a customer's workspace they never asked for, with the
 * owner-equivalent rights a super admin carries there. The error line above
 * the rows is not a defence: it reads as "and here is what we have".
 */
describe('a search that fails', () => {
  /** Types `q`, whose request fails, and waits for the failure to land. */
  async function searchAndFail(q: string) {
    failing.add(q);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: q } });
    await act(() => vi.advanceTimersByTimeAsync(300));
  }

  it('leaves none of the previous query on screen', async () => {
    vi.useFakeTimers();
    try {
      render(<SuperAdminPicker onPick={vi.fn()} onClose={vi.fn()} />);
      await act(async () => {});
      expect(screen.getByText('Dental')).toBeTruthy();

      await searchAndFail('beta-motors');

      const results = screen.getByTestId('super-admin-results');
      expect(within(results).getByText('Could not search workspaces.')).toBeTruthy();
      expect(screen.queryByText('Dental')).toBeNull();
      expect(screen.queryByText('Garage')).toBeNull();
      expect(screen.queryByText('alice@pineyard.test')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('ignores Enter, which would otherwise take the old first row', async () => {
    vi.useFakeTimers();
    try {
      const onPick = vi.fn();
      render(<SuperAdminPicker onPick={onPick} onClose={vi.fn()} />);
      await act(async () => {});

      await searchAndFail('beta-motors');
      fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'Enter' });

      expect(onPick).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('recovers: the next search that works renders and picks again', async () => {
    vi.useFakeTimers();
    try {
      const onPick = vi.fn();
      render(<SuperAdminPicker onPick={onPick} onClose={vi.fn()} />);
      await act(async () => {});
      await searchAndFail('beta-motors');

      const input = screen.getByRole('searchbox');
      fireEvent.change(input, { target: { value: 'dent' } });
      await act(() => vi.advanceTimersByTimeAsync(300));

      expect(screen.queryByText('Could not search workspaces.')).toBeNull();
      expect(screen.getByText('Dental')).toBeTruthy();
      fireEvent.keyDown(input, { key: 'Enter' });
      expect(onPick).toHaveBeenCalledWith('ws-1');
    } finally {
      vi.useRealTimers();
    }
  });
});

/**
 * The other half of the Enter guard: a search that is still in flight.
 *
 * The debounce half is covered above, and it is the half a mutation survives:
 * dropping `!busy` from the guard leaves every one of those tests green,
 * because they only ever hold the input ahead of the request. Here the request
 * itself is held open, which is what a slow network does, and the rows
 * underneath keep belonging to the query before it.
 */
describe('a search still in flight', () => {
  const BETA = [
    { id: 'ws-beta', name: 'Beta Motors', slug: 'beta', color: null, createdAt: '', isMember: false,
      account: { id: 'a3', email: 'carol@pineyard.test', name: 'Carol' } },
  ];

  it('ignores Enter, and keeps showing the query it has an answer for', async () => {
    vi.useFakeTimers();
    try {
      const onPick = vi.fn();
      render(<SuperAdminPicker onPick={onPick} onClose={vi.fn()} />);
      await act(async () => {});
      expect(screen.getByText('Dental')).toBeTruthy();

      // The next request hangs until this test answers it.
      hold = () => {};
      fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'beta-motors' } });
      await act(() => vi.advanceTimersByTimeAsync(300));

      const results = screen.getByTestId('super-admin-results');
      expect(results.getAttribute('aria-busy')).toBe('true');
      // Still the previous query's rows: "beta-motors" has no answer yet.
      expect(screen.getByText('Dental')).toBeTruthy();

      fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'Enter' });
      expect(onPick).not.toHaveBeenCalled();

      await act(async () => {
        hold!({ items: BETA, page: 1, limit: 20, total: 1 });
      });

      // Proof the rows above were the earlier query's, not these.
      expect(screen.queryByText('Dental')).toBeNull();
      expect(screen.getByText('Beta Motors')).toBeTruthy();
      fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'Enter' });
      expect(onPick).toHaveBeenCalledWith('ws-beta');
    } finally {
      vi.useRealTimers();
    }
  });
});

/**
 * What the picker tells a reader who is not looking at it.
 *
 * `aria-busy` is not a live region — it is a property of an element, read only
 * if you are already on it. Nothing announced how many workspaces came back,
 * that none did, that the search failed, or which one of them Enter is about
 * to open; and the search box's own name fell back to its placeholder, because
 * the label wrapping it holds nothing but an icon.
 */
describe('the picker out loud', () => {
  it('names the search box', async () => {
    render(<SuperAdminPicker onPick={vi.fn()} onClose={vi.fn()} />);
    await act(async () => {});

    expect(screen.getByRole('searchbox', { name: 'Search workspaces' })).toBeTruthy();
  });

  it('counts what came back and names what Enter would open', async () => {
    render(<SuperAdminPicker onPick={vi.fn()} onClose={vi.fn()} />);
    await act(async () => {});

    const status = screen.getByRole('status').textContent ?? '';
    expect(status).toContain('2 workspaces');
    expect(status).toContain('Enter opens Dental');
  });

  it('says when nothing matched', async () => {
    hold = () => {};
    render(<SuperAdminPicker onPick={vi.fn()} onClose={vi.fn()} />);
    await act(async () => {});
    await act(async () => { hold!({ items: [], page: 1, limit: 20, total: 0 }); });

    expect(screen.getByRole('status').textContent).toBe('No workspaces match.');
  });

  it('says when the search failed, and offers nothing to open', async () => {
    vi.useFakeTimers();
    try {
      render(<SuperAdminPicker onPick={vi.fn()} onClose={vi.fn()} />);
      await act(async () => {});

      failing.add('beta-motors');
      fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'beta-motors' } });
      await act(() => vi.advanceTimersByTimeAsync(300));

      const status = screen.getByRole('status').textContent ?? '';
      expect(status).toContain('Could not search workspaces.');
      expect(status).not.toContain('Enter opens');
    } finally {
      vi.useRealTimers();
    }
  });
});

/**
 * Typing is not one search, it is one per pause, and the picker is a search
 * box that people type whole email addresses into. Without an abort each of
 * those requests stays up until it answers or `useApi`'s 20 second ceiling
 * fires — a socket and the reader's bandwidth held for an answer nothing is
 * left to read.
 */
describe('a request the picker has stopped wanting', () => {
  /** The signal handed to the nth call, or undefined if none was. */
  const signalOf = (n: number) => api.mock.calls[n]?.[1]?.signal;

  it('is aborted when the query moves on', async () => {
    vi.useFakeTimers();
    try {
      hold = () => {};
      render(<SuperAdminPicker onPick={vi.fn()} onClose={vi.fn()} />);
      await act(async () => {});

      const signal = signalOf(0);
      expect(signal?.aborted).toBe(false);

      fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'dent' } });
      await act(() => vi.advanceTimersByTimeAsync(300));

      expect(signal?.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('is aborted when the picker closes', async () => {
    hold = () => {};
    const { unmount } = render(<SuperAdminPicker onPick={vi.fn()} onClose={vi.fn()} />);
    await act(async () => {});
    const signal = signalOf(0);

    unmount();

    expect(signal?.aborted).toBe(true);
  });
});
