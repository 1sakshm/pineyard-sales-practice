import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { CampaignInsights, DailySummaryResult } from '@/lib/types';

/**
 * The campaign Analytics tab: an eight-section report over
 * `GET .../campaigns/:id/insights`.
 *
 * The payload is deploy-skew territory — this app ships ahead of the backend —
 * so every section has to survive being absent, and say so, rather than draw
 * an absence as a zero.
 */

vi.mock('@clerk/nextjs', () => ({
  useAuth: () => ({ getToken: async () => 'token' }),
}));

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode; scroll?: boolean }) => {
    // `scroll` is a router option, not an attribute.
    const attrs: Record<string, unknown> = { ...rest };
    delete attrs.scroll;
    return (
      <a href={href} {...attrs}>
        {children}
      </a>
    );
  },
}));

const api = vi.fn();

class TestApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

vi.mock('@/lib/api', () => ({
  useApi: () => api,
  API_BASE: 'http://backend.test',
  ApiError: TestApiError,
}));

// Node 25 exposes a `localStorage` global with no methods, and vitest's jsdom
// environment leaves it in place. A working store is installed here, with a
// switch that makes every call throw, which is what a private window does.
const store = new Map<string, string>();
let storageBroken = false;
const guard = () => {
  if (storageBroken) throw new Error('storage unavailable');
};
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (k: string) => (guard(), store.get(k) ?? null),
    setItem: (k: string, v: string) => (guard(), void store.set(k, v)),
    removeItem: (k: string) => (guard(), void store.delete(k)),
    clear: () => store.clear(),
  },
});

const { AnalyticsTab } = await import('@/app/(dash)/campaigns/[id]/analytics-tab');
const { SECTIONS } = await import('@/components/campaign-insights/sections');

const BASE = '/api/workspaces/ws_1/campaigns/cmp_1';

const dur = (a: number, b: number, c: number, d: number, e: number) =>
  [a, b, c, d, e] as [number, number, number, number, number];

