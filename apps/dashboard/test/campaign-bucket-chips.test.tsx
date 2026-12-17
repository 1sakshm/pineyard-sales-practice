import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { BucketChips } from '@/components/campaigns/bucket-chips';
import type { CampaignLeadBuckets } from '@/lib/types';

/**
 * Where a campaign's leads landed, as a row of chips.
 *
 * The counts are the backend's, computed at read time; this decides only what
 * a reader is shown and what they are told when there is nothing to show. The
 * distinctions that matter are all about honesty: a campaign that does not
 * sort, a campaign that sorts and has no answers yet, and a payload from a
 * backend that cannot answer are three different states and none of them is a
 * row of zeroes.
 */

const readout = (over: Partial<CampaignLeadBuckets> = {}): CampaignLeadBuckets => ({
  key: 'lead_stage',
  buckets: [
    { name: 'Hot', count: 4 },
    { name: 'Cold', count: 2 },
  ],
  truncated: false,
  bucketed: 6,
  won: 4,
  ...over,
});

afterEach(cleanup);

describe('BucketChips', () => {
  it('names each bucket and how many leads are in it', () => {
    render(<BucketChips leadBuckets={readout()} wonBuckets={['Hot']} />);

    expect(screen.getByText('Hot')).toBeTruthy();
    expect(screen.getByText('4')).toBeTruthy();
    expect(screen.getByText('Cold')).toBeTruthy();
  });

  /** Colour is reinforcement; the label carries the meaning. A screen reader
   *  hears "won" rather than being told a chip is green. */
  it('says in words which buckets count as won', () => {
    render(<BucketChips leadBuckets={readout()} wonBuckets={['hot']} />);

    const chips = screen.getAllByRole('listitem').map((node) => node.textContent ?? '');
    // Matched without regard to case: the setting says `hot`, the readout says
    // `Hot`, and the backend already collapsed the two into one bucket.
    expect(chips.find((text) => text.startsWith('Hot'))).toContain('won');
    expect(chips.find((text) => text.startsWith('Cold'))).not.toContain('won');
  });

  /** Nothing at all, rather than an empty row: a campaign nobody chose to sort
   *  is not a campaign whose leads went nowhere. */
  it('renders nothing when the campaign does not sort its leads', () => {
    const { container } = render(
      <BucketChips leadBuckets={readout({ key: null, buckets: [], bucketed: 0, won: 0 })} wonBuckets={[]} />,
    );

    expect(container.textContent).toBe('');
  });

  it('renders nothing when the backend sent no readout at all', () => {
    const { container } = render(<BucketChips leadBuckets={undefined} wonBuckets={[]} />);

    expect(container.textContent).toBe('');
  });

  /**
   * A campaign that sorts but has no answers yet is a real state and says so.
   * Drawn as an empty row it would read as a rendering fault.
   */
  it('says so when a sorted campaign has no answers yet', () => {
    render(<BucketChips leadBuckets={readout({ buckets: [], bucketed: 0, won: 0 })} wonBuckets={[]} />);

    expect(screen.getByText(/no calls have answered/i)).toBeTruthy();
  });

  /** The cap is on the list, not on the count. Said out loud, because a reader
   *  adding the chips up must not conclude the rest of the leads vanished. */
  it('admits when the list of buckets was capped', () => {
    render(<BucketChips leadBuckets={readout({ truncated: true })} wonBuckets={[]} />);

    expect(screen.getByText(/more/i)).toBeTruthy();
  });

  it('says nothing about a cap when there was none', () => {
    render(<BucketChips leadBuckets={readout()} wonBuckets={[]} />);

    expect(screen.queryByText(/more/i)).toBeNull();
  });
});
