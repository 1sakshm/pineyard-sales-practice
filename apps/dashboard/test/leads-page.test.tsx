import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { LeadDetail, LeadRow, LeadsPage } from '@/lib/types';

/**
 * The Leads page: each lead once, at the best bucket any of its calls reached.
 *
 * The URL is the page's state — tab, search, campaign and page — so these
 * tests drive it through `useSearchParams` and read what the page asks the
 * router and the backend for. Every payload field is optional because the
 * dashboard deploys ahead of the backend; one test renders a payload that
 * predates the page entirely.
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

const toParams = (url: string) => new URL(url, 'http://dash.test').searchParams;
const replace = vi.fn((url: string) => nav.set(toParams(url)));
const push = vi.fn((url: string) => nav.set(toParams(url)));

vi.mock('next/navigation', async () => {
  const React = await import('react');
  return {
    useRouter: () => ({ replace, push }),
    useSearchParams: () => React.useSyncExternalStore(nav.subscribe, nav.get, nav.get),
  };
});

type TestWorkspace = { id: string; name: string; role: string; isOwner: boolean };
const WS_1: TestWorkspace = { id: 'ws_1', name: 'Ours', role: 'MEMBER', isOwner: false };
const WS_2: TestWorkspace = { id: 'ws_2', name: 'Theirs', role: 'MEMBER', isOwner: false };
let activeWorkspace: TestWorkspace = WS_1;
vi.mock('@/components/workspace-provider', () => ({
  useWorkspace: () => ({ activeWorkspace }),
}));

vi.mock('@clerk/nextjs', () => ({
  useAuth: () => ({ getToken: async () => 'session-token' }),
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

const downloadCsv = vi.fn();
vi.mock('@/lib/download-csv', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/download-csv')>()),
  downloadCsv: (...args: unknown[]) => downloadCsv(...args),
}));

const { default: Leads } = await import('@/app/(dash)/leads/page');

const TABS = [
  { key: 't:hot', name: 'HOT', won: true, count: 12 },
  { key: 't:warm', name: 'WARM', won: true, count: 30 },
  { key: 't:cold', name: 'COLD', won: false, count: 0 },
  { key: 'not_connected', name: 'Not connected', won: false, count: 7 },
  { key: 'not_dialled', name: 'Not dialled yet', won: false, count: 4 },
];

function lead(id: string, overrides: Partial<LeadRow> = {}): LeadRow {
  return {
    id,
    campaign: { id: 'cmp_1', name: 'Moomba outbound' },
    phone: '+919876543210',
    fields: {
      name: `Name ${id}`,
      business: `Shop ${id}`,
      city: 'Pune',
      category: 'Kirana',
      volume: '10 kg',
    },
    attempts: 3,
    longestCallSecs: 125,
    tier: { key: 'hot', name: 'HOT', won: true },
    whatsapp: null,
    enrolledAt: '2026-09-20T04:00:00.000Z',
    importedHistory: false,
    ...overrides,
  };
}

function leadsPage(overrides: Partial<LeadsPage> = {}): LeadsPage {
  return {
    tabs: TABS,
    bucket: 't:hot',
    items: [lead('l1'), lead('l2')],
    page: 1,
    pageSize: 50,
    total: 2,
    totalPages: 1,
    ...overrides,
  };
}

const detail = (id: string, overrides: Partial<LeadDetail> = {}): LeadDetail => ({
  id,
  statusMix: [
    { label: 'completed', count: 2 },
    { label: 'no_answer', count: 3 },
  ],
  costCredits: 4.25,
  representativeCall: {
    id: 'att_1',
    summary: { source: 'extraction', text: 'Asked for the rate list on WhatsApp.' },
    transcript: {
      kind: 'turns',
      turns: [{ role: 'user', content: 'Send the rate list.', timestamp: null }],
    },
    themes: [],
    extraction: null,
    recordingAvailable: false,
    upstreamCallId: null,
  },
  whatsapp: [],
  ...overrides,
});

/** Paths the page asked the backend for, filtered to one route. */
const calls = (fragment: string) =>
  api.mock.calls.map(([path]) => path as string).filter((path) => path.includes(fragment));

const leadsCalls = () => calls('/leads?');

