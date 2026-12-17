import { describe, expect, it } from 'vitest';
import {
  MAX_CAMPAIGN_PHONE_NUMBERS,
  insert,
  insertMany,
  move,
  removeAt,
} from '@/lib/campaigns/number-rotation';

/**
 * The order numbers are dialled in.
 *
 * The list order **is** the rotation, so every one of these is a change to
 * which phone rings from which caller id. They are pure and they never mutate
 * the array they were given: the picker renders the value it was handed, and a
 * helper that edited it in place would move a row before React had been told.
 */

const LIST = ['a', 'b', 'c'];

describe('move', () => {
  it('swaps with the neighbour', () => {
    expect(move(LIST, 1, -1)).toEqual(['b', 'a', 'c']);
    expect(move(LIST, 1, 1)).toEqual(['a', 'c', 'b']);
  });

  it('does nothing past either end', () => {
    // The arrows are disabled at the ends; this is the same rule stated where
    // a keyboard or a stale render cannot get around it.
    expect(move(LIST, 0, -1)).toEqual(LIST);
    expect(move(LIST, 2, 1)).toEqual(LIST);
  });

  it('does nothing for an index that is not there', () => {
    expect(move(LIST, 9, -1)).toEqual(LIST);
    expect(move(LIST, -1, 1)).toEqual(LIST);
  });

  it('leaves the original alone', () => {
    const original = [...LIST];
    move(original, 1, 1);
    expect(original).toEqual(LIST);
  });
});

describe('insert', () => {
  it('appends, because the end of the list is the end of the rotation', () => {
    expect(insert(LIST, 'd')).toEqual(['a', 'b', 'c', 'd']);
  });

  it('refuses a duplicate', () => {
    // A number twice in the rotation would take two turns in three, which is
    // not something the control can express and nobody would have asked for.
    expect(insert(LIST, 'b')).toEqual(LIST);
  });

  it('refuses to grow past the cap', () => {
    const full = Array.from({ length: MAX_CAMPAIGN_PHONE_NUMBERS }, (_, i) => `n${i}`);
    expect(insert(full, 'one-more')).toEqual(full);
  });

  it('ignores an empty id', () => {
    // The add control's placeholder option carries an empty value.
    expect(insert(LIST, '')).toEqual(LIST);
  });
});

describe('insertMany', () => {
  it('appends in the order given, skipping duplicates and blanks', () => {
    expect(insertMany(['a'], ['b', 'a', '', 'c'])).toEqual(['a', 'b', 'c']);
  });

  it('stops at the cap', () => {
    const full = Array.from({ length: MAX_CAMPAIGN_PHONE_NUMBERS - 1 }, (_, i) => `n${i}`);
    expect(insertMany(full, ['x', 'y'])).toEqual([...full, 'x']);
  });
});

describe('removeAt', () => {
  it('drops one row', () => {
    expect(removeAt(LIST, 1)).toEqual(['a', 'c']);
  });

  it('does nothing for an index that is not there', () => {
    expect(removeAt(LIST, 5)).toEqual(LIST);
  });
});
