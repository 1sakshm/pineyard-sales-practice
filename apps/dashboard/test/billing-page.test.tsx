import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { act } from 'react';
import { fillSegments, segmentsText, stubReactAria } from './helpers/react-aria-stubs';

beforeAll(stubReactAria);

/**
 * The billing page.
 *
 * Three panels, three independent requests. The assertions worth having here
 * are the ones about honesty rather than layout: that a shortfall is stated
 * where it will be read, that a number nobody can compute is not printed, that
 * an empty history is not dressed up as a failure, and that one failed request
 * does not take the rest of the page with it.
 */

const api = vi.fn();
let role: 'ADMIN' | 'MEMBER' = 'ADMIN';
let searchParams = new URLSearchParams();
const replace = vi.fn();

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return { ...actual, useApi: () => api };
});
vi.mock('next/navigation', () => ({
  useSearchParams: () => searchParams,
  useRouter: () => ({ replace, push: vi.fn() }),
  usePathname: () => '/settings/billing',
}));
vi.mock('@/components/workspace-provider', () => ({
  useWorkspace: () => ({
    activeWorkspace: { id: 'ws-1', name: 'Acme', role, isOwner: false },
  }),
}));

const { default: BillingPage } = await import('@/app/(dash)/settings/billing/page');

const BILLING = {
  balance: '1000',
  owner_account_id: 'acc-owner',
  upcoming: {
    window_days: 30,
    renewal_count: 2,
    unscheduled_count: 0,
    total_credits: '900',
    account_total_credits: '900',
    covers: true,
    shortfall_credits: null,
  },
  ledger: [],
  nextCursor: null,
};

const NUMBERS = [
  {
    id: 'did-1',
    did: '+14155550100',
    country_code: 'US',
    number_type: 'local',
    status: 'ASSIGNED',
    monthly_price_credits: '500',
    rented_at: '2026-07-01T00:00:00.000Z',
    next_renewal_at: '2026-09-01T00:00:00.000Z',
    past_due_since: null,
  },
];

const TRANSACTIONS = {
  items: [
    {
      id: 'tx-1',
      amount: '-500',
      type: 'DID_PURCHASE',
      created_at: '2026-07-01T00:00:00.000Z',
      note: null,
      reference: null,
      phone_number: { id: 'did-1', did: '+14155550100' },
      call: null,
    },
    {
      id: 'tx-2',
      amount: '2000',
      type: 'ADJUSTMENT',
      created_at: '2026-06-01T00:00:00.000Z',
      note: 'Q3 top-up',
      reference: 'INV-2026-114',
      phone_number: null,
      call: null,
    },
  ],
  page: 1,
  limit: 25,
  total: 2,
};

const PLAN = {
  tiers: [
    {
      slug: 'va-1',
      name: 'VA 1',
      status: 'active',
      rate_credits_per_min: '1.5',
      billing_increment_secs: 1,
    },
  ],
  metered: true,
};

/** Routes each request by path, so a panel can be failed on its own.
 *  `/billing/plan` and `/billing/transactions` are matched before the bare
 *  `/billing`, or both would be served the balance payload. */
function respond(overrides: Record<string, unknown> = {}) {
  api.mockImplementation((path: string) => {
    const key = path.includes('/billing/transactions')
      ? 'transactions'
      : path.includes('/billing/plan')
        ? 'plan'
        : path.includes('/billing')
          ? 'billing'
          : 'numbers';

    const value =
      key in overrides
        ? overrides[key]
        : { billing: BILLING, numbers: NUMBERS, transactions: TRANSACTIONS, plan: PLAN }[key];

    return value instanceof Error ? Promise.reject(value) : Promise.resolve(value);
  });
}

async function renderPage() {
  await act(async () => {
    render(<BillingPage />);
  });
}

beforeEach(() => {
  // The card renders a mailto only when an address is configured; unset, it
  // says who to contact in words rather than linking to nowhere.
  vi.stubEnv('NEXT_PUBLIC_SUPPORT_EMAIL', 'support@pineyard.test');
  role = 'ADMIN';
  searchParams = new URLSearchParams();
  api.mockReset();
  replace.mockReset();
  respond();
});

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

