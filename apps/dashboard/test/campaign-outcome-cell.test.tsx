import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import type { Campaign, CampaignOutcomes } from '@/lib/types';

/**
 * The campaign list's outcome, progress and retry columns.
 *
 * This is the page an operator scans fastest, which makes it the page where an
 * invented figure does most damage. Two rules carry that weight: a missing
 * aggregate reads **Not available** rather than an all-zero bar, and every bar
 * is named in words — two tiers per row, and one legend under the table.
 */

const replace = vi.fn();
const push = vi.fn();
let search = new URLSearchParams();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace, push }),
  useSearchParams: () => search,
  useParams: () => ({ id: 'camp_1' }),
}));

vi.mock('@/components/workspace-provider', () => ({
  useWorkspace: () => ({
    activeWorkspace: { id: 'ws_1', name: 'Ours', role: 'ADMIN', isOwner: true },
  }),
}));

const api = vi.fn();
vi.mock('@/lib/api', () => ({
  useApi: () => api,
  useUpload: () => vi.fn(),
  API_BASE: 'http://backend.test',
  ApiError: class ApiError extends Error {},
}));

const { OutcomeCell, ProgressCell, outcomeSummary } = await import(
  '@/components/campaigns/outcome-cell'
);
const { default: CampaignsPage } = await import('@/app/(dash)/campaigns/page');

const outcomes = (over: Partial<CampaignOutcomes> = {}): CampaignOutcomes => ({
  dispositions: { completed: 40, transferred: 6, voicemail: 30, no_answer: 10, failed: 4 },
  inFlight: 3,
  undialed: 7,
  settledUnknown: 0,
  ...over,
});

function campaign(over: Partial<Campaign> = {}): Campaign {
  return {
    id: 'camp_1',
    name: 'Q3 outreach',
    agentId: null,
    agent: null,
    phoneNumberId: null,
    phoneNumber: null,
    phoneNumberIds: [],
    status: 'RUNNING',
    description: null,
    fromTime: null,
    toTime: null,
    timezone: null,
    defaultCountry: null,
    retryCount: 3,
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
    totalContacts: 100,
    completedCount: 0,
    failedCount: 0,
    skippedCount: 0,
    startedAt: null,
    pausedAt: null,
    completedAt: null,
    stoppedAt: null,
    createdAt: '2026-08-01T00:00:00.000Z',
    updatedAt: '2026-08-01T00:00:00.000Z',
    contactCount: 100,
    outcomes: outcomes(),
    ...over,
  };
}

beforeEach(() => {
  api.mockReset();
  search = new URLSearchParams();
});

afterEach(() => cleanup());

describe('the two-tier summary', () => {
  it('names the two biggest things that happened', () => {
    // Five clauses under a 1.5px bar in a table cell is a line nobody reads.
    expect(outcomeSummary(outcomes())).toBe('46 reached a person · 40 no conversation');
  });

  it('never counts the remainder as something that happened', () => {
    // Ninety-three contacts nobody has called is not this campaign's largest
    // outcome; it is the absence of one.
    expect(outcomeSummary(outcomes({ dispositions: { completed: 2 }, inFlight: 0, undialed: 93 }))).toBe(
      '2 reached a person',
    );
  });

  it('says nothing has been dialed rather than naming a zero', () => {
    expect(
      outcomeSummary({ dispositions: {}, inFlight: 0, undialed: 40, settledUnknown: 0 }),
    ).toBe('Nothing dialed yet');
  });
});

describe('the cells', () => {
  it('draws a bar that is always named in words', () => {
    render(<OutcomeCell outcomes={outcomes()} total={100} />);

    expect(screen.getByRole('img').getAttribute('aria-label')).toContain('46 reached a person');
    expect(screen.getByText('46 reached a person · 40 no conversation')).toBeTruthy();
    // The legend is rendered once under the table, not per row.
    expect(screen.queryByRole('list')).toBeNull();
  });

  it('says a missing aggregate is missing, never an empty bar', () => {
    // An all-zero bar would paint every campaign in the workspace as one that
    // reached nobody — a measurement, invented.
    render(<OutcomeCell outcomes={undefined} total={100} />);

    expect(screen.getByText('Not available')).toBeTruthy();
    expect(screen.queryByRole('img')).toBeNull();
  });

  it('counts progress as a fraction, and says when there is nothing left', () => {
    // A percentage rounds two very different campaigns to the same number at
    // small n, and cannot be checked against the contacts column beside it.
    const { unmount } = render(<ProgressCell outcomes={outcomes()} total={100} />);
    expect(screen.getByText('90/100')).toBeTruthy();
    expect(screen.getByText('10 left')).toBeTruthy();
    unmount();
    cleanup();

    render(
      <ProgressCell
        outcomes={outcomes({ inFlight: 0, undialed: 0 })}
        total={90}
      />,
    );
    expect(screen.getByText('complete')).toBeTruthy();
  });
});

