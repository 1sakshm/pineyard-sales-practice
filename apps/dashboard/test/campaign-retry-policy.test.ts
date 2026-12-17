import { describe, expect, it } from 'vitest';
import {
  MAX_DELAY_MINUTES,
  MAX_RETRY_COUNT,
  commitRetryCountDraft,
  decomposeMinutes,
  hasCustomCadence,
  formatMinutes,
  formatMinutesCompact,
  resizeCustomDelays,
  resizeCustomDelaysWithMemory,
  effectiveRetries,
  retryCostSentence,
  retryCostTone,
  retryLadder,
  retryPolicyHeadline,
  retryPolicySummary,
  usableCooldown,
  validateRetryPolicy,
  type RetryPolicy,
} from '@/lib/campaigns/retry-policy';

/**
 * The retry policy's rules, without a DOM.
 *
 * Every claim here is one somebody's phone rings for. A count committed from a
 * half-typed box truncates a ladder the operator typed by hand; a cost sentence
 * that leads with a six-figure roster total buries the fact that one person is
 * being called twenty-one times.
 */

describe('commitRetryCountDraft', () => {
  it('reads a whole number', () => {
    expect(commitRetryCountDraft('12')).toBe(12);
    expect(commitRetryCountDraft('0')).toBe(0);
    expect(commitRetryCountDraft('20')).toBe(20);
  });

  it('clamps an overshoot instead of refusing it', () => {
    // A rejected value leaves the box stuck showing something the campaign
    // does not have. The cap is a fact the operator can see and act on.
    expect(commitRetryCountDraft('99')).toBe(MAX_RETRY_COUNT);
    expect(commitRetryCountDraft('-3')).toBe(0);
  });

  it('truncates a fraction', () => {
    expect(commitRetryCountDraft('2.9')).toBe(2);
  });

  it('commits NOTHING for a box with no number in it', () => {
    // A box cleared on the way to retyping is not a request for zero retries,
    // and committing 0 would resize the custom ladder to nothing before the
    // second digit landed.
    expect(commitRetryCountDraft('')).toBeNull();
    expect(commitRetryCountDraft('   ')).toBeNull();
    expect(commitRetryCountDraft('e')).toBeNull();
  });
});

describe('resizeCustomDelays', () => {
  it('seeds new rows from the flat cooldown', () => {
    expect(resizeCustomDelays([], 3, 30)).toEqual([30, 30, 30]);
  });

  it('keeps edited rows and pads the rest', () => {
    expect(resizeCustomDelays([5, 10], 4, 30)).toEqual([5, 10, 30, 30]);
  });

  it('truncates the tail on a shrink', () => {
    expect(resizeCustomDelays([5, 10, 15, 20], 2, 30)).toEqual([5, 10]);
  });

  it('leaves nothing behind at zero', () => {
    // An invisible trailing entry would still be submitted, and would govern
    // an attempt the operator cannot see.
    expect(resizeCustomDelays([5, 10, 15], 0, 30)).toEqual([]);
  });

  it('never grows past the cap', () => {
    expect(resizeCustomDelays([], 99, 30)).toHaveLength(MAX_RETRY_COUNT);
  });

  it('is never longer than the count it was asked for', () => {
    for (const count of [0, 1, 7, 20]) {
      expect(resizeCustomDelays([1, 2, 3, 4, 5, 6, 7, 8], count, 30).length).toBe(count);
    }
  });
});

/** Twelve hand-typed gaps, none of them equal to the flat cooldown — so a row
 *  that came back from memory cannot be mistaken for one padded from 30. */
const LADDER = [5, 10, 15, 20, 25, 35, 40, 45, 50, 55, 60, 65];

describe('resizeCustomDelaysWithMemory', () => {
  it('restores a hand-tuned ladder after a shrink and a grow', () => {
    const shrunk = resizeCustomDelaysWithMemory(LADDER, 1, 30, LADDER);
    expect(shrunk.delays).toEqual([5]);

    const grown = resizeCustomDelaysWithMemory(shrunk.delays, 12, 30, shrunk.memory);
    expect(grown.delays).toEqual(LADDER);
  });

  it('restores after a clear to zero', () => {
    const cleared = resizeCustomDelaysWithMemory(LADDER, 0, 30, LADDER);
    expect(cleared.delays).toEqual([]);

    const grown = resizeCustomDelaysWithMemory(cleared.delays, 12, 30, cleared.memory);
    expect(grown.delays).toEqual(LADDER);
  });

  it('lets a live edit after the shrink win over the memory', () => {
    const shrunk = resizeCustomDelaysWithMemory(LADDER, 2, 30, LADDER);
    const edited = [999, shrunk.delays[1]!];

    const grown = resizeCustomDelaysWithMemory(edited, 12, 30, shrunk.memory);
    expect(grown.delays[0]).toBe(999);
    expect(grown.delays.slice(1)).toEqual(LADDER.slice(1));
  });

  it('pads from the flat cooldown past the end of the memory', () => {
    const grown = resizeCustomDelaysWithMemory([5, 10], 4, 30, [5, 10]);
    expect(grown.delays).toEqual([5, 10, 30, 30]);
  });

  it('still clamps at the cap', () => {
    expect(resizeCustomDelaysWithMemory([], 99, 30, LADDER).delays).toHaveLength(MAX_RETRY_COUNT);
  });

  it('returns the merged ladder as the next memory', () => {
    // The memory is the longest ladder seen, not the visible rows: fed back the
    // truncated list, the next grow would re-pad from the cooldown.
    const shrunk = resizeCustomDelaysWithMemory(LADDER, 1, 30, []);
    expect(shrunk.memory).toEqual(LADDER);
  });
});