function full(overrides: Partial<CampaignInsights> = {}): CampaignInsights {
  return {
    generatedAt: '2026-09-29T14:12:00.000Z',
    timezone: 'Asia/Kolkata',
    bucketKey: 'lead_temperature',
    tiers: [
      { key: 'hot', name: 'HOT', won: true, disqualified: false, rank: 1 },
      { key: 'warm', name: 'WARM', won: true, disqualified: false, rank: 2 },
      { key: 'cold', name: 'COLD', won: false, disqualified: false, rank: 3 },
      { key: 'not interested', name: 'NOT INTERESTED', won: false, disqualified: true, rank: 4 },
    ],
    freshness: null,
    kpis: {
      leads: 2253,
      calls: 13407,
      avgAttempts: 6, // round(13407 / 2253, 1)
      pickedUp: 2110,
      tierCounts: [
        { key: 'hot', count: 353 },
        { key: 'warm', count: 661 },
        { key: 'cold', count: 811 },
        { key: 'not interested', count: 251 },
      ],
      won: 1014,
      spendCredits: 17970,
      perWonCredits: 17.7,
      perTopTierCredits: 50.9,
    },
    funnel: [
      { key: 'enrolled', label: 'Enrolled', count: 2253 },
      { key: 'dialled', label: 'Dialled at least once', count: 2203 },
      { key: 'picked_up', label: 'Picked up at least once', count: 2110 },
      { key: 'won', label: 'Won · HOT + WARM', count: 1014 },
      { key: 'top_tier', label: 'HOT', count: 353 },
    ],
    cohorts: {
      rows: [
        {
          date: '2026-09-27',
          leads: 88,
          dialled: 49,
          pickedUp: 34,
          durations: dur(7, 8, 11, 5, 3),
          whatsappSent: 12,
          won: 19,
          disqualified: 3,
          spendCredits: 254,
          perWonCredits: 13.4,
        },
        {
          date: null,
          leads: 1540,
          dialled: 1540,
          pickedUp: 1497,
          durations: dur(226, 318, 471, 290, 192),
          whatsappSent: 0,
          won: 703,
          disqualified: 181,
          spendCredits: 13240,
          perWonCredits: 18.8,
        },
      ],
      totals: {
        date: 'total',
        leads: 1628,
        dialled: 1589,
        pickedUp: 1531,
        durations: dur(233, 326, 482, 295, 195),
        whatsappSent: 12,
        won: 722,
        disqualified: 184,
        spendCredits: 13494,
        perWonCredits: 18.7,
      },
    },
    days: {
      rows: [
        {
          date: '2026-09-28',
          leadsDialled: 412,
          fresh: 98,
          old: 314,
          attempts: 610,
          pickedUp: 231,
          durations: dur(40, 50, 70, 40, 31),
          whatsappSent: 41,
          won: 58,
          disqualified: 12,
          spendCredits: 431,
          perWonCredits: 7.4,
        },
      ],
      totals: {
        date: 'total',
        leadsDialled: 412,
        fresh: 98,
        old: 314,
        attempts: 610,
        pickedUp: 231,
        durations: dur(40, 50, 70, 40, 31),
        whatsappSent: 41,
        won: 58,
        disqualified: 12,
        spendCredits: 431,
        perWonCredits: 7.4,
      },
    },
    segments: {
      availableFields: ['category', 'volume', 'city'],
      a: {
        field: 'category',
        rows: [
          { name: 'Kirana store', leads: 612, reached: 581, won: 298 },
          { name: 'Sweet shop', leads: 402, reached: 389, won: 214 },
        ],
        other: {
          name: 'Other',
          leads: 129,
          reached: 120,
          won: 48,
          breakdown: [
            { name: 'Namkeen shop', leads: 71, reached: 68, won: 31 },
            { name: 'Hotel', leads: 58, reached: 52, won: 17 },
          ],
        },
      },
      b: {
        field: 'volume',
        rows: [{ name: '20–50 kg/day', leads: 541, reached: 521, won: 297 }],
        other: null,
      },
    },
    voice: {
      themes: [
        // Whole percentages, 0–100: the backend sends Math.round(100 * won / calls).
        { id: 'catalogue', label: 'Asked for catalogue', action: false, calls: 684, wonRate: 71 },
        { id: 'supplier', label: 'Already has a supplier', action: false, calls: 267, wonRate: 18 },
        { id: 'bulk', label: 'Distributor / bulk order', action: true, calls: 118, wonRate: null },
      ],
      quotes: [
        {
          text: 'Haan bhai, rate list WhatsApp pe bhej do.',
          name: 'Ramesh Agarwal',
          business: 'Agarwal Sweets',
          city: 'Indore',
          tier: 'hot',
        },
      ],
    },
    retry: {
      categories: ['Kirana store', 'Bakery'],
      category: null,
      ladder: [
        {
          attempt: '1',
          firstReached: 868,
          cumulativePct: 52.4,
          byTier: [
            { key: 'hot', count: 142 },
            { key: 'warm', count: 263 },
          ],
          unbucketed: 34,
        },
        {
          attempt: '2',
          firstReached: 551,
          cumulativePct: 85.6,
          byTier: [{ key: 'hot', count: 91 }],
          unbucketed: 22,
        },
      ],
      hourly: [
        {
          hour: 10,
          dials: 900,
          pickedUp: 420,
          pickupRate: 0.467, // 0–1, three decimals
          byTier: [{ key: 'hot', count: 40 }],
          avgConnectedSecs: 75,
        },
        {
          hour: 18,
          dials: 1400,
          pickedUp: 700,
          pickupRate: 0.5,
          byTier: [{ key: 'hot', count: 90 }],
          avgConnectedSecs: 128,
        },
      ],
    },
    signals: [
      { kind: 'action_theme', themeId: 'bulk', label: 'Distributor / bulk order', count: 3 },
      { kind: 'callbacks_owed', count: 4 },
      { kind: 'do_not_call', count: 2 },
      { kind: 'retry_by_2', pct: 85.6 },
      { kind: 'best_hour', hour: 18, avgConnectedSecs: 128, topTierRate: 0.13 },
      { kind: 'a_rule_from_the_future', whatever: 1 } as never,
    ],
    actionLists: {
      callbacks: [
        {
          campaignContactId: 'cc_1',
          name: 'Vikas Sharma',
          business: 'Sharma General Store',
          phone: '+919826041177',
          city: 'Jabalpur',
          tier: 'warm',
          quote: 'Shaam ko 6 baje call karo.',
          at: '2026-09-29T12:30:00.000Z',
        },
      ],
      doNotCall: [],
      themes: [
        {
          themeId: 'bulk',
          label: 'Distributor / bulk order',
          items: [
            {
              campaignContactId: 'cc_2',
              name: 'Imran Qureshi',
              business: 'Qureshi Traders',
              phone: '+919009055310',
              city: 'Nagpur',
              tier: 'hot',
              quote: 'Distributor ban sakte hain kya?',
              at: null,
            },
          ],
        },
      ],
    },
    ...overrides,
  };
}

const admin = { workspaceId: 'ws_1', campaignId: 'cmp_1', campaignName: 'Moomba outbound', canEdit: true };
const member = { ...admin, canEdit: false };

/** Answers the insights read with `report()`, the summary POST with `summary()`. */
function routed(
  report: (url: string) => unknown = () => full(),
  summary: () => unknown = () => ({ delivery: 'sent', sentAt: '2026-09-29T14:12:00.000Z' }),
) {
  return (url: string) =>
    String(url).endsWith('/daily-summary')
      ? Promise.resolve(summary())
      : Promise.resolve(report(String(url)));
}

const insightCalls = () =>
  api.mock.calls.map((c) => String(c[0])).filter((u) => u.includes('/insights'));

let visibility: DocumentVisibilityState = 'visible';

beforeEach(() => {
  api.mockReset();
  api.mockImplementation(routed());
  visibility = 'visible';
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => visibility,
  });
  storageBroken = false;
  window.localStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const section = async (title: string) =>
  (await screen.findByRole('heading', { level: 2, name: title })).closest('section')!;

