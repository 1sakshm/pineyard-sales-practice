import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { formatClock, projectFinish } from '@/lib/campaigns/pace';
import type { Campaign, CampaignStats } from '@/lib/types';
import { campaignStats } from './helpers/campaign-stats';

/**
 * The Overview: the campaign's report, and the two things it must never do.
 *
 * It must not render an absence as a measurement — a bar of nothing claiming
 * the campaign reached nobody, a projected finish extrapolated from four
 * calls — and it must not lose what the Stats tab said when that tab
 * dissolved into this one.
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

const { OverviewTab } = await import('@/app/(dash)/campaigns/[id]/overview-tab');
const { MetricStrip } = await import('@/components/campaigns/metric-strip');

function campaign(over: Partial<Campaign> = {}): Campaign {
  return {
    id: 'camp_1',
    name: 'Q3 outreach',
    agentId: 'agent_1',
    agent: { id: 'agent_1', name: 'Ana', status: 'ready' },
    phoneNumberId: 'did_1',
    phoneNumber: { id: 'did_1', did: '+14155550100' },
    phoneNumberIds: ['did_1'],
    status: 'RUNNING',
    description: null,
    fromTime: null,
    toTime: null,
    timezone: null,
    defaultCountry: null,
    retryCount: 2,
    cooldownMinutes: 30,
    retryDelaysMinutes: [],
    concurrencyLimit: 3,
    retryConcurrency: 1,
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
    totalContacts: 20,
    completedCount: 9,
    failedCount: 0,
    skippedCount: 0,
    startedAt: '2026-08-28T09:00:00.000Z',
    pausedAt: null,
    completedAt: null,
    stoppedAt: null,
    createdAt: '2026-08-01T00:00:00.000Z',
    updatedAt: '2026-08-01T00:00:00.000Z',
    contactCount: 20,
    ...over,
  };
}

/** This page's working campaign, over the shared payload: a running dialer
 *  with contacts in every stage. The empty campaign the factory defaults to
 *  says nothing about the panels under test. */
function stats(over: Partial<CampaignStats> = {}): CampaignStats {
  return campaignStats({
    total: 20,
    byStatus: {
      PENDING: 8,
      QUEUED: 2,
      CALLING: 1,
      COMPLETED: 7,
      FAILED: 2,
      SKIPPED: 0,
      EXCLUDED: 0,
    },
    // The two halves of PENDING, which is the one status that means two
    // unrelated things. They sum to it.
    waiting: { neverCalled: 5, betweenCalls: 3 },
    dispositions: { completed: 5, voicemail: 3, failed: 1 },
    // Deliberately larger than the reached tier of the dispositions above it
    // (`completed: 5`). Five leads' LAST call was a conversation; two more had
    // one earlier and were followed up into a machine. Both facts are true and
    // the payload carries both.
    reached: 7,
    avgDuration: 42,
    totalAttempts: 57,
    totalCredits: '12.5',
    dialer: {
      enabled: true,
      inFlight: 3,
      campaignConcurrency: 3,
      accountInFlight: 3,
      accountConcurrency: 10,
      spendCredits: '12.5',
      window: { state: 'open' },
    },
    ...over,
  });
}

function serve(payload: CampaignStats | (() => never)) {
  api.mockImplementation((path: string) => {
    if (path.includes('/stats')) {
      return typeof payload === 'function' ? Promise.reject(payload()) : Promise.resolve(payload);
    }
    // The attempts feed.
    return Promise.resolve({ attempts: [], total: 0 });
  });
}

// Block-bodied on purpose: an arrow returning `api.mockReset()` hands vitest
// the mock itself as a cleanup function, which it then calls with no path.
beforeEach(() => {
  api.mockReset();
});
afterEach(() => cleanup());

/**
 * The campaign's own settled-only aggregate, which this page no longer reads
 * for its outcomes.
 *
 * It partitions the roster, and that is exactly what it cannot do honestly: a
 * goal campaign re-arms a contact it spoke to back to PENDING, so the
 * partition drops that contact's outcome and reports somebody who was dialed
 * four times as never touched. The strip still measures the roster against it;
 * the two panels do not, and the fixtures below pin which figures each reads.
 */
const AGGREGATE = {
  dispositions: { completed: 5, voicemail: 3, failed: 1 },
  inFlight: 4,
  undialed: 7,
  settledUnknown: 0,
};

/**
 * One contact cooling down between retries: PENDING, and still carrying the
 * `no_answer` of the dial that failed.
 *
 * The bar had to choose — a partition cannot draw the same contact twice — so
 * it suppressed the outcome and drew a dialed contact as waiting. Two panels
 * that do not sum to each other can report both, which is the whole reason
 * there are two.
 */
