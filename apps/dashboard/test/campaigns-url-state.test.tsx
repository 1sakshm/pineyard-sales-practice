import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { Campaign } from '@/lib/types';
import { campaignStats } from './helpers/campaign-stats';

/**
 * The filter, the page and the tab live in the address bar.
 *
 * That is what makes a view a link somebody can send and the back button walk
 * the reader's own path. Two rules are load-bearing and easy to lose: a
 * default is **omitted** from the URL rather than written into it, so two
 * readers looking at the same thing hold the same address; and a value that
 * arrives unrecognised **falls back** rather than refusing to render, because
 * it came from a link somebody may have edited and a blank page punishes a
 * reader who never typed it.
 */

// The list's pager is HeroUI Pagination, built on React Aria, which escapes
// ids with CSS.escape and measures with ResizeObserver; jsdom has neither
// (matchMedia is stubbed in test/setup.ts).
beforeAll(() => {
  if (!globalThis.CSS) {
    globalThis.CSS = {
      escape: (value: string) => value.replace(/[^a-zA-Z0-9_-]/g, (c) => `\\${c}`),
    } as unknown as typeof CSS;
  }
  if (!globalThis.ResizeObserver) {
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
  }
});

const replace = vi.fn();
const push = vi.fn();
let search = new URLSearchParams();

// The page's header now carries the campaign export controls, which mint a
// Clerk session token for the authenticated CSV routes. Mocked here rather
// than wrapped in a real <ClerkProvider>: these cases are about the page's own
// data flow, and a provider would pull a network-backed auth stack into every
// one of them.
vi.mock('@clerk/nextjs', () => ({
  useAuth: () => ({ getToken: async () => 'session-token' }),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace, push }),
  useSearchParams: () => search,
  useParams: () => ({ id: 'camp_1' }),
}));

const activeWorkspace: { id: string; name: string; role: string; isOwner: boolean } = {
  id: 'ws_1',
  name: 'Ours',
  role: 'ADMIN',
  isOwner: true,
};
vi.mock('@/components/workspace-provider', () => ({
  useWorkspace: () => ({ activeWorkspace }),
}));