describe('the report', () => {
  it('reads the insights route for this campaign', async () => {
    render(<AnalyticsTab {...admin} />);

    await screen.findByRole('heading', { level: 2, name: 'Summary' });
    expect(insightCalls()[0]).toBe(`${BASE}/insights`);
  });

  it('renders all eight sections, numbered the way the table of contents numbers them', async () => {
    render(<AnalyticsTab {...admin} />);

    const toc = await screen.findByRole('navigation', { name: 'Report sections' });
    const links = within(toc).getAllByRole('link');
    expect(links).toHaveLength(8);
    expect(SECTIONS).toHaveLength(8);

    SECTIONS.forEach((entry, index) => {
      expect(links[index].textContent).toBe(`${index + 1}${entry.title}`);
      expect(links[index].getAttribute('href')).toBe(`#ci-${entry.id}`);

      const heading = screen.getByRole('heading', { level: 2, name: entry.title });
      const box = heading.closest('section')!;
      expect(box.id).toBe(`ci-${entry.id}`);
      expect(box.querySelector('[data-section-number]')?.textContent).toBe(String(index + 1));
    });

    expect(screen.queryByText('Not available from this server yet')).toBeNull();
  });

  it('survives a payload with every section absent, saying so per section', async () => {
    api.mockImplementation(routed(() => ({})));

    render(<AnalyticsTab {...admin} />);

    await screen.findByRole('heading', { level: 2, name: 'Summary' });
    expect(screen.getAllByText('Not available from this server yet')).toHaveLength(8);
  });

  it('survives explicit nulls and a partial block', async () => {
    // What an older or half-migrated server can send: the keys present, the
    // values null, and one block that has not grown its fields yet.
    api.mockImplementation(
      routed(() => ({
        generatedAt: null,
        timezone: null,
        bucketKey: null,
        tiers: null,
        freshness: null,
        kpis: null,
        funnel: null,
        cohorts: null,
        days: null,
        segments: null,
        voice: {},
        retry: null,
        signals: null,
        actionLists: null,
      })),
    );

    render(<AnalyticsTab {...admin} />);

    await screen.findByRole('heading', { level: 2, name: 'Summary' });
    // Seven sections absent; the partial voice block renders as having nothing yet.
    expect(screen.getAllByText('Not available from this server yet')).toHaveLength(7);
    const voice = within(await section('Customer voice'));
    expect(voice.getByText(/No themes set up/)).toBeTruthy();
    expect(screen.getByText(/refreshes every 30 seconds/)).toBeTruthy();
  });

  it('says a single missing section is unavailable and keeps the rest', async () => {
    api.mockImplementation(routed(() => ({ ...full(), voice: undefined })));

    render(<AnalyticsTab {...admin} />);

    const voice = within(await section('Customer voice'));
    expect(voice.getByText('Not available from this server yet')).toBeTruthy();
    expect(screen.getAllByText('Not available from this server yet')).toHaveLength(1);
  });

  it('formats counts for India, tabular', async () => {
    // Past 1,00,000 is where Indian grouping and Western grouping part ways.
    api.mockImplementation(routed(() => full({ kpis: { ...full().kpis!, calls: 134070 } })));
    render(<AnalyticsTab {...admin} />);

    const summary = within(await section('Summary'));
    const leads = summary.getByRole('group', { name: 'Leads' });
    expect(within(leads).getByText('2,253')).toBeTruthy();
    const calls = summary.getByRole('group', { name: 'Calls placed' });
    expect(within(calls).getByText('1,34,070')).toBeTruthy();
    expect(summary.queryByText('134,070')).toBeNull();
  });

  it('reads every rate and percentage on the scale the backend sends it', async () => {
    render(<AnalyticsTab {...admin} />);

    // pickupRate is 0–1: 0.467 of the 10:00 dials.
    const retry = within(await section('Retry & timing'));
    const grid = retry.getByRole('table', { name: /by hour/i });
    expect(within(grid).getByText('47%')).toBeTruthy();
    expect(within(grid).getByText('50%')).toBeTruthy();
    // cumulativePct is 0–100.
    expect(retry.getByRole('img', { name: /Attempt 1: .*52% cumulative/ })).toBeTruthy();
    expect(retry.getByRole('img', { name: /Attempt 2: .*86% cumulative/ })).toBeTruthy();

    // retry_by_2.pct is 0–100; best_hour.topTierRate is 0–1.
    const signals = within(await section('Signals'));
    expect(signals.getByText('86%').closest('h3')?.textContent).toMatch(/connect by attempt 2/);
    expect(signals.getByText('13%').closest('h3')?.textContent).toMatch(/land in HOT/);

    // Credits are display credits, not the ×10,000 internal unit.
    const summary = within(await section('Summary'));
    expect(within(summary.getByRole('group', { name: 'Spend' })).getByText('17,970')).toBeTruthy();
    expect(within(summary.getByRole('group', { name: 'Per won lead' })).getByText('17.7')).toBeTruthy();
    expect(summary.getByRole('group', { name: 'Calls placed' }).textContent).toContain('6.0 attempts per lead');
  });

  it('draws one tile per won tier, and breaks the won figure into them', async () => {
    render(<AnalyticsTab {...admin} />);

    const summary = within(await section('Summary'));
    expect(summary.getByRole('group', { name: 'HOT' })).toBeTruthy();
    expect(summary.getByRole('group', { name: 'WARM' })).toBeTruthy();
    expect(summary.queryByRole('group', { name: 'COLD' })).toBeNull();

    const won = summary.getByRole('group', { name: 'Won' });
    expect(within(won).getByText('1,014')).toBeTruthy();
    expect(won.textContent).toContain('353 hot + 661 warm');
  });

  it('marks the biggest leak in the funnel and says where nothing was lost', async () => {
    api.mockImplementation(
      routed(() =>
        full({
          funnel: [
            { key: 'enrolled', label: 'Enrolled', count: 100 },
            { key: 'dialled', label: 'Dialled', count: 100 },
            { key: 'picked_up', label: 'Picked up', count: 40 },
            { key: 'won', label: 'Won', count: 30 },
          ],
        }),
      ),
    );

    render(<AnalyticsTab {...admin} />);

    const funnel = within(await section('Funnel'));
    expect(funnel.getByText('no drop-off')).toBeTruthy();
    const leak = funnel.getByText('Biggest leak').closest('li')!;
    expect(leak.textContent).toContain('60');
    expect(leak.textContent).toContain('lost here');
  });

  it('labels the imported-history cohort and totals the table', async () => {
    render(<AnalyticsTab {...admin} />);

    const cohorts = within(await section('Cohorts & days'));
    expect(cohorts.getByText('Imported history')).toBeTruthy();
    expect(cohorts.getByText('Total')).toBeTruthy();
    expect(cohorts.getByRole('columnheader', { name: 'WhatsApp sent' })).toBeTruthy();
  });

  it('switches the cohort table to the date view', async () => {
    render(<AnalyticsTab {...admin} />);

    const cohorts = within(await section('Cohorts & days'));
    fireEvent.click(cohorts.getByRole('button', { name: 'Date view' }));

    expect(cohorts.getByRole('button', { name: 'Date view' }).getAttribute('aria-pressed')).toBe('true');
    expect(cohorts.getByRole('columnheader', { name: 'Fresh' })).toBeTruthy();
    expect(cohorts.getByText('28 Sep')).toBeTruthy();
  });

  it('highlights a theme whose won rate is 60% or more', async () => {
    render(<AnalyticsTab {...admin} />);

    const voice = within(await section('Customer voice'));
    const high = voice.getByText('71%');
    const low = voice.getByText('18%');
    expect(high.getAttribute('data-high')).toBe('true');
    expect(low.getAttribute('data-high')).toBeNull();
    expect(voice.queryByText(/7100%|1800%/)).toBeNull();
    expect(voice.getByText('Haan bhai, rate list WhatsApp pe bhej do.')).toBeTruthy();
  });

  it('ignores signal kinds this build does not know', async () => {
    render(<AnalyticsTab {...admin} />);

    const signals = within(await section('Signals'));
    expect(signals.getAllByRole('article')).toHaveLength(5);
  });

  it('says the best hour is the one whose picked-up calls land in the top tier most, not the longest', async () => {
    render(<AnalyticsTab {...admin} />);

    const signals = within(await section('Signals'));
    const card = signals.getByText('Best hour').closest('article')!;
    const title = within(card).getByRole('heading', { level: 3 });
    // The backend ranks hours by top-tier share of picked-up calls.
    expect(title.textContent).toBe('Calls at 18:00 land in HOT most often: 13% of picked-up calls');
    expect(card.textContent).not.toMatch(/longest/);
    // The overall rate it beat is not on the payload, so nothing compares against one.
    expect(card.textContent).not.toMatch(/overall/);
    // Call length stays, as detail.
    expect(within(card).getByText(/Average call length in that hour: 2:08/)).toBeTruthy();
  });

  it('says when no signal fired', async () => {
    api.mockImplementation(routed(() => full({ signals: [] })));

    render(<AnalyticsTab {...admin} />);

    const signals = within(await section('Signals'));
    expect(signals.getByText(/No signals fired/)).toBeTruthy();
  });

  it('shows an empty action list as none flagged', async () => {
    render(<AnalyticsTab {...admin} />);

    const actions = within(await section('Action lists'));
    const dnc = actions.getByRole('heading', { level: 3, name: /Do not call/ }).closest('div')!;
    expect(within(dnc).getByText('None flagged.')).toBeTruthy();
    expect(actions.getByText('+919826041177')).toBeTruthy();
  });

  it('searches every action list by phone number, however the number is written', async () => {
    render(<AnalyticsTab {...admin} />);

    const actions = within(await section('Action lists'));
    const box = actions.getByRole('searchbox', { name: /phone number/i });

    // The local ten digits, with the spacing people type, match the stored +91 number.
    fireEvent.change(box, { target: { value: '98260 41177' } });
    expect(actions.getByText('+919826041177')).toBeTruthy();
    expect(actions.queryByText('+919009055310')).toBeNull();
    const callbacks = actions.getByRole('heading', { level: 3, name: /Callbacks owed/ });
    expect(callbacks.textContent).toContain('1 of 1');
    const bulk = actions.getByRole('heading', { level: 3, name: /Distributor \/ bulk order/ }).closest('div')!;
    expect(within(bulk).getByText(/No number in this list matches/)).toBeTruthy();

    // A leading trunk zero is how a number is often written in India.
    fireEvent.change(box, { target: { value: '09009055310' } });
    expect(actions.getByText('+919009055310')).toBeTruthy();
    expect(actions.queryByText('+919826041177')).toBeNull();

    // Clearing the box brings every lead back.
    fireEvent.change(box, { target: { value: '' } });
    expect(actions.getByText('+919826041177')).toBeTruthy();
    expect(actions.getByText('+919009055310')).toBeTruthy();
  });

  it('collapses and reopens an action list from its header', async () => {
    render(<AnalyticsTab {...admin} />);

    const actions = within(await section('Action lists'));
    const toggle = actions.getByRole('button', { name: /Callbacks owed/ });
    expect(toggle.getAttribute('aria-expanded')).toBe('true');

    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(actions.queryByText('+919826041177')).toBeNull();
    // The other lists are left as they were.
    expect(actions.getByText('+919009055310')).toBeTruthy();

    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(actions.getByText('+919826041177')).toBeTruthy();
  });

  it('gives the hourly grid a real table', async () => {
    render(<AnalyticsTab {...admin} />);

    const retry = within(await section('Retry & timing'));
    const grid = retry.getByRole('table', { name: /by hour/i });
    expect(within(grid).getByRole('columnheader', { name: '18:00' })).toBeTruthy();
    expect(within(grid).getByText('2:08')).toBeTruthy();
    expect(retry.getByRole('img', { name: /Attempt 1: 868 leads first reached/ })).toBeTruthy();
  });
});

