import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { HowCallsLanded, WhereContactsAre } from '@/components/campaigns/contact-placement';
import type { Campaign, CampaignStats } from '@/lib/types';
import { campaignStats } from './helpers/campaign-stats';

/**
 * Two panels that deliberately do not sum to each other.
 *
 * They replaced one bar, and the reason is the bug the bar could not survive:
 * a goal campaign re-arms a contact it spoke to back to PENDING, so the
 * "settled contacts" partition the bar was drawn from counted 30 of a
 * campaign's 126 dialed contacts and reported the other 96 as untouched. The
 * better the campaign performed, the worse it looked.
 *
 * So each panel now answers exactly one question off the figures `/stats`
 * already sends, and neither is a share of the other:
 *
 * - **where the contacts are** partitions the roster by queue position;
 * - **how calls landed** counts every contact whose last call reported an
 *   outcome — `/stats` drops the dials that reported none.
 *
 * The second is routinely larger than the settled half of the first, and that
 * is the point rather than a discrepancy. The tests below pin both halves of
 * it, and pin that an absent figure is never rendered as a zero.
 */

/** The goal campaign these two panels exist for, over the shared payload: 126
 *  contacts dialed, 90 conversations, and 30 of them settled. */
function stats(over: Partial<CampaignStats> = {}): CampaignStats {
  return campaignStats({
    total: 200,
    byStatus: {
      PENDING: 100,
      QUEUED: 2,
      CALLING: 3,
      COMPLETED: 30,
      FAILED: 40,
      SKIPPED: 25,
      EXCLUDED: 0,
    },
    waiting: { neverCalled: 4, betweenCalls: 96 },
    dispositions: { completed: 90, voicemail: 20, no_answer: 16 },
    avgDuration: 42,
    totalCredits: '12.5',
    dialer: {
      enabled: true,
      inFlight: 7,
      campaignConcurrency: 7,
      accountInFlight: 7,
      accountConcurrency: 10,
      spendCredits: '12.5',
      window: { state: 'open' },
    },
    ...over,
  });
}

/** Only what the panel reads: the id the queue link is built from. It took a
 *  `goalEnabled` too, while the caption was conditional on it; every campaign
 *  follows conversations up now, so the caption is simply said. */
function campaign(): Pick<Campaign, 'id'> {
  return { id: 'camp_1' };
}

/** A row's whole text — the term and the figure beside it — so a bare `30`
 *  cannot be matched against whichever row happens to hold one. */
function row(label: string | RegExp): string {
  return screen.getByText(label).parentElement?.textContent ?? '';
}

afterEach(cleanup);

