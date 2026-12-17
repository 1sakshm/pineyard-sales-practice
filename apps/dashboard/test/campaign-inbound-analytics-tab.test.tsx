import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { CampaignAnalytics, CampaignBuckets, CampaignInboundReport } from '@/lib/types';

/**
 * The Analytics tab of a campaign that only answers.
 *
 * The tab it replaces is built on `CallAttempt`, which exists only for a call
 * the dialer PLACED — so every figure that report produces for an INBOUND
 * campaign is a truthful zero about dialing that says nothing about the calls
 * the campaign actually took. That is why this tab was hidden, and the rule it
 * is rebuilt under: **never render an absence as a measurement.**
 */

vi.mock('@clerk/nextjs', () => ({
  useAuth: () => ({ getToken: async () => 'token' }),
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

const { InboundAnalyticsTab } = await import(
  '@/app/(dash)/campaigns/[id]/inbound-analytics-tab'
);

function inbound(overrides: Partial<CampaignInboundReport> = {}): CampaignInboundReport {
  return {
    calls: 137,
    callers: 4,
    repeatCallers: 3,
    unknownCalls: 0,
    talkSecs: 18_480,
    avgTalkSecs: 135,
    creditsSpent: '25.9',
    series: [
      { date: '2026-08-01', calls: 100, talkSecs: 12_000 },
      { date: '2026-08-02', calls: 37, talkSecs: 6_480 },
    ],
    outcomes: [
      { outcome: 'incomplete', count: 30 },
      { outcome: 'stop', count: 7 },
      { outcome: 'completed', count: 90 },
      { outcome: null, count: 10 },
    ],
    dispositions: [{ disposition: 'completed', count: 130 }],
    callerHistogram: [
      { calls: 1, callers: 1 },
      { calls: 45, callers: 3 },
    ],
    ...overrides,
  };
}

function payload(overrides: Partial<CampaignAnalytics> = {}): CampaignAnalytics {
  return {
    range: { from: '2026-08-01T00:00:00.000Z', to: '2026-08-31T23:59:59.999Z' },
    bucket: 'day',
    timezone: 'UTC',
    metered: true,
    campaign: { id: 'cmp_1', name: 'Dhandha Support Inbound' },
    totals: {
      calls: 0,
      connected: 0,
      answerRate: null,
      unresolved: 0,
      totalDurationSecs: 0,
      avgDurationSecs: null,
      creditsSpent: null,
    },
    funnel: { contacts: 4, attempted: 0, connected: 0, completed: 0 },
    series: [],
    outcomes: [],
    dispositions: [],
    inbound: inbound(),
    ...overrides,
  };
}

function buckets(overrides: Partial<CampaignBuckets> = {}): CampaignBuckets {
  return {
    campaign: { id: 'cmp_1', name: 'Dhandha Support Inbound' },
    configured: false,
    key: null,
    wonBuckets: [],
    buckets: [],
    truncated: false,
    bucketed: 0,
    won: 0,
    unreached: 0,
    contacts: 4,
    ...overrides,
  };
}

const props = { workspaceId: 'ws_1', campaignId: 'cmp_1', campaignName: 'Support Inbound', canEdit: true };

/** Both routes the tab reads: the report, and the lead buckets panel's own. */
function serve(report: CampaignAnalytics | (() => never)) {
  api.mockImplementation(async (path: string) => {
    if (path.includes('/buckets')) return buckets();
    if (typeof report === 'function') return report();
    return report;
  });
}

beforeEach(() => {
  api.mockReset();
});

describe('InboundAnalyticsTab', () => {
  it('draws the figures about calls received', async () => {
    serve(payload());
    render(<InboundAnalyticsTab {...props} />);

    await screen.findByText('Calls received');
    // Scoped to the tile: the donut's centre carries the same total, and an
    // unscoped query for "137" matches both.
    expect(screen.getByRole('group', { name: 'Calls received' }).textContent).toContain('137');
    expect(screen.getByRole('group', { name: 'Callers' }).textContent).toContain('4');
    // By role, not by text: "Repeat callers" is also the heading of the
    // histogram section below.
    expect(screen.getByRole('group', { name: 'Repeat callers' }).textContent).toContain('3');
    // `formatTalkTime`, the same formatter the Overview strip of this campaign
    // uses, so the two tabs cannot disagree about what 18,480 seconds is.
    expect(screen.getByText('5h 8m')).toBeTruthy();
    expect(screen.getByText('25.9')).toBeTruthy();
  });

  /**
   * The skew case, and the one this tab exists to get right.
   *
   * Absent is a fact about the deploy — Vercel ships ahead of Render — not
   * about the campaign. Zero would be a claim that this campaign answered no
   * calls.
   */
  it('says the figures are unavailable when the backend does not send the block', async () => {
    serve(payload({ inbound: undefined }));
    render(<InboundAnalyticsTab {...props} />);

    expect(await screen.findByText(/not available/i)).toBeTruthy();
    expect(screen.queryByText('Calls received')).toBeNull();
    expect(screen.queryByText('0')).toBeNull();
  });

  /** The inverse half: a campaign whose number is live and has taken nothing
   *  must read zero. "Not available" there would be a claim about the deploy. */
  it('draws a real zero as a zero', async () => {
    serve(
      payload({
        inbound: inbound({
          calls: 0,
          callers: 0,
          repeatCallers: 0,
          talkSecs: 0,
          avgTalkSecs: null,
          creditsSpent: null,
          series: [{ date: '2026-08-01', calls: 0, talkSecs: 0 }],
          outcomes: [
            { outcome: 'incomplete', count: 0 },
            { outcome: 'stop', count: 0 },
            { outcome: 'completed', count: 0 },
            { outcome: null, count: 0 },
          ],
          dispositions: [],
          callerHistogram: [],
        }),
      }),
    );
    render(<InboundAnalyticsTab {...props} />);

    expect(await screen.findByText('Calls received')).toBeTruthy();
    expect(screen.queryByText(/not available/i)).toBeNull();
  });

  it('renders an unmeasured average as a dash, never as 0s', async () => {
    // A call still on the line has no length. Zero seconds would say it ended
    // the instant it arrived.
    serve(payload({ inbound: inbound({ avgTalkSecs: null }) }));
    render(<InboundAnalyticsTab {...props} />);

    await screen.findByText('Calls received');
    const tile = screen.getByRole('group', { name: 'Average call' });
    expect(tile.textContent).toContain('—');
    expect(tile.textContent).not.toContain('0s');
  });

  it('says no charges rather than drawing a zero under a credits heading', async () => {
    serve(payload({ inbound: inbound({ creditsSpent: null }) }));
    render(<InboundAnalyticsTab {...props} />);

    await screen.findByText('Calls received');
    const tile = screen.getByRole('group', { name: 'Credits' });
    expect(tile.textContent).toMatch(/No charges in this range/i);
    expect(tile.textContent).not.toContain('0');
  });

  it('labels the unreadable verdict bucket and always draws it', async () => {
    serve(payload());
    render(<InboundAnalyticsTab {...props} />);

    // The donut lists every segment, zeros included, so each label appears in
    // its legend and again in the table it renders for a screen reader.
    expect((await screen.findAllByText(/No note/)).length).toBeGreaterThan(0);
    expect(screen.getAllByText('Asked not to be called').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Incomplete').length).toBeGreaterThan(0);
  });

  it('draws the repeat-caller histogram by how many times each caller rang', async () => {
    serve(payload());
    render(<InboundAnalyticsTab {...props} />);

    expect(await screen.findByText('Rang once')).toBeTruthy();
    expect(screen.getByText('Rang 45 times')).toBeTruthy();
  });

  it('says nobody has rung rather than drawing an empty histogram', async () => {
    serve(payload({ inbound: inbound({ callerHistogram: [] }) }));
    render(<InboundAnalyticsTab {...props} />);

    await screen.findByText('Calls received');
    expect(screen.getByText(/Nobody has rung this campaign in this range/i)).toBeTruthy();
  });

  /**
   * The one export here is the custom one, which walks inbound calls; the two
   * dial-log sheets stay off this tab. It opens scoped to the tab's range, so
   * the file and the tiles beside it describe the same window.
   */
  it('offers the custom export, scoped to the range the picker shows', async () => {
    serve(payload());
    render(<InboundAnalyticsTab {...props} />);

    await screen.findByText('Calls received');
    expect(screen.queryByRole('button', { name: /leads|call detail/i })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /custom export/i }));

    expect(await screen.findByRole('dialog', { name: 'Custom export' })).toBeTruthy();
    expect(screen.getByText(/dials started/i)).toBeTruthy();
  });

  it('keeps the lead buckets panel — inbound calls count toward buckets', async () => {
    serve(payload());
    render(<InboundAnalyticsTab {...props} />);

    expect(await screen.findByText(/lead/i)).toBeTruthy();
  });

  /**
   * `mockRejectedValue` would produce an unhandled rejection vitest reports as
   * its own failure. Throwing from the implementation keeps the rejection
   * inside the call the component awaits.
   */
  it('reports a failed request as a failure, with a retry', async () => {
    api.mockImplementation(() => {
      throw new TestApiError('INTERNAL_ERROR', 'boom', 500);
    });
    render(<InboundAnalyticsTab {...props} />);

    await waitFor(() => expect(screen.getByRole('status')).toBeTruthy());
    expect(screen.getByRole('button', { name: /try again/i })).toBeTruthy();
    // Never a zeroed chart under an error message.
    expect(screen.queryByText('Calls received')).toBeNull();
  });

  it('asks for the campaign analytics of the campaign it was given', async () => {
    serve(payload());
    render(<InboundAnalyticsTab {...props} />);

    await screen.findByText('Calls received');
    expect(api.mock.calls.some(([path]) => String(path).includes('/campaigns/cmp_1/analytics'))).toBe(
      true,
    );
  });
});