function serve({
  list = leadsPage(),
  details = {} as Record<string, LeadDetail | (() => Promise<never>)>,
}: {
  list?: LeadsPage | Promise<never>;
  /** A function answers lazily, so a rejection is created only when asked for. */
  details?: Record<string, LeadDetail | (() => Promise<never>)>;
} = {}) {
  api.mockImplementation((path: string) => {
    if (path.includes('/leads?')) return list instanceof Promise ? list : Promise.resolve(list);
    const one = path.match(/\/leads\/([^/?]+)$/);
    if (one) {
      const found = details[one[1]];
      if (typeof found === 'function') return found();
      return Promise.resolve(found ?? detail(one[1]));
    }
    if (path.endsWith('/campaigns?include=none')) {
      return Promise.resolve({
        campaigns: [
          { id: 'cmp_1', name: 'Moomba outbound', type: 'OUTBOUND' },
          { id: 'cmp_2', name: 'Moomba reactivation', type: 'BOTH' },
          { id: 'cmp_3', name: 'Moomba helpline', type: 'INBOUND' },
        ],
      });
    }
    return Promise.resolve(null);
  });
}

/** The query string of the last URL the page navigated to. */
function lastNavigation(): URLSearchParams {
  const all = [...replace.mock.calls, ...push.mock.calls];
  const url = String(all[all.length - 1]?.[0] ?? '');
  return new URLSearchParams(url.split('?')[1] ?? '');
}

