import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { CallLogDetail, CallLogPage, CallLogRow } from '@/lib/types';
import { stubReactAria } from './helpers/react-aria-stubs';

beforeAll(stubReactAria);

/**
 * The Calls log: one server-paginated, searchable page over the campaign dials
 * and inbound calls this workspace owns, polled while the reader is on the
 * newest page, with each row's heavy half fetched only when it is opened.
 */

// The URL, as a tiny store: `replace`/`push` write it and every reader of
// `useSearchParams` re-renders, which is what the App Router does.
const nav = vi.hoisted(() => {
  let search = new URLSearchParams();
  const listeners = new Set<() => void>();
  return {
    get: () => search,
    set(next: URLSearchParams) {
      search = next;
      listeners.forEach((l) => l());
    },
    subscribe(l: () => void) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  };
});

const toUrl = (url: string) => new URL(url, 'http://dash.test');
const replace = vi.fn((url: string) => nav.set(toUrl(url).searchParams));
const push = vi.fn((url: string) => nav.set(toUrl(url).searchParams));

vi.mock('next/navigation', async () => {
  const React = await import('react');
  return {
    useRouter: () => ({ replace, push }),
    useSearchParams: () => React.useSyncExternalStore(nav.subscribe, nav.get, nav.get),
  };
});

let activeWorkspace: { id: string; name: string; role: string; isOwner: boolean } = {
  id: 'ws_1',
  name: 'Ours',
  role: 'MEMBER',
  isOwner: false,
};
vi.mock('@/components/workspace-provider', () => ({
  useWorkspace: () => ({ activeWorkspace }),
}));

const api = vi.fn();
vi.mock('@/lib/api', () => ({
  useApi: () => api,
  API_BASE: 'http://backend.test',
  ApiError: class ApiError extends Error {
    constructor(
      readonly code: string,
      message: string,
      readonly status: number,
    ) {
      super(message);
    }
  },
}));

const { default: Calls } = await import('@/app/(dash)/calls/page');

function row(id: string, overrides: Partial<CallLogRow> = {}): CallLogRow {
  return {
    id,
    direction: 'outbound',
    startedAt: '2026-09-28T10:00:00.000Z',
    campaign: { id: 'cmp_1', name: 'Moomba outbound' },
    agent: { id: 'agt_1', name: 'Priya' },
    phone: '+919876543210',
    fields: { name: `Ravi ${id}`, business: `Shop ${id}`, city: 'Surat', category: 'Kirana', volume: null },
    attemptOrdinal: 2,
    durationSecs: 42,
    status: 'completed',
    disposition: 'completed',
    tier: { key: 'hot', name: 'HOT', won: true },
    whatsapp: 'sent',
    hasRecording: false,
    upstreamCallId: `up_${id}`,
    ...overrides,
  };
}

function page(overrides: Partial<CallLogPage> = {}): CallLogPage {
  return { items: [], page: 1, pageSize: 50, total: 0, totalPages: 0, ...overrides };
}

const detail = (id: string, overrides: Partial<CallLogDetail> = {}): CallLogDetail => ({
  id,
  summary: { source: 'extraction', text: `Summary for ${id}` },
  transcript: { kind: 'turns', turns: [{ role: 'user', content: 'Send the rate list', timestamp: null }] },
  themes: ['Rate list'],
  extraction: null,
  recordingAvailable: false,
  upstreamCallId: `up_${id}`,
  ...overrides,
});

const isList = (path: string) => /\/call-log\?/.test(path);
const isDetail = (path: string) => /\/call-log\/[^?]+$/.test(path);
const listCalls = () => api.mock.calls.map((c) => String(c[0])).filter(isList);
const detailCalls = () => api.mock.calls.map((c) => String(c[0])).filter(isDetail);
const listQuery = (i: number) => toUrl(listCalls()[i]).searchParams;

/** Answers the log with `result` (or a function of the query), details from `details`. */
function serve(
  result: CallLogPage | ((q: URLSearchParams) => CallLogPage | Promise<CallLogPage>),
  details: (id: string) => CallLogDetail | Promise<CallLogDetail> = (id) => detail(id),
) {
  api.mockImplementation((path: string) => {
    if (isList(path)) {
      const q = toUrl(path).searchParams;
      return Promise.resolve(typeof result === 'function' ? result(q) : result);
    }
    if (isDetail(path)) {
      const id = decodeURIComponent(path.split('/call-log/')[1]);
      return Promise.resolve(details(id));
    }
    if (path.includes('/agents')) return Promise.resolve([{ id: 'agt_1', name: 'Priya' }]);
    return Promise.resolve({ campaigns: [{ id: 'cmp_1', name: 'Moomba outbound' }] });
  });
}

const rowFor = (name: string) => screen.getByText(name).closest('tr') as HTMLElement;

let visibility: DocumentVisibilityState = 'visible';

