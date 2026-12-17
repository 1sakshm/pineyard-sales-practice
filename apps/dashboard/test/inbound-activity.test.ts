import { describe, expect, it } from 'vitest';
import {
  arrivalDays,
  localDayOf,
  localHourOf,
  resolveZone,
  BUCKETS_PER_DAY,
} from '@/lib/campaigns/inbound-activity';
import type { CampaignInboundActivity } from '@/lib/types';

/**
 * Folding the backend's UTC quarter-hour grid into the reader's own days.
 *
 * The grid carries no time zone on purpose — handing Postgres a zone name is
 * what 500s on `Asia/Calcutta` — so this is where a local hour is assembled,
 * with `Intl`, which accepts the alias the database does not. Everything below
 * is about that seam: the arithmetic is trivial and every bug it has ever had
 * was an off-by-one over a zone boundary.
 */

const SLOT_MS = 15 * 60 * 1000;

/** A grid whose every bucket is zero, `days + 1` days long, ending at `until`. */
function grid(until: string, days = 2): CampaignInboundActivity {
  const length = (days + 1) * BUCKETS_PER_DAY;

  return {
    days,
    bucketMinutes: 15,
    since: new Date(new Date(until).getTime() - length * SLOT_MS).toISOString(),
    until,
    buckets: new Array<number>(length).fill(0),
    outcomes: [],
    firstCallAt: null,
  };
}

/** Puts `calls` in the bucket covering `at`. */
function at(activity: CampaignInboundActivity, instant: string, calls: number) {
  const index = Math.floor(
    (new Date(instant).getTime() - new Date(activity.since).getTime()) / SLOT_MS,
  );
  activity.buckets[index] = calls;

  return activity;
}

describe('resolveZone', () => {
  it('keeps a zone Intl can read', () => {
    expect(resolveZone('Asia/Kolkata')).toBe('Asia/Kolkata');
  });

  /**
   * The alias Chrome in India reports. It is refused by this product's
   * database and accepted by `Intl`, and this is the half that uses `Intl` —
   * so it must NOT be "corrected" here. A chart bucketed in one zone and
   * labelled with another is wrong in the one way nothing on screen reveals.
   */
  it('keeps the legacy alias rather than canonicalising it', () => {
    expect(resolveZone('Asia/Calcutta')).toBe('Asia/Calcutta');
  });

  it('falls back to the reader’s own zone when the stored one is unreadable', () => {
    expect(resolveZone('Mars/Olympus')).toBe(
      Intl.DateTimeFormat().resolvedOptions().timeZone,
    );
    expect(resolveZone(null)).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
  });
});

describe('localDayOf / localHourOf', () => {
  it('reads the wall clock in the zone asked for, not in UTC', () => {
    // 20:30 UTC is already the next morning in Kolkata (+05:30).
    const instant = new Date('2026-09-20T20:30:00.000Z');

    expect(localDayOf(instant, 'Asia/Kolkata')).toBe('2026-09-21');
    expect(localHourOf(instant, 'Asia/Kolkata')).toBe(2);
    expect(localDayOf(instant, 'UTC')).toBe('2026-09-20');
    expect(localHourOf(instant, 'UTC')).toBe(20);
  });

  /** Midnight is hour 0, not hour 24 — `hour12: false` reports 24 in some
   *  engines, which would land a call in a bucket that does not exist. */
  it('reads local midnight as hour zero', () => {
    expect(localHourOf(new Date('2026-09-20T18:30:00.000Z'), 'Asia/Kolkata')).toBe(0);
  });
});

describe('arrivalDays', () => {
  it('returns one entry per local day, oldest first, ending today', () => {
    const activity = grid('2026-09-21T06:00:00.000Z', 2);

    const days = arrivalDays(activity, 'UTC', new Date('2026-09-21T05:50:00.000Z'));

    expect(days.map((day) => day.date)).toEqual(['2026-09-20', '2026-09-21']);
  });

  it('files each bucket under the local day and hour it falls in', () => {
    const activity = grid('2026-09-21T06:00:00.000Z', 2);
    // 03:10 Kolkata on the 21st, and 23:40 Kolkata on the 20th — the second is
    // the one a UTC fold would put on the wrong day.
    at(activity, '2026-09-20T21:40:00.000Z', 3);
    at(activity, '2026-09-20T18:10:00.000Z', 5);

    const days = arrivalDays(activity, 'Asia/Kolkata', new Date('2026-09-21T05:50:00.000Z'));
    const [twentieth, twentyfirst] = days;

    expect(twentieth.date).toBe('2026-09-20');
    expect(twentieth.hours[23]).toBe(5);
    expect(twentieth.calls).toBe(5);
    expect(twentyfirst.date).toBe('2026-09-21');
    expect(twentyfirst.hours[3]).toBe(3);
    expect(twentyfirst.calls).toBe(3);
  });

  it('sums the four buckets of an hour', () => {
    const activity = grid('2026-09-21T06:00:00.000Z', 2);
    at(activity, '2026-09-21T04:00:00.000Z', 1);
    at(activity, '2026-09-21T04:15:00.000Z', 2);
    at(activity, '2026-09-21T04:30:00.000Z', 4);
    at(activity, '2026-09-21T04:45:00.000Z', 8);

    const [, today] = arrivalDays(activity, 'UTC', new Date('2026-09-21T05:50:00.000Z'));

    expect(today.hours[4]).toBe(15);
  });

  /**
   * The whole reason the backend sends `days + 1`. Asked for two days in a
   * zone 5h30 ahead of the grid's own, the older of them begins before the
   * grid's nominal window and would come back short without the slack.
   */
  it('fills a local day that begins before the window the caller asked for', () => {
    const activity = grid('2026-09-21T06:00:00.000Z', 2);
    at(activity, '2026-09-19T19:00:00.000Z', 7); // 00:30 on the 20th, Kolkata

    const days = arrivalDays(activity, 'Asia/Kolkata', new Date('2026-09-21T05:50:00.000Z'));

    expect(days.map((day) => day.date)).toEqual(['2026-09-20', '2026-09-21']);
    expect(days[0].hours[0]).toBe(7);
  });

  /** A day the campaign was quiet is a row of zeroes that IS there, so a
   *  chart draws a gap rather than closing over it. */
  it('emits a quiet day rather than omitting it', () => {
    const activity = grid('2026-09-21T06:00:00.000Z', 2);

    const days = arrivalDays(activity, 'UTC', new Date('2026-09-21T05:50:00.000Z'));

    expect(days).toHaveLength(2);
    expect(days[0].calls).toBe(0);
    expect(days[0].hours).toHaveLength(24);
  });

  it('counts every call exactly once across the days it returns', () => {
    const activity = grid('2026-09-21T06:00:00.000Z', 2);
    at(activity, '2026-09-20T07:00:00.000Z', 4);
    at(activity, '2026-09-20T23:00:00.000Z', 6);
    at(activity, '2026-09-21T05:00:00.000Z', 2);

    const days = arrivalDays(activity, 'UTC', new Date('2026-09-21T05:50:00.000Z'));

    expect(days.reduce((sum, day) => sum + day.calls, 0)).toBe(12);
  });

  it('is empty rather than throwing on a grid with no buckets', () => {
    const activity = { ...grid('2026-09-21T06:00:00.000Z', 2), buckets: [] };

    expect(arrivalDays(activity, 'UTC', new Date('2026-09-21T05:50:00.000Z'))).toEqual([
      { date: '2026-09-20', calls: 0, hours: new Array(24).fill(0) },
      { date: '2026-09-21', calls: 0, hours: new Array(24).fill(0) },
    ]);
  });
});
