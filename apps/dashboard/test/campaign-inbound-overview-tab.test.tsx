import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import type {
  Campaign,
  CampaignInboundActivity,
  CampaignInboundCallPage,
  CampaignStats,
} from '@/lib/types';
import { campaignStats } from './helpers/campaign-stats';

/**
 * The Overview of a campaign that only answers: whether the line is being
 * picked up, and what has just come through it.
 */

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

const { InboundOverviewTab } = await import('@/app/(dash)/campaigns/[id]/inbound-overview-tab');

const campaign = { id: 'camp_1', status: 'RUNNING', type: 'INBOUND' } as Campaign;

function stats(over: Partial<CampaignStats> = {}): CampaignStats {
  return { ...campaignStats(), ...over };
}

/**
 * The tab makes THREE reads, so the mock has to answer by URL.
 *
 * Two of them are newer than the backend a shipped build may be talking to, so
 * both default to a rejection here — which is not a convenience, it is the
 * ordinary case on the day this lands and the one the tab has to survive. A
 * test that wants the chart or the feed passes a payload for it.
 */
function mockStats(
  payload: CampaignStats,
  extra: { calls?: CampaignInboundCallPage; activity?: CampaignInboundActivity } = {},
) {
  api.mockImplementation((url: string) => {
    if (url.includes('/inbound-activity')) {
      return extra.activity
        ? Promise.resolve(extra.activity)
        : Promise.reject(new Error('no such route'));
    }
    if (url.includes('/inbound-calls')) {
      return extra.calls
        ? Promise.resolve(extra.calls)
        : Promise.reject(new Error('no such route'));
    }

    return Promise.resolve(payload);
  });
}