beforeEach(() => {
  vi.clearAllMocks();
  nav.set(new URLSearchParams());
  activeWorkspace = { id: 'ws_1', name: 'Ours', role: 'MEMBER', isOwner: false };
  visibility = 'visible';
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('rows', () => {
  it('renders one row per call with its fields, bucket and WhatsApp outcome', async () => {
    serve(page({ items: [row('a'), row('b', { whatsapp: 'skipped', tier: null })], total: 2, totalPages: 1 }));

    render(<Calls />);

    expect(await screen.findByText('Ravi a')).toBeTruthy();
    const a = rowFor('Ravi a');
    expect(within(a).getByText('Shop a')).toBeTruthy();
    expect(within(a).getByText('Surat')).toBeTruthy();
    // The shared formatter, so the table and the detail say one thing.
    expect(within(a).getByText('0:42')).toBeTruthy();
    expect(within(a).queryByText('42s')).toBeNull();
    expect(within(a).getByText('Completed')).toBeTruthy();
    expect(within(a).getByText('Conversation')).toBeTruthy();
    expect(within(a).getByText('HOT')).toBeTruthy();
    expect(within(a).getByText(/Sent/)).toBeTruthy();
    expect(within(rowFor('Ravi b')).getByText('Skipped')).toBeTruthy();
  });

  it('shows the outcome beside the status, so a voicemail does not read as a completed call', async () => {
    serve(
      page({
        items: [
          row('vm', { status: 'completed', disposition: 'voicemail', tier: null }),
          row('na', { status: 'failed', disposition: 'no_answer', tier: null }),
          row('odd', { status: 'completed', disposition: 'left_on_hold', tier: null }),
          row('none', { status: 'ringing', disposition: null, durationSecs: null, tier: null }),
        ],
        total: 4,
        totalPages: 1,
      }),
    );

    render(<Calls />);
    await screen.findByText('Ravi vm');

    expect(screen.getByRole('columnheader', { name: 'Outcome' })).toBeTruthy();
    const vm = within(rowFor('Ravi vm'));
    expect(vm.getByText('Completed')).toBeTruthy();
    expect(vm.getByText('Voicemail')).toBeTruthy();
    expect(within(rowFor('Ravi na')).getByText('No answer')).toBeTruthy();
    // A value this build has no words for renders itself, humanised.
    expect(within(rowFor('Ravi odd')).getByText('Left on hold')).toBeTruthy();
    expect(within(rowFor('Ravi none')).queryByText(/voicemail|conversation/i)).toBeNull();
  });

  it('prints a long call as minutes and seconds, the way the detail does', async () => {
    serve(page({ items: [row('a', { durationSecs: 125 })], total: 1, totalPages: 1 }));

    render(<Calls />);
    await screen.findByText('Ravi a');

    expect(within(rowFor('Ravi a')).getByText('2:05')).toBeTruthy();
    expect(within(rowFor('Ravi a')).queryByText('125s')).toBeNull();
  });

  it('asks the call log for the first page of fifty', async () => {
    serve(page({ items: [row('a')], total: 1, totalPages: 1 }));

    render(<Calls />);
    await screen.findByText('Ravi a');

    const q = listQuery(0);
    expect(listCalls()[0]).toContain('/api/workspaces/ws_1/call-log?');
    expect(q.get('page')).toBe('1');
    expect(q.get('pageSize')).toBe('50');
  });

  it('numbers rows across pages', async () => {
    nav.set(new URLSearchParams({ page: '2' }));
    serve(page({ items: [row('a'), row('b')], page: 2, total: 120, totalPages: 3 }));

    render(<Calls />);
    await screen.findByText('Ravi a');

    expect(within(rowFor('Ravi a')).getByText('51')).toBeTruthy();
    expect(within(rowFor('Ravi b')).getByText('52')).toBeTruthy();
  });

  it('says "In progress" in the Duration cell of a call still in flight', async () => {
    serve(page({ items: [row('a', { status: 'ringing', durationSecs: null })], total: 1, totalPages: 1 }));

    render(<Calls />);
    await screen.findByText('Ravi a');

    const cells = within(rowFor('Ravi a')).getAllByText('In progress');
    expect(cells.length).toBeGreaterThan(0);
  });

  it('renders a row whose optional fields are all absent', async () => {
    serve({ items: [{ id: 'bare' }] } as CallLogPage);

    render(<Calls />);

    const table = await screen.findByRole('table');
    const rows = within(table).getAllByRole('row');
    // Header plus one row, drawn from dashes rather than crashing.
    expect(rows).toHaveLength(2);
    expect(within(rows[1]).getAllByText('–').length).toBeGreaterThan(3);
    // No total: the pager names the page and does not invent a count.
    expect(screen.getByText('Page 1')).toBeTruthy();
    expect(screen.queryByText(/Page 1 of/)).toBeNull();
  });
});

describe('the pager', () => {
  it('shows "Page X of Y · N calls" and disables Newer on the first page', async () => {
    serve(page({ items: [row('a')], total: 120, totalPages: 3 }));

    render(<Calls />);
    await screen.findByText('Ravi a');

    expect(screen.getByText('Page 1 of 3 · 120 calls')).toBeTruthy();
    expect((screen.getByRole('button', { name: /Newer/ }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: /Older/ }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('disables Older on the last page', async () => {
    nav.set(new URLSearchParams({ page: '3' }));
    serve(page({ items: [row('a')], page: 3, total: 120, totalPages: 3 }));

    render(<Calls />);
    await screen.findByText('Ravi a');

    expect(screen.getByText('Page 3 of 3 · 120 calls')).toBeTruthy();
    expect((screen.getByRole('button', { name: /Older/ }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: /Newer/ }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('pushes the next page, keeping the search and filters', async () => {
    nav.set(new URLSearchParams({ q: 'surat', status: 'completed' }));
    serve(page({ items: [row('a')], total: 120, totalPages: 3 }));

    render(<Calls />);
    await screen.findByText('Ravi a');
    fireEvent.click(screen.getByRole('button', { name: /Older/ }));

    expect(push).toHaveBeenCalledTimes(1);
    const url = toUrl(push.mock.calls[0][0]);
    expect(url.pathname).toBe('/calls');
    expect(url.searchParams.get('page')).toBe('2');
    expect(url.searchParams.get('q')).toBe('surat');
    expect(url.searchParams.get('status')).toBe('completed');
    await waitFor(() => expect(listQuery(listCalls().length - 1).get('page')).toBe('2'));
  });

  it('steps back with Newer', async () => {
    nav.set(new URLSearchParams({ page: '2' }));
    serve(page({ items: [row('a')], page: 2, total: 120, totalPages: 3 }));

    render(<Calls />);
    await screen.findByText('Ravi a');
    fireEvent.click(screen.getByRole('button', { name: /Newer/ }));

    expect(toUrl(push.mock.calls[0][0]).searchParams.get('page')).toBe('1');
  });
});

describe('search', () => {
  it('debounces typing into one server request with q, back on page 1', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    nav.set(new URLSearchParams({ page: '3' }));
    serve((q) => page({ items: [row('a')], page: Number(q.get('page')), total: 120, totalPages: 3 }));

    render(<Calls />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(listCalls()).toHaveLength(1);

    const box = screen.getByRole('searchbox', { name: /search calls/i });
    // Only what the server's q actually searches: a promise of "city" would
    // send somebody typing a city into a box that may never match it.
    expect(box.getAttribute('placeholder')).toBe('Search name, phone, status, outcome or call variables');

    fireEvent.change(box, { target: { value: 'r' } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    fireEvent.change(box, { target: { value: 'ra' } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    fireEvent.change(box, { target: { value: 'ravi' } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(299);
    });
    expect(replace).not.toHaveBeenCalled();
    expect(listCalls()).toHaveLength(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });

    expect(replace).toHaveBeenCalledTimes(1);
    expect(push).not.toHaveBeenCalled();
    expect(listCalls()).toHaveLength(2);
    const q = listQuery(1);
    expect(q.get('q')).toBe('ravi');
    expect(q.get('page')).toBe('1');
  });

  it('seeds the box from the URL', async () => {
    nav.set(new URLSearchParams({ q: 'surat' }));
    serve(page({ items: [row('a')], total: 1, totalPages: 1 }));

    render(<Calls />);
    await screen.findByText('Ravi a');

    expect((screen.getByRole('searchbox', { name: /search calls/i }) as HTMLInputElement).value).toBe('surat');
    expect(listQuery(0).get('q')).toBe('surat');
  });

  it('never paints a slower, older response over a newer one', async () => {
    let resolveOld: (value: CallLogPage) => void = () => {};
    const old = new Promise<CallLogPage>((r) => {
      resolveOld = r;
    });
    serve((q) =>
      q.get('q') === 'new' ? page({ items: [row('new')], total: 1, totalPages: 1 }) : old,
    );

    render(<Calls />);
    act(() => {
      nav.set(new URLSearchParams({ q: 'new', page: '1' }));
    });
    await screen.findByText('Ravi new');

    await act(async () => {
      resolveOld(page({ items: [row('old')], total: 1, totalPages: 1 }));
    });

    expect(screen.getByText('Ravi new')).toBeTruthy();
    expect(screen.queryByText('Ravi old')).toBeNull();
  });
});

describe('filters', () => {
  it('writes a status change to the URL with replace, back on page 1', async () => {
    nav.set(new URLSearchParams({ page: '2' }));
    serve(page({ items: [row('a')], page: 2, total: 120, totalPages: 3 }));

    render(<Calls />);
    await screen.findByText('Ravi a');
    fireEvent.change(screen.getByRole('combobox', { name: 'Status or outcome' }), { target: { value: 'failed' } });

    expect(replace).toHaveBeenCalledTimes(1);
    const url = toUrl(replace.mock.calls[0][0]);
    expect(url.searchParams.get('status')).toBe('failed');
    expect(url.searchParams.get('page')).toBe('1');
    await waitFor(() => expect(listQuery(listCalls().length - 1).get('status')).toBe('failed'));
  });

  it('offers the outcomes the log can match, grouped apart from the call statuses', async () => {
    serve(page({ items: [row('a')], total: 1, totalPages: 1 }));

    render(<Calls />);
    await screen.findByText('Ravi a');
    const select = screen.getByRole('combobox', { name: 'Status or outcome' });

    const groups = [...select.querySelectorAll('optgroup')].map((g) => g.getAttribute('label'));
    expect(groups).toEqual(['Call status', 'Outcome']);
    const outcomes = [...select.querySelectorAll('optgroup[label="Outcome"] option')].map((o) => [
      (o as HTMLOptionElement).value,
      o.textContent,
    ]);
    expect(outcomes).toEqual(
      expect.arrayContaining([
        ['voicemail', 'Voicemail'],
        ['no_answer', 'No answer'],
        ['busy', 'Busy'],
        ['user_hangup_no_speech', 'Hung up before speaking'],
        ['transferred', 'Transferred'],
      ]),
    );
    // `completed` and `failed` are statuses already; the server matches the
    // word against both columns, so a second copy would be the same filter.
    const values = [...select.querySelectorAll('option')].map((o) => (o as HTMLOptionElement).value);
    expect(values.filter((v) => v === 'completed')).toHaveLength(1);
    expect(values.filter((v) => v === 'failed')).toHaveLength(1);

    fireEvent.change(select, { target: { value: 'voicemail' } });
    await waitFor(() => expect(listQuery(listCalls().length - 1).get('status')).toBe('voicemail'));
  });

  it('sends campaign and agent filters to the log', async () => {
    nav.set(new URLSearchParams({ campaignId: 'cmp_1', agentId: 'agt_1' }));
    serve(page({ items: [row('a')], total: 1, totalPages: 1 }));

    render(<Calls />);
    await screen.findByText('Ravi a');

    const q = listQuery(0);
    expect(q.get('campaignId')).toBe('cmp_1');
    expect(q.get('agentId')).toBe('agt_1');
  });

  it('writes a duration preset to the URL and sends it to the log in seconds', async () => {
    nav.set(new URLSearchParams({ page: '3' }));
    serve(page({ items: [row('a')], page: 3, total: 200, totalPages: 4 }));

    render(<Calls />);
    await screen.findByText('Ravi a');
    fireEvent.change(screen.getByRole('combobox', { name: 'Call duration' }), { target: { value: '60' } });

    const url = toUrl(replace.mock.calls[0][0]);
    expect(url.searchParams.get('minDur')).toBe('60');
    expect(url.searchParams.has('maxDur')).toBe(false);
    expect(url.searchParams.get('page')).toBe('1');
    await waitFor(() => expect(listQuery(listCalls().length - 1).get('minDurationSecs')).toBe('60'));
    expect(listQuery(listCalls().length - 1).has('minDur')).toBe(false);
  });

  it('commits a custom range on Enter, and refuses an inverted one without sending it', async () => {
    serve(page({ items: [row('a')], total: 1, totalPages: 1 }));

    render(<Calls />);
    await screen.findByText('Ravi a');
    fireEvent.change(screen.getByRole('combobox', { name: 'Call duration' }), { target: { value: 'custom' } });
    expect(replace).not.toHaveBeenCalled();

    const min = screen.getByRole('textbox', { name: 'Call duration: at least (seconds)' });
    const max = screen.getByRole('textbox', { name: 'Call duration: at most (seconds)' });
    fireEvent.change(min, { target: { value: '90' } });
    fireEvent.change(max, { target: { value: '45' } });
    fireEvent.keyDown(max, { key: 'Enter' });
    expect((await screen.findByRole('alert')).textContent).toBe('The minimum is longer than the maximum.');
    expect(replace).not.toHaveBeenCalled();

    fireEvent.change(max, { target: { value: '180' } });
    fireEvent.keyDown(max, { key: 'Enter' });
    const url = toUrl(replace.mock.calls[0][0]);
    expect(url.searchParams.get('minDur')).toBe('90');
    expect(url.searchParams.get('maxDur')).toBe('180');
    await waitFor(() => {
      const q = listQuery(listCalls().length - 1);
      expect([q.get('minDurationSecs'), q.get('maxDurationSecs')]).toEqual(['90', '180']);
    });
    // The select names the range it is holding rather than reading "Any".
    const select = screen.getByRole('combobox', { name: 'Call duration' }) as HTMLSelectElement;
    expect(select.selectedOptions[0].textContent).toBe('Custom: 1m 30s – 3 min');
  });

  it('keeps the custom boxes open when a typed bound happens to equal a preset', async () => {
    serve(page({ items: [row('a')], total: 1, totalPages: 1 }));

    render(<Calls />);
    await screen.findByText('Ravi a');
    fireEvent.change(screen.getByRole('combobox', { name: 'Call duration' }), { target: { value: 'custom' } });

    // 60 with no max is exactly the "1 min or more" preset. Tabbing from Min
    // to Max commits it, and the boxes must not unmount under the cursor.
    const min = screen.getByRole('textbox', { name: 'Call duration: at least (seconds)' });
    fireEvent.change(min, { target: { value: '60' } });
    fireEvent.blur(min);

    expect(toUrl(replace.mock.calls[0][0]).searchParams.get('minDur')).toBe('60');
    expect(screen.getByRole('textbox', { name: 'Call duration: at least (seconds)' })).toBeTruthy();
    expect(screen.getByRole('textbox', { name: 'Call duration: at most (seconds)' })).toBeTruthy();
    const select = screen.getByRole('combobox', { name: 'Call duration' }) as HTMLSelectElement;
    expect(select.value).toBe('custom');
    expect(select.selectedOptions[0].textContent).toBe('Custom: 1 min or more');
  });

  it('closes the custom boxes when Clear drops the duration from outside', async () => {
    nav.set(new URLSearchParams({ minDur: '90', maxDur: '180' }));
    serve(page({ items: [row('a')], total: 1, totalPages: 1 }));

    render(<Calls />);
    await screen.findByText('Ravi a');
    expect(screen.getByRole('textbox', { name: 'Call duration: at least (seconds)' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect([...toUrl(replace.mock.calls[0][0]).searchParams.keys()]).toEqual(['page']);
    expect(screen.queryByRole('textbox', { name: 'Call duration: at least (seconds)' })).toBeNull();
    expect(screen.queryByRole('textbox', { name: 'Call duration: at most (seconds)' })).toBeNull();
    expect((screen.getByRole('combobox', { name: 'Call duration' }) as HTMLSelectElement).value).toBe('any');
  });

  it('drops a malformed duration from a hand-edited link instead of sending a request the server refuses', async () => {
    nav.set(new URLSearchParams({ minDur: '-5', maxDur: '30' }));
    serve(page({ items: [row('a')], total: 1, totalPages: 1 }));

    render(<Calls />);
    await screen.findByText('Ravi a');
    const q = listQuery(0);
    expect(q.has('minDurationSecs')).toBe(false);
    expect(q.get('maxDurationSecs')).toBe('30');
  });

  it('counts a duration as a filter: Clear is offered and drops it', async () => {
    nav.set(new URLSearchParams({ minDur: '300' }));
    serve(page({ items: [row('a')], total: 1, totalPages: 1 }));

    render(<Calls />);
    await screen.findByText('Ravi a');
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect([...toUrl(replace.mock.calls[0][0]).searchParams.keys()]).toEqual(['page']);
  });

  it('offers Clear only while a search or filter is in force, and clears both', async () => {
    serve(page({ items: [row('a')], total: 1, totalPages: 1 }));
    const { unmount } = render(<Calls />);
    await screen.findByText('Ravi a');
    expect(screen.queryByRole('button', { name: 'Clear' })).toBeNull();
    unmount();

    nav.set(new URLSearchParams({ q: 'surat', status: 'failed', page: '2' }));
    render(<Calls />);
    await screen.findByText('Ravi a');
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));

    expect(replace).toHaveBeenCalledTimes(1);
    const url = toUrl(replace.mock.calls[0][0]);
    expect([...url.searchParams.keys()]).toEqual(['page']);
    expect(url.searchParams.get('page')).toBe('1');
    await waitFor(() => expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe(''));
  });

  it('sends a date range as the reader’s own local days, not UTC ones', async () => {
    const zone = process.env.TZ;
    process.env.TZ = 'Asia/Kolkata';
    try {
      nav.set(new URLSearchParams({ from: '2026-09-01', to: '2026-09-02' }));
      serve(page({ items: [row('a')], total: 1, totalPages: 1 }));

      render(<Calls />);
      await screen.findByText('Ravi a');

      // Midnight in IST is 18:30 UTC the day before; a bare date would have
      // been read as a UTC day, five and a half hours late at both ends.
      const q = listQuery(0);
      expect(q.get('from')).toBe('2026-08-31T18:30:00.000Z');
      expect(q.get('to')).toBe('2026-09-02T18:29:59.999Z');
    } finally {
      if (zone === undefined) delete process.env.TZ;
      else process.env.TZ = zone;
    }
  });
});

describe('the live poll', () => {
  it('refetches every 12 seconds on page 1 and says so', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    serve(page({ items: [row('a')], total: 1, totalPages: 1 }));

    render(<Calls />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(listCalls()).toHaveLength(1);
    expect(screen.getByText('Live · updates every 12s')).toBeTruthy();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(12_000);
    });
    expect(listCalls()).toHaveLength(2);
  });

  it('does not poll a later page', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    nav.set(new URLSearchParams({ page: '2' }));
    serve(page({ items: [row('a')], page: 2, total: 120, totalPages: 3 }));

    render(<Calls />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(36_000);
    });

    expect(listCalls()).toHaveLength(1);
    expect(screen.queryByText('Live · updates every 12s')).toBeNull();
  });

  it('does not poll while the tab is hidden', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    visibility = 'hidden';
    serve(page({ items: [row('a')], total: 1, totalPages: 1 }));

    render(<Calls />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(36_000);
    });

    expect(listCalls()).toHaveLength(1);
  });

  it('keeps an expanded row open, and does not refetch its detail, across a poll', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    serve(page({ items: [row('a'), row('b')], total: 2, totalPages: 1 }));

    render(<Calls />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      fireEvent.click(rowFor('Ravi a'));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByText('Summary for a')).toBeTruthy();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(12_000);
    });

    expect(listCalls()).toHaveLength(2);
    expect(rowFor('Ravi a').getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('Summary for a')).toBeTruthy();
    expect(detailCalls()).toHaveLength(1);
  });

  it('keeps an open row on screen when newer calls push it off the newest page', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    const fifty = Array.from({ length: 50 }, (_, i) => row(`r${i}`));
    let items = fifty;
    serve(() => page({ items, total: items.length, totalPages: 1 }));

    render(<Calls />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      fireEvent.click(rowFor('Ravi r49'));
      await vi.advanceTimersByTimeAsync(0);
    });
    // The panel's own node: a remount would stop a playing recording even if
    // the same words came back.
    const panel = screen.getByText('Summary for r49');

    // A new call lands; the open row is now 51st, off the page the poll reads.
    items = [row('new0'), ...fifty.slice(0, 49)];
    await act(async () => {
      await vi.advanceTimersByTimeAsync(12_000);
    });

    expect(listCalls()).toHaveLength(2);
    expect(rowFor('Ravi r49').getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('Summary for r49')).toBe(panel);
    // Nothing shifts under the reader while a row is open.
    expect(screen.queryByText('Ravi new0')).toBeNull();

    // Closed, the next poll brings the log up to date.
    await act(async () => {
      fireEvent.click(rowFor('Ravi r49'));
      await vi.advanceTimersByTimeAsync(12_000);
    });
    expect(screen.getByText('Ravi new0')).toBeTruthy();
    expect(screen.queryByText('Ravi r49')).toBeNull();
  });

  it('still refreshes the rows it keeps while one is open', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    let items = [row('a'), row('b', { status: 'ringing', durationSecs: null, disposition: null })];
    serve(() => page({ items, total: items.length, totalPages: 1 }));

    render(<Calls />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      fireEvent.click(rowFor('Ravi a'));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(within(rowFor('Ravi b')).getByText('In progress')).toBeTruthy();

    items = [row('new0'), row('a'), row('b', { status: 'completed', durationSecs: 61 })];
    await act(async () => {
      await vi.advanceTimersByTimeAsync(12_000);
    });

    expect(within(rowFor('Ravi b')).getByText('1:01')).toBeTruthy();
    expect(screen.queryByText('Ravi new0')).toBeNull();
  });
});

describe('expanding a row', () => {
  it('fetches the detail on first open only', async () => {
    serve(page({ items: [row('a')], total: 1, totalPages: 1 }));

    render(<Calls />);
    await screen.findByText('Ravi a');
    const a = rowFor('Ravi a');
    expect(a.getAttribute('aria-expanded')).toBe('false');
    expect(detailCalls()).toHaveLength(0);

    fireEvent.click(a);
    expect(a.getAttribute('aria-expanded')).toBe('true');
    expect(await screen.findByText('Summary for a')).toBeTruthy();
    expect(detailCalls()).toEqual(['/api/workspaces/ws_1/call-log/a']);

    fireEvent.click(a);
    expect(a.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText('Summary for a')).toBeNull();

    fireEvent.click(a);
    expect(await screen.findByText('Summary for a')).toBeTruthy();
    expect(detailCalls()).toHaveLength(1);
  });

  it('opens from the keyboard with Enter and Space', async () => {
    serve(page({ items: [row('a')], total: 1, totalPages: 1 }));

    render(<Calls />);
    await screen.findByText('Ravi a');
    const a = rowFor('Ravi a');

    fireEvent.keyDown(a, { key: 'Enter' });
    expect(a.getAttribute('aria-expanded')).toBe('true');
    fireEvent.keyDown(a, { key: ' ' });
    expect(a.getAttribute('aria-expanded')).toBe('false');
  });

  it('shows the call facts beside the shared detail panel', async () => {
    serve(page({ items: [row('a')], total: 1, totalPages: 1 }));

    render(<Calls />);
    await screen.findByText('Ravi a');
    fireEvent.click(rowFor('Ravi a'));
    await screen.findByText('Summary for a');

    const region = screen.getByRole('region', { name: /call detail/i });
    expect(within(region).getByText('+919876543210')).toBeTruthy();
    expect(within(region).getByText('Kirana')).toBeTruthy();
    expect(within(region).getByText('0:42')).toBeTruthy();
    expect(within(region).getByRole('link', { name: 'Moomba outbound' }).getAttribute('href')).toBe(
      '/campaigns/cmp_1',
    );
    expect(within(region).getByRole('link', { name: /open full call/i }).getAttribute('href')).toBe(
      '/calls/up_a',
    );
  });

  it('does not toggle the row when a link inside it is clicked', async () => {
    serve(page({ items: [row('a')], total: 1, totalPages: 1 }));

    render(<Calls />);
    await screen.findByText('Ravi a');
    const a = rowFor('Ravi a');
    fireEvent.click(a);
    await screen.findByText('Summary for a');

    fireEvent.click(screen.getByRole('link', { name: 'Moomba outbound' }));
    fireEvent.keyDown(screen.getByRole('link', { name: 'Moomba outbound' }), { key: 'Enter' });

    expect(a.getAttribute('aria-expanded')).toBe('true');
  });

  it('says so when the detail fails, and retries on request', async () => {
    let fail = true;
    serve(page({ items: [row('a')], total: 1, totalPages: 1 }), (id) =>
      fail ? Promise.reject(new Error('boom')) : detail(id),
    );

    render(<Calls />);
    await screen.findByText('Ravi a');
    fireEvent.click(rowFor('Ravi a'));

    expect(await screen.findByText(/call detail didn.t load/i)).toBeTruthy();
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: /try again/i }));

    expect(await screen.findByText('Summary for a')).toBeTruthy();
    expect(detailCalls()).toHaveLength(2);
  });

  it('shows the outcome and the bucket in the call facts', async () => {
    serve(page({ items: [row('a', { disposition: 'voicemail' })], total: 1, totalPages: 1 }));

    render(<Calls />);
    await screen.findByText('Ravi a');
    fireEvent.click(rowFor('Ravi a'));
    await screen.findByText('Summary for a');

    const region = screen.getByRole('region', { name: /call detail/i });
    expect(within(region).getByText('Outcome')).toBeTruthy();
    expect(within(region).getByText('Voicemail')).toBeTruthy();
    expect(within(region).getByText('Bucket')).toBeTruthy();
    expect(within(region).getByText('HOT')).toBeTruthy();
  });

  it('refetches a detail read while the call was ringing once the poll shows it ended', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    let status = 'ringing';
    let summary = 'Still ringing';
    serve(
      () =>
        page({
          items: [row('a', { status, durationSecs: status === 'ringing' ? null : 61 })],
          total: 1,
          totalPages: 1,
        }),
      (id) => detail(id, { summary: { source: 'extraction', text: summary } }),
    );

    render(<Calls />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      fireEvent.click(rowFor('Ravi a'));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByText('Still ringing')).toBeTruthy();

    // A poll that shows the call still ringing does not refetch.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(12_000);
    });
    expect(detailCalls()).toHaveLength(1);

    status = 'completed';
    summary = 'Asked for the rate list';
    await act(async () => {
      await vi.advanceTimersByTimeAsync(12_000);
    });

    expect(detailCalls()).toHaveLength(2);
    expect(screen.getByText('Asked for the rate list')).toBeTruthy();
    expect(rowFor('Ravi a').getAttribute('aria-expanded')).toBe('true');

    // Once it has the finished call, later polls leave it alone.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(24_000);
    });
    expect(detailCalls()).toHaveLength(2);
  });

  // The listing says COMPLETED on the status webhook; the transcript and the
  // summary land later, with the session's own completion.
  it('keeps re-reading an open call that ended before its transcript landed, until it does', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    let status = 'ringing';
    let landed = false;
    serve(
      () => page({ items: [row('a', { status, durationSecs: status === 'ringing' ? null : 61 })], total: 1, totalPages: 1 }),
      (id) => (landed ? detail(id) : detail(id, { summary: null, transcript: null })),
    );

    render(<Calls />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      fireEvent.click(rowFor('Ravi a'));
      await vi.advanceTimersByTimeAsync(0);
    });

    status = 'completed';
    await act(async () => {
      await vi.advanceTimersByTimeAsync(12_000);
    });
    expect(detailCalls()).toHaveLength(2);
    expect(screen.queryByText('Send the rate list')).toBeNull();

    // Still nothing: asked again on the next poll rather than given up on.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(12_000);
    });
    expect(detailCalls()).toHaveLength(3);

    landed = true;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(12_000);
    });
    expect(detailCalls()).toHaveLength(4);
    expect(screen.getByText('Send the rate list')).toBeTruthy();
    expect(screen.getByText('Summary for a')).toBeTruthy();

    // Landed: later polls leave it alone.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(36_000);
    });
    expect(detailCalls()).toHaveLength(4);
  });

  it('re-reads a call opened just after it ended, too', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    let landed = false;
    serve(
      page({ items: [row('a')], total: 1, totalPages: 1 }),
      (id) => (landed ? detail(id) : detail(id, { summary: null, transcript: null })),
    );

    render(<Calls />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      fireEvent.click(rowFor('Ravi a'));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(detailCalls()).toHaveLength(1);

    landed = true;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(12_000);
    });
    expect(detailCalls()).toHaveLength(2);
    expect(screen.getByText('Send the rate list')).toBeTruthy();
  });

  it('stops re-reading a call whose transcript never lands, about three minutes on', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    serve(page({ items: [row('a')], total: 1, totalPages: 1 }), (id) =>
      detail(id, { summary: null, transcript: null }),
    );

    render(<Calls />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      fireEvent.click(rowFor('Ravi a'));
      await vi.advanceTimersByTimeAsync(0);
    });

    // One poll per act, as a browser renders between them: a single long
    // advance would batch every poll into one render.
    const polls = async (n: number) => {
      for (let i = 0; i < n; i++) {
        await act(async () => {
          await vi.advanceTimersByTimeAsync(12_000);
        });
      }
    };

    // Three minutes of polls: asked again on every one of them…
    await polls(15);
    expect(detailCalls()).toHaveLength(16);

    // …and then left alone, while the log itself keeps polling.
    await polls(10);
    expect(detailCalls()).toHaveLength(16);
    expect(listCalls()).toHaveLength(26);
  });

  it('does not ask again while a re-read is still out', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    let reads = 0;
    serve(page({ items: [row('a')], total: 1, totalPages: 1 }), (id) =>
      // The first read answers; every re-read hangs.
      ++reads === 1 ? detail(id, { summary: null, transcript: null }) : new Promise<CallLogDetail>(() => {}),
    );

    render(<Calls />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      fireEvent.click(rowFor('Ravi a'));
      await vi.advanceTimersByTimeAsync(0);
    });
    for (let i = 0; i < 3; i++) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(12_000);
      });
    }

    expect(detailCalls()).toHaveLength(2);
  });

  it('does not re-read a call that did not connect: there is nothing to wait for', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    serve(page({ items: [row('a', { status: 'failed', disposition: 'no_answer' })], total: 1, totalPages: 1 }), (id) =>
      detail(id, { summary: null, transcript: { kind: 'unavailable', reason: 'not_connected' } }),
    );

    render(<Calls />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      fireEvent.click(rowFor('Ravi a'));
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(36_000);
    });

    expect(detailCalls()).toHaveLength(1);
  });

  it('keeps re-reading an open call that newer calls pushed off the newest page', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    const ringing = row('a', { status: 'ringing', durationSecs: null, disposition: null });
    let items = [ringing];
    let landed = false;
    serve(
      () => page({ items, total: items.length, totalPages: 1 }),
      (id) => (landed ? detail(id) : detail(id, { summary: null, transcript: null })),
    );

    render(<Calls />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      fireEvent.click(rowFor('Ravi a'));
      await vi.advanceTimersByTimeAsync(0);
    });

    // Fifty newer calls: the poll no longer says anything about this one, so
    // its last known status ("ringing") cannot be trusted to mean it still is.
    items = Array.from({ length: 50 }, (_, i) => row(`n${i}`));
    landed = true;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(12_000);
    });

    expect(detailCalls()).toHaveLength(2);
    expect(screen.getByText('Send the rate list')).toBeTruthy();
  });

  it('bounds the re-reads of a pushed-off call too, though its last status still says ringing', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    let items = [row('a', { status: 'ringing', durationSecs: null, disposition: null })];
    serve(
      () => page({ items, total: items.length, totalPages: 1 }),
      (id) => detail(id, { summary: null, transcript: null }),
    );

    render(<Calls />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      fireEvent.click(rowFor('Ravi a'));
      await vi.advanceTimersByTimeAsync(0);
    });
    items = Array.from({ length: 50 }, (_, i) => row(`n${i}`));
    for (let i = 0; i < 30; i++) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(12_000);
      });
    }

    // The first read, the one for the call having ended, then the bound.
    expect(detailCalls()).toHaveLength(17);
  });

  it('refetches such a detail on the next open when the row was closed as the call ended', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    let status = 'ringing';
    serve(() => page({ items: [row('a', { status })], total: 1, totalPages: 1 }));

    render(<Calls />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      fireEvent.click(rowFor('Ravi a'));
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      fireEvent.click(rowFor('Ravi a'));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(detailCalls()).toHaveLength(1);

    status = 'completed';
    await act(async () => {
      await vi.advanceTimersByTimeAsync(12_000);
    });
    // Closed, so nothing is fetched for a row nobody is looking at…
    expect(detailCalls()).toHaveLength(1);

    // …until it is opened again.
    await act(async () => {
      fireEvent.click(rowFor('Ravi a'));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(detailCalls()).toHaveLength(2);
  });

  it('renders a detail with every optional field absent', async () => {
    serve(page({ items: [row('a', { upstreamCallId: null })], total: 1, totalPages: 1 }), (id) => ({ id }));

    render(<Calls />);
    await screen.findByText('Ravi a');
    fireEvent.click(rowFor('Ravi a'));

    expect(await screen.findByText(/no transcript was recorded/i)).toBeTruthy();
  });
});

