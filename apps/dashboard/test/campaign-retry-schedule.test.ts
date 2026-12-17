import { describe, expect, it } from 'vitest';
import { retrySchedule } from '@/lib/campaigns/retry-schedule';

/**
 * When each retry would go out, and whether the campaign is allowed to dial
 * then.
 *
 * Two claims here are the ones a reader acts on. The clock is day-relative by
 * **calendar day in the campaign's timezone**, not by elapsed hours — twenty
 * hours after 10am is tomorrow morning, and a reader told "today" would plan
 * their afternoon around a call that is not coming. And a step outside the
 * campaign's own window is **marked, never moved**: shifting the shown time to
 * the next open hour would claim a precision the dispatcher does not have.
 */

const KOLKATA = 'Asia/Kolkata';

/** 2026-08-14, 10:00 IST. */
const ANCHOR = new Date('2026-08-14T04:30:00.000Z');

const WINDOW = { fromTime: '09:00', toTime: '21:00', timezone: KOLKATA };

const flat = (retryCount: number, cooldownMinutes = 30) => ({
  retryCount,
  cooldownMinutes,
  retryDelaysMinutes: [],
});

describe('the steps themselves', () => {
  it('names each retry from one', () => {
    const steps = retrySchedule(flat(3), {});
    expect(steps.map((step) => step.name)).toEqual(['Retry 1', 'Retry 2', 'Retry 3']);
  });

  it('accumulates the gaps', () => {
    const steps = retrySchedule(flat(3), {});
    expect(steps.map((step) => step.delayMinutes)).toEqual([30, 30, 30]);
    expect(steps.map((step) => step.cumulativeMinutes)).toEqual([30, 60, 90]);
  });

  it('falls back to the flat gap past the end of the ladder', () => {
    const steps = retrySchedule(
      { retryCount: 3, cooldownMinutes: 15, retryDelaysMinutes: [15, 120] },
      {},
    );
    expect(steps.map((step) => step.delayMinutes)).toEqual([15, 120, 15]);
    expect(steps.map((step) => step.cumulativeMinutes)).toEqual([15, 135, 150]);
  });

  it('renders a full twenty-row ladder', () => {
    const steps = retrySchedule(flat(20), {});
    expect(steps).toHaveLength(20);
    expect(steps[19]!.name).toBe('Retry 20');
    expect(steps[19]!.cumulativeMinutes).toBe(600);
  });

  it('clamps a count past the cap', () => {
    expect(retrySchedule(flat(99), {})).toHaveLength(20);
    expect(retrySchedule(flat(-4), {})).toHaveLength(0);
  });
});

describe('the labels', () => {
  it('measures the first from the first call and the rest from the start', () => {
    const steps = retrySchedule(flat(3), {});
    expect(steps.map((step) => step.label)).toEqual([
      'after 30 minutes',
      'at about +1 hour',
      'at about +1 hour 30 minutes',
    ]);
  });

  it('never glues a connective onto "immediately"', () => {
    // `immediately` is already a complete adverb: "after immediately" and
    // "at about +immediately" are both sentences nobody would write.
    const steps = retrySchedule(
      { retryCount: 2, cooldownMinutes: 30, retryDelaysMinutes: [0, 0] },
      {},
    );
    expect(steps.map((step) => step.label)).toEqual(['immediately', 'immediately']);
  });
});