describe('the balance card', () => {
  it("says whose balance it is, and does not imply it is the reader's", async () => {
    await renderPage();

    expect(await screen.findByText('1,000')).toBeTruthy();
    expect(screen.getByText(/workspace owner/i)).toBeTruthy();
  });

  // There is no checkout in this wave. A greyed-out buy button would promise a
  // capability that is not coming, which is the rule the agents surface set.
  it('offers a way to ask for credits and no purchase control at all', async () => {
    await renderPage();

    await screen.findByText('1,000');
    const contact = screen.getByRole('link', { name: /contact/i });
    expect(contact.getAttribute('href')?.startsWith('mailto:')).toBe(true);
    expect(screen.queryByRole('button', { name: /buy|top up|purchase|add credits/i })).toBeNull();
  });
});

describe('upcoming charges', () => {
  it('warns when the balance will not cover the window', async () => {
    respond({
      billing: {
        ...BILLING,
        balance: '100',
        upcoming: { ...BILLING.upcoming, covers: false, shortfall_credits: '800' },
      },
    });
    await renderPage();

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('800');
  });

  it('says nothing about a shortfall when the balance covers it', async () => {
    await renderPage();

    await screen.findByText('1,000');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  // Their cost is genuinely unknown, so it is not in the total — but hiding
  // the numbers themselves would make the total look complete when it is not.
  it('names numbers with no scheduled renewal rather than hiding them', async () => {
    respond({
      billing: { ...BILLING, upcoming: { ...BILLING.upcoming, unscheduled_count: 2 } },
    });
    await renderPage();

    expect(await screen.findByText(/2 numbers have no scheduled renewal/i)).toBeTruthy();
  });

  it('leaves out a renewal that falls past the end of the window', async () => {
    // The window is a fixed 30 days while renewal dates come from the
    // backend's calendar-aware `addOneMonth`, so a number rented in a 31-day
    // month renews outside it. Listing it anyway made the Price column not sum
    // to the total printed beneath it.
    const beyond = new Date(Date.now() + 45 * 24 * 60 * 60 * 1000).toISOString();
    respond({ numbers: [{ ...NUMBERS[0], next_renewal_at: beyond }] });
    await renderPage();

    const section = await screen.findByRole('region', { name: /upcoming charges/i });
    expect(section.textContent).not.toContain('+14155550100');
  });

  it('does not claim a workspace is unbilled when its numbers merely have no date', async () => {
    respond({
      numbers: [{ ...NUMBERS[0], next_renewal_at: null }],
      billing: { ...BILLING, upcoming: { ...BILLING.upcoming, unscheduled_count: 1 } },
    });
    await renderPage();

    const section = await screen.findByRole('region', { name: /upcoming charges/i });
    expect(section.textContent).not.toMatch(/not being billed for any numbers/i);
    expect(section.textContent).toMatch(/no scheduled renewal/i);
  });

  it("measures the shortfall against every workspace the owner's balance funds", async () => {
    // One balance funds all of an owner's workspaces. Judged per-workspace,
    // both of their billing pages reported `covers: true` while the account
    // was short enough to lose a number on each.
    respond({
      billing: {
        ...BILLING,
        balance: '1000',
        upcoming: {
          ...BILLING.upcoming,
          total_credits: '800',
          account_total_credits: '1600',
          covers: false,
          shortfall_credits: '600',
        },
      },
    });
    await renderPage();

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('1,600');
    expect(alert.textContent).toContain('600');

    const section = await screen.findByRole('region', { name: /upcoming charges/i });
    expect(section.textContent).toMatch(/across every workspace on this account/i);
  });

  it('does not mention other workspaces when the owner has only this one', async () => {
    respond({
      billing: {
        ...BILLING,
        upcoming: { ...BILLING.upcoming, covers: false, shortfall_credits: '50' },
      },
    });
    await renderPage();

    await screen.findByRole('alert');
    const section = await screen.findByRole('region', { name: /upcoming charges/i });
    expect(section.textContent).not.toMatch(/across every workspace/i);
  });

  it('lists a renewal with its date and the price this workspace agreed to', async () => {
    await renderPage();

    // The number appears in the upcoming table and again in the history, so
    // this asserts on the upcoming section rather than the whole document.
    const section = (await screen.findByRole('region', { name: /upcoming charges/i }));
    expect(section.textContent).toContain('+14155550100');
    expect(section.textContent).toContain('500 credits');
  });
});

describe('the transactions table', () => {
  it('renders a charge with its sign in the text, not colour alone', async () => {
    await renderPage();

    expect(await screen.findByText('−500')).toBeTruthy();
    expect(screen.getByText('+2,000')).toBeTruthy();
  });

  it("shows a grant's note and a rental's number in the same column", async () => {
    await renderPage();

    expect(await screen.findByText('Q3 top-up')).toBeTruthy();
    expect(screen.getByText('INV-2026-114')).toBeTruthy();
    const history = screen.getByRole('region', { name: /^transactions$/i });
    expect(history.textContent).toContain('+14155550100');
  });

  // Absent on purpose: it cannot be derived from a filtered subset of an
  // account's movements without inventing a number.
  it('has no running balance column', async () => {
    await renderPage();

    await screen.findByText('−500');
    expect(screen.queryByRole('columnheader', { name: /balance/i })).toBeNull();
  });

  it('says the history does not account for the whole balance', async () => {
    await renderPage();

    await screen.findByText('−500');
    expect(screen.getByText(/does not include/i)).toBeTruthy();
  });

  it('shows an empty history as empty, not as a failure', async () => {
    respond({ transactions: { items: [], page: 1, limit: 25, total: 0 } });
    await renderPage();

    expect(await screen.findByText(/no transactions/i)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /try again/i })).toBeNull();
  });

  it('reports which rows are being shown out of how many', async () => {
    respond({ transactions: { ...TRANSACTIONS, total: 63, limit: 25 } });
    await renderPage();

    expect(await screen.findByText(/of 63/)).toBeTruthy();
  });

  it('does not tell an admin their workspace is unbilled when they are past the last page', async () => {
    // A bookmarked or shared `?page=9` on a two-row history. The backend
    // answers an out-of-range offset with an empty page and the real total,
    // and "nothing has been charged to this workspace yet" is then a false
    // claim about the reader's own account — made on the one branch that
    // renders no Previous button to recover with.
    searchParams = new URLSearchParams('page=9');
    respond({ transactions: { items: [], page: 9, limit: 25, total: 2 } });
    await renderPage();

    expect(await screen.findByText(/nothing on this page/i)).toBeTruthy();
    expect(screen.queryByText(/nothing has been charged/i)).toBeNull();
    expect(screen.getByRole('button', { name: /first page/i })).toBeTruthy();
  });

  it('does not print a range that runs backwards on an empty page', async () => {
    searchParams = new URLSearchParams('page=3');
    respond({ transactions: { items: [], page: 3, limit: 25, total: 10 } });
    await renderPage();

    await screen.findByText(/nothing on this page/i);
    expect(screen.queryByText(/51–10/)).toBeNull();
  });

  it('colours a negative adjustment as money leaving, not as a credit', async () => {
    // Nothing constrains a staff adjustment's sign — the grant endpoint takes
    // a signed delta — so a fixed "Credit adjustment" in green sat next to an
    // amount saying money left.
    respond({
      transactions: {
        items: [
          {
            id: 'tx-neg',
            amount: '-100',
            type: 'ADJUSTMENT',
            created_at: '2026-08-01T00:00:00.000Z',
            note: 'billing correction',
            reference: null,
            phone_number: null,
          },
        ],
        page: 1,
        limit: 25,
        total: 1,
      },
    });
    await renderPage();

    expect(await screen.findByText('−100')).toBeTruthy();
    expect(screen.getByText(/credit removed/i)).toBeTruthy();
    expect(screen.queryByText(/credit added/i)).toBeNull();
  });

  it('labels a positive adjustment as a credit added', async () => {
    respond({
      transactions: {
        items: [
          {
            id: 'tx-pos',
            amount: '500',
            type: 'ADJUSTMENT',
            created_at: '2026-08-01T00:00:00.000Z',
            note: 'top-up',
            reference: null,
            phone_number: null,
          },
        ],
        page: 1,
        limit: 25,
        total: 1,
      },
    });
    await renderPage();

    expect(await screen.findByText(/credit added/i)).toBeTruthy();
  });

  it('ignores a type the filter has no option for rather than sending it on', async () => {
    // The select would render blank while the URL claimed a filter, and the
    // backend would 400 the request behind it.
    searchParams = new URLSearchParams('type=NOT_A_TYPE');
    await renderPage();

    await screen.findByText('−500');
    const requested = api.mock.calls.map(([path]) => String(path));
    expect(requested.some((path) => path.includes('type=NOT_A_TYPE'))).toBe(false);
  });
});

