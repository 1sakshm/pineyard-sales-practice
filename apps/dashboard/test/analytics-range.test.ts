import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_DAYS,
  PRESETS,
  dayCount,
  localDay,
  previousRange,
  rangeParams,
  rangeSummary,
  readDays,
  readWindow,
  resolveRange,
  resolveWindow,
} from '@/lib/analytics-range';

/**
 * The range, as pure functions.
 *
 * The rule they exist to keep: a bare `YYYY-MM-DD` is a **UTC** day to the API,
 * which for a reader in IST begins at 05:30 local. A picker that sent bare
 * dates would drop this morning's calls and include tomorrow's, and nothing on
 * the resulting chart would say so. The browser is the only place the reader's
 * zone is known, so both ends resolve here.
 */

afterEach(() => {
  vi.useRealTimers();
});

describe('readDays', () => {
  it('reads a preset', () => {
    expect(readDays('7')).toBe(7);
    expect(readDays('90')).toBe(90);
  });

  it('falls back to the default for anything else', () => {
    // A shared link with a stale or hand-edited value renders the default
    // range rather than throwing at somebody who did not type it.
    for (const raw of [null, '', 'lots', '0', '-7', '365']) {
      expect(readDays(raw)).toBe(DEFAULT_DAYS);
    }
  });

  it('offers 7, 30 and 90', () => {
    expect(PRESETS).toEqual([7, 30, 90]);
    expect(PRESETS).toContain(DEFAULT_DAYS);
  });
});

describe('resolveRange', () => {
  it('bounds the reader’s own local days, not UTC ones', () => {
    vi.useFakeTimers();
    // 10:00 local on the 20th, whatever zone the machine is in.
    vi.setSystemTime(new Date(2026, 7, 20, 10, 0, 0));

    const { from, to } = resolveRange(7);

    // `to` is the end of today, local.
    expect(to.getFullYear()).toBe(2026);
    expect(to.getDate()).toBe(20);
    expect(to.getHours()).toBe(23);
    expect(to.getMinutes()).toBe(59);

    // `from` is the start of the day six days back — seven days inclusive.
    expect(from.getDate()).toBe(14);
    expect(from.getHours()).toBe(0);
    expect(from.getMinutes()).toBe(0);
  });

  it('spans exactly the number of days asked for', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 7, 20, 10, 0, 0));

    const { from, to } = resolveRange(30);
    const days = Math.round((to.getTime() - from.getTime()) / 86_400_000);

    expect(days).toBe(30);
  });
});

describe('rangeParams', () => {
  it('sends instants with an explicit zone, never a bare date', () => {
    // The API refuses a timestamp with no zone, on purpose: resolved against
    // the server's clock it would mean a different instant per deployment.
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 7, 20, 10, 0, 0));

    const params = new URLSearchParams(rangeParams(resolveRange(7)));

    expect(params.get('from')).toMatch(/Z$/);
    expect(params.get('to')).toMatch(/Z$/);
    expect(params.get('from')).not.toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

describe('rangeSummary', () => {
  it('names both ends in words', () => {
    const summary = rangeSummary({
      from: new Date(2026, 7, 1, 0, 0, 0),
      to: new Date(2026, 7, 31, 23, 59, 59),
    });

    expect(summary).toContain('Aug');
    expect(summary).toContain('2026');
  });

  it('is a single day when both ends fall on one', () => {
    const day = new Date(2026, 7, 1);
    const summary = rangeSummary({
      from: new Date(2026, 7, 1, 0, 0, 0),
      to: new Date(2026, 7, 1, 23, 59, 59),
    });

    expect(summary).not.toContain('–');
    expect(summary).toContain(String(day.getFullYear()));
  });
});

describe('readWindow', () => {
  const params = (init: Record<string, string>) => new URLSearchParams(init);

  it('reads two plain days as a custom window', () => {
    expect(readWindow(params({ from: '2026-08-04', to: '2026-08-10' }))).toEqual({
      kind: 'custom',
      from: '2026-08-04',
      to: '2026-08-10',
    });
  });

  it('lets the pair win over a preset that is also present', () => {
    // The page never writes both; a link that carries both was edited by hand,
    // and the pair is the more specific thing the editor said.
    expect(readWindow(params({ days: '7', from: '2026-08-04', to: '2026-08-10' })).kind).toBe(
      'custom',
    );
  });

  it('falls back to the preset when only one bound is present', () => {
    expect(readWindow(params({ from: '2026-08-04', days: '7' }))).toEqual({
      kind: 'preset',
      days: 7,
    });
  });

  it('falls back when the bounds are out of order', () => {
    expect(readWindow(params({ from: '2026-08-10', to: '2026-08-04' }))).toEqual({
      kind: 'preset',
      days: DEFAULT_DAYS,
    });
  });

  it('falls back on a day that does not exist, rather than rolling it forward', () => {
    // `new Date(2026, 1, 31)` is quietly the 3rd of March. A window that moved
    // without saying so is the failure this file exists to prevent.
    expect(readWindow(params({ from: '2026-02-31', to: '2026-03-10' })).kind).toBe('preset');
    expect(readWindow(params({ from: '2026-08-04', to: 'next week' })).kind).toBe('preset');
  });
});

describe('resolveWindow', () => {
  it('bounds a custom pair by the reader’s own local days', () => {
    const range = resolveWindow({ kind: 'custom', from: '2026-08-04', to: '2026-08-10' });

    expect(range.from.getTime()).toBe(new Date(2026, 7, 4, 0, 0, 0, 0).getTime());
    expect(range.to.getTime()).toBe(new Date(2026, 7, 10, 23, 59, 59, 999).getTime());
  });

  it('resolves a preset exactly as resolveRange does', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 7, 20, 10, 0, 0));

    expect(resolveWindow({ kind: 'preset', days: 7 })).toEqual(resolveRange(7));
  });
});

describe('dayCount', () => {
  it('counts both ends', () => {
    expect(dayCount(resolveWindow({ kind: 'custom', from: '2026-08-04', to: '2026-08-10' }))).toBe(7);
    expect(dayCount(resolveWindow({ kind: 'custom', from: '2026-08-04', to: '2026-08-04' }))).toBe(1);
  });

  it('agrees with the presets', () => {
    for (const days of PRESETS) expect(dayCount(resolveRange(days))).toBe(days);
  });

  it('gives the comparison window the same length as a custom one', () => {
    const range = resolveWindow({ kind: 'custom', from: '2026-08-04', to: '2026-08-10' });
    const earlier = previousRange(range, dayCount(range));

    expect(dayCount(earlier)).toBe(7);
    expect(earlier.to.getTime()).toBe(range.from.getTime() - 1);
  });
});

describe('localDay', () => {
  it('writes the reader’s local day, zero-padded', () => {
    expect(localDay(new Date(2026, 7, 4, 23, 30))).toBe('2026-08-04');
  });
});