describe('the projected clock', () => {
  it('says nothing without an anchor or a timezone', () => {
    // A time of day computed from no timezone is a guess about which country
    // the reader is dialing, and the field already knows it does not know.
    expect(retrySchedule(flat(1), {})[0]!.clock).toBeNull();
    expect(retrySchedule(flat(1), { anchor: ANCHOR })[0]!.clock).toBeNull();
    expect(
      retrySchedule(flat(1), {
        anchor: ANCHOR,
        window: { fromTime: '09:00', toTime: '21:00', timezone: null },
      })[0]!.clock,
    ).toBeNull();
  });

  it('reads the campaign timezone, not the reader’s laptop', () => {
    const [step] = retrySchedule(flat(1, 150), { anchor: ANCHOR, window: WINDOW });
    expect(step!.clock).toBe('12:30 PM today');
  });

  it('crosses to tomorrow by calendar day, not by elapsed hours', () => {
    // +20h from 10:00 is 06:00 the next morning. Counted in elapsed hours it
    // is "less than a day" and would read as today.
    const [step] = retrySchedule(flat(1, 20 * 60), { anchor: ANCHOR, window: WINDOW });
    expect(step!.clock).toBe('6:00 AM tomorrow');
  });

  it('gives a date rather than arithmetic further out', () => {
    const [step] = retrySchedule(flat(1, 4 * 24 * 60), { anchor: ANCHOR, window: WINDOW });
    expect(step!.clock).toBe('10:00 AM on 18 Aug');
  });

  it('crosses midnight into tomorrow for a small gap late in the day', () => {
    // 23:30 IST on the 14th, one hour later.
    const late = new Date('2026-08-14T18:00:00.000Z');
    const [step] = retrySchedule(flat(1, 60), { anchor: late, window: WINDOW });
    expect(step!.clock).toBe('12:30 AM tomorrow');
  });
});

describe('the campaign’s own calling hours', () => {
  const at = (minutes: number) =>
    retrySchedule(flat(1, minutes), { anchor: ANCHOR, window: WINDOW })[0]!;

  it('opens inclusively and closes exclusively', () => {
    // 09:00 is in; 20:59 is in; 21:00 is out.
    expect(at(23 * 60).clock).toBe('9:00 AM tomorrow');
    expect(at(23 * 60).outsideDialWindow).toBe(false);
    expect(at(10 * 60 + 59).outsideDialWindow).toBe(false);
    expect(at(11 * 60).clock).toBe('9:00 PM today');
    expect(at(11 * 60).outsideDialWindow).toBe(true);
  });

  it('marks a step before the window opens', () => {
    expect(at(21 * 60).clock).toBe('7:00 AM tomorrow');
    expect(at(21 * 60).outsideDialWindow).toBe(true);
  });

  it('wraps an overnight window rather than reading it backwards', () => {
    const overnight = { fromTime: '21:00', toTime: '06:00', timezone: KOLKATA };
    const step = (minutes: number) =>
      retrySchedule(flat(1, minutes), { anchor: ANCHOR, window: overnight })[0]!;

    // 11:00 IST is outside 21:00–06:00; 23:00 and 02:00 are inside.
    expect(step(60).outsideDialWindow).toBe(true);
    expect(step(13 * 60).outsideDialWindow).toBe(false);
    expect(step(16 * 60).outsideDialWindow).toBe(false);
  });

  it('claims nothing when the campaign has no window', () => {
    // A half-set window is not a window. Marking every row "outside calling
    // hours" against a rule the campaign does not have would be a warning
    // about nothing.
    const half = { fromTime: '09:00', toTime: null, timezone: KOLKATA };
    expect(retrySchedule(flat(1, 11 * 60), { anchor: ANCHOR, window: half })[0]!.outsideDialWindow)
      .toBe(false);
    expect(
      retrySchedule(flat(1, 11 * 60), {
        anchor: ANCHOR,
        window: { fromTime: null, toTime: null, timezone: KOLKATA },
      })[0]!.outsideDialWindow,
    ).toBe(false);
  });

  it('claims nothing about a zero-length window', () => {
    const zero = { fromTime: '09:00', toTime: '09:00', timezone: KOLKATA };
    expect(retrySchedule(flat(1, 60), { anchor: ANCHOR, window: zero })[0]!.outsideDialWindow).toBe(
      false,
    );
  });

  it('claims nothing without an anchor to place the step at', () => {
    expect(retrySchedule(flat(1, 11 * 60), { window: WINDOW })[0]!.outsideDialWindow).toBe(false);
  });
});