beforeEach(() => {
  vi.clearAllMocks();
  nav.set(new URLSearchParams());
  activeWorkspace = WS_1;
  replace.mockImplementation((url: string) => nav.set(toParams(url)));
  push.mockImplementation((url: string) => nav.set(toParams(url)));
  downloadCsv.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('the bucket tabs', () => {
  it('renders every tab with its count, in the order the server sent', async () => {
    serve();
    render(<Leads />);

    const tabs = await screen.findAllByRole('tab');
    expect(tabs.map((tab) => tab.textContent)).toEqual([
      expect.stringContaining('HOT'),
      expect.stringContaining('WARM'),
      expect.stringContaining('COLD'),
      expect.stringContaining('Not connected'),
      expect.stringContaining('Not dialled yet'),
    ]);
    expect(tabs[0].textContent).toContain('12');
    expect(tabs[1].textContent).toContain('30');
    expect(tabs[3].textContent).toContain('7');
  });

  it('marks the won tabs, and only those', async () => {
    serve();
    render(<Leads />);

    const tabs = await screen.findAllByRole('tab');
    expect(within(tabs[0]).queryByText('WON')).toBeTruthy();
    expect(within(tabs[1]).queryByText('WON')).toBeTruthy();
    expect(within(tabs[2]).queryByText('WON')).toBeNull();
    expect(within(tabs[3]).queryByText('WON')).toBeNull();
  });

  it('selects the tab the server says it served, not the first one', async () => {
    serve({ list: leadsPage({ bucket: 't:warm' }) });
    render(<Leads />);

    const warm = await screen.findByRole('tab', { name: /WARM/ });
    expect(warm.getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('tab', { name: /HOT/ }).getAttribute('aria-selected')).toBe('false');
  });

  it('asks for no bucket until the reader picks one, so the server can choose', async () => {
    serve();
    render(<Leads />);

    await screen.findAllByRole('tab');
    const params = new URLSearchParams(leadsCalls()[0].split('?')[1]);
    expect(params.has('bucket')).toBe(false);
    expect(params.get('pageSize')).toBe('50');
  });

  it('switching tab puts the bucket in the URL and resets the page', async () => {
    nav.set(new URLSearchParams({ bucket: 't:hot', page: '3' }));
    serve({ list: leadsPage({ page: 3, total: 200, totalPages: 4 }) });
    render(<Leads />);

    fireEvent.click(await screen.findByRole('tab', { name: /Not connected/ }));

    const next = lastNavigation();
    expect(next.get('bucket')).toBe('not_connected');
    expect(next.get('page') ?? '1').toBe('1');
  });

  it('requests the bucket the URL names', async () => {
    nav.set(new URLSearchParams({ bucket: 'not_dialled', page: '2' }));
    serve({ list: leadsPage({ bucket: 'not_dialled', page: 2, total: 60, totalPages: 2 }) });
    render(<Leads />);

    await screen.findAllByRole('tab');
    const params = new URLSearchParams(leadsCalls()[0].split('?')[1]);
    expect(params.get('bucket')).toBe('not_dialled');
    expect(params.get('page')).toBe('2');
  });

  it('moves between tabs with the arrow keys', async () => {
    serve();
    render(<Leads />);

    const hot = await screen.findByRole('tab', { name: /HOT/ });
    fireEvent.keyDown(hot, { key: 'ArrowRight' });

    expect(lastNavigation().get('bucket')).toBe('t:warm');
    expect(document.activeElement?.textContent).toContain('WARM');
  });

  it('collapses an open row when the tab changes', async () => {
    serve();
    render(<Leads />);

    fireEvent.click(await screen.findByText('Name l1'));
    expect(await screen.findByText('Asked for the rate list on WhatsApp.')).toBeTruthy();

    fireEvent.click(screen.getByRole('tab', { name: /WARM/ }));

    expect(screen.queryByText('Asked for the rate list on WhatsApp.')).toBeNull();
  });
});

describe('search and the campaign filter', () => {
  it('debounces the search, then puts q in the URL on page 1', async () => {
    nav.set(new URLSearchParams({ bucket: 't:hot', page: '2' }));
    serve({ list: leadsPage({ page: 2, total: 80, totalPages: 2 }) });
    render(<Leads />);
    await screen.findAllByRole('tab');

    vi.useFakeTimers();
    fireEvent.change(screen.getByRole('searchbox', { name: /search leads/i }), {
      target: { value: 'pune' },
    });

    act(() => vi.advanceTimersByTime(299));
    expect(replace).not.toHaveBeenCalled();

    act(() => vi.advanceTimersByTime(1));
    const next = lastNavigation();
    expect(next.get('q')).toBe('pune');
    expect(next.get('page') ?? '1').toBe('1');
    expect(next.get('bucket')).toBe('t:hot');
  });

  it('sends q from the URL to the server', async () => {
    nav.set(new URLSearchParams({ q: 'kirana' }));
    serve();
    render(<Leads />);

    await screen.findAllByRole('tab');
    expect(new URLSearchParams(leadsCalls()[0].split('?')[1]).get('q')).toBe('kirana');
  });

  it('offers the dialling campaigns, and none that only answers', async () => {
    serve();
    render(<Leads />);

    const select = await screen.findByRole('combobox', { name: /campaign/i });
    await waitFor(() => expect(within(select).queryByText('Moomba outbound')).toBeTruthy());
    expect(within(select).getByText('All campaigns')).toBeTruthy();
    expect(within(select).getByText('Moomba reactivation')).toBeTruthy();
    expect(within(select).queryByText('Moomba helpline')).toBeNull();
  });

  it('filtering by campaign puts it in the URL and resets the page', async () => {
    nav.set(new URLSearchParams({ page: '2' }));
    serve();
    render(<Leads />);

    const select = await screen.findByRole('combobox', { name: /campaign/i });
    await waitFor(() => expect(within(select).queryByText('Moomba outbound')).toBeTruthy());
    fireEvent.change(select, { target: { value: 'cmp_2' } });

    const next = lastNavigation();
    expect(next.get('campaignId')).toBe('cmp_2');
    expect(next.get('page') ?? '1').toBe('1');
  });

  it('sends the campaign from the URL to the server', async () => {
    nav.set(new URLSearchParams({ campaignId: 'cmp_1' }));
    serve();
    render(<Leads />);

    await screen.findAllByRole('tab');
    expect(new URLSearchParams(leadsCalls()[0].split('?')[1]).get('campaignId')).toBe('cmp_1');
  });

  it('filtering by longest call puts it in the URL, keeps the bucket, and resets the page', async () => {
    nav.set(new URLSearchParams({ bucket: 't:hot', page: '3' }));
    serve();
    render(<Leads />);

    fireEvent.change(await screen.findByRole('combobox', { name: 'Longest call' }), { target: { value: '120' } });

    const next = lastNavigation();
    expect(next.get('minDur')).toBe('120');
    expect(next.has('maxDur')).toBe(false);
    expect(next.get('bucket')).toBe('t:hot');
    expect(next.has('page')).toBe(false);
    await waitFor(() => {
      const sent = new URLSearchParams(leadsCalls()[leadsCalls().length - 1].split('?')[1]);
      expect(sent.get('minDurationSecs')).toBe('120');
    });
  });

  it('sends "under 30s" as a maximum, and Any length drops both bounds', async () => {
    nav.set(new URLSearchParams({ maxDur: '29' }));
    serve();
    render(<Leads />);

    const select = (await screen.findByRole('combobox', { name: 'Longest call' })) as HTMLSelectElement;
    expect(select.value).toBe('under30');
    const sent = new URLSearchParams(leadsCalls()[0].split('?')[1]);
    expect([sent.get('minDurationSecs'), sent.get('maxDurationSecs')]).toEqual([null, '29']);

    fireEvent.change(select, { target: { value: 'any' } });
    const next = lastNavigation();
    expect(next.has('minDur') || next.has('maxDur')).toBe(false);
  });

  it('says a call length emptied the bucket, which is a different fact from "no leads yet"', async () => {
    nav.set(new URLSearchParams({ minDur: '300' }));
    serve({ list: leadsPage({ items: [], total: 0 }) });
    render(<Leads />);

    expect(await screen.findByText('No leads in this bucket had a call of that length.')).toBeTruthy();
  });
});

describe('a scope that lacks the bucket', () => {
  it('drops the bucket when the campaign changes, since the new scope may not have that tier', async () => {
    nav.set(new URLSearchParams({ bucket: 't:hot', page: '2' }));
    serve();
    render(<Leads />);

    const select = await screen.findByRole('combobox', { name: /campaign/i });
    await waitFor(() => expect(within(select).queryByText('Moomba outbound')).toBeTruthy());
    fireEvent.change(select, { target: { value: 'cmp_2' } });

    const next = lastNavigation();
    expect(next.get('campaignId')).toBe('cmp_2');
    expect(next.has('bucket')).toBe(false);
    expect(next.has('page')).toBe(false);
  });

  it('falls back to the default tab, once and by replace, when the server does not know the bucket', async () => {
    const { ApiError } = await import('@/lib/api');
    nav.set(new URLSearchParams({ bucket: 't:gone', q: 'pune' }));
    api.mockImplementation((path: string) => {
      if (path.includes('/leads?')) {
        return new URLSearchParams(path.split('?')[1]).get('bucket') === 't:gone'
          ? Promise.reject(new ApiError('VALIDATION_ERROR', 'Unknown bucket: t:gone.', 400))
          : Promise.resolve(leadsPage());
      }
      if (path.endsWith('/campaigns?include=none')) return Promise.resolve({ campaigns: [] });
      return Promise.resolve(null);
    });
    render(<Leads />);

    expect(await screen.findByText('Name l1')).toBeTruthy();
    expect(screen.getByRole('tab', { name: /HOT/ }).getAttribute('aria-selected')).toBe('true');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(push).not.toHaveBeenCalled();
    expect(replace).toHaveBeenCalledTimes(1);
    const url = toParams(replace.mock.calls[0][0]);
    expect(url.has('bucket')).toBe(false);
    // Only the bucket was the problem; the search the link carried stays.
    expect(url.get('q')).toBe('pune');
    expect(leadsCalls()).toHaveLength(2);
  });

  it('keeps the tabs and the campaign filter usable when a request fails', async () => {
    const { ApiError } = await import('@/lib/api');
    api.mockImplementation((path: string) => {
      if (path.includes('/leads?')) {
        const params = new URLSearchParams(path.split('?')[1]);
        if (params.get('bucket') === 't:warm' || params.get('campaignId') === 'cmp_2') {
          return Promise.reject(new ApiError('UPSTREAM_ERROR', 'boom', 502));
        }
        return Promise.resolve(leadsPage({ bucket: params.get('bucket') ?? 't:hot' }));
      }
      if (path.endsWith('/campaigns?include=none')) {
        return Promise.resolve({
          campaigns: [
            { id: 'cmp_1', name: 'Moomba outbound', type: 'OUTBOUND' },
            { id: 'cmp_2', name: 'Moomba reactivation', type: 'BOTH' },
          ],
        });
      }
      return Promise.resolve(null);
    });
    render(<Leads />);

    fireEvent.click(await screen.findByRole('tab', { name: /WARM/ }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    // The failure is about one request. The tabs that were on screen still go
    // somewhere, and the reader can pick another one.
    expect(screen.getAllByRole('tab')).toHaveLength(5);
    fireEvent.click(screen.getByRole('tab', { name: /HOT/ }));
    expect(await screen.findByText('Name l1')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();

    // A campaign whose read fails still leaves the campaign select to get out.
    const select = screen.getByRole('combobox', { name: /campaign/i });
    await waitFor(() => expect(within(select).queryByText('Moomba reactivation')).toBeTruthy());
    fireEvent.change(select, { target: { value: 'cmp_2' } });
    expect(await screen.findByRole('alert')).toBeTruthy();
    fireEvent.change(screen.getByRole('combobox', { name: /campaign/i }), { target: { value: '' } });
    expect(await screen.findByText('Name l1')).toBeTruthy();
  });
});

describe('a workspace switch', () => {
  it('clears the rows, tabs, campaigns and exports, and drops the workspace-specific filters', async () => {
    nav.set(new URLSearchParams({ bucket: 't:hot', campaignId: 'cmp_1', q: 'pune', page: '2' }));
    api.mockImplementation((path: string) => {
      if (path.includes('/ws_1/leads?')) return Promise.resolve(leadsPage({ page: 2, totalPages: 2, total: 52 }));
      if (path.includes('/ws_1/campaigns?include=none')) {
        return Promise.resolve({ campaigns: [{ id: 'cmp_1', name: 'Moomba outbound', type: 'OUTBOUND' }] });
      }
      // The new workspace has not answered yet.
      return new Promise(() => {});
    });
    const { rerender } = render(<Leads />);
    expect(await screen.findByText('Name l1')).toBeTruthy();
    await waitFor(() =>
      expect(within(screen.getByRole('combobox', { name: /campaign/i })).queryByText('Moomba outbound')).toBeTruthy(),
    );

    activeWorkspace = WS_2;
    rerender(<Leads />);

    await waitFor(() => expect(screen.queryByText('Name l1')).toBeNull());
    expect(screen.queryAllByRole('tab')).toHaveLength(0);
    expect(screen.queryByRole('button', { name: /export/i })).toBeNull();
    expect(screen.queryByText('Moomba outbound')).toBeNull();

    // The bucket and campaign named workspace A's things; the search did not.
    const url = lastNavigation();
    expect(url.has('bucket')).toBe(false);
    expect(url.has('campaignId')).toBe(false);
    expect(url.has('page')).toBe(false);
    expect(url.get('q')).toBe('pune');

    // Nothing was asked of workspace B with workspace A's keys.
    await waitFor(() => expect(calls('/ws_2/leads?').length).toBeGreaterThan(0));
    for (const path of calls('/ws_2/leads?')) {
      const params = new URLSearchParams(path.split('?')[1]);
      expect(params.has('bucket')).toBe(false);
      expect(params.has('campaignId')).toBe(false);
    }
  });

  it('does not paint a response for the workspace it left', async () => {
    let resolveFirst: (value: LeadsPage) => void = () => {};
    const first = new Promise<LeadsPage>((r) => {
      resolveFirst = r;
    });
    api.mockImplementation((path: string) => {
      if (path.includes('/ws_1/leads?')) return first;
      if (path.includes('/ws_2/leads?')) return Promise.resolve(leadsPage({ items: [lead('b1')], total: 1 }));
      if (path.endsWith('/campaigns?include=none')) return Promise.resolve({ campaigns: [] });
      return Promise.resolve(null);
    });
    const { rerender } = render(<Leads />);
    activeWorkspace = WS_2;
    rerender(<Leads />);
    expect(await screen.findByText('Name b1')).toBeTruthy();

    await act(async () => {
      resolveFirst(leadsPage({ items: [lead('stale')], total: 1 }));
    });

    expect(screen.getByText('Name b1')).toBeTruthy();
    expect(screen.queryByText('Name stale')).toBeNull();
  });
  it('does not paint the workspace it left while the new one waits on its URL', async () => {
    // The switch drops the old campaign from the URL before the new workspace
    // is asked anything, so for a moment no newer request exists to outrank
    // the old one. Only the workspace check stands between it and the screen.
    let resolveFirst: (value: LeadsPage) => void = () => {};
    const first = new Promise<LeadsPage>((r) => {
      resolveFirst = r;
    });
    nav.set(new URLSearchParams({ campaignId: 'cmp_1' }));
    api.mockImplementation((path: string) => {
      if (path.includes('/ws_1/leads?')) return first;
      if (path.endsWith('/campaigns?include=none')) return Promise.resolve({ campaigns: [] });
      return new Promise(() => {});
    });
    const held: string[] = [];
    replace.mockImplementation((url: string) => {
      held.push(url);
    });
    const { rerender } = render(<Leads />);
    activeWorkspace = WS_2;
    rerender(<Leads />);
    await waitFor(() => expect(held).toHaveLength(1));

    await act(async () => {
      resolveFirst(leadsPage({ items: [lead('stale')], total: 1 }));
    });

    expect(screen.queryByText('Name stale')).toBeNull();
    expect(calls('/ws_2/leads?')).toHaveLength(0);
  });
});

describe('stale responses', () => {
  it('never paints a slower, older answer over a newer one', async () => {
    let resolveOld: (value: LeadsPage) => void = () => {};
    const old = new Promise<LeadsPage>((r) => {
      resolveOld = r;
    });
    api.mockImplementation((path: string) => {
      if (path.includes('/leads?')) {
        return new URLSearchParams(path.split('?')[1]).get('q') === 'new'
          ? Promise.resolve(leadsPage({ items: [lead('new')], total: 1 }))
          : old;
      }
      if (path.endsWith('/campaigns?include=none')) return Promise.resolve({ campaigns: [] });
      return Promise.resolve(null);
    });
    render(<Leads />);
    act(() => nav.set(new URLSearchParams({ q: 'new' })));
    expect(await screen.findByText('Name new')).toBeTruthy();

    await act(async () => {
      resolveOld(leadsPage({ items: [lead('old')], total: 1 }));
    });

    expect(screen.getByText('Name new')).toBeTruthy();
    expect(screen.queryByText('Name old')).toBeNull();
  });
});

describe('tab ids', () => {
  it('gives a tab keyed with a space a usable id, and labels the panel with it', async () => {
    const tabs = [
      { key: 't:not interested', name: 'Not interested', won: false, count: 3 },
      { key: 't:hot', name: 'HOT', won: true, count: 1 },
    ];
    serve({ list: leadsPage({ tabs, bucket: 't:not interested' }) });
    render(<Leads />);

    const tab = await screen.findByRole('tab', { name: /Not interested/ });
    expect(tab.id).toMatch(/^[A-Za-z][\w-]*$/);
    const panel = screen.getByRole('tabpanel');
    expect(panel.getAttribute('aria-labelledby')).toBe(tab.id);
    expect(document.getElementById(tab.id)).toBe(tab);
    // Distinct keys keep distinct ids.
    expect(screen.getByRole('tab', { name: /HOT/ }).id).not.toBe(tab.id);

    // The key itself still names the bucket to the URL.
    fireEvent.click(screen.getByRole('tab', { name: /HOT/ }));
    fireEvent.click(tab);
    expect(lastNavigation().get('bucket')).toBe('t:not interested');
  });
});

describe('the rows', () => {
  it('shows each lead with its fields, longest call as m:ss, and its campaign', async () => {
    serve({ list: leadsPage({ items: [lead('l1')], total: 1 }) });
    render(<Leads />);

    const row = (await screen.findByText('Name l1')).closest('tr')!;
    const cells = within(row);
    expect(cells.getByText('Shop l1')).toBeTruthy();
    expect(cells.getByText('Pune')).toBeTruthy();
    expect(cells.getByText('Kirana')).toBeTruthy();
    expect(cells.getByText('10 kg')).toBeTruthy();
    expect(cells.getByText('2:05')).toBeTruthy();
    expect(cells.getByText('3')).toBeTruthy();
    expect(cells.getByText('Moomba outbound')).toBeTruthy();
  });

  it('says each WhatsApp state in words, with the time as a title', async () => {
    serve({
      list: leadsPage({
        items: [
          lead('sent', { whatsapp: { status: 'sent', at: '2026-09-27T12:42:00.000Z' } }),
          lead('skip', { whatsapp: { status: 'skipped', at: '2026-09-27T12:42:00.000Z' } }),
          lead('fail', { whatsapp: { status: 'failed', at: '2026-09-27T12:42:00.000Z' } }),
          lead('none', { whatsapp: null }),
        ],
        total: 4,
      }),
    });
    render(<Leads />);

    const rowOf = async (id: string) => (await screen.findByText(`Name ${id}`)).closest('tr')!;

    const sent = within(await rowOf('sent')).getByText(/Sent/);
    expect(sent.textContent).toContain('✓');
    expect(sent.getAttribute('title')).toBeTruthy();
    expect(within(await rowOf('skip')).getByText('Skipped')).toBeTruthy();
    expect(within(await rowOf('fail')).getByText('Failed')).toBeTruthy();
    expect(within(await rowOf('none')).queryByText(/Sent|Skipped|Failed/)).toBeNull();
  });

  it('says "no leads yet" when the bucket is empty and nothing is searched', async () => {
    serve({ list: leadsPage({ items: [], total: 0 }) });
    render(<Leads />);

    expect(await screen.findByText('No leads in this bucket yet.')).toBeTruthy();
  });

  it('says "no match" when a search empties the bucket, which is a different fact', async () => {
    nav.set(new URLSearchParams({ q: 'zzz' }));
    serve({ list: leadsPage({ items: [], total: 0 }) });
    render(<Leads />);

    expect(await screen.findByText('No leads in this bucket match that search.')).toBeTruthy();
  });

  it('pages with a range and a total', async () => {
    nav.set(new URLSearchParams({ page: '2' }));
    serve({
      list: leadsPage({ items: [lead('l51')], page: 2, pageSize: 50, total: 120, totalPages: 3 }),
    });
    render(<Leads />);

    expect(await screen.findByText(/Showing 51–51 of 120/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /next/i }));
    expect(lastNavigation().get('page')).toBe('3');
  });
});

describe('the expanded row', () => {
  it('fetches a lead once, however often it is opened', async () => {
    serve();
    render(<Leads />);

    const name = await screen.findByText('Name l1');
    fireEvent.click(name);
    await screen.findByText('Asked for the rate list on WhatsApp.');
    fireEvent.click(name);
    fireEvent.click(name);
    await screen.findByText('Asked for the rate list on WhatsApp.');

    expect(calls('/leads/l1')).toHaveLength(1);
  });

  it('opens from the keyboard', async () => {
    serve();
    render(<Leads />);

    const row = (await screen.findByText('Name l1')).closest('tr')!;
    fireEvent.keyDown(row, { key: 'Enter' });

    expect(await screen.findByText('Asked for the rate list on WhatsApp.')).toBeTruthy();
    expect(row.getAttribute('aria-expanded')).toBe('true');
  });

  it('shows the call mix, the cost and the best call under its own label', async () => {
    serve();
    render(<Leads />);

    fireEvent.click(await screen.findByText('Name l1'));

    expect(await screen.findByText('completed ×2, no_answer ×3')).toBeTruthy();
    expect(screen.getByText('4.25 credits')).toBeTruthy();
    expect(screen.getByText('From the best call')).toBeTruthy();
  });

  it('names imported history rather than a date', async () => {
    serve({ list: leadsPage({ items: [lead('l1', { importedHistory: true })], total: 1 }) });
    render(<Leads />);

    fireEvent.click(await screen.findByText('Name l1'));

    expect(await screen.findByText('Imported history')).toBeTruthy();
  });

  it('says a lead nobody dialled has no conversation', async () => {
    serve({
      list: leadsPage({
        bucket: 'not_dialled',
        items: [lead('l1', { attempts: 0, longestCallSecs: null, tier: null })],
        total: 1,
      }),
      details: { l1: detail('l1', { statusMix: [], costCredits: 0, representativeCall: null }) },
    });
    render(<Leads />);

    fireEvent.click(await screen.findByText('Name l1'));

    expect(await screen.findByText('Not dialled yet.')).toBeTruthy();
  });

  it('says a lead dialled and never reached has no conversation to show', async () => {
    serve({
      list: leadsPage({
        bucket: 'not_connected',
        items: [lead('l1', { attempts: 4, longestCallSecs: null, tier: null })],
        total: 1,
      }),
      details: {
        l1: detail('l1', {
          statusMix: [{ label: 'no_answer', count: 4 }],
          representativeCall: {
            id: 'att_9',
            summary: null,
            transcript: { kind: 'unavailable', reason: 'not_connected' },
            themes: [],
            extraction: null,
            recordingAvailable: false,
            upstreamCallId: null,
          },
        }),
      },
    });
    render(<Leads />);

    fireEvent.click(await screen.findByText('Name l1'));

    expect(
      await screen.findByText('Dialled but never reached, so there is no conversation to show.'),
    ).toBeTruthy();
  });

  it('says so when the detail could not be loaded, and can try again', async () => {
    serve({ details: { l1: () => Promise.reject(new Error('boom')) } });
    render(<Leads />);

    fireEvent.click(await screen.findByText('Name l1'));

    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByRole('button', { name: /try again/i })).toBeTruthy();
  });
});

describe('the exports', () => {
  it('exports the served tab with its own bucket, search and campaign', async () => {
    nav.set(new URLSearchParams({ q: 'pune', campaignId: 'cmp_1' }));
    serve();
    render(<Leads />);

    fireEvent.click(await screen.findByRole('button', { name: 'Export HOT CSV' }));

    await waitFor(() => expect(downloadCsv).toHaveBeenCalledTimes(1));
    const { path, token } = downloadCsv.mock.calls[0][0];
    expect(path.startsWith('/api/workspaces/ws_1/leads/export?')).toBe(true);
    const params = new URLSearchParams(path.split('?')[1]);
    expect(params.get('bucket')).toBe('t:hot');
    expect(params.get('q')).toBe('pune');
    expect(params.get('campaignId')).toBe('cmp_1');
    expect(token).toBe('session-token');
  });

  it('exports every bucket with bucket=all, under the same search and campaign', async () => {
    nav.set(new URLSearchParams({ q: 'pune', campaignId: 'cmp_1' }));
    serve();
    render(<Leads />);

    // Labelled for what it exports: every bucket, not every lead in the
    // workspace — the search and the campaign still narrow it.
    fireEvent.click(await screen.findByRole('button', { name: 'Export all buckets' }));

    await waitFor(() => expect(downloadCsv).toHaveBeenCalledTimes(1));
    const params = new URLSearchParams(downloadCsv.mock.calls[0][0].path.split('?')[1]);
    expect(params.get('bucket')).toBe('all');
    expect(params.get('q')).toBe('pune');
    expect(params.get('campaignId')).toBe('cmp_1');
  });

  it('exports under the same call length as the list', async () => {
    nav.set(new URLSearchParams({ minDur: '60', maxDur: '600' }));
    serve();
    render(<Leads />);

    fireEvent.click(await screen.findByRole('button', { name: 'Export all buckets' }));

    await waitFor(() => expect(downloadCsv).toHaveBeenCalledTimes(1));
    const params = new URLSearchParams(downloadCsv.mock.calls[0][0].path.split('?')[1]);
    expect(params.get('minDurationSecs')).toBe('60');
    expect(params.get('maxDurationSecs')).toBe('600');
  });

  it('disables the tab export when the tab is empty', async () => {
    serve({ list: leadsPage({ bucket: 't:cold', items: [], total: 0 }) });
    render(<Leads />);

    const button = await screen.findByRole('button', { name: 'Export COLD CSV' });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    expect(
      (screen.getByRole('button', { name: 'Export all buckets' }) as HTMLButtonElement).disabled,
    ).toBe(false);
  });

  it('disables both when there are no leads at all', async () => {
    serve({
      list: leadsPage({
        tabs: TABS.map((tab) => ({ ...tab, count: 0 })),
        items: [],
        total: 0,
      }),
    });
    render(<Leads />);

    const all = await screen.findByRole('button', { name: 'Export all buckets' });
    expect((all as HTMLButtonElement).disabled).toBe(true);
    expect(
      (screen.getByRole('button', { name: 'Export HOT CSV' }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it('reports a failed export rather than doing nothing', async () => {
    downloadCsv.mockRejectedValue(new Error('The export failed (HTTP 500).'));
    serve();
    render(<Leads />);

    fireEvent.click(await screen.findByRole('button', { name: 'Export all buckets' }));

    expect(await screen.findByText('The export failed (HTTP 500).')).toBeTruthy();
  });
});

describe('an older backend', () => {
  it('says leads are not available when the payload carries no tabs', async () => {
    serve({ list: { items: [] } as LeadsPage });
    render(<Leads />);

    expect(await screen.findByText('Leads are not available from this server yet.')).toBeTruthy();
    expect(screen.queryAllByRole('tab')).toHaveLength(0);
  });

  // What an older backend really sends: Express's HTML 404 for a route it does
  // not mount, which `useApi` cannot parse and reports as INTERNAL_ERROR with
  // the status it saw.
  it('says leads are not available when the server does not serve the route at all', async () => {
    const { ApiError } = await import('@/lib/api');
    serve({ list: Promise.reject(new ApiError('INTERNAL_ERROR', 'Unexpected response (HTTP 404).', 404)) });
    render(<Leads />);

    expect(await screen.findByText('Leads are not available from this server yet.')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says so with a campaign picked too: the route is missing, not the campaign', async () => {
    const { ApiError } = await import('@/lib/api');
    nav.set(new URLSearchParams({ campaignId: 'cmp_1' }));
    serve({ list: Promise.reject(new ApiError('INTERNAL_ERROR', 'Unexpected response (HTTP 404).', 404)) });
    render(<Leads />);

    expect(await screen.findByText('Leads are not available from this server yet.')).toBeTruthy();
    expect(screen.queryByText('That campaign is not in this workspace.')).toBeNull();
  });

  it('still names the campaign when the server refuses one it does not hold', async () => {
    const { ApiError } = await import('@/lib/api');
    nav.set(new URLSearchParams({ campaignId: 'cmp_1' }));
    serve({ list: Promise.reject(new ApiError('NOT_FOUND', 'Campaign not found.', 404)) });
    render(<Leads />);

    expect(await screen.findByText('That campaign is not in this workspace.')).toBeTruthy();
    expect(screen.queryByText('Leads are not available from this server yet.')).toBeNull();
  });

  it('renders rows whose optional fields are all absent', async () => {
    serve({ list: leadsPage({ items: [{ id: 'bare' } as LeadRow], total: 1 }) });
    render(<Leads />);

    await screen.findAllByRole('tab');
    fireEvent.click(screen.getAllByRole('row').find((row) => row.getAttribute('aria-expanded'))!);
    await waitFor(() => expect(calls('/leads/bare')).toHaveLength(1));
  });
});
