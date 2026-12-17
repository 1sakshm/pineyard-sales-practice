import { describe, expect, it } from 'vitest';
import { dialerNote } from '@/components/campaigns/dialer-state';
import type { CampaignDialerState } from '@/lib/types';

/**
 * Every one of these cases is a different sentence, and that is the point.
 *
 * A reader acts differently on "top up your credits" than on "it is 11pm and
 * this campaign only calls in the morning". Collapsing any two into one
 * message would be telling somebody to do the wrong thing, or nothing.
 */

const base: CampaignDialerState = {
  enabled: true,
  inFlight: 0,
  campaignConcurrency: 2,
  accountInFlight: 0,
  accountConcurrency: 6,
  spendCredits: '0',
  window: { state: 'open' },
};

const state = (over: Partial<CampaignDialerState> = {}): CampaignDialerState => ({
  ...base,
  ...over,
});

describe('a deployment with dialing switched off', () => {
  /**
   * It outranks everything. On such a deployment a campaign cannot even be
   * started, so explaining its window or its lines would describe machinery
   * that will not run.
   */
  it('says so, whatever else is true', () => {
    const note = dialerNote('RUNNING', state({ enabled: false, window: { state: 'closed', opensAt: '2026-09-01T03:30:00Z' } }));

    expect(note?.text).toMatch(/switched off/i);
    expect(note?.text).not.toMatch(/window/i);
  });
});

describe('a running campaign that is dialing normally', () => {
  it('says nothing at all', () => {
    // Silence is the correct rendering. A banner on a healthy campaign trains
    // the reader to ignore banners.
    expect(dialerNote('RUNNING', state())).toBeNull();
  });
});

describe('the dialing window', () => {
  /**
   * Closed is the campaign working exactly as configured, so the tone is idle
   * rather than a warning, and it says when calling resumes.
   */
  it('reports a closed window as normal, with when it reopens', () => {
    const note = dialerNote('RUNNING', state({ window: { state: 'closed', opensAt: '2026-09-01T03:30:00Z' } }));

    expect(note?.tone).toBe('idle');
    expect(note?.text).toMatch(/outside its dialing window/i);
    expect(note?.text).toMatch(/resumes/i);
  });

  /**
   * Incomplete is NOT closed. The backend pauses on it, so a reader told to
   * "wait for the window" would be waiting for a campaign that has stopped.
   */
  it('reports an incomplete window as something to fix', () => {
    const note = dialerNote('RUNNING', state({ window: { state: 'incomplete' } }));

    expect(note?.tone).toBe('warn');
    expect(note?.text).toMatch(/incomplete/i);
    expect(note?.text).toMatch(/start and an end time/i);
    // Never the word that would imply it resumes on its own.
    expect(note?.text).not.toMatch(/resumes/i);
  });

  it('does not confuse a closed window with an incomplete one', () => {
    const closed = dialerNote('RUNNING', state({ window: { state: 'closed', opensAt: '2026-09-01T03:30:00Z' } }));
    const incomplete = dialerNote('RUNNING', state({ window: { state: 'incomplete' } }));

    expect(closed?.text).not.toBe(incomplete?.text);
    expect(closed?.tone).not.toBe(incomplete?.tone);
  });
});

describe('line limits', () => {
  it('explains a campaign sitting at its own limit', () => {
    const note = dialerNote('RUNNING', state({ inFlight: 2, campaignConcurrency: 2 }));

    expect(note?.text).toMatch(/2 simultaneous calls/i);
    expect(note?.text).toMatch(/overview/i);
  });

  /**
   * The account limit is shared across campaigns, so the remedy is different:
   * raising this campaign's own limit would change nothing.
   */
  it('explains an account sitting at its allotment, and does not point at the campaign form', () => {
    const note = dialerNote('RUNNING', state({ accountInFlight: 6, accountConcurrency: 6 }));

    expect(note?.text).toMatch(/all 6 of this account/i);
    expect(note?.text).toMatch(/every campaign/i);
    expect(note?.text).not.toMatch(/overview tab/i);
  });

  it('reports the account limit ahead of the campaign one when both are reached', () => {
    // The narrower constraint is the account's: raising the campaign's limit
    // would not place one more call.
    const note = dialerNote(
      'RUNNING',
      state({ inFlight: 2, campaignConcurrency: 2, accountInFlight: 6, accountConcurrency: 6 }),
    );

    expect(note?.text).toMatch(/this account/i);
  });

  /**
   * Zero lines is a stop, not a queue. Telling the reader to wait would be
   * false — nothing will free up, because nothing was allotted.
   */
  it('treats an allotment of zero as a stop rather than as a queue', () => {
    const note = dialerNote('RUNNING', state({ accountConcurrency: 0, accountInFlight: 0 }));

    expect(note?.tone).toBe('warn');
    expect(note?.text).toMatch(/no calling lines/i);
    expect(note?.text).not.toMatch(/in use/i);
  });

  it('says nothing while lines are still free', () => {
    expect(dialerNote('RUNNING', state({ inFlight: 1, campaignConcurrency: 2 }))).toBeNull();
  });
});

describe('other campaign states', () => {
  it('points a paused campaign at its notifications rather than guessing why', () => {
    const note = dialerNote('PAUSED', state());

    // The dialer pauses for five different reasons and the notification says
    // which. Guessing here would name the wrong one.
    expect(note?.text).toMatch(/paused/i);
    expect(note?.text).toMatch(/notifications/i);
  });

  it('prints the backend’s own reason for a pause when it recorded one', () => {
    const note = dialerNote('PAUSED', state(), 'The phone number this campaign calls from is no longer available in this workspace. Choose another to continue.');

    expect(note?.tone).toBe('warn');
    expect(note?.text).toMatch(/phone number .* no longer available/i);
    expect(note?.text).toMatch(/until this campaign is resumed/i);
    // The reason is the answer; the bell is no longer where the reader is sent.
    expect(note?.text).not.toMatch(/notifications/i);
  });

  it('names the person who paused it', () => {
    expect(dialerNote('PAUSED', state(), 'Paused by alice@pineyard.test.')?.text).toMatch(/^Paused by alice@pineyard\.test\./);
  });

  it('says which event ran the balance out when the backend said, with no link to a page members cannot open', () => {
    const note = dialerNote('CREDIT_EXHAUSTED', state(), 'A call could not be charged because this workspace ran out of credits. Top up to resume calling.');

    expect(note?.tone).toBe('warn');
    expect(note?.text).toMatch(/could not be charged/i);
    expect(note?.action).toBeUndefined();
  });

  it('adds nothing to an out-of-credits campaign with no recorded reason: the status line already says', () => {
    expect(dialerNote('CREDIT_EXHAUSTED', state())).toBeNull();
  });

  it('names who stopped a campaign, quietly', () => {
    const note = dialerNote('STOPPED', state(), 'Stopped by bob@pineyard.test.');

    expect(note?.tone).toBe('idle');
    expect(note?.text).toBe('Stopped by bob@pineyard.test.');
    expect(dialerNote('STOPPED', state())).toBeNull();
  });

  it('states plainly that a completed campaign is finished', () => {
    expect(dialerNote('COMPLETED', state())?.text).toMatch(/every contact/i);
  });

  it('says nothing about a draft', () => {
    expect(dialerNote('DRAFT', state())).toBeNull();
  });
});
