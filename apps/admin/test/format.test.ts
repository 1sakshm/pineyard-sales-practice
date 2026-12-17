import { afterAll, describe, expect, it } from 'vitest';
import {
  billedDuration,
  credits,
  date,
  duration,
  projectBalance,
  rupees,
  signedCredits,
} from '@/lib/format';

describe('credits', () => {
  it('groups thousands without touching the fraction', () => {
    expect(credits('1200.05')).toBe('1,200.05');
    expect(credits('1234567')).toBe('1,234,567');
  });

  it('keeps a negative sign outside the grouping', () => {
    expect(credits('-1234.5')).toBe('-1,234.5');
  });

  it('leaves the exact string the API sent intact', () => {
    // The hundredths are the whole reason the backend sends a string.
    expect(credits('0.0001')).toBe('0.0001');
  });
});

describe('signedCredits', () => {
  it('marks a grant', () => {
    expect(signedCredits('25')).toBe('+25');
  });

  it('leaves a deduction as it is', () => {
    expect(signedCredits('-25')).toBe('-25');
  });
});

describe('projectBalance', () => {
  it('adds a grant', () => {
    expect(projectBalance('100', '25.5')).toBe('125.5');
  });

  it('subtracts a deduction', () => {
    expect(projectBalance('100', '-40')).toBe('60');
  });

  // The float answer here is 1199.9499999999998, which is not what the
  // backend would store.
  it('does not drift the way a float would', () => {
    expect(projectBalance('1200.05', '-0.1')).toBe('1199.95');
  });

  it('lands on a clean zero', () => {
    expect(projectBalance('10', '-10')).toBe('0');
  });

  // Reported, not hidden: the form refuses to submit on it, and the reader is
  // told by how much they overshot.
  it('reports an overdraw as negative', () => {
    expect(projectBalance('10', '-10.0001')).toBe('-0.0001');
  });

  it('gives up rather than guessing on input it cannot read', () => {
    expect(projectBalance('100', 'lots')).toBeNull();
    expect(projectBalance('100', '1e3')).toBeNull();
    expect(projectBalance('100', '0.00001')).toBeNull();
  });
});

describe('duration', () => {
  it('renders seconds as m:ss', () => {
    expect(duration(47)).toBe('0:47');
    expect(duration(60)).toBe('1:00');
    expect(duration(125)).toBe('2:05');
  });

  it('renders a zero-second call as 0:00, which it was', () => {
    expect(duration(0)).toBe('0:00');
  });

  // Null is "not recorded", and the caller says so in words. Rendering it as
  // 0:00 would claim a call was billed for nothing.
  it('returns null for an unrecorded figure rather than zero', () => {
    expect(duration(null)).toBeNull();
  });
});

describe('billedDuration', () => {
  it('shows both figures when the pulse rounded the call up', () => {
    expect(billedDuration(47, 60)).toBe('0:47 billed as 1:00');
  });

  /** One figure when they agree. "1:00 billed as 1:00" is noise, and noise in
   *  this column trains the reader to skip the rows that matter. */
  it('shows one figure when the call was billed for exactly its length', () => {
    expect(billedDuration(60, 60)).toBe('1:00');
  });

  /**
   * A charge settled before billing increments existed. The call's own length
   * stands alone; nothing here claims it was what the customer paid for.
   */
  it('shows the length alone when nothing recorded what was billed', () => {
    expect(billedDuration(47, null)).toBe('0:47');
  });

  it('says nothing when neither figure exists', () => {
    expect(billedDuration(null, null)).toBeNull();
  });
});

describe('rupees', () => {
  it('formats whole rupees with Indian grouping and the symbol', () => {
    expect(rupees(400000)).toBe('₹4,00,000');
    expect(rupees(5900)).toBe('₹5,900');
    expect(rupees(0)).toBe('₹0');
  });

  it('keeps paise only when present', () => {
    expect(rupees(18400.25)).toBe('₹18,400.25');
  });
});

/**
 * One instant, one reading of it.
 *
 * The super admin feature renders the same timestamp on a server component
 * (`/super-admin-activity`, whose container runs in UTC) and on a client one
 * (the account page's "Granted …", in the reader's browser). Left to the local
 * zone the two panels state different times for the same event, and React logs
 * a hydration mismatch on the client one. Staff comparing a grant against a log
 * line need the zone to be a fact about the console rather than about whose
 * laptop is reading it.
 */
describe('date', () => {
  const zone = process.env.TZ;
  afterAll(() => {
    process.env.TZ = zone;
  });

  /** The runner's *locale* still decides the punctuation and whether the clock
   *  is 12- or 24-hour, so what is pinned is the instant: 20:30 UTC, on the
   *  10th. In Kolkata that instant is 02:00 on the 11th and in New York 16:30
   *  on the 10th, so either would fail both halves. */
  const halfPastEight = /(^|\D)(08|20):30(\D|$)/;

  it('reads an instant in UTC whatever zone the machine is in', () => {
    process.env.TZ = 'Asia/Kolkata';
    expect(date('2026-09-10T20:30:00.000Z')).toMatch(halfPastEight);
    expect(date('2026-09-10T20:30:00.000Z')).toContain('10');

    process.env.TZ = 'America/New_York';
    expect(date('2026-09-10T20:30:00.000Z')).toMatch(halfPastEight);
    expect(date('2026-09-10T20:30:00.000Z')).toContain('10');

    process.env.TZ = 'UTC';
    expect(date('2026-09-10T20:30:00.000Z')).toMatch(halfPastEight);
  });

  it('says nothing for an absent instant rather than inventing one', () => {
    expect(date(null)).toBeNull();
  });

  /** An unparseable value is handed back as it arrived: "Invalid Date" tells
   *  the reader nothing about what the API actually sent. */
  it('returns the original string when it is not a date', () => {
    expect(date('not a date')).toBe('not a date');
  });
});
