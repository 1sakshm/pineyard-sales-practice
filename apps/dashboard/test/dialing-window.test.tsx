import { describe, expect, it } from 'vitest';
import {
  EVERY_DAY,
  PRESETS,
  WEEKDAYS_ONLY,
  daysFromStored,
  daysSentence,
  seedTimezone,
  timeOptions,
  toggleDay,
  windowError,
  windowSummary,
} from '@/lib/dialing-window';
import type { Campaign } from '@/lib/types';

describe('timeOptions', () => {
  it('offers every half hour of the day', () => {
    const options = timeOptions('');
    expect(options).toHaveLength(48);
    expect(options[0]).toBe('00:00');
    expect(options[1]).toBe('00:30');
    expect(options[47]).toBe('23:30');
  });

  // Opening a form must never rewrite what is stored. A campaign saved with
  // 09:15 keeps it until somebody chooses otherwise.
  it('keeps a stored value that is not on the half hour, in its sorted place', () => {
    const options = timeOptions('09:15');
    expect(options).toHaveLength(49);
    expect(options.indexOf('09:15')).toBe(options.indexOf('09:00') + 1);
    expect(options.indexOf('09:15')).toBe(options.indexOf('09:30') - 1);
  });

  it('does not duplicate a stored value that is already on the grid', () => {
    const options = timeOptions('09:00');
    expect(options).toHaveLength(48);
    expect(options.filter((o) => o === '09:00')).toHaveLength(1);
  });
});

describe('windowError', () => {
  it('accepts an empty window — no window is a real choice', () => {
    expect(windowError({ fromTime: '', toTime: '', timezone: '' })).toBeNull();
  });

  it('accepts a well-formed window', () => {
    expect(
      windowError({ fromTime: '09:00', toTime: '18:00', timezone: 'Asia/Kolkata' }),
    ).toBeNull();
  });

  it('names the missing end when only one is set', () => {
    expect(windowError({ fromTime: '09:00', toTime: '', timezone: 'Asia/Kolkata' })).toMatch(
      /end/i,
    );
    expect(windowError({ fromTime: '', toTime: '18:00', timezone: 'Asia/Kolkata' })).toMatch(
      /start/i,
    );
  });

  // Not an overnight window: nothing downstream knows how to read one, and
  // accepting it would promise behaviour the dispatcher does not have.
  it('refuses a backwards window', () => {
    expect(windowError({ fromTime: '18:00', toTime: '09:00', timezone: 'Asia/Kolkata' })).toMatch(
      /before/i,
    );
  });

  it('refuses a zero-length window', () => {
    expect(windowError({ fromTime: '09:00', toTime: '09:00', timezone: 'Asia/Kolkata' })).toMatch(
      /before/i,
    );
  });

  it('refuses a window with no timezone — 09:00 in no particular zone is not a time', () => {
    expect(windowError({ fromTime: '09:00', toTime: '18:00', timezone: '' })).toMatch(
      /timezone/i,
    );
  });
});

describe('windowSummary', () => {
  it('states the window and the consequence', () => {
    const summary = windowSummary({
      fromTime: '09:00',
      toTime: '18:00',
      timezone: 'Asia/Kolkata',
    });
    expect(summary).toContain('09:00');
    expect(summary).toContain('18:00');
    expect(summary).toContain('IST');
    expect(summary).toMatch(/never dialed outside/i);
  });

  it('says what no window means rather than going blank', () => {
    const summary = windowSummary({ fromTime: '', toTime: '', timezone: '' });
    expect(summary).toMatch(/any time/i);
  });

  // A zone the runtime cannot resolve must degrade to its own name, never throw
  // the form away.
  it('falls back to the IANA id for a zone it cannot name', () => {
    const summary = windowSummary({
      fromTime: '09:00',
      toTime: '18:00',
      timezone: 'Mars/Olympus',
    });
    expect(summary).toContain('Mars/Olympus');
  });
});

describe('PRESETS', () => {
  it('offers business hours and an extended window, each a valid window', () => {
    expect(PRESETS.length).toBeGreaterThanOrEqual(2);
    for (const preset of PRESETS) {
      expect(
        windowError({ fromTime: preset.from, toTime: preset.to, timezone: 'Asia/Kolkata' }),
      ).toBeNull();
    }
  });
});

describe('seedTimezone', () => {
  const campaign = (timezone: string | null, updatedAt: string) =>
    ({ timezone, updatedAt }) as Campaign;

  it('takes the workspace’s most recently updated choice', () => {
    expect(
      seedTimezone([
        campaign('Europe/London', '2026-08-01T00:00:00.000Z'),
        campaign('Asia/Dubai', '2026-08-20T00:00:00.000Z'),
        campaign(null, '2026-08-25T00:00:00.000Z'),
      ]),
    ).toBe('Asia/Dubai');
  });

  it('falls back to Asia/Kolkata when no campaign has one', () => {
    expect(seedTimezone([campaign(null, '2026-08-25T00:00:00.000Z')])).toBe('Asia/Kolkata');
    expect(seedTimezone([])).toBe('Asia/Kolkata');
    // The list request failed, which says nothing about what to default to.
    expect(seedTimezone(null)).toBe('Asia/Kolkata');
  });

  it('ignores a zone the runtime cannot resolve', () => {
    expect(
      seedTimezone([
        campaign('Mars/Olympus', '2026-08-25T00:00:00.000Z'),
        campaign('Asia/Dubai', '2026-08-20T00:00:00.000Z'),
      ]),
    ).toBe('Asia/Dubai');
  });
});

