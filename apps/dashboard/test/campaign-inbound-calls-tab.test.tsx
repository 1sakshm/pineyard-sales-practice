import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { Campaign, CampaignInboundCallPage } from '@/lib/types';

/**
 * The calls an inbound campaign received, one row each, newest first — the
 * one page on which the 135 calls behind a "4 contacts" row are visible.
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
      this.name = 'ApiError';
    }
  },
}));

const { InboundCallsTab } = await import('@/app/(dash)/campaigns/[id]/inbound-calls-tab');

const campaign = { id: 'camp_1', status: 'RUNNING', type: 'INBOUND' } as Campaign;

function page(over: Partial<CampaignInboundCallPage> = {}): CampaignInboundCallPage {
  return {
    items: [
      {
        id: 'ic_2',
        fromNumber: '+910000000009',
        contact: null,
        arrivedAt: '2026-09-10T12:00:00.000Z',
        endedAt: '2026-09-10T12:00:20.000Z',
        durationSecs: 20,
        disposition: 'completed',
        callOutcome: null,
        costCredits: null,
        upstreamCallId: null,
      },
      {
        id: 'ic_1',
        fromNumber: '+919876543210',
        contact: { id: 'c_1', name: 'Rahul' },
        arrivedAt: '2026-09-10T10:00:00.000Z',
        endedAt: '2026-09-10T10:01:30.000Z',
        durationSecs: 90,
        disposition: 'completed',
        callOutcome: 'completed',
        costCredits: '0.5',
        upstreamCallId: 'call_abc',
      },
    ],
    page: 1,
    limit: 50,
    total: 2,
    ...over,
  };
}

beforeEach(() => api.mockReset());
afterEach(() => cleanup());

describe('InboundCallsTab', () => {
  it('lists each call with its caller, length, outcome and charge', async () => {
    api.mockResolvedValue(page());
    render(<InboundCallsTab campaign={campaign} workspaceId="ws_1" page={1} onPage={() => {}} onOpenCall={vi.fn()} />);

    expect(await screen.findByText('Rahul')).toBeTruthy();
    expect(screen.getByText('+910000000009')).toBeTruthy();
    expect(screen.getByText('1m 30s')).toBeTruthy();
    expect(screen.getByText('Completed')).toBeTruthy();
    expect(screen.getByText('0.5')).toBeTruthy();
    // A call with a platform id can be opened; one without offers no dead
    // control. Both are buttons now, not links — the call opens in a rail
    // beside the list rather than navigating the operator off the campaign.
    const open = screen.getAllByRole('button', { name: 'Open call' });
    expect(open).toHaveLength(1);
    expect(screen.queryByRole('link', { name: 'Open call' })).toBeNull();
    expect(api.mock.calls[0]![0]).toContain('/campaigns/camp_1/inbound-calls?limit=50&page=1');
  });

  /**
   * Opening a call must not take the operator off the campaign.
   *
   * Reaching this tab is not free — a campaign, its calls, a page number — and
   * a navigation to `/calls/:id` spends all of it twice to read one
   * transcript. The row asks the page to open the rail and the page owns the
   * URL key, the same division the pager already has.
   */
  it('asks the page to open the call rather than navigating to it', async () => {
    const onOpenCall = vi.fn();
    api.mockResolvedValue(page());
    render(
      <InboundCallsTab
        campaign={campaign}
        workspaceId="ws_1"
        page={1}
        onPage={() => {}}
        onOpenCall={onOpenCall}
      />,
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Open call' }));

    expect(onOpenCall).toHaveBeenCalledWith('call_abc');
  });

  /** A row whose id the platform never learned offers no control at all. The
   *  affordance is the promise, and one that can only reach an apology is
   *  worse than none. */
  it('offers nothing on a row carrying no platform id', async () => {
    api.mockResolvedValue(
      page({ items: page().items.filter((call) => call.upstreamCallId === null) }),
    );
    render(
      <InboundCallsTab
        campaign={campaign}
        workspaceId="ws_1"
        page={1}
        onPage={() => {}}
        onOpenCall={vi.fn()}
      />,
    );

    expect(await screen.findByText('+910000000009')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Open call' })).toBeNull();
  });

  it('says no calls have been received rather than drawing an empty table', async () => {
    api.mockResolvedValue(page({ items: [], total: 0 }));
    render(<InboundCallsTab campaign={campaign} workspaceId="ws_1" page={1} onPage={() => {}} onOpenCall={vi.fn()} />);

    expect(await screen.findByText('No calls received yet')).toBeTruthy();
  });

  it('pages through the total, and asks for the page it moved to', async () => {
    const onPage = vi.fn();
    api.mockResolvedValue(page({ total: 120 }));
    const view = render(
      <InboundCallsTab campaign={campaign} workspaceId="ws_1" page={1} onOpenCall={vi.fn()} onPage={onPage} />,
    );

    await screen.findByText('Rahul');
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(onPage).toHaveBeenCalledWith(2);

    // The page is a PROP, so the parent turning it is what actually refetches;
    // asserting the callback alone never proved a second page was requested.
    view.rerender(<InboundCallsTab campaign={campaign} workspaceId="ws_1" page={2} onOpenCall={vi.fn()} onPage={onPage} />);
    await screen.findByText('Rahul');
    expect(api.mock.calls.at(-1)![0]).toContain('page=2');
  });

  /**
   * A page past the end is not the same answer as an empty campaign, and it
   * used to return before the pager — so a reader on `?ipage=7` of a two-page
   * list got a sentence and no control at all.
   */
  it('offers a way back when the page is past the end of the list', async () => {
    const onPage = vi.fn();
    api.mockResolvedValue(page({ items: [], total: 120 }));
    render(<InboundCallsTab campaign={campaign} workspaceId="ws_1" page={7} onOpenCall={vi.fn()} onPage={onPage} />);

    expect(await screen.findByText('No calls on this page')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Back to the first page' }));
    expect(onPage).toHaveBeenCalledWith(1);
  });

  /** The window where this app is live and the endpoint is not. */
  it('says calls are not available yet rather than offering a Try again that cannot work', async () => {
    const { ApiError } = await import('@/lib/api');
    // `Once`, not `mockRejectedValue`: the persistent form builds its rejected
    // promise at setup time, before anything is there to await it, and vitest
    // records the unhandled rejection against the test even though the
    // component catches it and renders exactly this sentence.
    api.mockRejectedValueOnce(new ApiError('NOT_FOUND', 'Not found.', 404));
    render(<InboundCallsTab campaign={campaign} workspaceId="ws_1" page={1} onPage={() => {}} onOpenCall={vi.fn()} />);

    expect(
      await screen.findByText('Calls received are not available yet for this campaign.'),
    ).toBeTruthy();
  });

  it('says how the call ended beside what the bot decided', async () => {
    api.mockResolvedValue(
      page({
        items: [
          {
            id: 'ic_3',
            fromNumber: '+919876543210',
            contact: null,
            arrivedAt: '2026-09-10T12:00:00.000Z',
            endedAt: '2026-09-10T12:00:00.000Z',
            durationSecs: 0,
            disposition: 'no_answer',
            callOutcome: null,
            costCredits: '0',
            upstreamCallId: null,
          },
        ],
        total: 1,
      }),
    );
    render(<InboundCallsTab campaign={campaign} workspaceId="ws_1" page={1} onPage={() => {}} onOpenCall={vi.fn()} />);

    // The row knows the call rang out; folded into one column it said only
    // "Not reported", which is less than it knows.
    expect(await screen.findByText('No answer')).toBeTruthy();
    expect(screen.getByText('Not reported')).toBeTruthy();
    // A genuine zero charge is a zero, not a dash.
    expect(screen.getByText('0')).toBeTruthy();
  });
});
