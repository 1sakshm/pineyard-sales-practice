import { describe, expect, it } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useNumberTable } from '@/app/(dash)/settings/phone-numbers/use-number-table';

interface Row {
  id: string;
  did: string;
  rented_at: string | null;
  price: number;
}

const ROWS: Row[] = [
  { id: 'b', did: '+91 22 0000 0002', rented_at: '2026-02-01T00:00:00.000Z', price: 300 },
  { id: 'a', did: '+91 22 0000 0001', rented_at: null, price: 500 },
  { id: 'c', did: '+91 80 0000 0003', rented_at: '2026-01-01T00:00:00.000Z', price: 100 },
];

const COLUMNS = {
  did: (row: Row) => row.did,
  rented_at: (row: Row) => row.rented_at,
  price: (row: Row) => row.price,
};

function setup(rows: Row[] = ROWS, filter?: (row: Row) => boolean) {
  return renderHook(
    ({ rows: current }) =>
      useNumberTable(current, {
        columns: COLUMNS,
        defaultSort: { key: 'did', dir: 'asc' },
        filter,
      }),
    { initialProps: { rows } },
  );
}

const ids = (rows: Row[]) => rows.map((row) => row.id);

describe('useNumberTable', () => {
  it('sorts by the default column, and flips when the active column is clicked again', () => {
    const { result } = setup();
    expect(ids(result.current.rows)).toEqual(['a', 'b', 'c']);
    expect(result.current.sort).toEqual({ key: 'did', dir: 'asc' });

    act(() => result.current.toggleSort('did'));
    expect(ids(result.current.rows)).toEqual(['c', 'b', 'a']);
    expect(result.current.sort).toEqual({ key: 'did', dir: 'desc' });
  });

  it('starts a newly chosen column ascending and sorts numbers as numbers', () => {
    const { result } = setup();
    act(() => result.current.toggleSort('price'));
    expect(ids(result.current.rows)).toEqual(['c', 'b', 'a']);
    act(() => result.current.toggleSort('price'));
    expect(ids(result.current.rows)).toEqual(['a', 'b', 'c']);
  });

  it('puts nulls last in both directions', () => {
    const { result } = setup();
    act(() => result.current.toggleSort('rented_at'));
    expect(ids(result.current.rows)).toEqual(['c', 'b', 'a']);
    act(() => result.current.toggleSort('rented_at'));
    expect(ids(result.current.rows)).toEqual(['b', 'c', 'a']);
  });

  it('searches the number with spaces and + ignored on both sides', () => {
    const { result } = setup();
    act(() => result.current.setQuery('9180'));
    expect(ids(result.current.rows)).toEqual(['c']);
    act(() => result.current.setQuery('+91 22'));
    expect(ids(result.current.rows)).toEqual(['a', 'b']);
    act(() => result.current.setQuery('   '));
    expect(ids(result.current.rows)).toEqual(['a', 'b', 'c']);
  });

  it('applies an extra filter alongside the search', () => {
    const { result } = setup(ROWS, (row) => row.price > 200);
    expect(ids(result.current.rows)).toEqual(['a', 'b']);
  });

  it('select-all takes only the rows on screen, and a second press clears them', () => {
    const { result } = setup();
    act(() => result.current.setQuery('9122'));
    act(() => result.current.toggleAll());
    expect([...result.current.selected].sort()).toEqual(['a', 'b']);
    expect(result.current.allSelected).toBe(true);

    act(() => result.current.toggleAll());
    expect(result.current.selected.size).toBe(0);
  });

  it('select-all adds to a partial selection rather than replacing it', () => {
    const { result } = setup();
    act(() => result.current.toggle('c'));
    act(() => result.current.setQuery('9122'));
    expect(result.current.someSelected).toBe(false);
    act(() => result.current.toggle('a'));
    expect(result.current.someSelected).toBe(true);
    act(() => result.current.toggleAll());
    expect([...result.current.selected].sort()).toEqual(['a', 'b', 'c']);
  });

  it('toggles one id and clears', () => {
    const { result } = setup();
    act(() => result.current.toggle('a'));
    expect(result.current.selected.has('a')).toBe(true);
    act(() => result.current.toggle('a'));
    expect(result.current.selected.has('a')).toBe(false);
    act(() => result.current.toggle('b'));
    act(() => result.current.clear());
    expect(result.current.selected.size).toBe(0);
  });

  it('drops selected ids that a refresh removed', () => {
    const { result, rerender } = setup();
    act(() => result.current.toggle('a'));
    act(() => result.current.toggle('b'));
    rerender({ rows: ROWS.filter((row) => row.id !== 'a') });
    expect([...result.current.selected]).toEqual(['b']);
  });

  it('does not re-tick a number that left and later came back', () => {
    const { result, rerender } = setup();
    act(() => result.current.toggle('a'));
    rerender({ rows: ROWS.filter((row) => row.id !== 'a') });
    rerender({ rows: [...ROWS] });
    expect(result.current.selected.has('a')).toBe(false);
  });

  it('counts ticked rows the search hides', () => {
    const { result } = setup();
    act(() => result.current.toggleAll());
    act(() => result.current.setQuery('9180'));
    expect(result.current.hiddenSelected).toBe(2);
  });
});