describe('a campaign with no lead-bucket key', () => {
  const unbucketed = () =>
    full({
      bucketKey: null,
      tiers: [],
      kpis: { ...full().kpis!, tierCounts: [], won: 0, perWonCredits: null, perTopTierCredits: null },
    });

  it('hides the tier tiles and points at Settings', async () => {
    api.mockImplementation(routed(unbucketed));

    render(<AnalyticsTab {...admin} />);

    const summary = within(await section('Summary'));
    expect(summary.queryByRole('group', { name: 'HOT' })).toBeNull();
    expect(summary.queryByRole('group', { name: 'Won' })).toBeNull();
    expect(
      summary.getByText(
        (_, el) => el?.tagName === 'P' && /Choose a lead-bucket key in Settings/.test(el.textContent ?? ''),
      ),
    ).toBeTruthy();
    expect(summary.getByRole('link', { name: /Settings/ }).getAttribute('href')).toContain('tab=settings');
  });

  it('tells a MEMBER who can set it up, with no link to a form they cannot use', async () => {
    api.mockImplementation(routed(unbucketed));

    render(<AnalyticsTab {...member} />);

    const summary = within(await section('Summary'));
    expect(
      summary.getByText(
        "Lead buckets aren’t set up for this campaign yet; an admin can choose one in Settings.",
      ),
    ).toBeTruthy();
    expect(summary.queryByText(/Choose a lead-bucket key/)).toBeNull();
    expect(summary.queryByRole('link')).toBeNull();
  });
  it('draws no tier figure anywhere, even when the server still sends tiers', async () => {
    // A key cleared since the last read: the tier list can lag the key, and
    // every tier-shaped figure beside a null key describes nothing.
    api.mockImplementation(routed(() => full({ bucketKey: null })));

    render(<AnalyticsTab {...admin} />);

    const funnel = within(await section('Funnel'));
    expect(funnel.queryByText(/Won · HOT \+ WARM/)).toBeNull();
    expect(funnel.getByText(/Picked up at least once/)).toBeTruthy();

    const cohorts = within(await section('Cohorts & days'));
    expect(cohorts.queryByRole('columnheader', { name: 'Won' })).toBeNull();
    expect(cohorts.queryByRole('columnheader', { name: 'Per won' })).toBeNull();

    const retry = within(await section('Retry & timing'));
    const grid = retry.getByRole('table', { name: /by hour/i });
    expect(within(grid).queryByRole('rowheader', { name: 'HOT' })).toBeNull();
    expect(within(grid).getByRole('rowheader', { name: 'Picked up' })).toBeTruthy();

    const segments = within(await section('Who converts'));
    expect(segments.queryByRole('columnheader', { name: 'Won' })).toBeNull();

    // The quote still shows, without the tier badge the fixture's `tier: 'hot'` would draw.
    const voice = within(await section('Customer voice'));
    expect(voice.getByText('Haan bhai, rate list WhatsApp pe bhej do.')).toBeTruthy();
    expect(voice.queryByText('HOT')).toBeNull();

    // Action items keep their lead, without a tier badge or a tier-coloured edge.
    const actions = within(await section('Action lists'));
    const item = actions.getByText('+919826041177').closest('li')!;
    expect(within(item).queryByText('WARM')).toBeNull();
    expect(actions.queryByText('HOT')).toBeNull();
    expect(item.style.borderLeftColor).toBe('var(--border-strong)');

    // The best-hour card is a top-tier figure through and through.
    const signals = within(await section('Signals'));
    expect(signals.queryByText('Best hour')).toBeNull();
    expect(signals.queryByText(/HOT/)).toBeNull();
    expect(signals.getByText(/connect by attempt 2/)).toBeTruthy();
  });
});