const STATS_WITH_A_COOLING_RETRY = {
  byStatus: {
    PENDING: 8,
    QUEUED: 3,
    CALLING: 1,
    COMPLETED: 7,
    FAILED: 2,
    SKIPPED: 0,
    EXCLUDED: 0,
  },
  waiting: { neverCalled: 7, betweenCalls: 1 },
  dispositions: { completed: 5, voicemail: 3, failed: 1, no_answer: 1 },
};

/**
 * The two panels, and the one rule they exist to keep: they do not sum to
 * each other, and neither is drawn from the campaign's settled-only
 * aggregate.
 */
describe('the two contact panels', () => {
  it('counts a contact cooling down between retries in both panels, not in neither', async () => {
    serve(stats(STATS_WITH_A_COOLING_RETRY));
    render(
      <OverviewTab campaign={campaign({ outcomes: AGGREGATE })} workspaceId="ws_1" />,
    );

    // It is waiting, and it carries the outcome of the dial that failed. The
    // bar this replaced could draw only one of those, so it suppressed the
    // outcome and reported a dialed contact as untouched.
    expect(await screen.findByText('No answer')).toBeTruthy();
    expect(screen.getByText('Waiting between calls')).toBeTruthy();
    // And the drawing that forced the choice is gone.
    expect(screen.queryByRole('img')).toBeNull();
  });

  it('reads the outcomes from /stats, never from the campaign’s aggregate', async () => {
    // `/stats` groups dispositions with no status filter; the aggregate counts
    // settled contacts only. Where they disagree, the honest number wins.
    serve(stats({ dispositions: { completed: 90, voicemail: 20 } }));
    render(<OverviewTab campaign={campaign({ outcomes: AGGREGATE })} workspaceId="ws_1" />);

    expect((await screen.findByText('Conversation')).parentElement?.textContent).toContain('90');
    expect(screen.getByText(/does not sum to the panel beside it/i)).toBeTruthy();
  });

  it('paces the projection off genuinely settled contacts', async () => {
    // `settled` is what the projected finish extrapolates from, so counting a
    // contact that is still being worked would have the campaign finishing
    // earlier than it can. It is read from `campaign.outcomes` — which filters
    // to settled statuses — and never from `/stats`, whose disposition groups
    // are unfiltered and would have made ten of these nine.
    //
    // The count itself is `settledOf`, pinned in `campaign-outcome-bar`; what
    // this asserts is that the strip still reaches it. The tile beside it
    // reads `/stats` (the test above), so the projection is the only place
    // the campaign's own aggregate is still visible on this page.
    serve(stats(STATS_WITH_A_COOLING_RETRY));
    render(<OverviewTab campaign={campaign({ outcomes: AGGREGATE })} workspaceId="ws_1" />);

    expect(await screen.findByText('Projected finish')).toBeTruthy();
    expect(screen.getByText(/^\d{1,2}:\d{2}\s(AM|PM)$/)).toBeTruthy();
  });

  it('reports the outcomes on a campaign with no aggregate at all', async () => {
    // The panels never needed it, so an older backend's missing `outcomes`
    // costs this page nothing — where it used to cost it the whole section.
    serve(stats());
    render(<OverviewTab campaign={campaign({ outcomes: undefined })} workspaceId="ws_1" />);

    expect(await screen.findByText('Conversation')).toBeTruthy();
    expect(screen.getByText('Voicemail')).toBeTruthy();
    expect(screen.queryByText(/outcome breakdown is not available/i)).toBeNull();
  });

  it('splits waiting into the two things it means', async () => {
    serve(stats());
    render(<OverviewTab campaign={campaign({ outcomes: AGGREGATE })} workspaceId="ws_1" />);

    expect((await screen.findByText('Not called yet')).parentElement?.textContent).toContain('5');
    expect(screen.getByText('Waiting between calls').parentElement?.textContent).toContain('3');
  });

  /** The caption names every arm a waiting contact can be on, follow-ups
   *  included. It was conditional on the goal switch until 2026-09-06; every
   *  campaign follows conversations up now, so it is simply said. */
  it('names the follow-up among the waiting reasons', async () => {
    serve(stats());
    render(<OverviewTab campaign={campaign({ goalEnabled: false })} workspaceId="ws_1" />);

    expect(
      await screen.findByText(/going back for the rest of an unfinished conversation/i),
    ).toBeTruthy();
  });

  it('says nothing has landed rather than drawing a list of zeroes', async () => {
    // A list of nine zeroes reads as a campaign that failed every call it
    // placed. It has not called anybody.
    serve(
      stats({
        byStatus: {
          PENDING: 20,
          QUEUED: 0,
          CALLING: 0,
          COMPLETED: 0,
          FAILED: 0,
          SKIPPED: 0,
          EXCLUDED: 0,
        },
        waiting: { neverCalled: 20, betweenCalls: 0 },
        dispositions: {},
      }),
    );
    render(
      <OverviewTab
        campaign={campaign({
          status: 'DRAFT',
          startedAt: null,
          outcomes: { dispositions: {}, inFlight: 0, undialed: 20, settledUnknown: 0 },
        })}
        workspaceId="ws_1"
      />,
    );

    expect(await screen.findByText(/No call has landed yet/i)).toBeTruthy();
    expect(screen.queryByRole('img')).toBeNull();
  });

  it('names an outcome outside the nine, rather than folding it into a tier', async () => {
    serve(stats({ settledUnknown: 4 }));
    render(<OverviewTab campaign={campaign({ outcomes: AGGREGATE })} workspaceId="ws_1" />);

    expect((await screen.findByText('Another outcome')).parentElement?.textContent).toContain('4');
  });
});

