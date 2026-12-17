import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { CampaignBuckets } from '@/lib/types';

/**
 * What a campaign produced, as opposed to how hard it worked.
 *
 * The panel's whole job is telling three states apart, and they are three
 * different facts about the campaign:
 *
 * | Rendering                     | Asserts                                |
 * |-------------------------------|----------------------------------------|
 * | "does not sort its leads yet" | nobody has chosen a key                |
 * | "no call has answered <key>"  | a key IS chosen and produced nothing   |
 * | the bar and the legend        | these leads landed in these buckets    |
 * | an error with a retry         | a fact about the REQUEST               |
 *
 * Collapsing the first two is the failure that costs the most: an operator who
 * picked the wrong key sees "not configured", concludes the feature is off, and
 * never finds the key sitting there matching nothing.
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

const { LeadBucketsPanel } = await import('@/components/analytics/lead-buckets-panel');

function buckets(overrides: Partial<CampaignBuckets> = {}): CampaignBuckets {
  return {
    campaign: { id: 'cmp_1', name: 'Spring push' },
    configured: true,
    key: 'lead_stage',
    wonBuckets: ['Hot'],
    buckets: [
      { name: 'Hot', count: 30, won: true },
      { name: 'Warm', count: 20, won: false },
      { name: 'Cold', count: 10, won: false },
    ],
    truncated: false,
    bucketed: 60,
    won: 30,
    unreached: 25,
    contacts: 100,
    ...overrides,
  };
}

const props = { workspaceId: 'ws_1', campaignId: 'cmp_1', canEdit: true };

beforeEach(() => {
  api.mockReset();
});

describe('not configured', () => {
  it('explains what buckets are and where they are set', async () => {
    api.mockResolvedValue(buckets({ configured: false, key: null, wonBuckets: [], buckets: [], bucketed: 0, won: 0 }));

    render(<LeadBucketsPanel {...props} />);

    expect(await screen.findByText(/does not sort its leads yet/i)).toBeTruthy();
    expect(screen.getByText(/set it under settings/i)).toBeTruthy();
  });

  it('tells a MEMBER who can set it rather than pointing at a control they lack', async () => {
    api.mockResolvedValue(buckets({ configured: false, key: null, wonBuckets: [], buckets: [], bucketed: 0, won: 0 }));

    render(<LeadBucketsPanel {...props} canEdit={false} />);

    expect(await screen.findByText(/a workspace admin can set this/i)).toBeTruthy();
    // A greyed control and a dead link both promise a capability this reader
    // does not have.
    expect(screen.queryByText(/set it under settings/i)).toBeNull();
  });

  it('renders no chart and no zero', async () => {
    api.mockResolvedValue(buckets({ configured: false, key: null, wonBuckets: [], buckets: [], bucketed: 0, won: 0 }));

    render(<LeadBucketsPanel {...props} />);

    await screen.findByText(/does not sort its leads yet/i);
    // "0% won" on a campaign nobody asked the question of is an absence
    // rendered as a measurement.
    expect(screen.queryByText('0%')).toBeNull();
    expect(screen.queryByRole('img')).toBeNull();
  });
});

describe('configured with nothing to show', () => {
  it('names the key, so a wrong one is visible', async () => {
    api.mockResolvedValue(
      buckets({ buckets: [], bucketed: 0, won: 0, unreached: 10, contacts: 100 }),
    );

    render(<LeadBucketsPanel {...props} />);

    expect(await screen.findByText(/no call has answered/i)).toBeTruthy();
    // The whole diagnosis. Rendered as "not configured", this campaign looks
    // like one nobody set up rather than one set up wrongly.
    expect(screen.getAllByText('lead_stage').length).toBeGreaterThan(0);
    expect(screen.queryByText(/does not sort its leads yet/i)).toBeNull();
  });

  it('says the leads are simply not dialled yet when that is why', async () => {
    api.mockResolvedValue(
      buckets({ buckets: [], bucketed: 0, won: 0, unreached: 100, contacts: 100 }),
    );

    render(<LeadBucketsPanel {...props} />);

    // A different remedy from "check the key": there is nothing wrong here.
    expect(await screen.findByText(/have been dialled yet/i)).toBeTruthy();
  });
});

describe('the readout', () => {
  it('renders a bar, and a legend row per bucket with its count and share', async () => {
    api.mockResolvedValue(buckets());

    render(<LeadBucketsPanel {...props} />);

    expect(await screen.findByText('Hot')).toBeTruthy();
    expect(screen.getByText('Warm')).toBeTruthy();
    expect(screen.getByText('Cold')).toBeTruthy();
    // Shares are of the whole list, not of the sorted subset: 30 of 100.
    expect(screen.getByText('30%')).toBeTruthy();
  });

  it('marks a won bucket in words, not by colour', async () => {
    api.mockResolvedValue(buckets());

    render(<LeadBucketsPanel {...props} />);

    await screen.findByText('Hot');
    // The palette's own measurement says hue alone cannot carry this. The mark
    // is a check plus the word, and it survives greyscale.
    expect(screen.getByText('Won')).toBeTruthy();
    expect(screen.getByText(/counted as a won lead/i)).toBeTruthy();
  });

  it('names the denominator behind the won rate', async () => {
    api.mockResolvedValue(buckets());

    render(<LeadBucketsPanel {...props} />);

    // 30 of the 60 leads that answered the key — NOT 30 of 100, which is what
    // an unnamed "50%" would be read as.
    expect(await screen.findByText('50%')).toBeTruthy();
    expect(screen.getByText(/30 of 60 sorted leads/i)).toBeTruthy();
  });

  it('keeps leads never dialled out of the buckets', async () => {
    api.mockResolvedValue(buckets());

    render(<LeadBucketsPanel {...props} />);

    await screen.findByText('Hot');
    // Its own segment and its own row. Folded into a bucket it would say 25
    // leads landed somewhere, when nobody has called them.
    expect(screen.getByText('Not yet dialled')).toBeTruthy();
    expect(screen.getByText('25')).toBeTruthy();
  });

  it('names the reached-but-unanswered remainder rather than padding a segment', async () => {
    api.mockResolvedValue(buckets());

    render(<LeadBucketsPanel {...props} />);

    // 100 contacts, 60 bucketed, 25 never dialled: 15 were reached and never
    // answered the question. Real, and it must not silently join a bucket to
    // make the bar reach the end.
    expect(await screen.findByText('Reached, not recorded')).toBeTruthy();
    expect(screen.getByText('15')).toBeTruthy();
  });

  it('says no won rate rather than 0% when no bucket is marked won', async () => {
    api.mockResolvedValue(buckets({ wonBuckets: [], won: 0, buckets: [
      { name: 'Hot', count: 30, won: false },
      { name: 'Warm', count: 30, won: false },
    ] }));

    render(<LeadBucketsPanel {...props} />);

    expect(await screen.findByText(/does not mark any bucket as won/i)).toBeTruthy();
    // "0% won" would say the campaign sorted its leads and won none of them,
    // which is not what happened.
    expect(screen.queryByText('Won rate')).toBeNull();
  });

  it('says the totals outlive a capped list', async () => {
    api.mockResolvedValue(buckets({ truncated: true }));

    render(<LeadBucketsPanel {...props} />);

    // Or a reader adds the rows up, finds them short of the Sorted count, and
    // concludes the panel is broken.
    expect(await screen.findByText(/more distinct answers than can be listed/i)).toBeTruthy();
  });

  it('says the range picker above does not apply to it', async () => {
    api.mockResolvedValue(buckets());

    render(<LeadBucketsPanel {...props} />);

    // Which bucket a lead is in is a fact about the campaign's whole history.
    // Sitting under a range picker unlabelled, these numbers read as the
    // window's.
    expect(await screen.findByText(/date range above does not apply/i)).toBeTruthy();
  });
});

describe('a failed read', () => {
  it('reports the request, never "this campaign sorted no leads"', async () => {
    api.mockRejectedValue(new TestApiError('UPSTREAM_ERROR', 'Nope', 502));

    render(<LeadBucketsPanel {...props} />);

    expect(await screen.findByRole('button', { name: /try again/i })).toBeTruthy();
    expect(screen.queryByText(/does not sort its leads yet/i)).toBeNull();
    expect(screen.queryByText('0%')).toBeNull();
  });
});
