import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import {
  OutcomeBar,
  outcomeSegments,
  outcomeSentence,
  settledOf,
} from '@/components/campaigns/outcome-bar';
import type { CampaignOutcomes } from '@/lib/types';

/**
 * The outcome bar, whose whole job is to be readable without colour.
 *
 * A coloured bar is the easiest thing on this surface to render dishonestly:
 * four hues carrying meaning nobody can name, a settled contact drawn as an
 * undialed one, or a chart whose numbers exist only as geometry. Each test
 * here pins one of those shut.
 */

const outcomes = (over: Partial<CampaignOutcomes> = {}): CampaignOutcomes => ({
  dispositions: { completed: 40, transferred: 6, voicemail: 30, no_answer: 10, failed: 4 },
  inFlight: 3,
  undialed: 7,
  settledUnknown: 0,
  ...over,
});

afterEach(() => cleanup());

describe('the segments', () => {
  it('groups the nine outcomes into four tiers', () => {
    const segments = outcomeSegments(outcomes());

    expect(segments.map((segment) => [segment.key, segment.count])).toEqual([
      ['reached', 46],
      ['no-conversation', 40],
      ['blocked', 4],
      ['in-flight', 3],
      ['undialed', 7],
    ]);
  });

  it('counts an outcome this build has never heard of, rather than dropping it', () => {
    // The platform's set grows without this dashboard deploying, and a bar
    // that quietly stops summing to the roster is worse than an odd label.
    const segments = outcomeSegments(
      outcomes({ dispositions: { completed: 2, carrier_meltdown: 5 }, settledUnknown: 1 }),
    );

    const notRecorded = segments.find((segment) => segment.key === 'not-recorded');
    expect(notRecorded?.count).toBe(6);
    expect(notRecorded?.label).toBe('Outcome not recorded');
  });

  it('drops empty tiers instead of drawing them at zero width', () => {
    // A zero-width segment still costs its 2px gap, so four of them shift a
    // bar that has one real value in it.
    const segments = outcomeSegments(outcomes({ dispositions: { completed: 5 }, inFlight: 0, undialed: 0 }));

    expect(segments.map((segment) => segment.key)).toEqual(['reached']);
  });

  it('never draws a negative remainder', () => {
    // Counters move one at a time, and a read can land between two of them.
    expect(outcomeSegments(outcomes({ undialed: -4 })).some((s) => s.key === 'undialed')).toBe(
      false,
    );
  });

  it('calls the remainder what the aggregate means by it', () => {
    // One label on both surfaces, because both now read the same aggregate:
    // `undialed` is fresh PENDING only — a contact cooling down between
    // retries is counted as in flight, not as waiting for its first dial.
    expect(outcomeSegments(outcomes()).at(-1)?.label).toBe('Not dialed yet');
  });
});

describe('the bar', () => {
  it('says what it says, as its accessible name', () => {
    // Not "outcome chart": a name that says a chart exists is a chart a
    // screen-reader user still cannot read.
    render(<OutcomeBar outcomes={outcomes()} total={110} legend />);

    const bar = screen.getByRole('img');
    expect(bar.getAttribute('aria-label')).toBe(
      '46 reached a person, 40 no conversation, 4 blocked or failed, 3 in flight, ' +
        '7 not dialed yet — of 110 contacts.',
    );
  });

  it('carries a legend of words and counts', () => {
    render(<OutcomeBar outcomes={outcomes()} total={110} legend />);

    const legend = screen.getByRole('list');
    expect(within(legend).getByText('Reached a person')).toBeTruthy();
    expect(within(legend).getByText('46')).toBeTruthy();
    expect(within(legend).getByText('Blocked or failed')).toBeTruthy();
  });

  it('takes a one-line summary where a legend would not fit', () => {
    // The compact variant for a table cell, where one legend is rendered for
    // the whole column. The prop type refuses *both* being left out.
    render(<OutcomeBar outcomes={outcomes()} total={110} height="compact" summary="46 reached a person · 40 no conversation" />);

    expect(screen.getByText('46 reached a person · 40 no conversation')).toBeTruthy();
    expect(screen.queryByRole('list')).toBeNull();
  });

  it('says a campaign with nothing on it has nothing on it', () => {
    render(
      <OutcomeBar
        outcomes={{ dispositions: {}, inFlight: 0, undialed: 0, settledUnknown: 0 }}
        total={0}
        legend
      />,
    );

    expect(screen.getByRole('img').getAttribute('aria-label')).toBe(
      'No contacts on this campaign yet.',
    );
  });
});

describe('outcomeSentence', () => {
  it('agrees with itself about one contact', () => {
    expect(outcomeSentence(outcomeSegments(outcomes({ dispositions: { completed: 1 }, inFlight: 0, undialed: 0 })), 1)).toBe(
      '1 reached a person — of 1 contact.',
    );
  });
});

describe('settledOf', () => {
  it('counts every contact whose journey is over, whatever it reported', () => {
    // Every recorded outcome, not only the ones that reached a person: this
    // is the denominator for "of dialed", and a voicemail was still a dial.
    const out = outcomes({ dispositions: { completed: 5, voicemail: 3, failed: 1 } });

    expect(settledOf(out)).toBe(9);
  });

  it('counts a settled contact nothing recorded an outcome for as dialed', () => {
    // It was called. Leaving it out would make every "of dialed" percentage
    // read against a denominator smaller than the calls placed.
    expect(settledOf(outcomes({ dispositions: { completed: 5 }, settledUnknown: 2 }))).toBe(7);
  });
});