const api = vi.fn();
vi.mock('@/lib/api', () => ({
  useApi: () => api,
  useUpload: () => vi.fn(),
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

const { default: CampaignsPage } = await import('@/app/(dash)/campaigns/page');
const { default: CampaignDetail } = await import('@/app/(dash)/campaigns/[id]/page');

function campaign(over: Partial<Campaign> = {}): Campaign {
  return {
    id: 'camp_1',
    name: 'Q3 outreach',
    agentId: null,
    agent: null,
    phoneNumberId: null,
    phoneNumber: null,
    phoneNumberIds: [],
    status: 'DRAFT',
    description: null,
    fromTime: null,
    toTime: null,
    timezone: null,
    defaultCountry: null,
    retryCount: 2,
    cooldownMinutes: 30,
    retryDelaysMinutes: [],
    concurrencyLimit: 2,
    retryConcurrency: 0,
    retrySharePercent: 0,
    callbackEnabled: true,
    goalEnabled: false,
    // The follow-up lane, live since 2026-09-09. Zero follow-ups keeps these
    // fixtures describing what they always did: one conversation and no more.
    maxGoalFollowUps: 0,
    followUpDelayHours: 24,
    maxDialsPerDay: 2,
    variableMap: null,
    scheduledStartAt: null,
    scheduleError: null,
    totalContacts: 0,
    completedCount: 0,
    failedCount: 0,
    skippedCount: 0,
    startedAt: null,
    pausedAt: null,
    completedAt: null,
    stoppedAt: null,
    createdAt: '2026-08-01T00:00:00.000Z',
    updatedAt: '2026-08-01T00:00:00.000Z',
    contactCount: 0,
    ...over,
  };
}

/** Answers every request this page makes, so one surface's absence does not
 *  look like a failure of another. */
function serve(
  campaigns: Campaign[],
  leadBuckets: () => Promise<unknown> = () =>
    Promise.resolve({
      leadBuckets: Object.fromEntries(
        campaigns.filter((c) => c.leadBuckets).map((c) => [c.id, c.leadBuckets]),
      ),
      computedAt: '2026-11-06T10:00:00.000Z',
    }),
) {
  api.mockImplementation((path: string) => {
    if (path.endsWith('/campaigns/lead-buckets')) return leadBuckets();
    if (/\/campaigns\/camp_1(\?|$)/.test(path)) return Promise.resolve(campaigns[0]);
    if (path.includes('/stats')) return Promise.resolve(campaignStats());
    if (path.includes('/attempts')) return Promise.resolve({ attempts: [], total: 0 });
    // Before the contacts branch: a journey path contains `/contacts/` too,
    // and answered with a LIST the dialog reads `contact` off an object that
    // has none.
    if (path.includes('/journey')) {
      return Promise.resolve({
        campaign: {
          id: 'camp_1',
          name: 'Q3 outreach',
          retryCount: 3,
          cooldownMinutes: 30,
          retryDelaysMinutes: [],
        },
        contact: {
          campaignContactId: 'cc_9',
          contactId: 'ct_9',
          name: 'Asha',
          phone: '+919000000001',
          email: null,
          tags: [],
          metadata: {},
          status: 'PENDING',
          disposition: null,
          answeredBy: null,
          attempts: 0,
          nextEligibleAt: null,
          callbackAt: null,
          callbackCount: 0,
          callbackPending: false,
          creditsUsed: '0',
          lastSessionId: null,
          lastAttemptAt: null,
          addedAt: '2026-09-01T00:00:00.000Z',
        },
        attemptsRecorded: false,
        inFlight: null,
        events: [],
      });
    }
    if (path.includes('/contacts')) return Promise.resolve({ contacts: [], total: 0 });
    if (path.includes('/campaigns')) return Promise.resolve({ campaigns });
    return Promise.resolve([]);
  });
}

beforeEach(() => {
  replace.mockClear();
  push.mockClear();
  api.mockReset();
  search = new URLSearchParams();
});

afterEach(() => cleanup());

describe('the campaign list', () => {
  it('asks the server for the status in the URL', async () => {
    search = new URLSearchParams('status=RUNNING');
    serve([]);
    render(<CampaignsPage />);

    await waitFor(() =>
      expect(api).toHaveBeenCalledWith('/api/workspaces/ws_1/campaigns?status=RUNNING&include=outcomes'),
    );
    expect(screen.getByRole('button', { name: 'Running' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
  });

  it('falls back to all campaigns when the status is not one we know', async () => {
    // From a shared link, or a hand-edited one. Refusing to render would
    // punish a reader who never typed it.
    search = new URLSearchParams('status=NONSENSE');
    serve([]);
    render(<CampaignsPage />);

    await waitFor(() =>
      expect(api).toHaveBeenCalledWith('/api/workspaces/ws_1/campaigns?include=outcomes'),
    );
    expect(screen.getByRole('button', { name: 'All' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('offers Out of credits as its own filter', async () => {
    // Nobody chose that state and its remedy is on another page, so it must
    // be askable for rather than buried inside Paused.
    serve([]);
    render(<CampaignsPage />);
    await screen.findByText('No campaigns yet');

    fireEvent.click(screen.getByRole('button', { name: 'Out of credits' }));

    expect(replace).toHaveBeenCalledWith('/campaigns?status=CREDIT_EXHAUSTED');
  });

  it('leaves the defaults out of the address', async () => {
    search = new URLSearchParams('status=RUNNING&page=3');
    serve([]);
    render(<CampaignsPage />);
    await screen.findByText('No running campaigns');

    fireEvent.click(screen.getByRole('button', { name: 'All' }));

    // Not `?status=ALL&page=1`: the canonical address of this page is bare.
    expect(replace).toHaveBeenCalledWith('/campaigns');
  });

  it('returns to page one when the filter changes', async () => {
    // Page 4 of the old filter names nothing under the new one and would
    // render as "no matches".
    search = new URLSearchParams('status=DRAFT&page=4');
    serve([]);
    render(<CampaignsPage />);
    await screen.findByText('No draft campaigns');

    fireEvent.click(screen.getByRole('button', { name: 'Paused' }));

    expect(replace).toHaveBeenCalledWith('/campaigns?status=PAUSED');
  });

  it('shows one page of rows and pushes the next', async () => {
    const many = Array.from({ length: 30 }, (_, i) =>
      campaign({ id: `camp_${i}`, name: `Campaign ${i}` }),
    );
    serve(many);
    render(<CampaignsPage />);

    await screen.findByText('Campaign 0');
    expect(screen.queryByText('Campaign 25')).toBeNull();
    expect(screen.getByText('30 campaigns · page 1 of 2')).toBeTruthy();

    // Turning a page is somewhere to come back from, so it pushes.
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    });
    expect(push).toHaveBeenCalledWith('/campaigns?page=2');
  });

  it('says a page past the end is a fact about the page, with a way back', async () => {
    search = new URLSearchParams('page=9');
    serve([campaign()]);
    render(<CampaignsPage />);

    // Never "No campaigns yet", which would be a false claim about the
    // workspace made by an address the reader may not have typed.
    await screen.findByText('No campaigns on this page');
    expect(screen.queryByText('No campaigns yet')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Back to the first page' }));
    expect(replace).toHaveBeenCalledWith('/campaigns');
  });
});

/**
 * The pager.
 *
 * The list endpoint answers the whole workspace, so the total is known and
 * every page can be named: Previous, the numbers, Next, in one HeroUI
 * Pagination control with the count to its left. It is controlled by the
 * page the URL carries, and every press writes that same `page` param.
 */
describe('the campaign list pager', () => {
  function workspaceOf(count: number) {
    return Array.from({ length: count }, (_, i) =>
      campaign({ id: `camp_${i}`, name: `Campaign ${i}` }),
    );
  }

  it('numbers every page of the total, with the count beside it', async () => {
    // 110 campaigns at 25 a page is five pages, all of them named.
    serve(workspaceOf(110));
    render(<CampaignsPage />);
    await screen.findByText('Campaign 0');

    const nav = screen.getByRole('navigation', { name: 'Campaign pages' });
    const pages = within(nav)
      .getAllByRole('button', { name: /^Page \d+$/ })
      .map((b) => b.textContent);
    expect(pages).toEqual(['1', '2', '3', '4', '5']);
    expect(within(nav).getByRole('button', { name: 'Previous' })).toBeTruthy();
    expect(within(nav).getByRole('button', { name: 'Next' })).toBeTruthy();
    expect(screen.getByText('110 campaigns · page 1 of 5')).toBeTruthy();
  });

  it('marks the page the URL names as current', async () => {
    search = new URLSearchParams('page=3');
    serve(workspaceOf(110));
    render(<CampaignsPage />);
    await screen.findByText('Campaign 50');

    const nav = screen.getByRole('navigation', { name: 'Campaign pages' });
    expect(within(nav).getByRole('button', { name: 'Page 3' }).getAttribute('aria-current')).toBe(
      'page',
    );
    expect(within(nav).getByRole('button', { name: 'Page 1' }).getAttribute('aria-current')).toBeNull();
    expect(screen.getByText('110 campaigns · page 3 of 5')).toBeTruthy();
  });

  it('writes the page a number is pressed for into the address', async () => {
    serve(workspaceOf(110));
    render(<CampaignsPage />);
    await screen.findByText('Campaign 0');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Page 4' }));
    });
    expect(push).toHaveBeenCalledWith('/campaigns?page=4');
  });

  it('steps back with Previous and leaves page one out of the address', async () => {
    search = new URLSearchParams('status=DRAFT&page=2');
    serve(workspaceOf(110));
    render(<CampaignsPage />);
    await screen.findByText('Campaign 25');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Previous' }));
    });
    // The filter rides along; page one is the default and is not written.
    expect(push).toHaveBeenCalledWith('/campaigns?status=DRAFT');
  });

  it('disables the edge it is already at', async () => {
    search = new URLSearchParams('page=5');
    serve(workspaceOf(110));
    render(<CampaignsPage />);
    await screen.findByText('Campaign 100');

    const nav = screen.getByRole('navigation', { name: 'Campaign pages' });
    expect(within(nav).getByRole('button', { name: 'Next' }).hasAttribute('disabled')).toBe(true);
    expect(within(nav).getByRole('button', { name: 'Previous' }).hasAttribute('disabled')).toBe(
      false,
    );
  });

  it('elides the middle of a long list but keeps both ends', async () => {
    // 250 campaigns is ten pages; from page one the row is 1–5, an ellipsis,
    // and 10, so the last page is always one press away.
    serve(workspaceOf(250));
    render(<CampaignsPage />);
    await screen.findByText('Campaign 0');

    const nav = screen.getByRole('navigation', { name: 'Campaign pages' });
    const pages = within(nav)
      .getAllByRole('button', { name: /^Page \d+$/ })
      .map((b) => b.textContent);
    expect(pages).toEqual(['1', '2', '3', '4', '5', '10']);
  });

  it('draws no pager for a single page', async () => {
    serve(workspaceOf(3));
    render(<CampaignsPage />);
    await screen.findByText('Campaign 0');

    expect(screen.queryByRole('navigation', { name: 'Campaign pages' })).toBeNull();
    expect(screen.queryByText(/campaigns · page/)).toBeNull();
  });

  it('keeps the filter chips and the MEMBER copy as they were', async () => {
    activeWorkspace.role = 'MEMBER';
    try {
      serve(workspaceOf(30));
      render(<CampaignsPage />);
      await screen.findByText('Campaign 0');

      expect(screen.getByText(/Only admins can make changes/)).toBeTruthy();
      expect(screen.queryByRole('link', { name: 'New campaign' })).toBeNull();
      for (const label of ['All', 'Draft', 'Running', 'Paused', 'Out of credits', 'Completed', 'Stopped']) {
        expect(screen.getByRole('button', { name: label })).toBeTruthy();
      }
      expect(screen.getByRole('button', { name: 'All' }).getAttribute('aria-pressed')).toBe('true');
    } finally {
      activeWorkspace.role = 'ADMIN';
    }
  });
});

describe('the campaign detail tabs', () => {
  /**
   * A campaign that only answers gets the tabs that describe calls received,
   * and none of the ones that describe dialling: no roster to upload, no
   * queue to wait in, no dial ladder to analyse. A dialling tab named in a
   * shared link falls back to Overview rather than refusing to render.
   */
  it('gives an INBOUND campaign its own tab set', async () => {
    serve([campaign({ type: 'INBOUND', status: 'RUNNING' })]);
    render(<CampaignDetail />);

    await waitFor(() => expect(screen.getByRole('link', { name: 'Calls' })).toBeTruthy());
    expect(screen.getByRole('link', { name: 'Callers' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Settings' })).toBeTruthy();
    /* Analytics is an INBOUND tab now, and it is a DIFFERENT tab: the campaign
       report is built on `CallAttempt`, so what used to render here was a
       truthful zero about dialing. It renders the backend's `inbound` block
       instead. */
    expect(screen.getByRole('link', { name: 'Analytics' })).toBeTruthy();
    /* Still absent, and these are what the tab set is really about — there is
       no roster to upload and no queue to wait in. */
    expect(screen.queryByRole('link', { name: 'Contacts' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Queue' })).toBeNull();
  });

  it('falls back to Overview when an INBOUND campaign is opened on a dialling tab', async () => {
    search = new URLSearchParams('tab=queue');
    serve([campaign({ type: 'INBOUND', status: 'RUNNING' })]);
    render(<CampaignDetail />);

    await waitFor(() => expect(screen.getByRole('link', { name: 'Overview' })).toBeTruthy());
    expect(screen.getByRole('link', { name: 'Overview' }).getAttribute('aria-current')).toBe('page');
  });

  it('opens the tab named in the URL', async () => {
    search = new URLSearchParams('tab=contacts');
    serve([campaign()]);
    render(<CampaignDetail />);

    await waitFor(() => expect(screen.getByRole('link', { name: 'Contacts' })).toBeTruthy());
    expect(screen.getByRole('link', { name: 'Contacts' }).getAttribute('aria-current')).toBe('page');
    expect(screen.getByRole('link', { name: 'Overview' }).getAttribute('aria-current')).toBeNull();
  });

  /**
   * `?contact=` is what the leads export's `Lead Link` column points at, so an
   * operator arriving from a spreadsheet lands on that lead's journey rather
   * than on the campaign with the row to find by hand.
   *
   * The dialog fetches everything it renders and is keyed on the assignment
   * id, so the link carries an id and nothing else — and a stale or
   * hand-edited one opens a dialog that says the contact was not found rather
   * than a blank page.
   */
  it('opens the journey for a contact the URL names', async () => {
    search = new URLSearchParams('contact=cc_9');
    serve([campaign()]);
    render(<CampaignDetail />);

    await waitFor(() =>
      expect(
        api.mock.calls.some(([path]) =>
          String(path).includes('/campaigns/camp_1/contacts/cc_9/journey'),
        ),
      ).toBe(true),
    );
  });

  /**
   * This route does not unmount between campaigns, so the latch that stops a
   * closed dialog reopening must remember WHICH contact it opened, not that it
   * opened one. A second link — the next row in the spreadsheet — has to open
   * too, or every deep link after the first on a page dies silently.
   */
  it('opens a second contact the URL names after the first, on the same mounted page', async () => {
    search = new URLSearchParams('contact=cc_9');
    serve([campaign()]);
    const view = render(<CampaignDetail />);

    await waitFor(() =>
      expect(api.mock.calls.some(([path]) => String(path).includes('/contacts/cc_9/journey'))).toBe(true),
    );

    search = new URLSearchParams('contact=cc_10');
    view.rerender(<CampaignDetail />);

    await waitFor(() =>
      expect(api.mock.calls.some(([path]) => String(path).includes('/contacts/cc_10/journey'))).toBe(true),
    );
  });

  /** The address stays the canonical `/campaigns/:id` when a row is opened by
   *  clicking it, so two readers looking at one campaign hold the same link —
   *  the rule the tab and filter keys already follow. */
  it('does not write the contact key into the address on its own', async () => {
    serve([campaign()]);
    render(<CampaignDetail />);

    await screen.findByRole('link', { name: 'Overview' });

    expect(replace.mock.calls.every(([url]) => !String(url).includes('contact='))).toBe(true);
    expect(push.mock.calls.every(([url]) => !String(url).includes('contact='))).toBe(true);
  });

  it('falls back to Overview for a tab it does not have', async () => {
    // A value no build ever had. This used to read `tab=queue`, which the page
    // now has — a test that pins "unknown values fall back" must not name a
    // tab the product is about to grow, or it quietly stops testing anything.
    search = new URLSearchParams('tab=nonesuch');
    serve([campaign()]);
    render(<CampaignDetail />);

    await waitFor(() => expect(screen.getByRole('link', { name: 'Overview' })).toBeTruthy());
    expect(screen.getByRole('link', { name: 'Overview' }).getAttribute('aria-current')).toBe('page');
  });

  it('makes each tab a real link, with the default left out of the address', async () => {
    serve([campaign()]);
    render(<CampaignDetail />);

    const overview = await screen.findByRole('link', { name: 'Overview' });
    // A tab is an address here, so it opens in a new window and copies like
    // any other link — which a <button> does not.
    expect(overview.getAttribute('href')).toBe('/campaigns/camp_1');
    expect(screen.getByRole('link', { name: 'Contacts' }).getAttribute('href')).toBe(
      '/campaigns/camp_1?tab=contacts',
    );
  });

  it('carries the contacts filter through a tab switch', async () => {
    // Switching to Overview and back must not silently drop a filter somebody
    // set — they would come back to a list they did not ask for.
    search = new URLSearchParams('tab=contacts&cstatus=FAILED');
    serve([campaign()]);
    render(<CampaignDetail />);

    const analytics = await screen.findByRole('link', { name: 'Analytics' });
    expect(analytics.getAttribute('href')).toBe('/campaigns/camp_1?tab=analytics&cstatus=FAILED');
  });

  it('asks the server for the contacts page named in the URL', async () => {
    search = new URLSearchParams('tab=contacts&cstatus=FAILED&cpage=2');
    serve([campaign()]);
    render(<CampaignDetail />);

    await waitFor(() =>
      expect(api).toHaveBeenCalledWith(
        '/api/workspaces/ws_1/campaigns/camp_1/contacts?limit=50&offset=50&status=FAILED',
      ),
    );
  });

  it('loads with the source the URL names, asking the server for it first', async () => {
    search = new URLSearchParams('tab=contacts&csource=api');
    serve([campaign()]);
    render(<CampaignDetail />);

    const group = await screen.findByRole('group', { name: 'Filter contacts by source' });
    expect(within(group).getByRole('button', { name: 'API' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    const rosters = api.mock.calls
      .map(([path]) => path as string)
      .filter((path) => path.includes('/contacts?'));
    expect(rosters).toEqual([
      '/api/workspaces/ws_1/campaigns/camp_1/contacts?limit=50&offset=0&source=API',
    ]);
  });

  it('reads csource=dashboard as the CSV upload and the library together', async () => {
    search = new URLSearchParams('tab=contacts&csource=dashboard');
    serve([campaign()]);
    render(<CampaignDetail />);

    await waitFor(() =>
      expect(api).toHaveBeenCalledWith(
        '/api/workspaces/ws_1/campaigns/camp_1/contacts?limit=50&offset=0&source=CSV,LIBRARY',
      ),
    );
  });

  it('reads csource=API, written the way cstatus is, as the API filter', async () => {
    search = new URLSearchParams('tab=contacts&csource=API');
    serve([campaign()]);
    render(<CampaignDetail />);

    const group = await screen.findByRole('group', { name: 'Filter contacts by source' });
    expect(within(group).getByRole('button', { name: 'API' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith(
        '/api/workspaces/ws_1/campaigns/camp_1/contacts?limit=50&offset=0&source=API',
      ),
    );
  });

  it('ignores a source it does not know', async () => {
    search = new URLSearchParams('tab=contacts&csource=BOGUS');
    serve([campaign()]);
    render(<CampaignDetail />);

    await waitFor(() =>
      expect(api).toHaveBeenCalledWith(
        '/api/workspaces/ws_1/campaigns/camp_1/contacts?limit=50&offset=0',
      ),
    );
  });

  it('changes the source in one replace that drops the page, and asks once', async () => {
    search = new URLSearchParams('tab=contacts&cstatus=FAILED&cpage=3');
    serve([campaign()]);
    const view = render(<CampaignDetail />);

    const group = await screen.findByRole('group', { name: 'Filter contacts by source' });
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith(
        '/api/workspaces/ws_1/campaigns/camp_1/contacts?limit=50&offset=100&status=FAILED',
      ),
    );
    api.mockClear();

    fireEvent.click(within(group).getByRole('button', { name: 'API' }));

    expect(push).not.toHaveBeenCalled();
    expect(replace).toHaveBeenCalledTimes(1);
    expect(replace).toHaveBeenCalledWith(
      '/campaigns/camp_1?tab=contacts&cstatus=FAILED&csource=api',
      { scroll: false },
    );

    // The router answers by handing the page the new address.
    search = new URLSearchParams('tab=contacts&cstatus=FAILED&csource=api');
    view.rerender(<CampaignDetail />);

    await waitFor(() =>
      expect(api).toHaveBeenCalledWith(
        '/api/workspaces/ws_1/campaigns/camp_1/contacts?limit=50&offset=0&status=FAILED&source=API',
      ),
    );
    const rosters = api.mock.calls
      .map(([path]) => path as string)
      .filter((path) => path.includes('/contacts?'));
    expect(rosters).toHaveLength(1);
  });

  it('leaves All sources out of the address', async () => {
    search = new URLSearchParams('tab=contacts&csource=api');
    serve([campaign()]);
    render(<CampaignDetail />);

    const group = await screen.findByRole('group', { name: 'Filter contacts by source' });
    fireEvent.click(within(group).getByRole('button', { name: 'All sources' }));

    expect(replace).toHaveBeenCalledWith('/campaigns/camp_1?tab=contacts', { scroll: false });
  });

  it('ignores a contact status it does not know', async () => {
    search = new URLSearchParams('tab=contacts&cstatus=BOGUS');
    serve([campaign()]);
    render(<CampaignDetail />);

    await waitFor(() =>
      expect(api).toHaveBeenCalledWith(
        '/api/workspaces/ws_1/campaigns/camp_1/contacts?limit=50&offset=0',
      ),
    );
  });
});

/**
 * The lead-bucket column.
 *
 * The counts come from the list's own aggregate, so a page of fifty campaigns
 * still costs one request. What the column has to get right is the three
 * absences: a campaign that does not sort, a campaign sorting with no answers
 * in yet, and a backend that sends no readout at all.
 */
describe('lead buckets on the list', () => {
  const READOUT = {
    key: 'lead_stage',
    buckets: [
      { name: 'Hot', count: 4 },
      { name: 'Cold', count: 2 },
    ],
    truncated: false,
    bucketed: 6,
    won: 4,
  };

  it('draws a chip per bucket, marking the won ones', async () => {
    serve([campaign({ leadBucketKey: 'lead_stage', wonBuckets: ['Hot'], leadBuckets: READOUT })]);
    render(<CampaignsPage />);

    expect(await screen.findByText('Hot')).toBeTruthy();
    const list = screen.getByRole('list', { name: /lead buckets/i });
    const chips = within(list).getAllByRole('listitem').map((node) => node.textContent ?? '');
    expect(chips.find((text) => text.startsWith('Hot'))).toContain('won');
  });

  /**
   * The funnel line under each ring reads Qualified and Won from the SAME
   * readout the chips do. The list's own rows carry `outcomes` and no
   * `leadBuckets` (`?include=outcomes`), so a line reading the row alone ends
   * at Connected on every campaign and never says what the chips beside it
   * say.
   */
  it('runs the row funnel to Won from the shared readout, not the row', async () => {
    serve(
      [
        campaign({
          totalContacts: 10,
          leadBucketKey: 'lead_stage',
          wonBuckets: ['Hot'],
          outcomes: {
            dispositions: {},
            inFlight: 0,
            undialed: 2,
            settledUnknown: 0,
            connect: { connected: 3, notConnected: 5, notDialed: 2 },
          },
        }),
      ],
      () => Promise.resolve({ leadBuckets: { camp_1: READOUT }, computedAt: '2026-11-06T10:00:00.000Z' }),
    );
    render(<CampaignsPage />);

    expect(await screen.findByText('10 added → 8 dialed → 3 connected → 4 won')).toBeTruthy();
  });

  it('draws no funnel line on a campaign that only answers calls', async () => {
    serve(
      [
        campaign({
          name: 'Front desk',
          type: 'INBOUND',
          totalContacts: 10,
          leadBucketKey: 'lead_stage',
          wonBuckets: ['Hot'],
          outcomes: {
            dispositions: {},
            inFlight: 0,
            undialed: 2,
            settledUnknown: 0,
            connect: { connected: 3, notConnected: 5, notDialed: 2 },
          },
        }),
      ],
      () => Promise.resolve({ leadBuckets: { camp_1: READOUT }, computedAt: '2026-11-06T10:00:00.000Z' }),
    );
    render(<CampaignsPage />);

    expect(await screen.findByText('Hot')).toBeTruthy();
    expect(screen.queryByText(/added → /)).toBeNull();
  });

  /** A campaign nobody sorts gets an empty cell, not a row of zeroes: a bar of
   *  nothing claims a measurement we do not have. */
  it('leaves the cell empty on a campaign that does not sort its leads', async () => {
    serve([campaign({ name: 'Unsorted' })]);
    render(<CampaignsPage />);

    await screen.findByText('Unsorted');
    expect(screen.queryByRole('list', { name: /lead buckets/i })).toBeNull();
  });

  /**
   * The list's own request leaves the lead buckets out: computed per request
   * they re-read every reached call's extraction and ran past the timeout,
   * taking the whole table with them. They come from the workspace's shared
   * readout instead, given longer than the default timeout because the first
   * computation of the day can be slow.
   */
  it('asks for the list without lead buckets and reads them from the shared readout', async () => {
    serve([campaign({ leadBucketKey: 'lead_stage', wonBuckets: ['Hot'] })], () =>
      Promise.resolve({ leadBuckets: { camp_1: READOUT }, computedAt: '2026-11-06T10:00:00.000Z' }),
    );
    render(<CampaignsPage />);

    expect(await screen.findByText('Hot')).toBeTruthy();
    expect(api).toHaveBeenCalledWith('/api/workspaces/ws_1/campaigns?include=outcomes');
    const readoutCall = api.mock.calls.find(([path]) =>
      String(path).endsWith('/api/workspaces/ws_1/campaigns/lead-buckets'),
    );
    expect(readoutCall?.[1]?.timeoutMs).toBeGreaterThanOrEqual(60_000);
  });

  it('draws the rows before the lead buckets arrive', async () => {
    serve([campaign({ name: 'Waiting on buckets', leadBucketKey: 'lead_stage' })], () => new Promise(() => {}));
    render(<CampaignsPage />);

    expect(await screen.findByText('Waiting on buckets')).toBeTruthy();
    expect(screen.queryByRole('list', { name: /lead buckets/i })).toBeNull();
  });

  it('keeps the rows, and says nothing, when the lead buckets cannot be read', async () => {
    serve([campaign({ name: 'Still listed', leadBucketKey: 'lead_stage' })], () =>
      Promise.reject(new Error('The request took too long.')),
    );
    render(<CampaignsPage />);

    expect(await screen.findByText('Still listed')).toBeTruthy();
    await waitFor(() =>
      expect(api.mock.calls.some(([path]) => String(path).endsWith('/lead-buckets'))).toBe(true),
    );
    expect(screen.queryByText(/took too long/)).toBeNull();
    expect(screen.queryByText(/Could not load campaigns/)).toBeNull();
  });

  /**
   * A stale readout is served at once while the backend recounts behind it.
   * Without asking again the page would show the old counts beside a live
   * outcome bar until somebody reloaded.
   */
  it('asks again while the readout says it is refreshing, and draws the newer counts', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const answers = [
        { leadBuckets: { camp_1: { ...READOUT, buckets: [{ name: 'Lukewarm', count: 6 }] } }, refreshing: true },
        { leadBuckets: { camp_1: READOUT }, refreshing: false },
      ];
      let asked = 0;
      serve([campaign({ leadBucketKey: 'lead_stage', wonBuckets: ['Hot'] })], () =>
        Promise.resolve({ ...answers[Math.min(asked++, answers.length - 1)], computedAt: '2026-11-06T10:00:00.000Z' }),
      );
      render(<CampaignsPage />);

      expect(await screen.findByText('Lukewarm')).toBeTruthy();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(20_000);
      });
      expect(await screen.findByText('Hot')).toBeTruthy();
      expect(screen.queryByText('Lukewarm')).toBeNull();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(60_000);
      });
      expect(asked).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('stops asking again after a few tries', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      let asked = 0;
      serve([campaign({ leadBucketKey: 'lead_stage', wonBuckets: ['Hot'] })], () => {
        asked += 1;
        return Promise.resolve({ leadBuckets: { camp_1: READOUT }, refreshing: true, computedAt: '2026-11-06T10:00:00.000Z' });
      });
      render(<CampaignsPage />);

      expect(await screen.findByText('Hot')).toBeTruthy();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10 * 60_000);
      });
      // The first ask and three re-asks; a page left open does not poll for ever.
      expect(asked).toBe(4);
    } finally {
      vi.useRealTimers();
    }
  });

  /**
   * The readout gets a minute, so a request for the workspace the reader just
   * left — or the page they just closed — would otherwise keep its socket
   * for up to that long. The effect's own guard stops the write; the abort
   * stops the request.
   */
  it('cancels the readout when the workspace changes', async () => {
    serve([campaign({ leadBucketKey: 'lead_stage' })], () => new Promise(() => {}));
    const { rerender } = render(<CampaignsPage />);
    await screen.findByText('Q3 outreach');
    const first = api.mock.calls.find(([path]) => String(path).endsWith('/ws_1/campaigns/lead-buckets'));
    const signal = first?.[1]?.signal as AbortSignal | undefined;
    expect(signal).toBeInstanceOf(AbortSignal);
    expect(signal?.aborted).toBe(false);

    activeWorkspace.id = 'ws_2';
    try {
      rerender(<CampaignsPage />);
      await waitFor(() => expect(signal?.aborted).toBe(true));
      await waitFor(() =>
        expect(api.mock.calls.some(([path]) => String(path).endsWith('/ws_2/campaigns/lead-buckets'))).toBe(true),
      );
    } finally {
      activeWorkspace.id = 'ws_1';
    }
  });

  it('cancels the readout when the page is left', async () => {
    serve([campaign({ leadBucketKey: 'lead_stage' })], () => new Promise(() => {}));
    const { unmount } = render(<CampaignsPage />);
    await screen.findByText('Q3 outreach');
    const first = api.mock.calls.find(([path]) => String(path).endsWith('/lead-buckets'));
    const signal = first?.[1]?.signal as AbortSignal | undefined;
    expect(signal?.aborted).toBe(false);

    unmount();
    expect(signal?.aborted).toBe(true);
  });

  it('keeps its heading so the column is nameable', async () => {
    serve([campaign({ leadBucketKey: 'lead_stage', wonBuckets: [], leadBuckets: READOUT })]);
    render(<CampaignsPage />);

    expect(await screen.findByRole('columnheader', { name: /leads/i })).toBeTruthy();
  });
});