describe('WhereContactsAre', () => {
  /**
   * The split is the whole point. Read as one number, PENDING said "100
   * waiting" on a campaign that had dialed 96 of them and was working.
   */
  it('separates the contacts nobody has dialed from the ones between calls', () => {
    render(<WhereContactsAre stats={stats()} campaign={campaign()} />);

    expect(row('Not called yet')).toContain('4');
    expect(row('Waiting between calls')).toContain('96');
  });

  /**
   * One honest row beats two guesses. An older backend sends neither half,
   * and inventing the split — all of PENDING as never called, say — would
   * report every cooling-down contact as one nobody has ever rung.
   */
  it('falls back to one waiting row when the backend sends no split', () => {
    render(<WhereContactsAre stats={stats({ waiting: undefined })} campaign={campaign()} />);

    expect(row('Waiting to be called')).toContain('100');
    expect(screen.queryByText('Not called yet')).toBeNull();
    expect(screen.queryByText('Waiting between calls')).toBeNull();
  });

  /**
   * And the caption falls back with it. Explaining what "waiting between
   * calls" means under a panel whose only waiting row says "Waiting to be
   * called" defines a term the reader cannot see — the state the split exists
   * to end, described as though the split had happened.
   */
  it('does not explain a row it is not showing', () => {
    render(<WhereContactsAre stats={stats({ waiting: undefined })} campaign={campaign()} />);

    expect(screen.queryByText(/waiting between calls/i)).toBeNull();
    // What the one row actually conflates, said plainly, the way the card
    // this panel replaced said it — and as a fact about the campaign's report
    // rather than about which build of the API answered.
    expect(screen.getByText(/does not report which/i)).toBeTruthy();
    expect(screen.queryByText(/backend/i)).toBeNull();
  });

  /** The follow-up arms are named in the fallback too: the row conflates
   *  more when a contact can be followed up, not less. */
  it('names the follow-up arms in the fallback caption as well', () => {
    render(<WhereContactsAre stats={stats({ waiting: undefined })} campaign={campaign()} />);

    expect(
      screen.getByText(/going back for the rest of an unfinished conversation/i),
    ).toBeTruthy();
  });

  /** A live dial is one place, whichever of the two live statuses a row is
   *  parked in — the reader is not going to act differently on QUEUED. */
  it('counts both live statuses as one place a contact can be', () => {
    render(<WhereContactsAre stats={stats()} campaign={campaign()} />);

    // QUEUED 2 + CALLING 3.
    expect(row('On a call now')).toContain('5');
  });

  it('reports the settled statuses as the campaign records them', () => {
    render(<WhereContactsAre stats={stats()} campaign={campaign()} />);

    expect(row('Completed')).toContain('30');
    expect(row('Failed')).toContain('40');
    expect(row('Skipped')).toContain('25');
  });

  /**
   * Removed is something a *person* did, and on the overwhelming majority of
   * campaigns nobody did it. A permanent "Removed 0" invites an operator to
   * wonder who has been taking contacts off their list.
   */
  it('names removed contacts only when some were removed', () => {
    const { unmount } = render(<WhereContactsAre stats={stats()} campaign={campaign()} />);
    expect(screen.queryByText('Removed')).toBeNull();
    unmount();

    render(<WhereContactsAre
        stats={stats({ byStatus: { ...stats().byStatus, EXCLUDED: 6 } })}
        campaign={campaign()}
      />);
    expect(row('Removed')).toContain('6');
  });

  /** Journey order, not alphabetical and not by size: the list reads as the
   *  path a contact takes through the campaign. */
  it('lists the places in the order a contact moves through them', () => {
    render(<WhereContactsAre
        stats={stats({ byStatus: { ...stats().byStatus, EXCLUDED: 6 } })}
        campaign={campaign()}
      />);

    const terms = Array.from(document.querySelectorAll('dt')).map((node) => node.textContent);
    expect(terms).toEqual([
      'Not called yet',
      'Waiting between calls',
      'On a call now',
      'Completed',
      'Failed',
      'Skipped',
      'Removed',
    ]);
  });

  /** The row is the one an operator misreads, so the panel says what it
   *  means rather than leaving "waiting" to be read as "never called". */
  it('says what waiting between calls actually covers', () => {
    render(<WhereContactsAre stats={stats()} campaign={campaign()} />);

    expect(screen.getByText(/has already been dialed/i)).toBeTruthy();
    expect(screen.getByText(/cooling down before its next attempt/i)).toBeTruthy();
    expect(screen.getByText(/waiting on a callback somebody asked for/i)).toBeTruthy();
  });

  /**
   * `betweenCalls` is `attempts > 0 OR callbackCount > 0 OR followUpCount > 0`
   * — three counters, and the third is a follow-up. That is the commonest arm
   * of the three, because every conversation the agent leaves unfinished
   * re-arms the contact into it. A caption naming only cooldowns and callbacks
   * mislabels exactly the population this branch exists to stop mislabelling.
   */
  it('names the follow-up and the resume among the waiting reasons', () => {
    render(<WhereContactsAre stats={stats()} campaign={campaign()} />);

    const caption = screen.getByText(/going back for the rest of an unfinished conversation/i);
    expect(caption.textContent).toContain('being picked back up after a call that cut out');
  });

  /**
   * The panel splits waiting in two; the Queue tab is where each waiting
   * contact's own reason is. The card this panel replaced carried that route
   * in its caption and the Overview's only other one sits on the retry card
   * — so dropping it here left the page with no way to the queue at all.
   */
  it('always offers the route to the queue', () => {
    const { unmount } = render(<WhereContactsAre stats={stats()} campaign={campaign()} />);
    expect(screen.getByRole('link', { name: 'The Queue tab' }).getAttribute('href')).toBe(
      '/campaigns/camp_1?tab=queue',
    );
    unmount();

    render(<WhereContactsAre stats={stats()} campaign={campaign()} />);
    expect(screen.getByRole('link', { name: 'The Queue tab' })).toBeTruthy();
  });
});