describe('usableCooldown', () => {
  it('keeps a gap the backend accepts', () => {
    expect(usableCooldown(45)).toBe(45);
    expect(usableCooldown(1)).toBe(1);
  });

  it('restores a default for a gap below the minimum', () => {
    // The flat gap is submitted even while its control is hidden — it is the
    // fallback for every custom row — so a 0 left behind a hidden control
    // would block the save with nothing on screen to fix.
    expect(usableCooldown(0)).toBe(30);
    expect(usableCooldown(-5)).toBe(30);
  });
});

describe('validateRetryPolicy', () => {
  const ok = { retryCount: 0, cooldownMinutes: 30, retryDelaysMinutes: [] };

  it('passes a policy the backend accepts', () => {
    expect(validateRetryPolicy(ok)).toEqual([]);
    expect(
      validateRetryPolicy({
        retryCount: 20,
        cooldownMinutes: MAX_DELAY_MINUTES,
        retryDelaysMinutes: Array.from({ length: 20 }, () => 0),
      }),
    ).toEqual([]);
  });

  it('mirrors the backend message for the count', () => {
    const issues = validateRetryPolicy({ ...ok, retryCount: 21 });
    expect(issues).toEqual([
      { field: 'retryCount', message: 'Enter a whole number of retries between 0 and 20.' },
    ]);
    expect(validateRetryPolicy({ ...ok, retryCount: -1 })).toHaveLength(1);
    expect(validateRetryPolicy({ ...ok, retryCount: 1.5 })).toHaveLength(1);
  });

  it('refuses a zero flat gap and accepts a zero custom one', () => {
    // The flat gap is the fallback for every attempt: zero there is the dialer
    // re-calling a number the moment it hung up. A single zero row is a
    // deliberate "dial again on the next pass".
    expect(validateRetryPolicy({ ...ok, cooldownMinutes: 0 })).toEqual([
      { field: 'cooldownMinutes', message: 'The gap must be between 1 and 10,080 minutes (7 days).' },
    ]);
    expect(
      validateRetryPolicy({ retryCount: 1, cooldownMinutes: 30, retryDelaysMinutes: [0] }),
    ).toEqual([]);
  });

  it('names the row that is wrong', () => {
    const issues = validateRetryPolicy({
      retryCount: 3,
      cooldownMinutes: 30,
      retryDelaysMinutes: [30, MAX_DELAY_MINUTES + 1, 30],
    });
    expect(issues).toEqual([
      {
        field: 'retryDelaysMinutes.1',
        message: 'Enter a whole gap between 0 and 10,080 minutes (7 days).',
      },
    ]);
  });

  it('refuses a ladder longer than the cap', () => {
    const issues = validateRetryPolicy({
      retryCount: 20,
      cooldownMinutes: 30,
      retryDelaysMinutes: Array.from({ length: 21 }, () => 30),
    });
    expect(issues[0]).toEqual({
      field: 'retryDelaysMinutes',
      message: 'At most 20 custom gaps.',
    });
  });
});

describe('decomposeMinutes', () => {
  it('picks the largest unit that divides evenly', () => {
    expect(decomposeMinutes(30)).toEqual({ amount: 30, unit: 'minutes' });
    expect(decomposeMinutes(60)).toEqual({ amount: 1, unit: 'hours' });
    expect(decomposeMinutes(120)).toEqual({ amount: 2, unit: 'hours' });
    expect(decomposeMinutes(1440)).toEqual({ amount: 1, unit: 'days' });
    expect(decomposeMinutes(10080)).toEqual({ amount: 7, unit: 'days' });
  });

  it('leaves an awkward gap in minutes', () => {
    // Nothing divides evenly, so the compact reading stays in minutes.
    expect(decomposeMinutes(90)).toEqual({ amount: 90, unit: 'minutes' });
    expect(decomposeMinutes(1441)).toEqual({ amount: 1441, unit: 'minutes' });
  });

  it('keeps zero in minutes', () => {
    // Zero is a real custom gap — dial again on the next pass — and "0 days"
    // would read as a wait.
    expect(decomposeMinutes(0)).toEqual({ amount: 0, unit: 'minutes' });
  });
});