describe('empty and failed states', () => {
  it('says the workspace has no calls when nothing is filtered', async () => {
    serve(page());

    render(<Calls />);

    expect(await screen.findByText('No calls yet')).toBeTruthy();
  });

  it('says the search matched nothing, which is a different fact', async () => {
    nav.set(new URLSearchParams({ q: 'zzz' }));
    serve(page());

    render(<Calls />);

    expect(await screen.findByText('No calls match that search.')).toBeTruthy();
    expect(screen.queryByText('No calls yet')).toBeNull();
  });

  it('says the filters matched nothing', async () => {
    nav.set(new URLSearchParams({ status: 'failed' }));
    serve(page());

    render(<Calls />);

    expect(await screen.findByText('No calls match these filters.')).toBeTruthy();
  });

  it('treats an empty payload as no calls rather than crashing', async () => {
    serve({} as CallLogPage);

    render(<Calls />);

    expect(await screen.findByText('No calls yet')).toBeTruthy();
  });

  it('offers the way back to page 1 when a page past the end is refused', async () => {
    const { ApiError } = await import('@/lib/api');
    nav.set(new URLSearchParams({ page: '99999999', q: 'surat' }));
    api.mockImplementation((path: string) => {
      if (isList(path)) {
        return toUrl(path).searchParams.get('page') === '1'
          ? Promise.resolve(page({ items: [row('a')], total: 1, totalPages: 1 }))
          : Promise.reject(new ApiError('VALIDATION_ERROR', 'page must be a whole number between 1 and 1000000.', 400));
      }
      if (path.includes('/agents')) return Promise.resolve([]);
      return Promise.resolve({ campaigns: [] });
    });

    render(<Calls />);
    expect(await screen.findByRole('alert')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Back to page 1' }));

    const url = toUrl(replace.mock.calls[0][0]);
    expect(url.searchParams.get('page')).toBe('1');
    // The search the reader was on survives; only the page was wrong.
    expect(url.searchParams.get('q')).toBe('surat');
    expect(await screen.findByText('Ravi a')).toBeTruthy();
  });

  it('reports a failure as a failure, with a retry', async () => {
    const { ApiError } = await import('@/lib/api');
    api.mockImplementation((path: string) => {
      if (isList(path)) return Promise.reject(new ApiError('UPSTREAM_ERROR', 'rg_live_secret', 502));
      if (path.includes('/agents')) return Promise.resolve([]);
      return Promise.resolve({ campaigns: [] });
    });

    render(<Calls />);

    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.queryByText('No calls yet')).toBeNull();
    expect(document.body.textContent).not.toContain('rg_live_secret');
    expect(screen.getByRole('button', { name: /try again/i })).toBeTruthy();
  });
});