describe('the Other row', () => {
  it('expands on click to show what it folded, and folds again', async () => {
    render(<AnalyticsTab {...admin} />);

    const segments = within(await section('Who converts'));
    const other = segments.getByRole('button', { name: 'Other (2 types)' });
    expect(other.getAttribute('aria-expanded')).toBe('false');
    expect(segments.queryByText('Namkeen shop')).toBeNull();

    fireEvent.click(other);
    expect(other.getAttribute('aria-expanded')).toBe('true');
    expect(segments.getByText('Namkeen shop')).toBeTruthy();
    expect(segments.getByText('Hotel')).toBeTruthy();

    fireEvent.click(other);
    expect(other.getAttribute('aria-expanded')).toBe('false');
    expect(segments.queryByText('Namkeen shop')).toBeNull();
  });

  it('toggles from a native button inside a row that stays a table row', async () => {
    render(<AnalyticsTab {...admin} />);

    const segments = within(await section('Who converts'));
    const other = segments.getByRole('button', { name: 'Other (2 types)' });
    // A native button gets Enter and Space from the browser, and the row
    // around it keeps its cells readable as a row of the table.
    expect(other.tagName).toBe('BUTTON');
    expect(other.closest('tr')?.getAttribute('role')).toBeNull();
    expect(other.getAttribute('aria-controls')).toBeTruthy();
  });

  it('expands from a click anywhere on the row', async () => {
    render(<AnalyticsTab {...admin} />);

    const segments = within(await section('Who converts'));
    const other = segments.getByRole('button', { name: 'Other (2 types)' });
    const cell = other.closest('tr')!.querySelectorAll('td')[0];
    fireEvent.click(cell);
    expect(other.getAttribute('aria-expanded')).toBe('true');
  });
});

