import { describe, expect, it } from 'vitest';
import { foldTierName, tierColor, tierColors, UNBUCKETED_COLOR } from '@/lib/campaigns/tiers';

describe('tierColors', () => {
  it('pins the temperature words to their slots whatever the rank', () => {
    const colors = tierColors([{ key: 'warm' }, { key: 'hot' }, { key: 'not interested' }, { key: 'cold' }]);
    expect(colors.get('hot')?.fill).toBe('var(--tier-1)');
    expect(colors.get('warm')?.fill).toBe('var(--tier-2)');
    expect(colors.get('cold')?.fill).toBe('var(--tier-3)');
    expect(colors.get('not interested')?.fill).toBe('var(--tier-4)');
  });

  it('gives other buckets the free slots in rank order, then chart slots', () => {
    const colors = tierColors([{ key: 'booked' }, { key: 'hot' }, { key: 'maybe' }, { key: 'no' }, { key: 'wrong number' }]);
    expect(colors.get('hot')?.fill).toBe('var(--tier-1)');
    expect(colors.get('booked')?.fill).toBe('var(--tier-2)');
    expect(colors.get('maybe')?.fill).toBe('var(--tier-3)');
    expect(colors.get('no')?.fill).toBe('var(--tier-4)');
    expect(colors.get('wrong number')?.fill).toBe('var(--chart-1)');
  });

  it('folds names the way the backend does', () => {
    expect(foldTierName('NOT_INTERESTED')).toBe('not interested');
    expect(tierColor('not_interested').fill).toBe('var(--tier-4)');
  });

  it('folds a trailing "lead" away, as the backend does, and never to nothing', () => {
    expect(foldTierName('HOT Lead')).toBe('hot');
    expect(foldTierName('warm_leads')).toBe('warm');
    expect(foldTierName('Lead')).toBe('lead');
    expect(foldTierName('lead lost')).toBe('lead lost');
    expect(foldTierName('hotlead')).toBe('hotlead');
    expect(tierColor('HOT Lead').fill).toBe('var(--tier-1)');
  });
});

describe('tierColor', () => {
  const tiers = [{ key: 'booked' }, { key: 'maybe' }];

  it('colours a tier of the list by its rank', () => {
    expect(tierColor('booked', tiers).fill).toBe('var(--tier-1)');
    expect(tierColor('maybe', tiers).fill).toBe('var(--tier-2)');
  });

  it('gives a tier the list does not know the neutral colour, not the top slot', () => {
    // Slot 1 is the top tier's colour: an unknown tier drawn in it reads as the best bucket.
    expect(tierColor('stale bucket', tiers)).toEqual(UNBUCKETED_COLOR);
    expect(tierColor('stale bucket', tiers).fill).not.toBe('var(--tier-1)');
  });

  it('does not borrow a pinned slot the list has given to another tier', () => {
    // `warm` pins to slot 2, which this list gave to `maybe`.
    expect(tierColor('warm', tiers)).toEqual(UNBUCKETED_COLOR);
  });

  it('with no list, pins the temperature words and leaves every other name neutral', () => {
    expect(tierColor('hot').fill).toBe('var(--tier-1)');
    expect(tierColor('Cold').fill).toBe('var(--tier-3)');
    expect(tierColor('booked')).toEqual(UNBUCKETED_COLOR);
    expect(tierColor('booked', [])).toEqual(UNBUCKETED_COLOR);
  });
});