describe('an inbound campaign', () => {
  const inbound = { calls: 135, callers: 4, unknownCalls: 0, talkSecs: 5400, lastCallAt: '2026-09-10T20:55:12.000Z' };

  it('says calls and callers instead of drawing the dial ring', () => {
    render(<OutcomeCell type="INBOUND" outcomes={outcomes({ inbound })} total={4} />);

    expect(screen.getByText('135 calls · 4 numbers')).toBeTruthy();
    expect(screen.queryByText(/reached a person/)).toBeNull();
  });

  it('says a missing inbound aggregate is missing, never zero calls', () => {
    // An older backend sends the four outbound numbers and nothing else.
    render(<OutcomeCell type="INBOUND" outcomes={outcomes()} total={4} />);

    expect(screen.getByText('Not available')).toBeTruthy();
  });

  it('reports the last call rather than a roster fraction', () => {
    render(<ProgressCell type="INBOUND" outcomes={outcomes({ inbound })} total={4} />);
    expect(screen.getByText(/^Last call/)).toBeTruthy();

    cleanup();
    render(<ProgressCell type="INBOUND" outcomes={outcomes({ inbound: { ...inbound, calls: 0, lastCallAt: null } })} total={0} />);
    expect(screen.getByText('No calls yet')).toBeTruthy();
  });

  it('counts callers on the list row and names the number it answers on', async () => {
    api.mockImplementation(() => Promise.resolve({ campaigns: [campaign({
      name: 'Support line',
      type: 'INBOUND',
      totalContacts: 4,
      contactCount: 4,
      retryCount: 2,
      phoneNumber: { id: 'pn_1', did: '+919429397145' },
      outcomes: outcomes({ inbound }),
    })] }));
    render(<CampaignsPage />);

    await screen.findByText('Support line');

    expect(screen.getByText('135 calls · 4 numbers')).toBeTruthy();
    expect(screen.getByText('Answers calls')).toBeTruthy();
    expect(screen.queryByText('2 retries · 30 min')).toBeNull();
  });
});

