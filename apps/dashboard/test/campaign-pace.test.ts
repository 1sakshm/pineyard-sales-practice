import { describe, expect, it } from 'vitest';
import { formatClock, formatFinishDate, projectFinish } from '@/lib/campaigns/pace';

/**
 * When this campaign is likely to be done.
 *
 * A projection is the one figure on the strip that is not a measurement, so
 * every rule here is a rule about **not printing one**. Each guard corresponds
 * to a way the extrapolation would be a guess dressed as a fact, and the
 * absence of the tile is the honest rendering — never "unknown", never a
 * dash, never a time.
 */

const now = new Date('2026-08-28T10:00:00.000Z');

function args(over: Partial<Parameters<typeof projectFinish>[0]> = {}) {
  return {
    status: 'RUNNING' as const,
    startedAt: '2026-08-28T09:00:00.000Z',
    settled: 60,
    total: 120,
    now,
    ...over,
  };
}

describe('projectFinish', () => {
  it('extrapolates from what has settled so far', () => {
    // Sixty in an hour, sixty left: one more hour.
    const projection = projectFinish(args());

    expect(projection).not.toBeNull();
    expect(projection!.remainingMs).toBe(60 * 60 * 1000);
    expect(projection!.finishesAt.toISOString()).toBe('2026-08-28T11:00:00.000Z');
  });

  it('says nothing about a campaign that is not running', () => {
    // A paused campaign's rate is a fact about the past, and the finish time
    // it implies is one nothing is working toward.
    for (const status of ['DRAFT', 'PAUSED', 'COMPLETED', 'STOPPED', 'CREDIT_EXHAUSTED'] as const) {
      expect(projectFinish(args({ status }))).toBeNull();
    }
  });

  it('says nothing in the first minute', () => {
    // One contact settled eight seconds in extrapolates to a finish time that
    // moves by hours on the next call.
    expect(projectFinish(args({ startedAt: '2026-08-28T09:59:30.000Z' }))).toBeNull();
  });

  it('says nothing before anything has settled', () => {
    // Dividing by a zero rate is an infinite finish time; rendering it as
    // "over a day" would be inventing the one number we do not have.
    expect(projectFinish(args({ settled: 0 }))).toBeNull();
  });

  it('says nothing when there is nothing left to do', () => {
    expect(projectFinish(args({ settled: 120 }))).toBeNull();
    // More settled than the roster — a counter mid-move — is not a negative
    // remainder to render as a finish time in the past.
    expect(projectFinish(args({ settled: 130 }))).toBeNull();
  });

  it('says nothing without a start time', () => {
    expect(projectFinish(args({ startedAt: null }))).toBeNull();
  });
});

/**
 * The clock, and the day beside it.
 *
 * Assembled from `formatToParts`, so what is asserted is the hour, the minute
 * and the meridiem — never the whole formatted string, whose separator before
 * the meridiem is a narrow no-break space in some ICU builds and an ordinary
 * one in others.
 */
describe('formatClock', () => {
  it('is a twelve-hour clock with a meridiem', () => {
    // Morning and evening are the difference between a campaign that finishes
    // before an operator leaves and one that does not, and a bare `19:40`
    // buries that in a digit some readers do not scan.
    expect(formatClock(new Date(2026, 8, 5, 9, 5))).toMatch(/^9:05\sAM$/);
    expect(formatClock(new Date(2026, 8, 5, 19, 40))).toMatch(/^7:40\sPM$/);
  });

  it('reads midnight and noon as the halves they belong to', () => {
    // The two the twelve-hour clock is worst at, and the two a projection
    // lands on most often — a campaign that finishes "12:00" is unreadable
    // without the meridiem.
    expect(formatClock(new Date(2026, 8, 5, 0, 0))).toMatch(/^12:00\sAM$/);
    expect(formatClock(new Date(2026, 8, 5, 12, 0))).toMatch(/^12:00\sPM$/);
  });

  /**
   * The order is ICU's, not this function's.
   *
   * `hh:mm` then the meridiem is an en-US rule, and reassembling in that fixed
   * order formatted in the reader's locale and then overrode it: a ja reader
   * got `9:05 午前` for what their own clock writes as `午前 9:05`. Japanese is
   * the check because it is one of the locales that puts the marker first.
   */
  it('puts the meridiem where the reader\'s locale puts it', () => {
    const morning = formatClock(new Date(2026, 8, 5, 9, 5), 'ja-JP');

    expect(morning).toMatch(/^午前\s?9:05$/);
    // And the en-US ordering is unchanged by the same code path.
    expect(formatClock(new Date(2026, 8, 5, 9, 5), 'en-US')).toMatch(/^9:05\sAM$/);
  });

  it('pads the minute but never the hour', () => {
    // `07:32` was the old rendering. A leading zero on a twelve-hour clock is
    // not how anybody writes one.
    expect(formatClock(new Date(2026, 8, 5, 7, 32))).toMatch(/^7:32\s/);
  });
});

describe('formatFinishDate', () => {
  it('names the day the projection lands on', () => {
    const at = new Date(2026, 8, 5, 7, 32);

    // Locale-formatted, so the order of the parts is the reader's — what is
    // asserted is that all three are there, which is what makes the caption
    // answer "which day" without the reader computing it.
    const label = formatFinishDate(at);
    expect(label).toContain('5');
    expect(label).toContain('September');
    expect(label).toContain('2026');
  });

  it('names tomorrow, not today, for a projection that crosses midnight', () => {
    // The whole point of the caption: "7:32 AM" alone is a different plan
    // depending on which morning it is.
    expect(formatFinishDate(new Date(2026, 8, 6, 1, 0))).toContain('6');
  });
});
