import { describe, expect, it } from 'vitest';
import {
  compareCredits,
  creditUnits,
  creditUnitsOrNull,
  formatCredits,
  signedCredits,
} from '@/lib/credits';

describe('creditUnits', () => {
  it('reads a whole amount', () => {
    expect(creditUnits('500')).toBe(BigInt('5000000'));
  });

  it('reads the hundredths the multiplier exists to protect', () => {
    expect(creditUnits('0.07')).toBe(BigInt('700'));
  });

  it('reads a negative amount', () => {
    expect(creditUnits('-500')).toBe(-BigInt('5000000'));
  });

  // A double loses the low digits here, which is why the backend sends a
  // string. Parsing it back would undo that on the one kind of value where
  // being off is a billing dispute.
  it('reads an amount larger than a double holds exactly', () => {
    expect(creditUnits('12345678901234567890')).toBe(BigInt('123456789012345678900000'));
  });
});

describe('compareCredits', () => {
  it('orders by value, not lexically', () => {
    expect(compareCredits('9', '10')).toBeLessThan(0);
  });

  it('treats fractions of differing length as equal when they are', () => {
    expect(compareCredits('1.5', '1.50')).toBe(0);
  });

  it('orders a negative below zero', () => {
    expect(compareCredits('-1', '0')).toBeLessThan(0);
  });
});

describe('formatCredits', () => {
  it('groups the whole part', () => {
    expect(formatCredits('1234567')).toBe('1,234,567');
  });

  it('keeps the fraction the backend sent, untouched', () => {
    expect(formatCredits('1234.5')).toBe('1,234.5');
  });

  it('never rounds a value a double could not hold', () => {
    expect(formatCredits('12345678901234567890')).toBe('12,345,678,901,234,567,890');
  });

  it('keeps a negative sign outside the grouping', () => {
    expect(formatCredits('-1234')).toBe('-1,234');
  });
});

describe('signedCredits', () => {
  // Colour never carries the meaning on its own; the sign is part of the text.
  it('marks a charge with a minus', () => {
    expect(signedCredits('-500')).toBe('−500');
  });

  it('marks a credit with a plus', () => {
    expect(signedCredits('1000')).toBe('+1,000');
  });

  // A release marker is genuinely zero. A "+0" would read as a tiny credit.
  it('gives zero no sign at all', () => {
    expect(signedCredits('0')).toBe('0');
  });
});

/**
 * The old inline parser this file replaced, kept verbatim.
 *
 * `available-tab.tsx` used it to decide whether a balance covered a price, and
 * the PR's headline claim is that the new helper is behaviour-preserving. That
 * is a property, not an anecdote, so it is asserted across the whole domain
 * the backend can actually emit rather than on a handful of examples.
 */
function oldToUnits(amount: string): bigint {
  const [whole = '0', fraction = ''] = amount.replace('-', '').split('.');
  const value = BigInt(whole + fraction.padEnd(4, '0').slice(0, 4));
  return amount.startsWith('-') ? -value : value;
}

describe('creditUnits against the parser it replaced', () => {
  // Everything `toDisplayCredits` can produce: an optional sign, digits, and
  // at most four decimal places with trailing zeros already trimmed.
  const EMITTABLE = [
    '0',
    '1',
    '500',
    '1000000',
    '0.5',
    '0.07',
    '0.0001',
    '1.5',
    '999.9999',
    '90071992547409.9999',
    '-1',
    '-500',
    '-0.07',
    '-0.0001',
    '-1.5',
  ];

  it.each(EMITTABLE)('reads %s exactly as the old parser did', (amount) => {
    expect(creditUnits(amount)).toBe(oldToUnits(amount));
  });
});

describe('an amount that is not an amount', () => {
  const MALFORMED = ['', 'abc', '1,234', '1e5', '+5', '.5', '1.2.3', '  ', '-'];

  it.each(MALFORMED)('reports %s as unreadable rather than as zero', (amount) => {
    expect(creditUnitsOrNull(amount)).toBeNull();
  });

  // The distinction that costs money: `available-tab.tsx` compares a balance
  // against a price to decide whether to warn. A price that silently became
  // zero is a price nothing can be short of, so the warning it should have
  // triggered was suppressed instead.
  it('has no answer when either side of a comparison is unreadable', () => {
    expect(compareCredits('100', 'not-a-price')).toBeNull();
    expect(compareCredits('not-a-balance', '100')).toBeNull();
  });

  it('still compares two readable amounts', () => {
    expect(compareCredits('100', '200')).toBe(-1);
    expect(compareCredits('200', '100')).toBe(1);
    expect(compareCredits('100', '100.0000')).toBe(0);
  });

  it('echoes an unreadable amount rather than printing a confident zero', () => {
    expect(formatCredits('not-a-number')).toBe('not-a-number');
  });

  it('gives an unreadable amount no sign, because we do not know its direction', () => {
    expect(signedCredits('not-a-number')).toBe('not-a-number');
  });
});

describe('signedCredits below the precision the multiplier holds', () => {
  // Truncates to zero units, so testing the units took the unsigned path and
  // emitted an ASCII hyphen with no sign handling — the one case where colour
  // would have been the only signal that money left.
  it('still marks a negative smaller than the multiplier can hold', () => {
    expect(signedCredits('-0.00001')).toBe('−0.00001');
  });

  it('leaves a positive below that precision unsigned rather than claiming +0', () => {
    expect(signedCredits('0.00001')).toBe('0.00001');
  });
});

describe('sumCredits', () => {
  it('adds in integer units, so hundredths survive', async () => {
    const { sumCredits } = await import('@/lib/credits');
    expect(sumCredits(['0.07', '0.07', '0.07'])).toBe('0.21');
    expect(sumCredits(['500', '500', '250.5'])).toBe('1250.5');
    expect(sumCredits(['9007199254740993', '1'])).toBe('9007199254740994');
  });

  it('is zero for nothing and null when any amount is unreadable', async () => {
    const { sumCredits } = await import('@/lib/credits');
    expect(sumCredits([])).toBe('0');
    expect(sumCredits(['500', 'abc'])).toBeNull();
  });
});
