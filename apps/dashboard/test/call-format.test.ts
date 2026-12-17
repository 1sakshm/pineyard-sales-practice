import { describe, expect, it } from 'vitest';
import { counterparty, duration, party } from '@/components/calls/format';
import type { CallSummary } from '@/lib/types';

const call = (overrides: Partial<CallSummary> = {}): CallSummary => ({
  id: 'c1',
  direction: 'outbound',
  fromNumber: '+919876543200',
  toNumber: '+919876543210',
  status: 'completed',
  disposition: 'completed',
  answeredBy: 'human',
  durationSeconds: 95,
  startedAt: '2026-08-20T10:00:00.000Z',
  endedAt: null,
  agent: null,
  campaign: null,
  ...overrides,
});

describe('duration', () => {
  it('formats minutes and seconds', () => {
    expect(duration(95)).toBe('1:35');
    expect(duration(9)).toBe('0:09');
    // An hour rolls over into its own field; see "durations that run past an
    // hour" below.
    expect(duration(3599)).toBe('59:59');
  });

  it('keeps zero as a real duration', () => {
    // A call that connected and said nothing lasted no time. That is a fact.
    expect(duration(0)).toBe('0:00');
  });

  it('returns null for an unknown duration rather than 0:00', () => {
    // Unknown is not zero, and the caller renders the difference.
    expect(duration(null)).toBeNull();
    expect(duration(Number.NaN)).toBeNull();
    expect(duration(-1)).toBeNull();
  });
});

describe('counterparty', () => {
  it('is the number we dialled on an outbound call', () => {
    expect(counterparty(call({ direction: 'outbound' }))).toBe('+919876543210');
  });

  it('is the number that rang us on an inbound call', () => {
    // Otherwise the column labels our own DID as the customer, half the time.
    expect(counterparty(call({ direction: 'inbound' }))).toBe('+919876543200');
  });

  it('reads direction case-insensitively', () => {
    expect(counterparty(call({ direction: 'INBOUND' }))).toBe('+919876543200');
  });

  it('falls back to the dialled number when direction is unknown', () => {
    expect(counterparty(call({ direction: null }))).toBe('+919876543210');
  });
});

describe('party', () => {
  it('reads from → to in the direction the call travelled', () => {
    expect(party(call())).toBe('+919876543200 → +919876543210');
  });

  it('names a missing number rather than leaving a lone arrow', () => {
    expect(party(call({ fromNumber: null }))).toBe('Unknown → +919876543210');
  });
});

describe('durations that run past an hour', () => {
  it('reads an hour as an hour, not as sixty minutes', async () => {
    const { duration } = await import('@/components/calls/format');

    // The backend's own comment assumes hour-long recordings exist. "60:00"
    // has to be read twice to be understood, and "75:20" three times.
    expect(duration(3600)).toBe('1:00:00');
    expect(duration(4520)).toBe('1:15:20');
  });

  it('leaves shorter calls alone', async () => {
    const { duration } = await import('@/components/calls/format');

    expect(duration(3599)).toBe('59:59');
    expect(duration(42)).toBe('0:42');
  });
});

describe('which end of the call is the customer', () => {
  it('matches an inbound direction the carrier spelled its own way', async () => {
    const { counterparty } = await import('@/components/calls/format');

    // The file's own premise is that carrier vocabularies drift. An exact
    // match on 'inbound' labels our own DID as the customer the moment one
    // sends 'inbound_api'.
    const call = {
      direction: 'inbound_api',
      fromNumber: '+919876543210',
      toNumber: '+919999900000',
    };

    expect(counterparty(call as never)).toBe('+919876543210');
  });
});

describe('turning a picked day into an instant the API cannot misread', () => {
  it('sends the reader’s own day, not the UTC one', async () => {
    const { dayStart, dayEnd } = await import('@/components/calls/format');

    // The picker gives a bare date, and a bare date means a UTC day to the
    // backend. For a reader in IST that starts five and a half hours into
    // their previous day — so the filter omits the first hours of the day they
    // asked for and includes the first hours of the next one, and reports the
    // difference as a fact about the workspace.
    const start = new Date(dayStart('2026-08-01')!);
    const end = new Date(dayEnd('2026-08-01')!);

    expect(start.getFullYear()).toBe(2026);
    expect(start.getMonth()).toBe(7);
    expect(start.getDate()).toBe(1);
    expect(start.getHours()).toBe(0);
    expect(start.getMinutes()).toBe(0);

    expect(end.getDate()).toBe(1);
    expect(end.getHours()).toBe(23);
    expect(end.getMinutes()).toBe(59);
  });

  it('carries an explicit zone, so the server clock cannot decide', async () => {
    const { dayStart } = await import('@/components/calls/format');

    expect(dayStart('2026-08-01')).toMatch(/(Z|[+-]\d{2}:\d{2})$/);
  });

  it('passes an empty bound through as nothing to filter by', async () => {
    const { dayStart, dayEnd } = await import('@/components/calls/format');

    expect(dayStart('')).toBeNull();
    expect(dayEnd('')).toBeNull();
  });
});