describe('HowCallsLanded', () => {
  /**
   * The reason there are two panels. A goal campaign re-arms every successful
   * conversation back to PENDING, so its conversations outnumber its settled
   * contacts three to one — and a single bar that had to sum to the roster
   * could only show the smaller figure.
   */
  it('counts every contact whose last call reported an outcome, not the settled ones', () => {
    render(<HowCallsLanded stats={stats()} />);

    // 90 conversations against 30 COMPLETED contacts, on one campaign.
    expect(row('Conversation')).toContain('90');
    expect(
      screen.getByText(/counts every contact whose last call reported an outcome/i),
    ).toBeTruthy();
    expect(screen.getByText(/does not sum to the panel beside it/i)).toBeTruthy();
  });

  /** Four figures of contacts is the ordinary size here, and every other
   *  count on this surface is grouped. An ungrouped one in a definition list
   *  beside a grouped one reads as a different kind of quantity. */
  it('groups the digits of a figure', () => {
    render(<HowCallsLanded stats={stats({ dispositions: { completed: 12480 } })} />);

    expect(row('Conversation')).toContain((12480).toLocaleString());
    // Locale-independent: no grouping separator anywhere puts this back.
    expect(row('Conversation')).not.toContain('12480');
  });

  /** Tier order, from the one file that holds the vocabulary: reached first,
   *  then the calls worth another dial, then the ones that are over. */
  it('lists the outcomes in tier order', () => {
    render(
      <HowCallsLanded
        stats={stats({ dispositions: { no_answer: 16, completed: 90, failed: 3, voicemail: 20 } })}
      />,
    );

    const terms = Array.from(document.querySelectorAll('dt')).map((node) => node.textContent);
    expect(terms).toEqual(['Conversation', 'Voicemail', 'No answer', 'Call failed']);
  });

  /** Zero-filled on the wire, so nine rows of which six read zero is what an
   *  unfiltered render would produce. Nobody dials a busy signal to find out
   *  it did not happen. */
  it('drops the outcomes that did not happen', () => {
    render(<HowCallsLanded stats={stats()} />);

    expect(screen.queryByText('Busy')).toBeNull();
    expect(screen.queryByText('Transferred')).toBeNull();
  });

  /**
   * `settledUnknown` is a **carrier word this build has no name for**, not a
   * call nothing was recorded about. The route groups every contact by its
   * `disposition`, drops the nulls, and sums whatever is left outside the
   * nine — so every contact in it was dialed and did report an outcome, which
   * is what makes it belong in this panel's population at all.
   *
   * Labelled "Outcome not recorded" it claimed the opposite, and it is the
   * campaign list's identically-named field that genuinely means that one
   * (`CampaignOutcomes.settledUnknown` is settled contacts with a null
   * disposition). Two fields, one name, two meanings, and only one of them
   * belongs here.
   */
  it('names an outcome it has no word for, rather than calling it unrecorded', () => {
    const { unmount } = render(<HowCallsLanded stats={stats()} />);
    expect(screen.queryByText('Another outcome')).toBeNull();
    unmount();

    render(<HowCallsLanded stats={stats({ settledUnknown: 7 })} />);
    expect(row('Another outcome')).toContain('7');
    expect(screen.queryByText(/not recorded/i)).toBeNull();
  });

  /** The enum grows without this dashboard deploying. An unrecognised outcome
   *  renders itself rather than being dropped or forced into a tier. */
  it('renders an outcome this build has never heard of', () => {
    render(<HowCallsLanded stats={stats({ dispositions: { completed: 2, carrier_reject: 3 } })} />);

    expect(row('Carrier reject')).toContain('3');
  });

  /** A sentence, never an empty list and never nine rows of zero: the second
   *  reads as a campaign that failed every call it placed. */
  it('says nothing has landed rather than drawing a list of zeroes', () => {
    render(<HowCallsLanded stats={stats({ dispositions: {}, settledUnknown: 0 })} />);

    expect(screen.getByText(/no call has landed yet/i)).toBeTruthy();
    expect(document.querySelectorAll('dt').length).toBe(0);
  });
});
