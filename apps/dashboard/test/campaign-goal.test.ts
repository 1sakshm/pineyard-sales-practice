import { describe, expect, it } from 'vitest';
import { dialBudget, followUpPolicyLine, goalPolicyLine } from '@/lib/campaigns/goal';
import type { Campaign } from '@/lib/types';

/**
 * What is left of the goal module once the campaign stopped having a goal
 * policy of its own.
 *
 * There were five controls until 2026-09-06, each with bounds mirroring the
 * API's, and this file tested every one of them: a draft builder, a validator,
 * two payload builders, a cost sentence, a conflict warning between the goal's
 * ceiling and the retry budget, and a refusal router. All of it went with the
 * controls.
 *
 * What is asserted now is the arithmetic the read-only surfaces still need.
 * TWO of the five controls came back on 2026-09-09 — `maxGoalFollowUps` and
 * `followUpDelayHours` — beside a new `maxDialsPerDay`, because a contact who
 * ANSWERED now has a budget and a clock of their own; `goalEnabled`,
 * `maxTotalDials` and `immediateCallbackMinutes` are still retired columns the
 * sentence must ignore.
 *
 * The property that survives every rewrite: the sentence counts CALLS rather
 * than follow-ups — a bare "2" reads as two calls to everybody who has not
 * read the schema.
 */

describe('dialBudget', () => {
  it('is the retry count, the follow-up budget and the first call', () => {
    expect(dialBudget({ retryCount: 0, maxGoalFollowUps: 0 })).toBe(1);
    expect(dialBudget({ retryCount: 2, maxGoalFollowUps: 0 })).toBe(3);
    expect(dialBudget({ retryCount: 2, maxGoalFollowUps: 3 })).toBe(6);
    expect(dialBudget({ retryCount: 20, maxGoalFollowUps: 5 })).toBe(26);
  });

  /**
   * The property this function exists for. It used to take the LOWER of
   * `retryCount + 1` and the goal's own `maxTotalDials`, because a contact at
   * that ceiling was unclaimable in every lane whatever the retry count said.
   * Nothing lowers it now — and a stored `maxTotalDials` that says otherwise
   * is an inert column the engine does not read either.
   */
  it('ignores a stored maxTotalDials, however it disagrees', () => {
    const budget = (maxTotalDials: number) =>
      ({ retryCount: 5, maxGoalFollowUps: 1, maxTotalDials }) as {
        retryCount: number;
        maxGoalFollowUps: number;
      };

    expect(dialBudget(budget(2))).toBe(7);
    expect(dialBudget(budget(99))).toBe(7);
  });

  /** A contact is always called at least once, so the floor is one — and a
   *  fractional or negative count is not a number the API can produce, only
   *  one a caller could pass. */
  it('floors at one call', () => {
    expect(dialBudget({ retryCount: -3, maxGoalFollowUps: 0 })).toBe(1);
    expect(dialBudget({ retryCount: 0.4, maxGoalFollowUps: 0.4 })).toBe(1);
  });
});