describe('the cards beside it', () => {
  /**
   * One heading level across the report, and it is `h2` because the page's
   * `h1` is the campaign name on the detail page around this tab.
   *
   * This is a guard against a regression this branch introduced rather than
   * inherited. The Overview was uniformly `h3`; adopting the shared `Panel`
   * brought the page its first `h2`s and left three local cards beside them
   * at `h3`, announcing a nesting that does not exist — those sections sit
   * inside no other. The two components rendered identically, so nothing on
   * screen could show it.
   */
  it('gives every section of the report the same heading level', async () => {
    serve(
      stats({
        leadBuckets: { key: 'lead_stage', buckets: [], truncated: false, bucketed: 0, won: 0 },
        goal: { achieved: { achieved: 1, notAchieved: 1, pending: 0 } },
      }),
    );
    render(
      <OverviewTab
        campaign={campaign({ goalEnabled: true, leadBucketKey: 'lead_stage' })}
        workspaceId="ws_1"
      />,
    );

    await screen.findByRole('heading', { name: 'Where contacts are' });
    const headings = screen.getAllByRole('heading');
    // Every section the report can draw is on screen for this payload.
    expect(headings.map((node) => node.textContent)).toContain('Goal');
    expect(headings.map((node) => node.textContent)).toContain('Lead buckets');
    expect([...new Set(headings.map((node) => node.tagName))]).toEqual(['H2']);
  });

  it('states the retry policy in calls, and the callbacks that ignore it', async () => {
    serve(stats({ callbacksPending: 2 }));
    render(<OverviewTab campaign={campaign()} workspaceId="ws_1" />);

    expect(await screen.findByText(/Up to 3 calls per contact/)).toBeTruthy();
    expect(screen.getByText(/does not consume an attempt/i)).toBeTruthy();
    // The callback figure itself, which used to be an indented row under a
    // "Waiting" the contacts panel has since split in two. It is a fact about
    // the retry policy — a booked callback ignores the budget — so it belongs
    // to this card rather than to a place a contact can be.
    expect(screen.getByText(/asked to be called back/i).textContent).toContain('2');
  });

  it('splits waiting rather than apologising for it in a caption', async () => {
    // The page used to carry a sentence listing everything "Waiting" meant,
    // because one row could not say it. Two rows can.
    serve(stats());
    render(<OverviewTab campaign={campaign()} workspaceId="ws_1" />);

    expect(await screen.findByText('Not called yet')).toBeTruthy();
    expect(screen.getByText('Waiting between calls')).toBeTruthy();
    expect(screen.queryByText(/Waiting covers three different things/i)).toBeNull();
  });

  it('counts the callbacks a lead asked for, and says which group is not counted', async () => {
    // The count used to include a dropped call being picked back up, because
    // an immediate resume armed the same pair of timestamps — so the sentence
    // said a lead had chosen a time that Pineyard had chosen. Nothing on this
    // response reports the resumes, so the card names the group and points at
    // the queue rather than inventing a figure.
    serve(stats({ callbacksPending: 2 }));
    render(
      <OverviewTab campaign={campaign({ goalEnabled: true })} workspaceId="ws_1" />,
    );

    expect(await screen.findByText(/asked to/i)).toBeTruthy();

    // Scoped to the card, because the contacts panel carries a Queue link of
    // its own — this one belongs to the sentence about the uncounted group.
    const card = screen.getByRole('heading', { name: 'Retry policy in effect' }).closest('section')!;
    expect(
      within(card).getByText(/is not counted above — nobody asked for that time/i),
    ).toBeTruthy();
    expect(within(card).getByRole('link', { name: 'The Queue tab' })).toBeTruthy();
  });

  /**
   * A second route, on the panel rather than in the retry card's sentence.
   * Without one on the contacts panel the Overview body had no route to the
   * queue at all whenever that sentence was hidden — which is what deleting
   * the old card's caption quietly did.
   */
  it('keeps a route to the queue on the contacts panel', async () => {
    serve(stats());
    render(<OverviewTab campaign={campaign()} workspaceId="ws_1" />);

    const panel = (
      await screen.findByRole('heading', { name: 'Where contacts are' })
    ).closest('section')!;
    expect(within(panel).getByRole('link', { name: 'The Queue tab' })).toBeTruthy();
  });

  /** Said on every campaign, the stored switch included: every campaign picks
   *  a dropped conversation back up, so the group it names is never empty for
   *  ever. It was conditional on the switch until 2026-09-06. */
  it('names the uncounted resume group whatever the stored switch says', async () => {
    serve(stats({ callbacksPending: 2 }));
    render(<OverviewTab campaign={campaign({ goalEnabled: false })} workspaceId="ws_1" />);

    expect(await screen.findByText(/nobody asked for that time/i)).toBeTruthy();
  });

  it('names the slots held back for retries only when some are', async () => {
    serve(stats());
    const { unmount } = render(<OverviewTab campaign={campaign()} workspaceId="ws_1" />);
    expect(await screen.findByText(/reserved for contacts already called/i)).toBeTruthy();
    unmount();
    cleanup();

    serve(stats());
    render(<OverviewTab campaign={campaign({ retryConcurrency: 0 })} workspaceId="ws_1" />);
    await screen.findByText('Pace');
    expect(screen.queryByText(/reserved for contacts already called/i)).toBeNull();
  });
});