describe('when a request fails', () => {
  // The lesson the phone-numbers page already learned: one panel's failure
  // must not blank the others.
  it('keeps the balance card up when the history cannot be loaded', async () => {
    respond({ transactions: new Error('boom') });
    await renderPage();

    expect(await screen.findByText('1,000')).toBeTruthy();
    await waitFor(() => expect(screen.getByRole('button', { name: /try again/i })).toBeTruthy());
  });

  it('keeps the history up when the balance cannot be loaded', async () => {
    respond({ billing: new Error('boom') });
    await renderPage();

    expect(await screen.findByText('−500')).toBeTruthy();
    // A balance that could not be read says so; it never renders as zero.
    expect(screen.queryByText('0')).toBeNull();
  });
});

describe('a MEMBER who types the URL', () => {
  it('is told the page is not theirs, rather than left on a spinner', async () => {
    role = 'MEMBER';
    await renderPage();

    expect(await screen.findByText(/workspace admins/i)).toBeTruthy();
    expect(api).not.toHaveBeenCalled();
  });

  it('gains no control from the new history: no range field, no pages, no select', async () => {
    role = 'MEMBER';
    await renderPage();

    await screen.findByText(/workspace admins/i);
    expect(screen.queryByRole('navigation')).toBeNull();
    expect(screen.queryByTestId('filter-dates')).toBeNull();
    expect(screen.queryByRole('spinbutton')).toBeNull();
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('filters', () => {
  it('asks the server for the type and page named in the URL', async () => {
    searchParams = new URLSearchParams('type=ADJUSTMENT&page=3');
    await renderPage();

    await waitFor(() =>
      expect(
        api.mock.calls.some(
          (call: unknown[]) =>
            typeof call[0] === 'string' &&
            call[0].includes('/billing/transactions') &&
            call[0].includes('type=ADJUSTMENT') &&
            call[0].includes('page=3'),
        ),
      ).toBe(true),
    );
  });

  it('passes a date range through to the server', async () => {
    searchParams = new URLSearchParams('from=2026-04-01&to=2026-06-01');
    await renderPage();

    await waitFor(() =>
      expect(
        api.mock.calls.some(
          (call: unknown[]) =>
            typeof call[0] === 'string' &&
            call[0].includes('from=2026-04-01') &&
            call[0].includes('to=2026-06-01'),
        ),
      ).toBe(true),
    );
  });

  // The reset itself, which nothing asserted on before: `replace` was mocked
  // and never read, so neither `applyFilters` nor `goToPage` had coverage.
  it('drops the page when a filter changes, because page 4 names nothing in the new set', async () => {
    searchParams = new URLSearchParams('page=4');
    await renderPage();

    await screen.findByText('−500');
    await act(async () => {
      fireEvent.change(screen.getByLabelText('Type'), { target: { value: 'ADJUSTMENT' } });
    });

    const url = String(replace.mock.calls.at(-1)?.[0] ?? '');
    expect(url).toContain('type=ADJUSTMENT');
    expect(url).not.toContain('page=');
  });

  it('keeps the filters when only the page changes', async () => {
    searchParams = new URLSearchParams('type=ADJUSTMENT');
    respond({ transactions: { ...TRANSACTIONS, total: 63, limit: 25, page: 1 } });
    await renderPage();

    await screen.findByText(/of 63/);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /next/i }));
    });

    const url = String(replace.mock.calls.at(-1)?.[0] ?? '');
    expect(url).toContain('type=ADJUSTMENT');
    expect(url).toContain('page=2');
  });

  it('numbers the pages from the total, and a numbered page writes the URL Next used to', async () => {
    searchParams = new URLSearchParams('type=ADJUSTMENT&page=2');
    respond({ transactions: { ...TRANSACTIONS, total: 63, limit: 25, page: 2 } });
    await renderPage();

    await screen.findByText(/of 63/);
    const nav = screen.getByRole('navigation', { name: 'Transaction pages' });
    expect(
      within(nav)
        .getAllByRole('button', { name: /^Page \d+$/ })
        .map((b) => b.textContent),
    ).toEqual(['1', '2', '3']);
    expect(within(nav).getByRole('button', { name: 'Page 2' }).getAttribute('aria-current')).toBe(
      'page',
    );

    await act(async () => {
      fireEvent.click(within(nav).getByRole('button', { name: 'Page 3' }));
    });
    expect(String(replace.mock.calls.at(-1)?.[0])).toBe('/settings/billing?type=ADJUSTMENT&page=3');

    await act(async () => {
      fireEvent.click(within(nav).getByRole('button', { name: 'Previous' }));
    });
    // Page 1 is the absence of `page`, exactly as the old Previous wrote it.
    expect(String(replace.mock.calls.at(-1)?.[0])).toBe('/settings/billing?type=ADJUSTMENT');
  });

  it('disables Previous on the first page and Next on the last, as the two buttons did', async () => {
    respond({ transactions: { ...TRANSACTIONS, total: 2, limit: 25, page: 1 } });
    await renderPage();

    await screen.findByText(/of 2/);
    const nav = screen.getByRole('navigation', { name: 'Transaction pages' });
    expect(within(nav).getByRole('button', { name: 'Previous' }).hasAttribute('disabled')).toBe(true);
    expect(within(nav).getByRole('button', { name: 'Next' }).hasAttribute('disabled')).toBe(true);
    expect(within(nav).getAllByRole('button', { name: /^Page \d+$/ })).toHaveLength(1);
  });

  it('folds a long history to the ends and the neighbours of the current page', async () => {
    searchParams = new URLSearchParams('page=20');
    respond({ transactions: { ...TRANSACTIONS, total: 1000, limit: 25, page: 20 } });
    await renderPage();

    await screen.findByText(/of 1000/);
    const nav = screen.getByRole('navigation', { name: 'Transaction pages' });
    expect(
      within(nav)
        .getAllByRole('button', { name: /^Page \d+$/ })
        .map((b) => b.textContent),
    ).toEqual(['1', '19', '20', '21', '40']);
    expect(within(nav).getAllByTestId('history-pages-gap')).toHaveLength(2);
  });

  it('shows the plain UTC days a shared link carries, under a label that says they are UTC', async () => {
    searchParams = new URLSearchParams('from=2026-04-01&to=2026-06-01');
    await renderPage();

    await screen.findByText('−500');
    expect(screen.getByText('Dates (UTC days)')).toBeTruthy();
    expect(segmentsText(screen.getByTestId('filter-dates-start'))).toBe('4/1/2026');
    expect(segmentsText(screen.getByTestId('filter-dates-end'))).toBe('6/1/2026');
  });

  it('writes a picked range as the same plain `from` and `to` days, back on page one', async () => {
    // The two date inputs wrote `from` and `to` as YYYY-MM-DD and dropped
    // `page`; the range field must land on the same URL, or the request
    // behind it changes.
    searchParams = new URLSearchParams('type=ADJUSTMENT&page=4');
    await renderPage();

    await screen.findByText('−500');
    await fillSegments(screen.getByTestId('filter-dates-start'));
    await fillSegments(screen.getByTestId('filter-dates-end'));

    await waitFor(() => expect(replace).toHaveBeenCalled());
    const url = new URL(String(replace.mock.calls.at(-1)?.[0]), 'http://dash.test');
    expect(url.pathname).toBe('/settings/billing');
    expect(url.searchParams.get('from')).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(url.searchParams.get('to')).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(url.searchParams.get('type')).toBe('ADJUSTMENT');
    expect(url.searchParams.has('page')).toBe(false);
  });

  it('drops both days on clear and keeps the type', async () => {
    searchParams = new URLSearchParams('type=ADJUSTMENT&from=2026-04-01&to=2026-06-01');
    await renderPage();

    await screen.findByText('−500');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Clear dates (utc days)' }));
    });

    const url = new URL(String(replace.mock.calls.at(-1)?.[0]), 'http://dash.test');
    expect(url.searchParams.has('from')).toBe(false);
    expect(url.searchParams.has('to')).toBe(false);
    expect(url.searchParams.get('type')).toBe('ADJUSTMENT');
  });

  it('still clears every filter at once from the Clear filters button', async () => {
    searchParams = new URLSearchParams('type=ADJUSTMENT&from=2026-04-01&to=2026-06-01');
    await renderPage();

    await screen.findByText('−500');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    });

    expect(String(replace.mock.calls.at(-1)?.[0])).toBe('/settings/billing');
  });

  it('cannot draw a backwards range, so the min / max guard the two inputs needed is gone', async () => {
    // A hand-typed `from` after `to` reaches the field as a range it will not
    // show; the request still goes out as typed (the server refuses it, and
    // the refusal is explained below) and the clear control stays offered.
    searchParams = new URLSearchParams('from=2026-06-01&to=2026-04-01');
    await renderPage();

    await waitFor(() =>
      expect(
        api.mock.calls.some(
          (call: unknown[]) =>
            typeof call[0] === 'string' && call[0].includes('from=2026-06-01&to=2026-04-01'),
        ),
      ).toBe(true),
    );
    expect(screen.queryByLabelText('From')).toBeNull();
    expect(screen.queryByLabelText('To')).toBeNull();
    expect(screen.getByRole('button', { name: 'Clear dates (utc days)' })).toBeTruthy();
  });

  it('explains a refused range instead of falling back to the generic failure', async () => {
    const { ApiError } = await import('@/lib/api');
    searchParams = new URLSearchParams('from=2026-06-01&to=2026-04-01');
    respond({
      transactions: new ApiError('VALIDATION_ERROR', '`from` must not be after `to`.', 400),
    });
    await renderPage();

    expect(await screen.findByText(/pick the dates again/i)).toBeTruthy();
    expect(screen.queryByText(/^Could not load transactions\.$/)).toBeNull();
  });
});

