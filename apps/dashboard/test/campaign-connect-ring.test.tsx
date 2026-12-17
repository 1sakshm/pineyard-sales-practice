import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import type { CampaignConnect, CampaignOutcomes } from '@/lib/types';

/**
 * Whether a campaign has got hold of its leads, as a ring in a table cell.
 *
 * This column used to draw the disposition bar, which partitions the roster by
 * where each contact stands **now** — so a lead that had a real conversation
 * and was re-armed for a follow-up left the reached tier and reappeared under
 * "In flight". On the September Touchbase campaigns that printed "450 reached a
 * person" on a row whose own Leads column summed to 1114, and nothing on the
 * page said which of the two to believe.
 *
 * The three rules this file exists to hold:
 *
 * - **connected counts the call a lead took, not the state it ended in** — it
 *   comes from the attempts, so nothing a later dial does can take a
 *   conversation back;
 * - **"not connected" never swallows a contact nobody has rung**, which is why
 *   there is a third slice at all;
 * - **the ring never speaks alone.** Every slice has its word and its count
 *   beside it, and the whole ring has a sentence for a reader who cannot see
 *   it.
 */

const { ConnectRing } = await import('@/components/campaigns/connect-ring');
const { OutcomeCell, OutcomeLegend } = await import('@/components/campaigns/outcome-cell');

const connect = (over: Partial<CampaignConnect> = {}): CampaignConnect => ({
  connected: 1114,
  notConnected: 384,
  notDialed: 0,
  ...over,
});

const outcomes = (over: Partial<CampaignOutcomes> = {}): CampaignOutcomes => ({
  dispositions: { completed: 444, transferred: 6, voicemail: 4, no_answer: 2 },
  inFlight: 1042,
  undialed: 0,
  settledUnknown: 0,
  connect: connect(),
  ...over,
});

afterEach(() => cleanup());

describe('the connect ring', () => {
  it('names every slice in words and in figures', () => {
    render(<ConnectRing connect={connect()} total={1498} />);

    expect(screen.getByText('Connected')).toBeTruthy();
    expect(screen.getByText('1,114')).toBeTruthy();
    expect(screen.getByText('Not connected')).toBeTruthy();
    expect(screen.getByText('384')).toBeTruthy();
  });

  /** A ring is a shape. What it says has to survive a screen reader. */
  it('says what it shows, rather than that a chart exists', () => {
    render(<ConnectRing connect={connect()} total={1498} />);

    const label = screen.getByRole('img').getAttribute('aria-label') ?? '';

    expect(label).toContain('1,114 connected');
    expect(label).toContain('384 not connected');
    expect(label).toContain('1,498');
    expect(label.toLowerCase()).not.toContain('chart');
  });

  /**
   * The whole reason for the third slice. A campaign on its first morning has
   * refused nobody, and a ring reading "1,500 not connected" would say it had.
   */
  it('keeps a contact nobody has rung out of "not connected"', () => {
    render(<ConnectRing connect={{ connected: 0, notConnected: 0, notDialed: 1500 }} total={1500} />);

    expect(screen.getByText('Not dialed yet')).toBeTruthy();
    expect(screen.getByText('1,500')).toBeTruthy();
    // Zero slices are not drawn — but they are also not claimed as an outcome.
    expect(screen.getByRole('img').getAttribute('aria-label')).not.toContain('not connected');
  });

  /** Once everybody has been dialled the pale slice goes, and the row is the
   *  two categories it was asked for and nothing else. */
  it('drops the third slice once the roster has all been dialled', () => {
    render(<ConnectRing connect={connect()} total={1498} />);

    expect(screen.queryByText('Not dialed yet')).toBeNull();
  });

  /**
   * A campaign with no contacts draws the empty track and says so. A ring of
   * three zero-width arcs is indistinguishable from one that failed to render.
   */
  it('says a campaign with no contacts has none', () => {
    render(
      <ConnectRing connect={{ connected: 0, notConnected: 0, notDialed: 0 }} total={0} />,
    );

    expect(screen.getByText('No contacts yet')).toBeTruthy();
  });

  /**
   * Arithmetic, not a rendering fault: two counts read a moment apart can
   * exceed the roster the ring is drawn against, and arcs summing past the
   * circumference paint over one another.
   */
  it('never draws more ring than there is roster', () => {
    render(
      <ConnectRing connect={{ connected: 900, notConnected: 900, notDialed: 0 }} total={1000} />,
    );

    const drawn = Array.from(document.querySelectorAll('circle[stroke-dasharray]'));
    const arcs = drawn.map((c) => Number((c.getAttribute('stroke-dasharray') ?? '0').split(' ')[0]));
    const circumference = 2 * Math.PI * Number(drawn[0]!.getAttribute('r'));

    expect(arcs.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(circumference + 0.001);
  });
});

describe('the outcome cell', () => {
  it('draws the ring rather than the disposition bar', () => {
    render(<OutcomeCell outcomes={outcomes()} total={1498} />);

    expect(screen.getByText('Connected')).toBeTruthy();
    // The figure the bar used to print for this campaign, which counted only
    // the contacts whose LAST dial was a conversation.
    expect(screen.queryByText('450 reached a person')).toBeNull();
  });

  /**
   * The dashboard deploys on Vercel and the backend on Render, and this one
   * ships first. An older backend sends no `connect`, and a cell that invented
   * the split out of the dispositions it does have would report the very
   * number this change exists to stop reporting.
   */
  it('falls back to the disposition bar when the backend sent no connect block', () => {
    render(<OutcomeCell outcomes={outcomes({ connect: undefined })} total={1498} />);

    expect(screen.queryByText('Connected')).toBeNull();
    expect(screen.getByRole('img').getAttribute('aria-label')).toContain('reached a person');
  });

  it('still says a missing aggregate is missing', () => {
    render(<OutcomeCell outcomes={undefined} total={1498} />);

    expect(screen.getByText('Not available')).toBeTruthy();
    expect(screen.queryByRole('img')).toBeNull();
  });
});

describe('the legend under the table', () => {
  /** Two of the three words are ambiguous on their own — "not connected" reads
   *  as "we have not connected yet" unless the legend says otherwise. */
  it('spells out what each word counts', () => {
    render(<OutcomeLegend />);

    const legend = screen.getByRole('list');

    expect(within(legend).getByText(/Connected/)).toBeTruthy();
    expect(within(legend).getByText(/reached a person/i)).toBeTruthy();
    expect(within(legend).getByText(/never picked up/i)).toBeTruthy();
    expect(within(legend).getByText(/Not dialed yet/)).toBeTruthy();
  });
});