describe('query parameters', () => {
  it('refetches with the category the retry picker names', async () => {
    render(<AnalyticsTab {...admin} />);

    const retry = within(await section('Retry & timing'));
    fireEvent.change(retry.getByRole('combobox', { name: 'Category' }), {
      target: { value: 'Bakery' },
    });

    await waitFor(() => expect(insightCalls().at(-1)).toBe(`${BASE}/insights?category=Bakery`));
  });

  it('refetches with the segment field each picker names', async () => {
    render(<AnalyticsTab {...admin} />);

    const segments = within(await section('Who converts'));
    fireEvent.change(segments.getByRole('combobox', { name: 'First grouping field' }), {
      target: { value: 'city' },
    });
    await waitFor(() => expect(insightCalls().at(-1)).toBe(`${BASE}/insights?segmentA=city`));

    fireEvent.change(segments.getByRole('combobox', { name: 'Second grouping field' }), {
      target: { value: 'category' },
    });
    await waitFor(() =>
      expect(insightCalls().at(-1)).toBe(`${BASE}/insights?segmentA=city&segmentB=category`),
    );
  });

  it('discards a response for a query the reader has moved on from', async () => {
    let releaseFirst: (value: unknown) => void = () => {};
    let call = 0;
    api.mockImplementation((url: string) => {
      if (String(url).endsWith('/daily-summary')) return Promise.resolve({ delivery: 'sent' });
      call += 1;
      if (call === 1) return Promise.resolve(full());
      if (call === 2) {
        // The slow one: issued first, lands last.
        return new Promise((resolve) => {
          releaseFirst = resolve;
        });
      }
      return Promise.resolve(full({ retry: { ...full().retry!, categories: ['Bakery'], category: 'Bakery' } }));
    });

    render(<AnalyticsTab {...admin} />);
    const retry = within(await section('Retry & timing'));
    const picker = retry.getByRole('combobox', { name: 'Category' });

    fireEvent.change(picker, { target: { value: 'Kirana store' } });
    fireEvent.change(picker, { target: { value: 'Bakery' } });
    await waitFor(() => expect(call).toBe(3));

    await act(async () => {
      releaseFirst(full({ retry: { ...full().retry!, categories: ['Stale answer'] } }));
    });

    expect(retry.queryByRole('option', { name: 'Stale answer' })).toBeNull();
  });

  it('marks only the section a new view is loading for as busy, until it lands', async () => {
    const held: ((value: unknown) => void)[] = [];
    let call = 0;
    api.mockImplementation(() => {
      call += 1;
      if (call === 1) return Promise.resolve(full());
      return new Promise((resolve) => held.push(resolve));
    });

    render(<AnalyticsTab {...admin} />);
    const retryBox = await section('Retry & timing');
    const segmentsBox = await section('Who converts');
    const summaryBox = await section('Summary');
    expect(retryBox.getAttribute('aria-busy')).toBeNull();

    fireEvent.change(within(retryBox).getByRole('combobox', { name: 'Category' }), {
      target: { value: 'Bakery' },
    });
    await waitFor(() => expect(held).toHaveLength(1));
    expect(retryBox.getAttribute('aria-busy')).toBe('true');
    expect(segmentsBox.getAttribute('aria-busy')).toBeNull();
    expect(summaryBox.getAttribute('aria-busy')).toBeNull();

    await act(async () => {
      held[0](full({ retry: { ...full().retry!, category: 'Bakery' } }));
    });
    expect(retryBox.getAttribute('aria-busy')).toBeNull();

    fireEvent.change(within(segmentsBox).getByRole('combobox', { name: 'First grouping field' }), {
      target: { value: 'city' },
    });
    await waitFor(() => expect(held).toHaveLength(2));
    expect(segmentsBox.getAttribute('aria-busy')).toBe('true');
    expect(retryBox.getAttribute('aria-busy')).toBeNull();
  });

  it('never lets an older read of the same view overwrite a newer one', async () => {
    let releaseOld: (value: unknown) => void = () => {};
    let call = 0;
    api.mockImplementation(() => {
      call += 1;
      if (call === 1) return Promise.resolve(full());
      if (call === 2) {
        // A poll that stalls: issued first, lands last.
        return new Promise((resolve) => {
          releaseOld = resolve;
        });
      }
      return Promise.resolve(full({ kpis: { ...full().kpis!, leads: 3000 } }));
    });

    render(<AnalyticsTab {...admin} />);
    const summary = within(await section('Summary'));

    // Two refreshes of the same view: the tab coming back into view twice.
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await waitFor(() => expect(within(summary.getByRole('group', { name: 'Leads' })).getByText('3,000')).toBeTruthy());

    await act(async () => {
      releaseOld(full({ kpis: { ...full().kpis!, leads: 1111 } }));
    });
    expect(within(summary.getByRole('group', { name: 'Leads' })).getByText('3,000')).toBeTruthy();
    expect(summary.queryByText('1,111')).toBeNull();
  });

  it('keeps the report and the pickers when a new view fails, with a retry in the section', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    let call = 0;
    api.mockImplementation((url: string) => {
      call += 1;
      if (call === 2) return Promise.reject(new TestApiError('INTERNAL_ERROR', 'boom', 500));
      const bakery = String(url).includes('category=Bakery');
      return Promise.resolve(
        bakery
          ? full({
              retry: {
                ...full().retry!,
                category: 'Bakery',
                ladder: [{ ...full().retry!.ladder[0], firstReached: 77 }],
              },
            })
          : full(),
      );
    });

    render(<AnalyticsTab {...admin} />);
    const retryBox = within(await section('Retry & timing'));
    fireEvent.change(retryBox.getByRole('combobox', { name: 'Category' }), { target: { value: 'Bakery' } });

    const again = await retryBox.findByRole('button', { name: 'Try again' });
    // The rest of the report stays, and so does the picker naming the choice.
    expect(screen.getByRole('heading', { level: 2, name: 'Summary' })).toBeTruthy();
    expect(within(await section('Summary')).getByRole('group', { name: 'Leads' })).toBeTruthy();
    expect((retryBox.getByRole('combobox', { name: 'Category' }) as HTMLSelectElement).value).toBe('Bakery');
    // All-categories figures are not drawn under the Bakery name.
    expect(retryBox.queryByRole('img', { name: /Attempt 1/ })).toBeNull();
    // Only the section is in error; the figures on screen are not stale.
    expect(screen.queryByText(/the last refresh failed/)).toBeNull();

    fireEvent.click(again);
    expect(await retryBox.findByRole('img', { name: /Attempt 1: 77 leads first reached/ })).toBeTruthy();
    expect(retryBox.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  it('lets the reader change the picker back after a failed view', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    let call = 0;
    api.mockImplementation(() => {
      call += 1;
      return call === 2 ? Promise.reject(new TestApiError('INTERNAL_ERROR', 'boom', 500)) : Promise.resolve(full());
    });

    render(<AnalyticsTab {...admin} />);
    const retryBox = within(await section('Retry & timing'));
    const picker = retryBox.getByRole('combobox', { name: 'Category' });
    fireEvent.change(picker, { target: { value: 'Bakery' } });
    await retryBox.findByRole('button', { name: 'Try again' });

    fireEvent.change(picker, { target: { value: '' } });
    expect(await retryBox.findByRole('img', { name: /Attempt 1: 868 leads first reached/ })).toBeTruthy();
    expect(retryBox.queryByRole('button', { name: 'Try again' })).toBeNull();
  });
});

describe('polling', () => {
  it('refreshes every 30 seconds while the page is visible, and not while hidden', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<AnalyticsTab {...admin} />);
    await screen.findByRole('heading', { level: 2, name: 'Summary' });
    expect(insightCalls()).toHaveLength(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(insightCalls()).toHaveLength(2);

    visibility = 'hidden';
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(insightCalls()).toHaveLength(2);
  });

  it('stops polling and stops listening for visibility once unmounted', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { unmount } = render(<AnalyticsTab {...admin} />);
    await screen.findByRole('heading', { level: 2, name: 'Summary' });
    expect(insightCalls()).toHaveLength(1);

    unmount();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(90_000);
    });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(insightCalls()).toHaveLength(1);
  });
});

