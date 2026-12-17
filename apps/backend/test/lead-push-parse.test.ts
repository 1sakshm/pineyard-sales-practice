import { describe, expect, it } from 'vitest';
import { parseLeadPush } from '../src/lib/leadPush.js';
import { ApiError } from '../src/lib/errors.js';

/**
 * The public lead push's body, shaped into the rows the CSV path upserts.
 *
 * The property it protects: one bad lead never fails the request. Each lead is
 * judged on its own and reported by index; only a body that is not a lead list
 * at all is refused outright.
 */

describe('parseLeadPush', () => {
  it('canonicalizes bare Indian numbers against the default country', () => {
    const { rows, invalid } = parseLeadPush({ leads: [{ phone: '9876543210', name: 'Ravi' }] }, 'IN');

    expect(rows[0]!.phone).toBe('+919876543210');
    expect(rows[0]!.name).toBe('Ravi');
    expect(invalid).toEqual([]);
  });

  it('reports a bad phone by index and keeps the rest', () => {
    const { rows, invalid } = parseLeadPush({ leads: [{ phone: 'abc' }, { phone: '9876543210' }] }, 'IN');

    expect(invalid).toEqual([{ index: 0, reason: 'INVALID_PHONE' }]);
    expect(rows).toHaveLength(1);
  });

  it('reports a missing phone as INVALID_PHONE', () => {
    const { rows, invalid } = parseLeadPush({ leads: [{ name: 'No number' }] }, 'IN');

    expect(invalid).toEqual([{ index: 0, reason: 'INVALID_PHONE' }]);
    expect(rows).toEqual([]);
  });

  it('accepts a phone sent as a JSON number when it is a safe integer', () => {
    const { rows, invalid } = parseLeadPush({ leads: [{ phone: 9876543210 }] }, 'IN');

    expect(invalid).toEqual([]);
    expect(rows[0]!.phone).toBe('+919876543210');
  });

  it('refuses a numeric phone that is not a safe integer', () => {
    const { invalid } = parseLeadPush(
      { leads: [{ phone: 98765432101234567890 }, { phone: 98765.4321 }] },
      'IN',
    );

    expect(invalid).toEqual([
      { index: 0, reason: 'INVALID_PHONE' },
      { index: 1, reason: 'INVALID_PHONE' },
    ]);
  });

  it('refuses pineyard_-prefixed metadata keys on that lead only', () => {
    const { rows, invalid } = parseLeadPush(
      {
        leads: [
          { phone: '9876543210', metadata: { pineyard_campaign_id: 'x' } },
          { phone: '9876543211', metadata: { city: 'Pune' } },
        ],
      },
      'IN',
    );

    expect(invalid).toEqual([{ index: 0, reason: 'RESERVED_METADATA_KEY' }]);
    expect(rows).toHaveLength(1);
  });

  it('refuses a metadata key an object already has, rather than dropping or storing it', () => {
    // Parsed as Express parses a body, so `__proto__` is a real own key.
    for (const key of ['__proto__', 'constructor', 'prototype', 'toString', 'hasOwnProperty']) {
      const body = JSON.parse(
        `{"leads":[{"phone":"9876543210","metadata":{"${key}":"x"}},{"phone":"9876543211","metadata":{"city":"Pune"}}]}`,
      );
      const { rows, invalid } = parseLeadPush(body, 'IN');

      expect(invalid).toEqual([{ index: 0, reason: 'INVALID_METADATA' }]);
      expect(rows.map((row) => row.metadata)).toEqual([{ city: 'Pune' }]);
    }
  });

  it('refuses nested metadata values', () => {
    const { invalid } = parseLeadPush({ leads: [{ phone: '9876543210', metadata: { a: { b: 1 } } }] }, 'IN');

    expect(invalid).toEqual([{ index: 0, reason: 'INVALID_METADATA' }]);
  });

  it('refuses more than 50 metadata keys, and an overlong value', () => {
    const many = Object.fromEntries(Array.from({ length: 51 }, (_, i) => [`k${i}`, 'v']));
    const { invalid } = parseLeadPush(
      {
        leads: [
          { phone: '9876543210', metadata: many },
          { phone: '9876543211', metadata: { note: 'x'.repeat(1001) } },
        ],
      },
      'IN',
    );

    expect(invalid).toEqual([
      { index: 0, reason: 'INVALID_METADATA' },
      { index: 1, reason: 'INVALID_METADATA' },
    ]);
  });

  it('refuses a metadata key longer than 100 characters, and takes one of exactly 100', () => {
    const { rows, invalid } = parseLeadPush(
      {
        leads: [
          { phone: '9876543210', metadata: { ['k'.repeat(101)]: 'v' } },
          { phone: '9876543211', metadata: { ['k'.repeat(100)]: 'v' } },
        ],
      },
      'IN',
    );

    expect(invalid).toEqual([{ index: 0, reason: 'INVALID_METADATA' }]);
    expect(rows).toHaveLength(1);
  });

  it('stores metadata values as strings, as a CSV column would hold them', () => {
    const { rows } = parseLeadPush(
      { leads: [{ phone: '9876543210', metadata: { plan: 'gold', score: 42, vip: true } }] },
      'IN',
    );

    expect(rows[0]!.metadata).toEqual({ plan: 'gold', score: '42', vip: 'true' });
  });

  it('refuses malformed name, email or tags as INVALID_FIELDS', () => {
    const { invalid } = parseLeadPush(
      {
        leads: [
          { phone: '9876543210', name: 42 },
          { phone: '9876543210', email: 'x'.repeat(201) },
          { phone: '9876543210', tags: Array.from({ length: 21 }, (_, i) => `t${i}`) },
          { phone: '9876543210', tags: ['x'.repeat(51)] },
          'not an object',
        ],
      },
      'IN',
    );

    expect(invalid.map((i) => i.reason)).toEqual([
      'INVALID_FIELDS',
      'INVALID_FIELDS',
      'INVALID_FIELDS',
      'INVALID_FIELDS',
      'INVALID_FIELDS',
    ]);
  });

  it('carries tags through, defaulting to none', () => {
    const { rows } = parseLeadPush(
      { leads: [{ phone: '9876543210', tags: ['vip'] }, { phone: '9876543211' }] },
      'IN',
    );

    expect(rows[0]!.tags).toEqual(['vip']);
    expect(rows[1]!.tags).toEqual([]);
    expect(rows[1]!.metadata).toEqual({});
  });

  it('folds the same phone twice in one request into one row, later fields winning', () => {
    const { rows } = parseLeadPush(
      {
        leads: [
          { phone: '9876543210', name: 'Ravi', metadata: { city: 'Pune', plan: 'free' } },
          { phone: '+919876543210', metadata: { plan: 'gold' } },
        ],
      },
      'IN',
    );

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      phone: '+919876543210',
      name: 'Ravi',
      metadata: { city: 'Pune', plan: 'gold' },
    });
  });

  it('throws a 400 for a body that is not { leads: [...] } or has more than 1000', () => {
    expect(() => parseLeadPush({}, 'IN')).toThrow(ApiError);
    expect(() => parseLeadPush(null, 'IN')).toThrow(ApiError);
    expect(() => parseLeadPush({ leads: 'x' }, 'IN')).toThrow(ApiError);
    expect(() =>
      parseLeadPush({ leads: Array.from({ length: 1001 }, () => ({ phone: '9876543210' })) }, 'IN'),
    ).toThrow(ApiError);

    try {
      parseLeadPush({}, 'IN');
    } catch (error) {
      expect((error as ApiError).status).toBe(400);
      expect((error as ApiError).code).toBe('VALIDATION_ERROR');
    }
  });

  it('throws a 400 for an empty lead list', () => {
    expect(() => parseLeadPush({ leads: [] }, 'IN')).toThrow(ApiError);
  });
});