describe('formatMinutes', () => {
  it('reads largest component first, and only the non-zero ones', () => {
    expect(formatMinutes(15)).toBe('15 minutes');
    expect(formatMinutes(1)).toBe('1 minute');
    expect(formatMinutes(60)).toBe('1 hour');
    expect(formatMinutes(135)).toBe('2 hours 15 minutes');
    expect(formatMinutes(1575)).toBe('1 day 2 hours 15 minutes');
    expect(formatMinutes(2880)).toBe('2 days');
  });

  it('says immediately rather than "0 minutes"', () => {
    expect(formatMinutes(0)).toBe('immediately');
  });

  it('has a compact form for a cell', () => {
    expect(formatMinutesCompact(30)).toBe('30 min');
    expect(formatMinutesCompact(120)).toBe('2 h');
    expect(formatMinutesCompact(10080)).toBe('7 d');
    expect(formatMinutesCompact(0)).toBe('0 min');
  });
});

describe('retryCostTone', () => {
  it('judges per contact, not by roster size', () => {
    // Fifty thousand calls across fifty thousand contacts is one call each.
    // Twenty-one calls to one person is the thing worth stopping to look at.
    expect(retryCostTone(0)).toBe('faint');
    expect(retryCostTone(5)).toBe('faint');
    expect(retryCostTone(6)).toBe('neutral');
    expect(retryCostTone(12)).toBe('neutral');
    expect(retryCostTone(13)).toBe('warning');
    expect(retryCostTone(20)).toBe('warning');
  });

  it('reads a negative count as none', () => {
    expect(retryCostTone(-4)).toBe('faint');
  });
});

describe('retryCostSentence', () => {
  /** "Redialled" became "called back" when the follow-ups joined the budget:
   *  a redial is what a silence gets, and a contact with no calls left gets
   *  no second call of any kind. */
  it('says nobody is called back when the budget is one call', () => {
    expect(retryCostSentence(0, 500)).toBe(
      'Each of the 500 contacts is called once. Nobody is called back.',
    );
    expect(retryCostSentence(0, 0)).toBe('Each contact is called once. Nobody is called back.');
  });

  it('describes what actually gets called again', () => {
    const sentence = retryCostSentence(3, 0);
    expect(sentence).toContain(
      'A contact who reaches voicemail, rings out, or hits a busy tone is dialled up to 3 more ' +
        'times — and so is one whose conversation the agent says was left unfinished.',
    );
  });

  it('says "1 more time" for a single retry', () => {
    expect(retryCostSentence(1, 0)).toContain('dialled up to 1 more time —');
  });

  it('quotes the roster ceiling at a quiet policy', () => {
    expect(retryCostSentence(3, 500)).toContain('Across 500 contacts that is up to 2,000 calls.');
  });

  it('quotes the per-contact ceiling on an empty draft', () => {
    expect(retryCostSentence(3, 0)).toContain('That is up to 4 calls per contact.');
  });

  it('leads with the person, not the budget, once it escalates', () => {
    const sentence = retryCostSentence(20, 1000);
    expect(sentence).toContain('That is up to 21 calls to the same person.');
    expect(sentence).toContain('Across 1,000 contacts that is up to 21,000 calls.');
    // "Up to 21,000 calls" is a budget line an operator skims; "up to 21 calls
    // to the same person" is the fact that should stop them.
    expect(sentence.indexOf('calls to the same person')).toBeLessThan(
      sentence.indexOf('1,000 contacts'),
    );
  });

  it('keeps the per-contact figure alone when there is no roster yet', () => {
    expect(retryCostSentence(20, 0)).toContain('That is up to 21 calls to the same person.');
    expect(retryCostSentence(20, 0)).not.toContain('Across');
  });

  it('never quotes a ceiling of nothing', () => {
    // "Up to" is load-bearing, and "up to 0 calls" is what an unfilled draft
    // would say if the roster total were quoted before there is a roster.
    for (const retries of [0, 1, 5, 12, 20]) {
      for (const contacts of [0, 1, 5000]) {
        expect(retryCostSentence(retries, contacts)).not.toContain('up to 0');
      }
    }
  });

  it('reads negatives as none rather than printing them', () => {
    expect(retryCostSentence(-2, -5)).toBe('Each contact is called once. Nobody is called back.');
  });
});