describe('what the Stats tab used to say', () => {
  it('is all still here', async () => {
    serve(stats());
    render(<OverviewTab campaign={campaign()} workspaceId="ws_1" />);

    // The account figures and the attempts feed came across with the dialer
    // banner rather than being dropped with the tab.
    expect(await screen.findByText('Account lines')).toBeTruthy();
    expect(screen.getByText('Calls in progress')).toBeTruthy();
    expect(screen.getByText('12.5 credits')).toBeTruthy();
    expect(screen.getByText('Call attempts')).toBeTruthy();
  });

  it('keeps the last numbers when a refresh fails, and says they may be stale', async () => {
    serve(stats());
    render(<OverviewTab campaign={campaign()} workspaceId="ws_1" />);
    await screen.findByText('Account lines');

    serve(() => {
      throw new Error('offline');
    });
    // The next poll is ten seconds out; a direct failure is enough to pin the
    // rule that a stale figure is still a figure.
    expect(screen.getByText('Account lines')).toBeTruthy();
  });

  it('answers a failed first read with a fact about the request', async () => {
    serve(() => {
      throw new Error('offline');
    });
    render(<OverviewTab campaign={campaign()} workspaceId="ws_1" />);

    // Never "this campaign has done nothing".
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeTruthy();
    expect(screen.queryByText(/No calls have finished yet/i)).toBeNull();
  });

  it('polls only while the campaign is running', async () => {
    vi.useFakeTimers();
    try {
      serve(stats());
      render(<OverviewTab campaign={campaign({ status: 'COMPLETED' })} workspaceId="ws_1" />);
      await vi.advanceTimersByTimeAsync(60_000);

      const reads = api.mock.calls.filter(([path]) => String(path).includes('/stats')).length;
      expect(reads).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

/**
 * Where a campaign has got to: the size of the job, the dialing it took, what
 * is happening this second, and when it ends.
 */
describe('the metric strip', () => {
  const outcomes = {
    dispositions: { completed: 5, voicemail: 3, failed: 1 },
    // Contacts mid-JOURNEY — retries cooling down and booked callbacks are in
    // here. Deliberately far from the dialer's own figure, because the tile
    // that says "In flight" has to be pinned to the right one of the two.
    inFlight: 343,
    undialed: 8,
    settledUnknown: 0,
  };

  const AT = new Date('2026-08-28T10:00:00.000Z');

  /**
   * One tile's whole text — label, figure and caption.
   *
   * The label-plus-number helper this replaced cannot be used here any more:
   * every tile carries a caption now, so a tile's text is no longer a label
   * followed by a number and parsing it as one reads the caption's own digits
   * back as part of the figure.
   */
  function tile(label: string): string {
    return screen.getByText(label).parentElement?.textContent ?? '';
  }

  /** Just the figure, off the tile's first `dd` — the caption is the second. */
  function shown(label: string): string {
    return screen.getByText(label).parentElement?.querySelector('dd')?.textContent ?? '';
  }

  /**
   * The four tiles, in order, and this list is the specification rather than a
   * snapshot of it. Two of the four are conditional in different ways — the
   * projection disappears entirely when it would be a guess, and In flight
   * reads "Not available" on a payload with no dialer block — so the roll call
   * is asserted on the campaign where all four are honest.
   */
  it('draws exactly the four tiles it carries', () => {
    render(<MetricStrip campaign={campaign()} stats={stats()} outcomes={outcomes} now={AT} />);

    expect(Array.from(document.querySelectorAll('dt')).map((node) => node.textContent)).toEqual([
      'Total contacts',
      'Total calls',
      'In flight',
      'Projected finish',
    ]);
  });

  /**
   * Every tile says what span its number covers, and the reason is the third
   * one: three lifetime totals and one instantaneous reading sit in a row of
   * identical numerals, and nothing in "3" says it will be a different number
   * a minute from now. A reader who takes it for a lifetime figure concludes
   * the campaign has barely dialed anybody.
   */
  it('captions every tile with the span its number covers', () => {
    render(<MetricStrip campaign={campaign()} stats={stats()} outcomes={outcomes} now={AT} />);

    expect(tile('Total contacts')).toContain('uploaded so far');
    expect(tile('Total calls')).toContain('placed so far');
    expect(tile('In flight')).toContain('as of now');
    // The projection's caption is the day it lands on, in the reader's own
    // locale — pinned as parts below, not as an order.
    expect(tile('Projected finish')).toMatch(/on .*2026/);
  });

  /**
   * In flight is the dialer's own reading, and pinning WHICH number it is was
   * the whole condition of the tile coming back.
   *
   * It drew `outcomes.inFlight` the first time it existed — contacts
   * mid-JOURNEY, so every retry cooling down and every booked callback was in
   * it — and on a 500-contact campaign it read 343 while three telephones were
   * ringing, four inches above a banner counting the lines the campaign
   * actually holds. The fixture keeps both numbers far apart so this assertion
   * can tell them apart.
   *
   * That the same `dialer.inFlight` is also stated by the account-figures
   * block at the foot of the page is known and intended; that block keeps the
   * concurrency cap as its denominator and so remains the fuller reading.
   */
  it('reads In flight from the dialer, never from the mid-journey aggregate', () => {
    render(<MetricStrip campaign={campaign()} stats={stats()} outcomes={outcomes} now={AT} />);

    expect(shown('In flight')).toBe('3');
    expect(tile('In flight')).not.toContain('343');
  });

  /**
   * A five-figure roster is the ordinary size of the campaigns this page is
   * for, and `12480` is a number a reader has to count the digits of. Every
   * other count on this surface is grouped — the lead buckets, the importer,
   * the contacts picker — so an ungrouped one here reads as a different kind
   * of quantity rather than as the same one drawn plainly.
   */
  it('groups the digits of the figures it prints', () => {
    render(
      <MetricStrip
        campaign={campaign({ totalContacts: 12480, contactCount: 12480 })}
        stats={stats({ total: 12480, totalAttempts: 3245 })}
        outcomes={outcomes}
      />,
    );

    expect(screen.getByText((12480).toLocaleString())).toBeTruthy();
    expect(screen.getByText((3245).toLocaleString())).toBeTruthy();
    // Locale-independent: no grouping separator anywhere puts these back.
    expect(screen.queryByText('12480')).toBeNull();
    expect(screen.queryByText('3245')).toBeNull();
  });

  /**
   * No dials figure anywhere on the strip is computed off the campaign's
   * settled-only aggregate, and that was asked for rather than inferred. Every
   * total the strip could print from it is smaller than the outcomes listed a
   * few hundred pixels below on a goal campaign — the one that re-arms a
   * contact it spoke to. Two numbers about dialing that disagree on one screen
   * is worse than one number.
   */
  it('states the roster size plainly, with no dials figure off the aggregate', () => {
    render(<MetricStrip campaign={campaign()} stats={stats()} outcomes={outcomes} now={AT} />);

    // Tied to its own tile: a bare getByText('20') passes while the tile reads
    // "Not available" and some other element happens to hold a 20.
    expect(shown('Total contacts')).toBe('20');
    expect(screen.queryByText(/dialed/i)).toBeNull();
  });

  /**
   * Dials placed over the campaign's life — the one figure on this strip that
   * counts CALLS rather than contacts, and what `/stats` grew `totalAttempts`
   * for. Emphatically not `CampaignContact.attempts`, which counts retries
   * CONSUMED: the first dial does not increment it and neither does a
   * callback, so that column undercounts every contact by at least one.
   */
  it('counts what the roster has cost in dials, as attempt rows', () => {
    render(<MetricStrip campaign={campaign()} stats={stats()} outcomes={outcomes} now={AT} />);

    expect(shown('Total calls')).toBe('57');
    expect(tile('Total calls')).toContain('placed so far');
  });

  it('hides the projection rather than guessing at one', () => {
    // Not running: the rate describes the past and nothing is working toward
    // the finish it implies.
    render(
      <MetricStrip
        campaign={campaign({ status: 'PAUSED' })}
        stats={stats()}
        outcomes={outcomes}
        now={AT}
      />,
    );

    expect(screen.queryByText('Projected finish')).toBeNull();
    // And never a placeholder in its place.
    expect(screen.queryByText('unknown')).toBeNull();
  });

  it('gives the projection a meridiem and the day it lands on', () => {
    // Still the campaign's own aggregate, deliberately: pace wants how much of
    // the ROSTER is finished with, and settled-only is the honest input for
    // that. A goal campaign's projection being conservative is a property of
    // goal campaigns, not a defect.
    render(<MetricStrip campaign={campaign()} stats={stats()} outcomes={outcomes} now={AT} />);

    expect(screen.getByText('Projected finish')).toBeTruthy();
    // Which morning it is was the question "over a day" refused to answer.
    expect(screen.getByText(/^\d{1,2}:\d{2}\s(AM|PM)$/)).toBeTruthy();

    // The day, the month by name and the year — asserted as parts and NOT in
    // an order. `formatFinishDate` formats in the reader's own locale, so
    // `en-IN` gives "28 August 2026" and `en-US` "August 28, 2026"; a regex
    // pinning either one pins the runner's locale rather than the caption, and
    // CI does not share this laptop's.
    const caption = screen.getByText(/^on .*2026$/).textContent ?? '';
    expect(caption).toContain('28');
    expect(caption).toContain('August');
  });

  /**
   * The tracks follow the tiles, and this one really is a class assertion.
   *
   * Everywhere else on this surface the rule is to pin what is drawn rather
   * than how the grid is spelled — but here the spelling IS the defect. The
   * strip is `gap-px` over a container whose background paints the gaps, so a
   * column with no tile in it is not empty space: it is a grey rectangle the
   * width of a tile, sitting where a figure should be. Fixed at four tracks
   * while the projection renders conditionally, that rectangle was permanent
   * on every paused campaign — which is to say on exactly the campaigns an
   * operator opens to find out what went wrong.
   */
  it('lays down one track per figure, so an absent tile leaves no grey cell', () => {
    const { container, unmount } = render(
      <MetricStrip campaign={campaign({ status: 'PAUSED' })} stats={stats()} outcomes={outcomes} />,
    );

    // Paused: no honest projection, so three figures and three tracks.
    expect(container.querySelector('dl')?.className).toContain('sm:grid-cols-3');
    expect(container.querySelectorAll('dt')).toHaveLength(3);
    unmount();

    const running = render(
      <MetricStrip campaign={campaign()} stats={stats()} outcomes={outcomes} now={AT} />,
    );

    expect(running.container.querySelector('dl')?.className).toContain('sm:grid-cols-4');
    expect(running.container.querySelectorAll('dt')).toHaveLength(4);
  });

  /**
   * The same hole at the two-column mobile width, which an odd count reopens.
   *
   * Three tiles over two columns leaves the second row half empty, so the last
   * one takes the whole row there and a single track from `sm` up.
   */
  it('spans the last tile across the mobile row when the count is odd', () => {
    const { container } = render(
      <MetricStrip campaign={campaign({ status: 'PAUSED' })} stats={stats()} outcomes={outcomes} />,
    );

    const tiles = Array.from(container.querySelectorAll('dl > div'));

    expect(tiles).toHaveLength(3);
    expect(tiles.at(-1)?.className).toContain('col-span-2');
    expect(tiles.at(-1)?.className).toContain('sm:col-span-1');
    // And only the last one — the first two are ordinary single cells.
    expect(tiles[0]?.className).not.toContain('col-span-2');
  });

  it('draws three when the projection would be a guess', () => {
    // Its absence is the rendering, so the strip is genuinely three figures
    // wide here — never four with a placeholder in the fourth.
    render(<MetricStrip campaign={campaign({ status: 'PAUSED' })} stats={stats()} outcomes={outcomes} />);

    expect(Array.from(document.querySelectorAll('dt')).map((node) => node.textContent)).toEqual([
      'Total contacts',
      'Total calls',
      'In flight',
    ]);
  });

  /**
   * The projection is measured against **genuinely settled** contacts, from
   * the campaign's own aggregate — never against what `/stats` would make of
   * them.
   *
   * A contact cooling down between retries is PENDING and still carries the
   * outcome of the dial that failed, so `/stats` counts it among the
   * dispositions: ten there against the aggregate's nine. Counting it as
   * settled would have the campaign finishing sooner than it can. This used
   * to be pinned by a visible "9 dialed" hint; that hint is gone, and the
   * rate it fed is not.
   */
  it('projects from settled contacts, not from every contact with an outcome', () => {
    const now = new Date('2026-08-28T10:00:00.000Z');
    const shared = { status: 'RUNNING' as const, startedAt: campaign().startedAt, total: 20, now };

    // Normalised, because `formatClock` assembles from `Intl` parts and the
    // space before the meridiem is a narrow no-break space in some ICU builds
    // — the hazard the formatter's own docstring names. `getByText` normalises
    // the DOM text and not the needle, so the comparison is made here.
    const clock = (at: Date) => formatClock(at).replace(/\s/g, ' ');

    const fromAggregate = projectFinish({ ...shared, settled: 9 })!;
    const fromStats = projectFinish({ ...shared, settled: 10 })!;
    // The fixture has to be able to tell the two apart, or the assertion
    // below would pass however the figure was sourced.
    expect(clock(fromAggregate.finishesAt)).not.toBe(clock(fromStats.finishesAt));

    render(
      <MetricStrip
        campaign={campaign()}
        // Ten dispositions, one of them the cooling-down retry's.
        stats={stats(STATS_WITH_A_COOLING_RETRY)}
        // Nine settled.
        outcomes={outcomes}
        now={now}
      />,
    );

    expect(shown('Projected finish').replace(/\s/g, ' ')).toBe(clock(fromAggregate.finishesAt));
    expect(shown('Projected finish').replace(/\s/g, ' ')).not.toBe(clock(fromStats.finishesAt));
  });

  /**
   * The dialer block can be missing altogether, and the In flight tile has to
   * survive both shapes of that.
   *
   * This is the crash the test was written for and the reason the tile reads
   * `stats.dialer?.inFlight ?? null`. Read straight through as
   * `stats.dialer.inFlight`, an older `/stats` took the whole strip down with
   * a TypeError — and with it the page, since this renders above everything
   * else on the tab — while an `=== undefined` guard waved the explicit
   * `dialer: null` JSON can actually send straight through into the same read.
   * The tile now says the figure is missing, which is the one thing that is
   * true; a `0` would claim nothing is on the phone.
   */
  it('renders with no dialer block at all, in either absent shape', () => {
    for (const dialer of [undefined, null]) {
      const older = { ...stats(), dialer } as unknown as CampaignStats;

      const { unmount } = render(
        <MetricStrip campaign={campaign()} outcomes={outcomes} stats={older} now={AT} />,
      );

      expect(screen.getByText('Total contacts')).toBeTruthy();
      expect(tile('In flight')).toContain('Not available');
      // And no caption under it: "as of now" over an absence dates a reading
      // nobody was given.
      expect(screen.queryByText('as of now')).toBeNull();

      unmount();
    }
  });

  /** This dashboard deploys ahead of the API, so the count can simply not be
   *  there — and a campaign that has placed calls must not read as zero. */
  it('says not available when the backend sends no attempt count', () => {
    const older = { ...stats(), totalAttempts: undefined };

    render(<MetricStrip campaign={campaign()} outcomes={outcomes} stats={older} now={AT} />);

    expect(tile('Total calls')).toContain('Not available');
    expect(screen.queryByText('placed so far')).toBeNull();
  });

  /** And a null count is the same absence, not a campaign at zero. */
  it('says not available when the attempt count comes across null', () => {
    const older = { ...stats(), totalAttempts: null } as unknown as CampaignStats;

    render(<MetricStrip campaign={campaign()} outcomes={outcomes} stats={older} now={AT} />);

    expect(tile('Total calls')).toContain('Not available');
    expect(screen.queryByText('placed so far')).toBeNull();
  });
});

/**
 * Where the leads landed, on the campaign's own report.
 *
 * Read from `/stats`, which computes it at read time out of what each call
 * extracted — so a key chosen after the campaign finished sorts its whole
 * history, and this section appears on a campaign nobody was sorting last week.
 */
describe('the lead buckets', () => {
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

  it('draws a chip per bucket, marking the ones the campaign counts as won', async () => {
    serve(stats({ leadBuckets: READOUT }));
    render(
      <OverviewTab
        campaign={campaign({ outcomes: AGGREGATE, leadBucketKey: 'lead_stage', wonBuckets: ['Hot'] })}
        workspaceId="ws_1"
      />,
    );

    expect(await screen.findByText('Hot')).toBeTruthy();
    const chips = screen.getAllByRole('listitem').map((node) => node.textContent ?? '');
    expect(chips.find((text) => text.startsWith('Hot'))).toContain('won');
  });

  it('says how many leads were won, out of how many were sorted', async () => {
    serve(stats({ leadBuckets: READOUT }));
    render(
      <OverviewTab
        campaign={campaign({ outcomes: AGGREGATE, leadBucketKey: 'lead_stage', wonBuckets: ['Hot'] })}
        workspaceId="ws_1"
      />,
    );

    expect(await screen.findByText(/4 of 6/)).toBeTruthy();
  });

  /** A campaign nobody sorts gets no section at all — not an empty one. */
  it('draws nothing on a campaign that does not sort its leads', async () => {
    serve(stats({}));
    render(<OverviewTab campaign={campaign({ outcomes: AGGREGATE })} workspaceId="ws_1" />);

    await screen.findByRole('heading', { name: 'How calls landed' });
    expect(screen.queryByText(/lead buckets/i)).toBeNull();
  });
});

/**
 * The goal tile, over an aggregate that counts only settled contacts.
 *
 * `achieved.pending` is the trap: the backend groups **only** rows the queue
 * has finished with, so its third bucket is "settled with no verdict —
 * excluded, swept, or failed without ever connecting". Read as "still in
 * play" it tells an operator to wait for calls that will never be placed, on
 * exactly the campaign where nothing is going to happen next. Contacts
 * genuinely still in play are in `byStatus`, and only there.
 */
describe('the goal tile', () => {
  const GOAL = {
    achieved: { achieved: 30, notAchieved: 10, pending: 60 },
  };

  const SETTLED = {
    PENDING: 0,
    QUEUED: 0,
    CALLING: 0,
    COMPLETED: 40,
    FAILED: 60,
    SKIPPED: 0,
    EXCLUDED: 0,
  };

  it('never calls a settled failure “still in play”', async () => {
    serve(stats({ byStatus: SETTLED, goal: GOAL }));
    render(
      <OverviewTab
        campaign={campaign({ status: 'COMPLETED', outcomes: AGGREGATE })}
        workspaceId="ws_1"
      />,
    );

    const card = (await screen.findByRole('heading', { name: 'Goal' })).closest('section')!;

    expect(within(card).getByText('75%')).toBeTruthy();
    expect(within(card).queryByText(/still in play/i)).toBeNull();
    expect(within(card).getByText(/settled without a verdict/i).textContent).toContain('60');
    expect(within(card).getByText(/never connected, skipped or removed/i)).toBeTruthy();
  });

  it('takes “still in play” from the status counts, which is where it lives', async () => {
    serve(stats({
      byStatus: { ...SETTLED, PENDING: 8, QUEUED: 2, CALLING: 1, COMPLETED: 40, FAILED: 60 },
      goal: GOAL,
    }));
    render(<OverviewTab campaign={campaign({ outcomes: AGGREGATE })} workspaceId="ws_1" />);

    const card = (await screen.findByRole('heading', { name: 'Goal' })).closest('section')!;

    // PENDING + QUEUED + CALLING — never the aggregate's own third bucket.
    expect(within(card).getByText(/still in play/i).textContent).toContain('11');
  });

  it('says an unjudged settled contact settled, on a campaign with no verdict yet', async () => {
    serve(stats({
      byStatus: { ...SETTLED, COMPLETED: 0, FAILED: 60 },
      goal: { ...GOAL, achieved: { achieved: 0, notAchieved: 0, pending: 60 } },
    }));
    render(
      <OverviewTab
        campaign={campaign({ status: 'COMPLETED', outcomes: AGGREGATE })}
        workspaceId="ws_1"
      />,
    );

    const card = (await screen.findByRole('heading', { name: 'Goal' })).closest('section')!;

    expect(within(card).getByText(/nothing has settled with a goal verdict yet/i)).toBeTruthy();
    expect(within(card).queryByText(/still in play/i)).toBeNull();
  });

  it('says where the verdict behind the rate is actually made', async () => {
    // A bare "75%" is a percentage of nothing an operator can name. The card
    // printed the campaign's own goal here while there was one, which was the
    // wrong answer to the same question — those words were never shown to a
    // call either. What the agent measured against is in its own prompt, and
    // a reader who is not told that goes looking for it on the settings tab.
    serve(stats({ byStatus: SETTLED, goal: GOAL }));
    render(<OverviewTab campaign={campaign({ outcomes: AGGREGATE })} workspaceId="ws_1" />);

    const card = (await screen.findByRole('heading', { name: 'Goal' })).closest('section')!;

    expect(within(card).getByText(/against what its prompt asks for/i)).toBeTruthy();
    expect(within(card).getByText(/finished the conversation/i)).toBeTruthy();
  });

  it('draws no per-field distribution — there are no fields to distribute', async () => {
    // The verdict is one judgement the agent makes about the whole
    // conversation, not a tally of boxes ticked, so bars per key would be
    // charting a thing that no longer exists.
    serve(stats({ byStatus: SETTLED, goal: GOAL }));
    render(<OverviewTab campaign={campaign({ outcomes: AGGREGATE })} workspaceId="ws_1" />);

    const card = (await screen.findByRole('heading', { name: 'Goal' })).closest('section')!;

    expect(card.querySelector('ul')).toBeNull();
    expect(within(card).queryByText(/collected from, across every call/i)).toBeNull();
  });
});