beforeEach(() => {
  api.mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('InboundOverviewTab', () => {
  it('draws the five inbound figures with their captions', async () => {
    mockStats(
      stats({
        inbound: {
          calls: 135,
          callers: 4,
          unknownCalls: 1,
          talkSecs: 5400,
          lastCallAt: '2026-09-10T20:55:12.000Z',
          credits: '12.5',
        },
      }),
    );
    render(<InboundOverviewTab campaign={campaign} workspaceId="ws_1" />);

    expect(await screen.findByText('135')).toBeTruthy();
    expect(screen.getByText('Calls received')).toBeTruthy();
    expect(screen.getByText('4')).toBeTruthy();
    expect(screen.getByText('1 call not yet matched to a contact')).toBeTruthy();
    expect(screen.getByText('1h 30m')).toBeTruthy();
    expect(screen.getByText('12.5')).toBeTruthy();
    expect(screen.getByText('Last call')).toBeTruthy();
  });

  /**
   * The credits tile was telling the truth and reading as a lie.
   *
   * `Dhandha Support Inbound` shows `137 calls · 5h 8m talk time · 25.9
   * credits`, and 5h 8m at any plausible rate is not 25.9 credits. Every
   * figure is right: 135 of those calls were billed on the Vocobase platform
   * before Pineyard existed and were imported as history, so `137` is simply not
   * the denominator of `25.9`. The number does not change; the claim does.
   */
  it('names the denominator when Pineyard billed only some of the calls', async () => {
    mockStats(
      stats({
        inbound: {
          calls: 137,
          callers: 4,
          unknownCalls: 0,
          talkSecs: 18480,
          lastCallAt: '2026-09-10T20:55:12.000Z',
          credits: '25.9',
          billedCalls: 2,
        },
      }),
    );
    render(<InboundOverviewTab campaign={campaign} workspaceId="ws_1" />);

    expect(await screen.findByText('25.9')).toBeTruthy();
    expect(screen.getByText('charged by Pineyard')).toBeTruthy();
    expect(screen.getByText('2 of 137 calls billed here')).toBeTruthy();
    // The old caption claimed the figure covered the campaign.
    expect(screen.queryByText('charged so far')).toBeNull();
  });

  /** The sub-line is for the mixed case. On a campaign Pineyard billed end to end
   *  it is noise, and a line saying 137 of 137 invites the reader to look for
   *  the discrepancy it is denying. */
  it('says nothing extra when Pineyard billed every call', async () => {
    mockStats(
      stats({
        inbound: {
          calls: 12, callers: 3, unknownCalls: 0, talkSecs: 600,
          lastCallAt: '2026-09-10T20:55:12.000Z', credits: '3.5', billedCalls: 12,
        },
      }),
    );
    render(<InboundOverviewTab campaign={campaign} workspaceId="ws_1" />);

    expect(await screen.findByText('3.5')).toBeTruthy();
    expect(screen.getByText('charged by Pineyard')).toBeTruthy();
    expect(screen.queryByText(/calls billed here/)).toBeNull();
  });

  /**
   * The deploy-skew rule. The dashboard ships on Vercel ahead of Render, so a
   * build that knows about `billedCalls` will meet a backend that does not
   * send it — and an absent count must print no sub-line rather than "0 of 137
   * calls billed here", which is a claim about the business made out of a fact
   * about the deploy.
   */
  it('prints no denominator at all on a backend that does not send one', async () => {
    mockStats(
      stats({
        inbound: {
          calls: 137, callers: 4, unknownCalls: 0, talkSecs: 18480,
          lastCallAt: '2026-09-10T20:55:12.000Z', credits: '25.9',
        },
      }),
    );
    render(<InboundOverviewTab campaign={campaign} workspaceId="ws_1" />);

    expect(await screen.findByText('25.9')).toBeTruthy();
    expect(screen.getByText('charged by Pineyard')).toBeTruthy();
    expect(screen.queryByText(/billed here/)).toBeNull();
    expect(screen.queryByText(/0 of/)).toBeNull();
  });

  it('says the figures are not available rather than drawing zeroes', async () => {
    mockStats(stats());
    render(<InboundOverviewTab campaign={campaign} workspaceId="ws_1" />);

    expect(await screen.findByText(/not available yet/)).toBeTruthy();
    expect(screen.queryByText('Calls received')).toBeNull();
  });

  /**
   * The inverse half of "never five zeroes": a campaign whose number is live
   * and has genuinely taken nothing must read zero, not "not available". The
   * suite asserted the first half and never this one.
   */
  it('draws a real zero as a zero', async () => {
    mockStats(
      stats({
        inbound: {
          calls: 0,
          callers: 0,
          unknownCalls: 0,
          talkSecs: 0,
          lastCallAt: null,
          credits: '0',
        },
      }),
    );
    render(<InboundOverviewTab campaign={campaign} workspaceId="ws_1" />);

    expect(await screen.findByText('Calls received')).toBeTruthy();
    expect(screen.getAllByText('0').length).toBeGreaterThan(0);
    expect(screen.getByText('0s')).toBeTruthy();
    expect(screen.getByText('no calls yet')).toBeTruthy();
    expect(screen.queryByText(/not available yet/)).toBeNull();
  });

  /**
   * The hint counts CALLS; the value counts distinct numbers. One stranger
   * ringing five times used to render "1" over "5 not yet a contact" — a hint
   * larger than the value it sits under.
   */
  it('says the unmatched figure counts calls, not callers', async () => {
    mockStats(
      stats({
        inbound: {
          calls: 5,
          callers: 1,
          unknownCalls: 5,
          talkSecs: 60,
          lastCallAt: '2026-09-10T20:55:12.000Z',
          credits: '1',
        },
      }),
    );
    render(<InboundOverviewTab campaign={campaign} workspaceId="ws_1" />);

    expect(await screen.findByText('5 calls not yet matched to a contact')).toBeTruthy();
  });

  it('reports a failed request as a failure, with a retry', async () => {
    api.mockImplementation(() => {
      throw new Error('offline');
    });
    render(<InboundOverviewTab campaign={campaign} workspaceId="ws_1" />);

    expect(await screen.findByRole('button', { name: 'Try again' })).toBeTruthy();
    expect(screen.queryByText('0')).toBeNull();
  });

  /**
   * The whole reason the page grew past five tiles.
   *
   * Every one of those tiles is a LIFETIME total of calls that already came
   * in, so all five read identically whether the line is answering or has been
   * ringing out since Tuesday. The banner is the only thing on the page that
   * can tell the reader which.
   */
  describe('the answering banner', () => {
    it('names the number and the agent while the line is up', async () => {
      mockStats(stats({ inbound: someCalls() }));
      render(<InboundOverviewTab campaign={live} workspaceId="ws_1" />);

      expect(await screen.findByText(/Answering on/)).toBeTruthy();
      expect(screen.getByText(/Dhandha Support Triage picks up/)).toBeTruthy();
      expect(screen.getByText(/no call on the line right now/)).toBeTruthy();
    });

    it('says the line is not being picked up while the campaign is paused', async () => {
      mockStats(stats({ inbound: someCalls() }));
      render(
        <InboundOverviewTab
          campaign={{ ...live, status: 'PAUSED', haltReason: 'Paused by alice@pineyard.test.' }}
          workspaceId="ws_1"
        />,
      );

      expect(await screen.findByText('Not answering')).toBeTruthy();
      expect(screen.getByText(/ring out while this campaign is paused/)).toBeTruthy();
      // The backend's own sentence, printed rather than re-invented here.
      expect(screen.getByText(/Paused by alice@pineyard.test\./)).toBeTruthy();
    });

    /**
     * The state the five tiles cannot express at all: RUNNING, every figure
     * healthy, and nothing picking up. A campaign whose agent left the
     * workspace keeps a valid `agentId` while the backend withholds the name.
     */
    it('calls out a running campaign that nothing answers', async () => {
      mockStats(stats({ inbound: someCalls() }));
      render(
        <InboundOverviewTab
          campaign={{ ...live, agent: null }}
          workspaceId="ws_1"
        />,
      );

      expect(await screen.findByText('Nothing is answering this number')).toBeTruthy();
      expect(screen.getByText(/no longer available, so calls ring out/)).toBeTruthy();
      expect(screen.queryByText(/Answering on/)).toBeNull();
    });

    /** A count from a read that failed is a measurement nobody made. */
    it('omits today’s count when the grid did not load', async () => {
      mockStats(stats({ inbound: someCalls() }));
      render(<InboundOverviewTab campaign={live} workspaceId="ws_1" />);

      await screen.findByText(/Answering on/);
      expect(screen.queryByText(/answered today/)).toBeNull();
    });
  });

  /**
   * The deploy-skew rule, on the two reads that are newer than the backend a
   * shipped build may be talking to. Neither may take the five figures down
   * with it, and neither may render as a zero.
   */
  it('draws the figures when the chart and the feed are not served yet', async () => {
    mockStats(stats({ inbound: someCalls() }));
    render(<InboundOverviewTab campaign={live} workspaceId="ws_1" />);

    expect(await screen.findByText('Calls received')).toBeTruthy();
    expect(screen.queryByText('When calls arrive')).toBeNull();
    expect(screen.queryByText('Latest calls')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  /**
   * Truthiness is not enough, and the suite found this rather than a reader
   * did: a response that is PRESENT but the wrong shape passes every
   * `!== null` check and then throws on the first property the chart trusts.
   * The same failure as an inbound face read one level too flat — a non-null
   * empty object that defeats every guard downstream of it.
   */
  it('treats a body that is not a grid exactly as a missing one', async () => {
    const notAGrid = { days: 14, bucketMinutes: 15 } as unknown as CampaignInboundActivity;
    mockStats(stats({ inbound: someCalls() }), { activity: notAGrid });
    render(<InboundOverviewTab campaign={live} workspaceId="ws_1" />);

    expect(await screen.findByText('Calls received')).toBeTruthy();
    expect(screen.queryByText('When calls arrive')).toBeNull();
    expect(screen.queryByText(/answered today/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  describe('the latest calls', () => {
    it('lists the newest calls with the agent’s verdict', async () => {
      mockStats(stats({ inbound: someCalls() }), { calls: callPage() });
      render(<InboundOverviewTab campaign={live} workspaceId="ws_1" />);

      expect(await screen.findByText('Latest calls')).toBeTruthy();
      expect(screen.getByText('Rekha Shah')).toBeTruthy();
      expect(screen.getByText('Completed')).toBeTruthy();
      expect(screen.getByText('Asked not to be called')).toBeTruthy();
      // Every call the campaign has taken, not the seven on screen.
      expect(screen.getByRole('button', { name: /See all 1,064/ })).toBeTruthy();
    });

    /**
     * A call that has arrived and not ended. Deliberately not derived from the
     * duration: a settle writes zero seconds on a call nobody answered, so
     * reading that as "still talking" would badge a call that never connected.
     */
    it('counts an unfinished call as being on the line', async () => {
      const page = callPage();
      page.items[0] = { ...page.items[0], endedAt: null, durationSecs: null };
      mockStats(stats({ inbound: someCalls() }), { calls: page });
      render(<InboundOverviewTab campaign={live} workspaceId="ws_1" />);

      expect(await screen.findByText('1 call on the line now')).toBeTruthy();
      expect(screen.getByText('On the line')).toBeTruthy();
    });

    /** Withheld rather than offered dead: a call with no upstream id has no
     *  page to open. */
    it('does not make a row without an upstream id clickable', async () => {
      const page = callPage();
      page.items = [{ ...page.items[0], upstreamCallId: null }];
      mockStats(stats({ inbound: someCalls() }), { calls: page });
      render(<InboundOverviewTab campaign={live} workspaceId="ws_1" />);

      await screen.findByText('Rekha Shah');
      expect(screen.queryByRole('button', { name: /Rekha Shah/ })).toBeNull();
    });
  });

  describe('when calls arrive', () => {
    it('charts today against the same hours yesterday', async () => {
      mockStats(stats({ inbound: someCalls() }), { activity: activityGrid() });
      render(<InboundOverviewTab campaign={live} workspaceId="ws_1" />);

      expect(await screen.findByText('When calls arrive')).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Today' })).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Last 14 days' })).toBeTruthy();
      expect(screen.getByText('Yesterday')).toBeTruthy();
    });

    /** The verdict split rides on the same read, and says which window it
     *  covers — or it reads as disagreeing with the Analytics tab's ring. */
    it('splits the verdicts and names the window they cover', async () => {
      mockStats(stats({ inbound: someCalls() }), { activity: activityGrid() });
      render(<InboundOverviewTab campaign={live} workspaceId="ws_1" />);

      expect(await screen.findByText('How conversations went')).toBeTruthy();
      expect(screen.getByText(/over the last 14 days/)).toBeTruthy();
      // `null` is a real bucket and is always drawn.
      expect(screen.getByText('No note')).toBeTruthy();
    });
  });

  /**
   * The difference between a quiet fortnight and a line nobody has ever rung.
   *
   * `firstCallAt` is on the wire for exactly this, and was read by nothing —
   * so a newly configured campaign that has never received a call rendered a
   * fortnight of empty bars under "No calls in the last 14 days", which is a
   * claim about a window rather than about the line.
   */
  describe('a line that has never rung', () => {
    it('says so, rather than reporting a quiet fortnight', async () => {
      // An inbound-facing campaign that is configured and has taken nothing.
      mockStats(stats({ inbound: noCallsYet() }), {
        activity: {
          ...activityGrid(),
          buckets: new Array<number>(15 * 96).fill(0),
          outcomes: [],
          firstCallAt: null,
        },
      });
      render(<InboundOverviewTab campaign={live} workspaceId="ws_1" />);

      // Both the arrivals caption and the verdict panel say it — the two
      // empty states that would otherwise each report a quiet window.
      expect((await screen.findAllByText(/never received a call/i)).length).toBe(2);
      expect(screen.queryByText(/No calls in the last 14 days/i)).toBeNull();
    });

    it('still reports a quiet window on a line that HAS rung before', async () => {
      mockStats(stats({ inbound: noCallsYet() }), {
        activity: {
          ...activityGrid(),
          buckets: new Array<number>(15 * 96).fill(0),
          outcomes: [],
          // It rang, just not lately. That is a fact about the fortnight,
          // and the window caption is the right thing to say about it.
          firstCallAt: '2026-01-04T09:00:00.000Z',
        },
      });
      render(<InboundOverviewTab campaign={live} workspaceId="ws_1" />);

      await screen.findByText('When calls arrive');
      expect(screen.queryByText(/never received a call/i)).toBeNull();
    });
  });
});

/** A campaign with a number, an agent and a zone — the ordinary live shape. */
const live: Campaign = {
  ...campaign,
  timezone: 'Asia/Kolkata',
  agentId: 'ag_1',
  agent: { id: 'ag_1', name: 'Dhandha Support Triage', status: 'active' },
  phoneNumberId: 'pn_1',
  phoneNumber: { id: 'pn_1', did: '+919429397145' },
} as Campaign;

function someCalls() {
  return {
    calls: 1064,
    callers: 654,
    unknownCalls: 0,
    talkSecs: 145740,
    lastCallAt: '2026-09-21T02:46:00.000Z',
    credits: '6386.4',
  };
}

/** An inbound campaign that is configured and has taken nothing at all. */
function noCallsYet() {
  return {
    calls: 0,
    callers: 0,
    unknownCalls: 0,
    talkSecs: 0,
    lastCallAt: null,
    // `toDisplayCredits(0n)` — the route always emits a string here, never
    // null, which is why the type says so.
    credits: '0',
  };
}

function callPage(): CampaignInboundCallPage {
  return {
    page: 1,
    limit: 7,
    total: 1064,
    items: [
      {
        id: 'ic_1',
        fromNumber: '+919825041182',
        contact: { id: 'c_1', name: 'Rekha Shah' },
        arrivedAt: '2026-09-21T02:42:19.000Z',
        endedAt: '2026-09-21T02:46:00.000Z',
        durationSecs: 221,
        disposition: 'completed',
        callOutcome: 'completed',
        costCredits: '3.7',
        upstreamCallId: 'up_1',
      },
      {
        id: 'ic_2',
        fromNumber: '+917069413355',
        contact: { id: 'c_2', name: 'Sunita Rao' },
        arrivedAt: '2026-09-21T02:11:00.000Z',
        endedAt: '2026-09-21T02:11:34.000Z',
        durationSecs: 34,
        disposition: 'completed',
        callOutcome: 'stop',
        costCredits: '0.6',
        upstreamCallId: 'up_2',
      },
    ],
  };
}

/** Fifteen days of quarter-hours, ending now, with a call in each of the last
 *  two days so both the chart and its ghost have something to draw. */
function activityGrid(): CampaignInboundActivity {
  const slot = 15 * 60 * 1000;
  const length = 15 * 96;
  const until = new Date(Math.floor(Date.now() / slot) * slot + slot);
  const buckets = new Array<number>(length).fill(0);
  buckets[length - 8] = 4;
  buckets[length - 100] = 6;

  return {
    days: 14,
    bucketMinutes: 15,
    since: new Date(until.getTime() - length * slot).toISOString(),
    until: until.toISOString(),
    buckets,
    outcomes: [
      { outcome: 'incomplete', count: 268 },
      { outcome: 'stop', count: 41 },
      { outcome: 'completed', count: 731 },
      { outcome: null, count: 24 },
    ],
    firstCallAt: '2026-09-11T05:00:00.000Z',
  };
}
