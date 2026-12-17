import { afterEach, describe, expect, it, vi } from 'vitest';
import { clock, when } from '@/components/campaign-insights/format';

/**
 * `hour12: false` asks for a 24-hour clock without saying which one, and
 * some engines answer with h24, where midnight is hour 24. This one does not,
 * so the test stands in an engine that does: `hour12: false` with no
 * `hourCycle` prints the midnight hour as 24.
 */
function emulateH24Engine() {
  const real = Date.prototype.toLocaleTimeString;
  vi.spyOn(Date.prototype, 'toLocaleTimeString').mockImplementation(function (
    this: Date,
    locales?: Intl.LocalesArgument,
    options?: Intl.DateTimeFormatOptions,
  ) {
    const out = real.call(this, locales, options);
    return options?.hour12 === false && !options.hourCycle ? out.replace(/^00(?=:)/, '24') : out;
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('clock', () => {
  it('prints five past midnight as 00:05, not 24:05, on an engine whose hour12:false is h24', () => {
    emulateH24Engine();
    // 18:35 UTC is 00:05 the next day in India.
    expect(clock('2026-09-29T18:35:00.000Z', 'Asia/Kolkata')).toBe('00:05');
  });

  it('keeps the 24-hour clock through the day', () => {
    expect(clock('2026-09-29T14:12:00.000Z', 'Asia/Kolkata')).toBe('19:42');
  });
});

describe('when', () => {
  it('says "Tomorrow 00:05", not "Tomorrow 24:05"', () => {
    emulateH24Engine();
    const now = new Date('2026-09-29T08:00:00.000Z');
    expect(when('2026-09-29T18:35:00.000Z', 'Asia/Kolkata', now)).toBe('Tomorrow 00:05');
  });
});