describe('followUpPolicyLine', () => {
  /** Calls, not follow-ups: a bare "2" reads as two calls to everybody who
   *  has not read the schema. */
  it('counts calls, states the follow-ups, and states the daily cap', () => {
    expect(followUpPolicyLine(2, 3, 24, 2)).toBe(
      'A contact who never answers is called up to 3 times in total: the first call plus 2 more. ' +
        'Once somebody answers and the conversation was not finished, they may get up to 3 more calls, 24 hours apart. ' +
        'No contact is called more than 2 times a day, callbacks they asked for aside.',
    );
  });

  /** With no retries there is no second call at all, so "the first call plus
   *  0 more" would be a sentence about a budget nobody has. */
  it('says a single call is a single call', () => {
    expect(followUpPolicyLine(0, 2, 24, 2)).toContain(
      'A contact who never answers is called once in total.',
    );
  });

  /** Zero follow-ups is a real setting and the sentence has to say so, or an
   *  operator reads silence as "some unstated number". */
  it('says when an unfinished conversation is not picked back up', () => {
    expect(followUpPolicyLine(2, 0, 24, 2)).toContain(
      'Once somebody answers, an unfinished conversation is not picked back up.',
    );
  });

  it('moves with the retry count', () => {
    expect(followUpPolicyLine(1, 2, 24, 2)).toContain('up to 2 times in total: the first call plus 1 more');
    expect(followUpPolicyLine(9, 2, 24, 2)).toContain('up to 10 times in total: the first call plus 9 more');
  });

  it('moves with the follow-up budget and its wait', () => {
    expect(followUpPolicyLine(2, 1, 6, 2)).toContain('up to 1 more call, 6 hours apart');
    expect(followUpPolicyLine(2, 5, 48, 2)).toContain('up to 5 more calls, 48 hours apart');
  });

  it('moves with the daily cap, and says one call a day in the singular', () => {
    expect(followUpPolicyLine(2, 2, 24, 1)).toContain('No contact is called more than once a day');
    expect(followUpPolicyLine(2, 2, 24, 4)).toContain('No contact is called more than 4 times a day');
  });

  /** The wait's floor is one hour, so "1 hours" is a saved state, not a corner. */
  it('says one hour in the singular', () => {
    expect(followUpPolicyLine(2, 1, 1, 1)).toContain('up to 1 more call, 1 hour apart');
    expect(followUpPolicyLine(2, 2, 2, 1)).toContain('up to 2 more calls, 2 hours apart');
  });

  /**
   * A value the backend did not send drops its clause rather than being
   * written from a default. The dashboard is live minutes before the API that
   * sends these, and for those minutes the sentence must not promise a cap or
   * a budget it cannot read — and must never say "NaN times a day", which is
   * what `Math.trunc(undefined)` renders as.
   */
  it('leaves out the clause for a number the backend did not send', () => {
    const line = followUpPolicyLine(2, null, null, null);

    expect(line).toBe(
      'A contact who never answers is called up to 3 times in total: the first call plus 2 more.',
    );
    expect(line).not.toContain('NaN');
  });

  it('states the budget without a wait when only the wait is missing', () => {
    expect(followUpPolicyLine(2, 3, null, 2)).toContain('they may get up to 3 more calls.');
    expect(followUpPolicyLine(2, 3, null, 2)).not.toContain('apart');
  });

  it('leaves out only the cap when only the cap is missing', () => {
    const line = followUpPolicyLine(2, 3, 24, null);

    expect(line).toContain('3 more calls, 24 hours apart.');
    expect(line).not.toContain('a day');
  });

  /**
   * The three-minute resume is OFF and the sentence must not claim it. It was
   * the sentence's third clause until 2026-09-09, describing a lane behind a
   * switch that has been false since 2026-09-08.
   */
  it('never claims a dropped call is picked back up in three minutes', () => {
    for (const retries of [0, 1, 7]) {
      expect(followUpPolicyLine(retries, 2, 24, 2)).not.toContain('3 minutes');
    }
  });
});

describe('goalPolicyLine', () => {
  const campaign = (over: Partial<Campaign>) => ({ ...over }) as Campaign;

  it('is the same sentence, read off a saved campaign', () => {
    expect(
      goalPolicyLine(
        campaign({ retryCount: 2, maxGoalFollowUps: 3, followUpDelayHours: 24, maxDialsPerDay: 2 }),
      ),
    ).toBe(followUpPolicyLine(2, 3, 24, 2));
  });

  /** The retired columns are still on the payload and must change nothing:
   *  the sentence is computed from `retryCount` alone. */
  it('ignores the retired goal columns the API still sends', () => {
    expect(
      goalPolicyLine(
        campaign({
          retryCount: 2,
          maxGoalFollowUps: 3,
          followUpDelayHours: 24,
          maxDialsPerDay: 2,
          // The three that are still inert, at values that would change every
          // clause of the sentence if any of them were read.
          goalEnabled: false,
          maxTotalDials: 99,
          immediateCallbackMinutes: 120,
        }),
      ),
    ).toBe(followUpPolicyLine(2, 3, 24, 2));
  });
});
