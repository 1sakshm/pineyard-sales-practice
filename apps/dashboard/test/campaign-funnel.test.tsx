import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { campaignFunnel, formatShare, funnelLine } from '@/lib/campaigns/funnel';
import { CampaignFunnel, CampaignFunnelLine } from '@/components/campaigns/campaign-funnel';
import type { CampaignLeadBuckets } from '@/lib/types';

afterEach(cleanup);

// The Dhanda pre-sale numbers from the screenshot that asked for this.
const connect = { connected: 540, notConnected: 649, notDialed: 2 };
const leadBuckets: CampaignLeadBuckets = {
  key: 'Lead_Qualification',
  buckets: [
    { name: 'WARM Lead', count: 254 },
    { name: 'COLD Lead', count: 241 },
    { name: 'NOT_INTEREST', count: 190 },
    { name: 'HOT Lead', count: 57 },
    { name: 'null', count: 5 },
  ],
  truncated: false,
  bucketed: 747,
  won: 311,
};

describe('campaignFunnel', () => {
  it('runs added → dialed → connected → qualified → won → top bucket', () => {
    const funnel = campaignFunnel({ roster: 1191, connect, leadBuckets, wonBuckets: ['hot lead', 'warm_lead'] })!;
    expect(funnel.stages.map((s) => [s.key, s.count])).toEqual([
      ['added', 1191],
      ['dialed', 1189],
      ['connected', 540],
      ['qualified', 747],
      ['won', 311],
      ['top', 57],
    ]);
    expect(funnel.stopsBecause).toBeNull();
    // Won names the buckets as the chips spell them, in the setting's order.
    expect(funnel.stages[4]!.label).toBe('Won · HOT Lead + WARM Lead');
    expect(funnel.stages[5]!.label).toBe('HOT Lead');
  });

  it('gives each stage its share of the one above and what it lost', () => {
    const [, dialed, connected] = campaignFunnel({ roster: 1191, connect, leadBuckets, wonBuckets: [] })!.stages;
    expect(dialed!.dropped).toBe(2);
    expect(connected!.ofPrevious).toBeCloseTo(540 / 1189);
    expect(connected!.dropped).toBe(649);
  });

  it('calls the remainder before Dialed "not yet dialed", and after it "dropped"', () => {
    // A RUNNING campaign a third of the way through its list: the 700 it has
    // not reached are waiting their turn, not lost.
    const [, dialed, connected] = campaignFunnel({
      roster: 1000,
      connect: { connected: 100, notConnected: 200, notDialed: 700 },
      wonBuckets: [],
    })!.stages;
    expect(dialed!.dropped).toBe(700);
    expect(dialed!.remainderWord).toBe('not yet dialed');
    expect(connected!.remainderWord).toBe('dropped');
  });

  it('never prints a negative drop-off when a stage exceeds the one above', () => {
    const qualified = campaignFunnel({ roster: 1191, connect, leadBuckets, wonBuckets: [] })!.stages[3]!;
    expect(qualified.exceedsPrevious).toBe(true);
    expect(qualified.ofPrevious).toBeNull();
    expect(qualified.dropped).toBeNull();
    // Keeps its true count, but draws no wider than Connected.
    expect(qualified.count).toBe(747);
    expect(qualified.drawn).toBe(540);
  });

  it('stops at Qualified and says why when no bucket is marked won', () => {
    const funnel = campaignFunnel({ roster: 1191, connect, leadBuckets, wonBuckets: [] })!;
    expect(funnel.stages.at(-1)!.key).toBe('qualified');
    expect(funnel.stopsBecause).toBe('no-won-buckets');
  });

  it('stops at Connected on a campaign that does not sort leads', () => {
    const funnel = campaignFunnel({
      roster: 10,
      connect: { connected: 3, notConnected: 5, notDialed: 2 },
      leadBuckets: { key: null, buckets: [], truncated: false, bucketed: 0, won: 0 },
      wonBuckets: [],
    })!;
    expect(funnel.stages.map((s) => s.key)).toEqual(['added', 'dialed', 'connected']);
    expect(funnel.stopsBecause).toBe('no-bucket-key');
  });

  it('draws no top stage for a single won bucket — it would repeat Won', () => {
    const funnel = campaignFunnel({ roster: 1191, connect, leadBuckets, wonBuckets: ['HOT Lead'] })!;
    expect(funnel.stages.map((s) => s.key)).not.toContain('top');
  });

  it('is absent on an older backend with no connect split — never a funnel of zeroes', () => {
    expect(campaignFunnel({ roster: 1191, leadBuckets, wonBuckets: [] })).toBeNull();
  });

  it('ends at Connected, with no hint, when the bucket readout is missing', () => {
    const funnel = campaignFunnel({ roster: 1191, connect, wonBuckets: ['HOT Lead'] })!;
    expect(funnel.stages.at(-1)!.key).toBe('connected');
    expect(funnel.stopsBecause).toBeNull();
  });

  it('prints no share over an empty stage', () => {
    const funnel = campaignFunnel({ roster: 0, connect: { connected: 0, notConnected: 0, notDialed: 0 }, wonBuckets: [] })!;
    expect(funnel.stages[1]!.ofPrevious).toBeNull();
  });
});