describe('the plan card', () => {
  it('shows the rate the workspace is on, with no mention of it being special', async () => {
    await renderPage();

    expect(await screen.findByText('VA 1')).toBeTruthy();
    expect(screen.getByText(/1\.5/)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/custom|discount|special/i);
  });

  /**
   * The reason the plan is fetched on its own request rather than inside the
   * summary's `Promise.all`. Shared, a plan failure would blank the balance —
   * the same coupling that splitting the ledger onto its own route exists to
   * avoid.
   */
  it('fails without taking the balance down with it', async () => {
    respond({ plan: new Error('nope') });
    await renderPage();

    expect(await screen.findByText('1,000')).toBeTruthy();
    expect(screen.getAllByText(/could not load your plan/i).length).toBeGreaterThan(0);
  });

  it('does not blank the plan when the balance fails', async () => {
    respond({ billing: new Error('nope') });
    await renderPage();

    expect(await screen.findByText('VA 1')).toBeTruthy();
  });

  it('states per-second billing as the absence of rounding, not as 1-second steps', async () => {
    await renderPage();

    expect(await screen.findByText(/billed per second, with no rounding/i)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/1-second steps/i);
  });

  /**
   * One sentence per distinct increment. Repeating it per tier would make the
   * rule look like a per-tier setting when the increments agree; tiers on
   * genuinely different increments each get their own line, because then it is.
   */
  it('collapses tiers on the same increment to one sentence, and separates distinct ones', async () => {
    const on = (slug: string, secs: number) => ({
      slug,
      name: slug.toUpperCase(),
      status: 'active',
      rate_credits_per_min: '1.5',
      billing_increment_secs: secs,
    });
    respond({
      plan: { tiers: [on('va-1', 30), on('va-2', 30), on('va-3', 60)], metered: true },
    });
    await renderPage();

    expect(await screen.findAllByText(/30-second steps/i)).toHaveLength(1);
    expect(screen.getAllByText(/60-second steps/i)).toHaveLength(1);
  });
});

