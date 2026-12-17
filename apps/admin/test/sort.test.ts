import { describe, expect, it } from 'vitest';
import { formatSort, nextSort, parseSort, sortRows, timeOf } from '@/lib/sort';

const KEYS = ['number', 'renewal'] as const;

describe('parseSort', () => {
  it('reads ascending and descending', () => {
    expect(parseSort('number', KEYS)).toEqual({ key: 'number', dir: 'asc' });
    expect(parseSort('-renewal', KEYS)).toEqual({ key: 'renewal', dir: 'desc' });
  });

  it('treats an unknown or missing column as no sort', () => {
    expect(parseSort('price', KEYS)).toBeNull();
    expect(parseSort('-', KEYS)).toBeNull();
    expect(parseSort(undefined, KEYS)).toBeNull();
  });

  it('round-trips through formatSort', () => {
    expect(formatSort({ key: 'renewal', dir: 'desc' })).toBe('-renewal');
    expect(formatSort({ key: 'number', dir: 'asc' })).toBe('number');
  });
});

describe('nextSort', () => {
  it('flips the active column and starts others at their own direction', () => {
    expect(nextSort({ key: 'number', dir: 'asc' }, 'number')).toEqual({ key: 'number', dir: 'desc' });
    expect(nextSort({ key: 'number', dir: 'desc' }, 'number')).toEqual({ key: 'number', dir: 'asc' });
    expect(nextSort({ key: 'number', dir: 'asc' }, 'renewal', 'desc')).toEqual({
      key: 'renewal',
      dir: 'desc',
    });
    expect(nextSort(null, 'number')).toEqual({ key: 'number', dir: 'asc' });
  });
});

describe('sortRows', () => {
  const rows = [
    { did: '+91 10', at: '2026-03-01T00:00:00Z' },
    { did: '+91 2', at: null },
    { did: '+91 3', at: '2026-01-01T00:00:00Z' },
  ];
  const columns = { number: (r: (typeof rows)[number]) => r.did, renewal: (r: (typeof rows)[number]) => timeOf(r.at) };

  it('keeps the API order with no sort, without mutating the input', () => {
    const sorted = sortRows(rows, null, columns);
    expect(sorted).toEqual(rows);
    expect(sorted).not.toBe(rows);
  });

  it('compares numbers inside strings numerically', () => {
    expect(sortRows(rows, { key: 'number', dir: 'asc' }, columns).map((r) => r.did)).toEqual([
      '+91 2',
      '+91 3',
      '+91 10',
    ]);
    expect(sortRows(rows, { key: 'number', dir: 'desc' }, columns).map((r) => r.did)).toEqual([
      '+91 10',
      '+91 3',
      '+91 2',
    ]);
  });

  it('puts nulls last in both directions', () => {
    expect(sortRows(rows, { key: 'renewal', dir: 'asc' }, columns).map((r) => r.did)).toEqual([
      '+91 3',
      '+91 10',
      '+91 2',
    ]);
    expect(sortRows(rows, { key: 'renewal', dir: 'desc' }, columns).map((r) => r.did)).toEqual([
      '+91 10',
      '+91 3',
      '+91 2',
    ]);
  });
});

describe('timeOf', () => {
  it('is null for missing or unparseable timestamps', () => {
    expect(timeOf(null)).toBeNull();
    expect(timeOf('not a date')).toBeNull();
    expect(timeOf('2026-01-01T00:00:00Z')).toBe(Date.UTC(2026, 0, 1));
  });
});