describe('states', () => {
  it('keeps the figures on a failed refresh and says they may be stale', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<AnalyticsTab {...admin} />);
    await screen.findByRole('heading', { level: 2, name: 'Summary' });

    api.mockRejectedValueOnce(new TestApiError('INTERNAL_ERROR', 'boom', 500));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });

    expect(screen.getByText(/the last refresh failed/)).toBeTruthy();
    expect(screen.getByRole('heading', { level: 2, name: 'Summary' })).toBeTruthy();
  });

  it('reports a failed read with a retry, and no figures', async () => {
    api.mockRejectedValueOnce(new TestApiError('INTERNAL_ERROR', 'boom', 500));
    vi.spyOn(console, 'error').mockImplementation(() => {});

    render(<AnalyticsTab {...admin} />);

    const retry = await screen.findByRole('button', { name: 'Try again' });
    expect(screen.queryByRole('heading', { level: 2, name: 'Summary' })).toBeNull();

    fireEvent.click(retry);
    await screen.findByRole('heading', { level: 2, name: 'Summary' });
  });

  // What an older backend really sends: Express's HTML 404 for a route it does
  // not mount, which `useApi` reports as INTERNAL_ERROR carrying the status.
  it('says the report needs a newer server, and stops polling, when the route is not served', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    api.mockImplementation((url: string) =>
      String(url).includes('/insights')
        ? Promise.reject(new TestApiError('INTERNAL_ERROR', 'Unexpected response (HTTP 404).', 404))
        : routed()(url),
    );
    vi.spyOn(console, 'error').mockImplementation(() => {});

    render(<AnalyticsTab {...admin} />);

    expect(await screen.findByText('Analytics for this campaign need a newer server.')).toBeTruthy();
    expect(screen.queryByText(/could not be loaded/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    expect(insightCalls()).toHaveLength(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(90_000);
    });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(insightCalls()).toHaveLength(1);
  });

  it('says a campaign with no leads has nothing to report yet', async () => {
    api.mockImplementation(
      routed(() => full({ kpis: { ...full().kpis!, leads: 0, calls: 0, pickedUp: 0, won: 0 } })),
    );

    render(<AnalyticsTab {...admin} />);

    expect(await screen.findByText(/No leads in this campaign yet/)).toBeTruthy();
  });
});