/**
 * What a call charge was actually for.
 *
 * The customer's question about a pulse-billed call is "the call was 47
 * seconds, why am I charged for a minute" — so the row answers it before it is
 * asked. Both figures when they differ, one when they agree, and the honest
 * word when nothing recorded the billed figure.
 */
describe('actual against billed seconds', () => {
  const call = (over: Record<string, unknown>) => ({
    items: [
      {
        id: 'tx-call',
        amount: '-1',
        type: 'CALL_USAGE',
        created_at: '2026-07-02T00:00:00.000Z',
        note: null,
        reference: null,
        phone_number: null,
        call: over,
      },
    ],
    page: 1,
    limit: 25,
    total: 1,
  });

  it('shows both figures when the call was rounded up to a pulse', async () => {
    respond({
      transactions: call({ duration_secs: 47, billed_secs: 60, billing_increment_secs: 60 }),
    });
    render(<BillingPage />);

    expect(await screen.findByText(/0:47 billed as 1:00/i)).toBeTruthy();
  });

  /** One figure when they agree. "1:00 billed as 1:00" is noise, and noise
   *  here trains the reader to skip the rows that are not noise. */
  it('shows one figure when the call was billed for exactly its length', async () => {
    respond({
      transactions: call({ duration_secs: 60, billed_secs: 60, billing_increment_secs: 60 }),
    });
    render(<BillingPage />);

    expect(await screen.findByText(/^1:00$/)).toBeTruthy();
    expect(screen.queryByText(/billed as/i)).toBeNull();
  });

  /**
   * A charge from before increments were recorded. Zero would claim the call
   * was billed for nothing; repeating the duration would claim a figure
   * nobody stored.
   */
  it('never renders an unrecorded billed figure as zero', async () => {
    respond({
      transactions: call({ duration_secs: 47, billed_secs: null, billing_increment_secs: null }),
    });
    render(<BillingPage />);

    const history = await screen.findByRole('region', { name: /^transactions$/i });

    expect(history.textContent).not.toMatch(/0:00/);
    expect(history.textContent).toMatch(/not recorded/i);
  });

  it('says nothing about seconds on a row that is not a call', async () => {
    respond();
    render(<BillingPage />);

    const history = await screen.findByRole('region', { name: /^transactions$/i });

    expect(history.textContent).not.toMatch(/billed as|not recorded/i);
  });

  /**
   * An hour reads as an hour, not as sixty minutes — the same convention the
   * calls page already tests, and the two surfaces must agree because an
   * hour-long call is exactly the row a customer reconciles across both.
   */
  it('rolls an hour over instead of printing "59:55 billed as 60:00"', async () => {
    respond({
      transactions: call({ duration_secs: 3595, billed_secs: 3600, billing_increment_secs: 3600 }),
    });
    render(<BillingPage />);

    expect(await screen.findByText(/59:55 billed as 1:00:00/)).toBeTruthy();
  });
});

/** The arithmetic edges, asserted directly rather than through a page mount. */
describe('billedDuration', () => {
  it('handles the hour boundary, the zero call, and the null ladder', async () => {
    const { billedDuration } = await import('@/lib/format');

    expect(billedDuration(3595, 3600)).toBe('59:55 billed as 1:00:00');
    expect(billedDuration(4520, 4520)).toBe('1:15:20');
    expect(billedDuration(0, 30)).toBe('0:00 billed as 0:30');
    expect(billedDuration(47, null)).toBe('0:47');
    expect(billedDuration(null, null)).toBeNull();
  });
});