describe('daysFromStored', () => {
  /** `[]` is the API's "every day", not its "no days". Read the other way,
   *  every campaign in the product would draw as dialing on nothing. */
  it('reads an empty list as every day', () => {
    expect(daysFromStored([])).toEqual(EVERY_DAY);
    expect(daysFromStored(null)).toEqual(EVERY_DAY);
    expect(daysFromStored(undefined)).toEqual(EVERY_DAY);
  });

  it('keeps a real restriction, sorted', () => {
    expect(daysFromStored([5, 1, 3])).toEqual([1, 3, 5]);
  });

  it('drops a day outside the week rather than rendering a box for it', () => {
    expect(daysFromStored([1, 9, -2])).toEqual([1]);
  });
});

describe('toggleDay', () => {
  it('adds and removes, keeping the week in order', () => {
    expect(toggleDay([1, 3], 2)).toEqual([1, 2, 3]);
    expect(toggleDay([1, 2, 3], 2)).toEqual([1, 3]);
  });
});

describe('daysSentence', () => {
  it('says nothing when every day is chosen', () => {
    expect(daysSentence(EVERY_DAY)).toBeNull();
  });

  /** Monday-first, matching the checkbox row — so Mon–Fri is a run even though
   *  the stored numbering puts Sunday at 0. */
  it('collapses a contiguous run to a range', () => {
    expect(daysSentence(WEEKDAYS_ONLY)).toBe('Mon–Fri');
    expect(daysSentence([1, 2, 3])).toBe('Mon–Wed');
  });

  it('lists days that are not contiguous', () => {
    expect(daysSentence([1, 3, 5])).toBe('Mon, Wed, Fri');
    expect(daysSentence([0, 6])).toBe('Sat, Sun');
  });

  /** A fragment for a caller with somewhere to put it. `windowSummary` is not
   *  one — "Calls go out no days" is not English — and states the empty week
   *  itself rather than reaching here. */
  it('names the empty week as a fragment', () => {
    expect(daysSentence([])).toBe('no days');
  });
});

describe('windowError, on days', () => {
  const base = { fromTime: '09:00', toTime: '17:00', timezone: 'Asia/Kolkata' };

  it('accepts a restricted week with a zone', () => {
    expect(windowError({ ...base, dialDays: WEEKDAYS_ONLY })).toBeNull();
  });

  /** A campaign that dials on no day never dials, which is a paused campaign
   *  said in the wrong vocabulary — and the API cannot express it either. */
  it('refuses a week with no days at all', () => {
    expect(windowError({ ...base, dialDays: [] })).toMatch(/at least one day/i);
  });

  /**
   * The one that matters: the dispatcher calls days-without-a-zone incomplete
   * and PAUSES the campaign, so a form able to save it would be a form that
   * stops a campaign by being filled in.
   */
  it('refuses a restricted week with no timezone', () => {
    const result = windowError({
      fromTime: '',
      toTime: '',
      timezone: '',
      dialDays: WEEKDAYS_ONLY,
    });

    expect(result).toMatch(/timezone/i);
  });

  it('does not demand a timezone when every day is chosen', () => {
    expect(
      windowError({ fromTime: '', toTime: '', timezone: '', dialDays: EVERY_DAY }),
    ).toBeNull();
  });
});

describe('windowSummary, on days', () => {
  it('names the days beside the hours', () => {
    expect(
      windowSummary({
        fromTime: '09:00',
        toTime: '18:00',
        timezone: 'Asia/Kolkata',
        dialDays: WEEKDAYS_ONLY,
      }),
    ).toMatch(/Mon–Fri, 09:00–18:00/);
  });

  it('says nothing about days when every day is chosen', () => {
    const summary = windowSummary({
      fromTime: '09:00',
      toTime: '18:00',
      timezone: 'Asia/Kolkata',
      dialDays: EVERY_DAY,
    });

    expect(summary).toMatch(/09:00–18:00/);
    expect(summary).not.toMatch(/Mon/);
  });

  /** Days with no hours is a real window and must not read as "no window set",
   *  which would tell the operator their campaign dials at any time. */
  it('describes days on their own', () => {
    const summary = windowSummary({
      fromTime: '',
      toTime: '',
      timezone: 'Asia/Kolkata',
      dialDays: WEEKDAYS_ONLY,
    });

    expect(summary).toMatch(/Mon–Fri/);
    expect(summary).not.toMatch(/any time/i);
  });

  it('still says no window when nothing at all is set', () => {
    expect(
      windowSummary({ fromTime: '', toTime: '', timezone: '', dialDays: EVERY_DAY }),
    ).toMatch(/any time/i);
  });

  /**
   * No day ticked is a real state of the control — it is one click away from
   * every campaign — and the sentence read "Calls go out no days, 09:00–21:00",
   * which is not English and describes a window rather than the missing
   * choice. The form refuses to save it, so the summary says what to do.
   */
  it('names the missing days rather than reading as a window', () => {
    const summary = windowSummary({
      fromTime: '09:00',
      toTime: '21:00',
      timezone: 'Asia/Kolkata',
      dialDays: [],
    });

    expect(summary).toMatch(/no calling days selected/i);
    expect(summary).toMatch(/at least one day/i);
    expect(summary).not.toMatch(/go out no days/i);
    // The hours are not worth quoting beside a week that never comes round.
    expect(summary).not.toMatch(/09:00/);
  });

  it('says the same with no hours chosen either', () => {
    const summary = windowSummary({ fromTime: '', toTime: '', timezone: '', dialDays: [] });

    expect(summary).toMatch(/no calling days selected/i);
    // Never "may be dialed at any time": a campaign on no day is dialed at no
    // time at all, which is the opposite claim.
    expect(summary).not.toMatch(/any time/i);
  });
});
