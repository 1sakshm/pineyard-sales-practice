import { describe, expect, it } from 'vitest';
import {
  MAX_DEPTH,
  MAX_LEAVES,
  flattenSample,
  isEmptyValue,
  previewValue,
} from '@/lib/lead-intake/flatten';

/**
 * The field list's source: every leaf of a sample as a path the mapping can
 * name. The paths have to be exactly the ones the backend reads — dot
 * segments, array indexes as numbers — or a click on a field saves a path that
 * finds nothing.
 */

describe('flattenSample', () => {
  it('names nested keys with dots and array entries by index', () => {
    const { leaves, truncated } = flattenSample({
      Current: { Phone: '+91-9000000001', Tags: ['a', 'b'] },
      items: [{ phone: '1' }],
    });
    expect(leaves.map((l) => l.path)).toEqual([
      'Current.Phone',
      'Current.Tags',
      'Current.Tags.0',
      'Current.Tags.1',
      'items.0.phone',
    ]);
    expect(leaves[0].value).toBe('+91-9000000001');
    expect(truncated).toBe(false);
  });

  it('keeps null and empty containers as leaves, so an empty field can still be chosen', () => {
    const { leaves } = flattenSample({ Mobile: null, Notes: {}, List: [], Blank: '' });
    expect(leaves).toEqual([
      { path: 'Mobile', value: null },
      { path: 'Notes', value: {} },
      { path: 'List', value: [] },
      { path: 'Blank', value: '' },
    ]);
  });

  // The Tags slot takes a whole list, keeping every string in it. Offered only
  // entry by entry, a CRM's `tags: ["website", "hot"]` could be mapped as
  // `tags.0` at best, and every tag after the first was lost.
  it('offers a list holding a string as a field of its own, ahead of its entries', () => {
    const { leaves } = flattenSample({ tags: ['website', 'hot'] });
    expect(leaves).toEqual([
      { path: 'tags', value: ['website', 'hot'] },
      { path: 'tags.0', value: 'website' },
      { path: 'tags.1', value: 'hot' },
    ]);
  });

  it('does not offer a list whole when no slot could use it', () => {
    const { leaves } = flattenSample({ scores: [1, 2], items: [{ phone: '1' }] });
    expect(leaves.map((l) => l.path)).toEqual(['scores.0', 'scores.1', 'items.0.phone']);
  });

  it('skips keys containing a dot, which a path cannot name', () => {
    const { leaves } = flattenSample({ 'a.b': 1, ok: 2 });
    expect(leaves.map((l) => l.path)).toEqual(['ok']);
  });

  it('gives a scalar body nothing to name', () => {
    expect(flattenSample('hello').leaves).toEqual([]);
    expect(flattenSample(null).leaves).toEqual([]);
  });

  it('stops descending at the depth cap', () => {
    let deep: Record<string, unknown> = { v: 'end' };
    for (let i = 0; i < MAX_DEPTH + 3; i += 1) deep = { n: deep };
    const { leaves } = flattenSample(deep);
    expect(leaves).toHaveLength(1);
    expect(leaves[0].path.split('.')).toHaveLength(MAX_DEPTH);
  });

  it('stops at the leaf cap and says so', () => {
    const big: Record<string, number> = {};
    for (let i = 0; i < MAX_LEAVES + 50; i += 1) big[`k${i}`] = i;
    const { leaves, truncated } = flattenSample(big);
    expect(leaves).toHaveLength(MAX_LEAVES);
    expect(truncated).toBe(true);
  });
});

describe('isEmptyValue', () => {
  // The backend's `isEmpty` exactly: an `is empty` skip rule on a field
  // holding `[]` or `{}` does not match there, so it must not read as empty
  // here either, or the list files it under "empty" and the rule surprises.
  it('treats null and blank strings as empty, and nothing else', () => {
    expect(isEmptyValue(null)).toBe(true);
    expect(isEmptyValue(undefined)).toBe(true);
    expect(isEmptyValue('   ')).toBe(true);
    expect(isEmptyValue([])).toBe(false);
    expect(isEmptyValue({})).toBe(false);
    expect(isEmptyValue('0')).toBe(false);
    expect(isEmptyValue(0)).toBe(false);
    expect(isEmptyValue(false)).toBe(false);
  });
});

describe('previewValue', () => {
  it('prints strings bare, other scalars as JSON, and truncates long ones', () => {
    expect(previewValue('Test Person')).toBe('Test Person');
    expect(previewValue(42)).toBe('42');
    expect(previewValue(null)).toBe('null');
    expect(previewValue([])).toBe('[]');
    const long = 'x'.repeat(100);
    const shown = previewValue(long);
    expect(shown.length).toBeLessThanOrEqual(60);
    expect(shown.endsWith('…')).toBe(true);
  });
});