describe('the policy as prose', () => {
  const policy = (over: Partial<RetryPolicy> = {}): RetryPolicy => ({
    retryCount: 3,
    cooldownMinutes: 30,
    retryDelaysMinutes: [],
    ...over,
  });

  it('counts calls, not retries', () => {
    // "3 retries" is read as three calls by everybody who has not read the
    // field's comment. The ceiling is the figure an operator judges by.
    expect(retryPolicyHeadline(policy())).toBe(
      'Up to 4 calls per contact (3 retries, 30 minutes apart).',
    );
    expect(retryPolicyHeadline(policy({ retryCount: 1 }))).toContain('(1 retry,');
  });

  it('says retries are off rather than quoting a gap nothing waits', () => {
    expect(retryPolicyHeadline(policy({ retryCount: 0 }))).toBe(
      'Retries are off. An unanswered call settles after its first attempt.',
    );
    expect(retryPolicySummary(policy({ retryCount: 0 }))).toBe('Off');
  });

  it('calls a ladder custom only when a retry that will happen differs', () => {
    expect(hasCustomCadence(policy())).toBe(false);
    expect(hasCustomCadence(policy({ retryDelaysMinutes: [30, 30, 30] }))).toBe(false);
    expect(hasCustomCadence(policy({ retryDelaysMinutes: [30, 120, 30] }))).toBe(true);
    // Rows past the count describe retries that never happen. Reading them
    // would call a flat policy custom on the strength of invisible gaps.
    expect(hasCustomCadence(policy({ retryDelaysMinutes: [30, 30, 30, 999] }))).toBe(false);
  });

  it('lists exactly the retries that will be attempted, with the gap each waits', () => {
    const ladder = retryLadder(policy({ retryDelaysMinutes: [10, 120] }));

    expect(ladder).toEqual([
      { label: 'Retry 1', gap: '10 minutes' },
      { label: 'Retry 2', gap: '2 hours' },
      // Past the ladder, the fallback — which is what the dialer uses.
      { label: 'Retry 3', gap: '30 minutes' },
    ]);
  });

  it('summarises for a column', () => {
    expect(retryPolicySummary(policy())).toBe('3 retries · 30 min');
    expect(retryPolicySummary(policy({ retryDelaysMinutes: [5] }))).toBe('3 retries · custom cadence');
    expect(retryPolicySummary(policy({ retryCount: 1 }))).toBe('1 retry · 30 min');
  });
});

/**
 * `effectiveRetries`, and what it stopped doing.
 *
 * It used to take the lower of the retry count and the goal's own
 * `maxTotalDials`, because a contact at that ceiling was unclaimable in every
 * lane whatever the count said — so the panel promised nine calls per contact
 * where six was the truth, and a credit forecast built on it was out by three
 * dials a head. The goal has had no budget of its own since 2026-09-06: a
 * contact's calls ARE `retryCount + 1`, and there is nothing left to clamp
 * against.
 */
describe('effectiveRetries', () => {
  it('is the retry count, cleaned up', () => {
    expect(effectiveRetries(3)).toBe(3);
    expect(effectiveRetries(0)).toBe(0);
    expect(effectiveRetries(20)).toBe(20);
  });

  it('floors at zero and truncates', () => {
    expect(effectiveRetries(-2)).toBe(0);
    expect(effectiveRetries(3.7)).toBe(3);
    expect(effectiveRetries(Number.NaN)).toBe(0);
  });

  it('drives the tone the cost sentence is drawn at', () => {
    expect(retryCostTone(effectiveRetries(5))).toBe('faint');
    expect(retryCostTone(effectiveRetries(20))).toBe('warning');
  });
});

/**
 * The follow-ups, in the sentence that counts the calls.
 *
 * The sentence used to end "Someone who answered is never called again",
 * which stopped being true when follow-ups became always-on: an unfinished
 * conversation is picked back up out of this same budget. A cost sentence
 * that named only the silences would understate what a contact is put
 * through, on the one line the panel draws loudly enough to stop somebody.
 */
describe('retryCostSentence and the follow-ups', () => {
  it('names the unfinished conversation beside the silence', () => {
    const sentence = retryCostSentence(3, 0);

    expect(sentence).toContain('reaches voicemail, rings out, or hits a busy tone');
    expect(sentence).toContain('conversation the agent says was left unfinished');
    expect(sentence).not.toContain('never called again');
  });

  it('still quotes the budget as retries plus the first call', () => {
    expect(retryCostSentence(3, 500)).toContain('Across 500 contacts that is up to 2,000 calls.');
    expect(retryCostSentence(3, 0)).toContain('up to 4 calls per contact');
  });

  /** With no retries there is no follow-up either — the budget is one call —
   *  so the sentence must not promise a call back. */
  it('says nobody is called back at zero retries', () => {
    expect(retryCostSentence(0, 0)).toBe('Each contact is called once. Nobody is called back.');
    expect(retryCostSentence(0, 40)).toBe(
      'Each of the 40 contacts is called once. Nobody is called back.',
    );
  });
});