describe('an older backend', () => {
  // What it really sends: Express's HTML 404 for a route it does not mount,
  // which `useApi` reports as INTERNAL_ERROR carrying the status it saw.
  it('says the call log needs a newer server, and stops polling', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    const { ApiError } = await import('@/lib/api');
    api.mockImplementation((path: string) => {
      if (isList(path)) return Promise.reject(new ApiError('INTERNAL_ERROR', 'Unexpected response (HTTP 404).', 404));
      if (path.includes('/agents')) return Promise.resolve([]);
      return Promise.resolve({ campaigns: [] });
    });

    render(<Calls />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(screen.getByText('The call log needs a newer server.')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('button', { name: /try again/i })).toBeNull();
    expect(screen.queryByText('Live · updates every 12s')).toBeNull();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(36_000);
    });
    expect(listCalls()).toHaveLength(1);
  });

  it('still names the filter when the server refuses a campaign it does not hold', async () => {
    const { ApiError } = await import('@/lib/api');
    nav.set(new URLSearchParams({ campaignId: 'cmp_gone' }));
    api.mockImplementation((path: string) => {
      if (isList(path)) return Promise.reject(new ApiError('NOT_FOUND', 'Campaign not found.', 404));
      if (path.includes('/agents')) return Promise.resolve([]);
      return Promise.resolve({ campaigns: [] });
    });

    render(<Calls />);

    expect(await screen.findByText('That filter names a campaign or agent this workspace does not have.')).toBeTruthy();
    expect(screen.queryByText('The call log needs a newer server.')).toBeNull();
  });
});