describe('formatShare', () => {
  it('never rounds something that happened down to 0%', () => {
    expect(formatShare(0.004)).toBe('<1%');
    expect(formatShare(0)).toBe('0%');
    expect(formatShare(0.4542)).toBe('45%');
  });
});

describe('funnelLine', () => {
  it('reads added → dialed → connected → won on a campaign that scores leads', () => {
    const funnel = campaignFunnel({ roster: 1191, connect, leadBuckets, wonBuckets: ['HOT Lead', 'WARM Lead'] })!;
    expect(funnelLine(funnel)).toBe('1,191 added → 1,189 dialed → 540 connected → 311 won');
  });

  it('ends at qualified when nothing is marked won', () => {
    const funnel = campaignFunnel({ roster: 1191, connect, leadBuckets, wonBuckets: [] })!;
    expect(funnelLine(funnel)).toBe('1,191 added → 1,189 dialed → 540 connected → 747 qualified');
  });
});

describe('<CampaignFunnel />', () => {
  it('renders every stage with its words, under an h2', () => {
    render(<CampaignFunnel roster={1191} connect={connect} leadBuckets={leadBuckets} wonBuckets={['HOT Lead', 'WARM Lead']} />);
    expect(screen.getByRole('heading', { level: 2, name: 'Funnel' })).toBeTruthy();
    expect(screen.getByText('Contacts added')).toBeTruthy();
    expect(screen.getByText('45% of above · 649 dropped')).toBeTruthy();
    expect(screen.getByText('more than above — see note')).toBeTruthy();
    expect(screen.getByText(/Qualified can run above Connected/)).toBeTruthy();
  });

  it('says the contacts before Dialed are not yet dialed, never dropped', () => {
    render(
      <CampaignFunnel
        roster={1000}
        connect={{ connected: 100, notConnected: 200, notDialed: 700 }}
        wonBuckets={[]}
      />,
    );
    expect(screen.getByText('30% of above · 700 not yet dialed')).toBeTruthy();
    expect(screen.getByText('33% of above · 200 dropped')).toBeTruthy();
    expect(screen.queryByText(/700 dropped/)).toBeNull();
  });

  it('tells an admin where to mark won buckets when none are', () => {
    render(<CampaignFunnel roster={1191} connect={connect} leadBuckets={leadBuckets} wonBuckets={[]} />);
    expect(screen.getByText(/mark won buckets in Settings → Lead buckets/)).toBeTruthy();
  });

  it('renders nothing without a connect split', () => {
    const { container } = render(<CampaignFunnel roster={1191} wonBuckets={[]} />);
    expect(container.innerHTML).toBe("");
    const line = render(<CampaignFunnelLine roster={1191} wonBuckets={[]} />);
    expect(line.container.innerHTML).toBe("");
  });
});