describe('the upload freshness banner', () => {
  const fresh = (status: 'on_track' | 'window_open' | 'missed', today = '2026-09-29') =>
    full({
      freshness: {
        status,
        message:
          status === 'missed'
            ? 'The upload window closed at 11:00 with nothing enrolled.'
            : 'Nothing uploaded yet today. Upload before 11:00 so the dialler has a full day.',
        window: 'daily 09:00–11:00 IST',
        uploadedToday: 0,
        today,
      },
    });

  it('renders nothing when the campaign has no upload window', async () => {
    render(<AnalyticsTab {...admin} />);

    await screen.findByRole('heading', { level: 2, name: 'Summary' });
    expect(screen.queryByText(/Expected upload window/)).toBeNull();
  });

  it('shows the state, the message and the window', async () => {
    api.mockImplementation(routed(() => fresh('on_track')));

    render(<AnalyticsTab {...admin} />);

    expect(await screen.findByText('On track')).toBeTruthy();
    expect(screen.getByText(/daily 09:00–11:00 IST/)).toBeTruthy();
    // Nothing to act on, so no popup.
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('pops up once per day per state, keyed by date and status', async () => {
    api.mockImplementation(routed(() => fresh('window_open')));
    const first = render(<AnalyticsTab {...admin} />);

    const dialog = await screen.findByRole('dialog', { name: 'Upload window open' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(window.localStorage.getItem('pineyard:freshness:cmp_1')).toBe('2026-09-29|window_open');
    first.unmount();

    // Same day, same state: dismissed already.
    const second = render(<AnalyticsTab {...admin} />);
    await screen.findByRole('heading', { level: 2, name: 'Summary' });
    expect(screen.queryByRole('dialog')).toBeNull();
    second.unmount();

    // Same day, the window has now closed: a new warning.
    api.mockImplementation(routed(() => fresh('missed')));
    render(<AnalyticsTab {...admin} />);
    expect(await screen.findByRole('dialog', { name: 'No upload today' })).toBeTruthy();
  });

  it('closes on Escape', async () => {
    api.mockImplementation(routed(() => fresh('missed')));
    render(<AnalyticsTab {...admin} />);

    await screen.findByRole('dialog');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('does not reopen on every poll when storage refuses the write', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    storageBroken = true;
    api.mockImplementation(routed(() => fresh('window_open')));

    render(<AnalyticsTab {...admin} />);
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Dismiss' }));

    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(insightCalls()).toHaveLength(2);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('keeps a dismissal storage refused through a failed read for a new view', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    storageBroken = true;
    let call = 0;
    api.mockImplementation(() => {
      call += 1;
      return call === 2
        ? Promise.reject(new TestApiError('INTERNAL_ERROR', 'boom', 500))
        : Promise.resolve(fresh('window_open'));
    });

    render(<AnalyticsTab {...admin} />);
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Dismiss' }));

    const retryBox = within(await section('Retry & timing'));
    fireEvent.change(retryBox.getByRole('combobox', { name: 'Category' }), { target: { value: 'Bakery' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));

    await waitFor(() => expect(call).toBe(3));
    await screen.findByRole('heading', { level: 2, name: 'Summary' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('send day-end summary now', () => {
  it('is not offered to a MEMBER', async () => {
    render(<AnalyticsTab {...member} />);

    await screen.findByRole('heading', { level: 2, name: 'Summary' });
    expect(screen.queryByRole('button', { name: /Send day-end summary now/ })).toBeNull();
  });

  it('sends for an ADMIN and says it was delivered', async () => {
    render(<AnalyticsTab {...admin} />);

    fireEvent.click(await screen.findByRole('button', { name: /Send day-end summary now/ }));

    expect(await screen.findByText('Delivery: sent')).toBeTruthy();
    const post = api.mock.calls.find((c) => String(c[0]).endsWith('/daily-summary'))!;
    expect(post[0]).toBe(`${BASE}/daily-summary`);
    expect(post[1]).toMatchObject({ method: 'POST' });
  });

  it('says when delivery failed', async () => {
    api.mockImplementation(
      routed(undefined, (): DailySummaryResult => ({ delivery: 'failed', sentAt: null })),
    );
    render(<AnalyticsTab {...admin} />);

    fireEvent.click(await screen.findByRole('button', { name: /Send day-end summary now/ }));

    expect(await screen.findByText('Delivery: failed')).toBeTruthy();
  });

  it('reports a request that failed beside the button, and claims no delivery', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    api.mockImplementation((url: string) =>
      String(url).endsWith('/daily-summary')
        ? Promise.reject(new TestApiError('INTERNAL_ERROR', 'boom', 500))
        : Promise.resolve(full()),
    );
    render(<AnalyticsTab {...admin} />);

    const button = await screen.findByRole('button', { name: /Send day-end summary now/ });
    fireEvent.click(button);

    expect(await screen.findByText('The summary could not be sent.')).toBeTruthy();
    expect(screen.queryByText(/Delivery:/)).toBeNull();
    // The button is usable again for a second try.
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
  });
});