describe('the workspace currency guard', () => {
  it('discards a response that arrives after the workspace changed', async () => {
    let resolveFirst: (value: CallLogPage) => void = () => {};
    const first = new Promise<CallLogPage>((r) => {
      resolveFirst = r;
    });
    api.mockImplementation((path: string) => {
      if (path.includes('/ws_1/call-log?')) return first;
      if (path.includes('/ws_2/call-log?')) return Promise.resolve(page());
      if (path.includes('/agents')) return Promise.resolve([]);
      return Promise.resolve({ campaigns: [] });
    });

    const { rerender } = render(<Calls />);
    activeWorkspace = { id: 'ws_2', name: 'Theirs', role: 'MEMBER', isOwner: false };
    rerender(<Calls />);

    await act(async () => {
      resolveFirst(page({ items: [row('stale')], total: 1, totalPages: 1 }));
    });

    await waitFor(() => expect(screen.getByText('No calls yet')).toBeTruthy());
    expect(screen.queryByText('Ravi stale')).toBeNull();
  });

  it('does not keep the previous workspace rows on screen while the new one loads', async () => {
    api.mockImplementation((path: string) => {
      if (path.includes('/ws_1/call-log?')) return Promise.resolve(page({ items: [row('mine')], total: 1, totalPages: 1 }));
      if (path.includes('/ws_2/call-log?')) return new Promise(() => {});
      if (path.includes('/agents')) return Promise.resolve([]);
      return Promise.resolve({ campaigns: [] });
    });

    const { rerender } = render(<Calls />);
    await screen.findByText('Ravi mine');

    activeWorkspace = { id: 'ws_2', name: 'Theirs', role: 'MEMBER', isOwner: false };
    rerender(<Calls />);

    await waitFor(() => expect(screen.queryByText('Ravi mine')).toBeNull());
  });
});

describe('the campaign picker', () => {
  /** The picker needs names, not the per-campaign aggregates the Campaigns
   *  page draws; asking for those ran past the request timeout. */
  it('asks for the campaigns without their aggregates', async () => {
    serve(page());
    render(<Calls />);

    await waitFor(() =>
      expect(api).toHaveBeenCalledWith('/api/workspaces/ws_1/campaigns?include=none'),
    );
  });
});
