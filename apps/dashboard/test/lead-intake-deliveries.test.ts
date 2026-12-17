import { describe, expect, it } from 'vitest';
import { deliverySummary } from '@/lib/lead-intake/deliveries';
import type { LeadDelivery, SkipRule } from '@/lib/types';

/**
 * A delivery as one sentence: what became of its leads, in the order a person
 * asks — did it land, was it already there, was it held back on purpose, was
 * something wrong with it. Only what happened is said.
 */

function delivery(over: Partial<LeadDelivery> = {}): LeadDelivery {
  return {
    id: 'd1',
    via: 'HOOK',
    receivedAt: '2026-10-22T00:00:00.000Z',
    leads: 1,
    added: 0,
    duplicates: 0,
    skipped: 0,
    invalid: 0,
    firstReason: null,
    maskedPhones: [],
    ...over,
  };
}

const RULE: SkipRule = { path: 'status', op: 'equals', value: 'duplicate' };

describe('deliverySummary', () => {
  it('says what was added, singular and plural', () => {
    expect(deliverySummary(delivery({ added: 1 }), [])).toBe('Added 1 lead');
    expect(deliverySummary(delivery({ leads: 3, added: 3 }), [])).toBe('Added 3 leads');
  });

  it('joins only the outcomes that happened', () => {
    expect(
      deliverySummary(delivery({ leads: 4, added: 1, duplicates: 1, skipped: 1, invalid: 1 }), [RULE, RULE]),
    ).toBe('Added 1 lead · 1 already on the campaign · 1 skipped by a rule · 1 invalid');
  });

  it('names the rule when the campaign has only one', () => {
    expect(deliverySummary(delivery({ skipped: 1 }), [RULE])).toBe('1 skipped — status equals "duplicate"');
    expect(deliverySummary(delivery({ skipped: 2 }), [{ path: 'phone', op: 'isEmpty' }])).toBe(
      '2 skipped — phone is empty',
    );
  });

  it('reads a refused request as its reason', () => {
    expect(deliverySummary(delivery({ leads: 0, firstReason: 'UNSUPPORTED_BODY' }), [])).toBe(
      'The request had no readable JSON or form fields.',
    );
  });

  it('says so when a request carried nothing and gave no reason', () => {
    expect(deliverySummary(delivery({ leads: 0 }), [])).toBe('Nothing in it to add');
  });
});