describe('the list', () => {
  function serve(campaigns: Campaign[]) {
    api.mockImplementation(() => Promise.resolve({ campaigns }));
  }

  it('carries the outcome, progress and retry columns, and one legend', async () => {
    serve([campaign()]);
    render(<CampaignsPage />);

    await screen.findByText('Q3 outreach');

    expect(screen.getByText('46 reached a person · 40 no conversation')).toBeTruthy();
    expect(screen.getByText('90/100')).toBeTruthy();
    expect(screen.getByText('3 retries · 30 min')).toBeTruthy();

    // The legend names the ring's three words, with the gloss that keeps
    // "not connected" from reading as "we have not got to them yet".
    const legend = screen.getByRole('list');
    expect(within(legend).getByText('Connected')).toBeTruthy();
    expect(within(legend).getByText('Not connected')).toBeTruthy();
    expect(within(legend).getByText('Not dialed yet')).toBeTruthy();
  });

  it('says Off for a campaign that never redials', async () => {
    // `0 retries` in a column of numbers is a value that has to be read twice.
    serve([campaign({ retryCount: 0 })]);
    render(<CampaignsPage />);

    expect(await screen.findByText('Off')).toBeTruthy();
  });

  it('marks a custom ladder as custom', async () => {
    serve([campaign({ retryDelaysMinutes: [5, 240, 30] })]);
    render(<CampaignsPage />);

    expect(await screen.findByText('3 retries · custom cadence')).toBeTruthy();
  });

  /**
   * The two numbers that disagreed on every row of the September Touchbase
   * campaigns: Contacts read 1500 and Progress read 456/**1498**, because the
   * column rendered `contactCount` — every `CampaignContact` row, `EXCLUDED`
   * ones included — while every figure beside it partitions `totalContacts`,
   * which a removal decrements.
   *
   * Both were true and the row was unreadable. One roster per row, and it is
   * the one the ring and the progress fraction are drawn against.
   */
  it('counts contacts on the same roster the rest of the row is drawn against', async () => {
    serve([campaign({ contactCount: 1500, totalContacts: 1498, outcomes: outcomes({ inFlight: 1042, undialed: 0 }) })]);
    render(<CampaignsPage />);

    await screen.findByText('Q3 outreach');

    const row = screen.getByRole('row', { name: /Q3 outreach/ });
    const cells = within(row).getAllByRole('cell');

    // Located by its heading rather than by a literal index. What this test is
    // about is which roster the column counts, and pinning the column's
    // POSITION as well makes a reordering of the table fail here, pointing at
    // `contactCount` — a rule about honest numbers reported as a layout bug.
    const headers = screen
      .getAllByRole('columnheader')
      .map((h) => h.textContent?.trim());
    const contactsAt = headers.indexOf('Contacts');
    expect(contactsAt).toBeGreaterThanOrEqual(0);

    // The Contacts column, and the denominator of the fraction further along,
    // are the same number — the operator can check one against the other,
    // which is the whole reason the fraction is a fraction.
    expect(cells[contactsAt]!.textContent).toBe('1498');
    expect(within(row).getByText(/\/1498/)).toBeTruthy();
    expect(within(row).queryByText('1500')).toBeNull();
  });

  it('keeps the agent, number and contacts columns working', async () => {
    serve([campaign({ contactCount: 100 })]);
    render(<CampaignsPage />);

    await screen.findByText('Q3 outreach');
    // The agent and the number both read "Not set" — never blank, which reads
    // as a rendering fault.
    expect(screen.getAllByText('Not set').length).toBe(2);
    expect(screen.getByRole('columnheader', { name: 'Contacts' })).toBeTruthy();
    expect(screen.getByRole('columnheader', { name: 'Agent' })).toBeTruthy();
  });

  it('falls back to Not available for a list served without the aggregate', async () => {
    serve([campaign({ outcomes: undefined })]);
    render(<CampaignsPage />);

    await screen.findByText('Q3 outreach');
    // Once for the outcome cell and once for progress: neither may guess.
    expect(screen.getAllByText('Not available').length).toBe(2);
  });

  /**
   * The row is wider than the viewport, and the card used to be
   * `overflow-hidden` — so the last column was cut off the right edge at every
   * width, with nothing on screen to say a column had been lost.
   *
   * A class assertion, which this file otherwise avoids. Overflow is the one
   * property with no rendered consequence in jsdom: there is no layout, so a
   * clipped column and a scrollable one produce identical trees, and every
   * assertion that reads the DOM passes either way. The metric strip asserts
   * its grid track class for the same reason.
   */
  it('puts the table in a horizontally scrollable container, not a clipped one', async () => {
    serve([campaign()]);
    render(<CampaignsPage />);

    await screen.findByText('Q3 outreach');

    const table = screen.getByRole('table');
    const scroller = table.parentElement!;
    expect(scroller.className).toContain('overflow-x-auto');

    // The card outside it keeps `overflow-hidden` for its rounded corners, so
    // the assertion above has to be about the table's own parent. Asserting
    // only "some ancestor scrolls" would pass on the clipped card too.
    expect(scroller.className).not.toContain('overflow-hidden');

    // Without a floor the columns compress instead of scrolling, which is the
    // four-lines-per-cell shape the scroller exists to replace.
    expect(table.className).toMatch(/min-w-\[/);
  });

  /**
   * Name and status are one column now, and agent and number another. The
   * failure mode of a merge is a fact quietly going missing, so this asserts
   * the merged-away halves are still on the row.
   */
  it('keeps the status and the number on the row after the column merge', async () => {
    serve([
      campaign({
        status: 'PAUSED',
        phoneNumberId: 'pn_1',
        phoneNumber: { id: 'pn_1', did: '+919429396619' },
      }),
    ]);
    render(<CampaignsPage />);

    await screen.findByText('Q3 outreach');

    const row = screen.getByRole('row', { name: /Q3 outreach/ });
    expect(within(row).getByText('+919429396619')).toBeTruthy();
    expect(within(row).getByText(/paused/i)).toBeTruthy();

    // Neither survives as a column of its own — that is the merge — so a
    // heading for either is a merge that did not happen.
    const headers = screen.getAllByRole('columnheader').map((h) => h.textContent?.trim());
    expect(headers).not.toContain('Status');
    expect(headers).not.toContain('Number');
    expect(headers).toContain('Campaign');

    // Every heading still has a cell under it: a dropped `<td>` shifts every
    // column right of it under the wrong heading, which reads as plausible
    // data rather than as a fault.
    expect(within(row).getAllByRole('cell').length).toBe(headers.length);
  });
});
