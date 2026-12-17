'use client';

import { useState } from 'react';

/**
 * Sort, search and selection for the three phone-number tables.
 *
 * Client-side on purpose: a workspace holds tens of numbers and the pool a few
 * hundred, so every list arrives whole and there is nothing a server sort would
 * add but a round trip per click.
 */

export type SortDir = 'asc' | 'desc';
/** `bigint` for credit amounts, compared exactly in `lib/credits.ts` units. */
export type SortValue = string | number | bigint | null;

export interface SortState<K extends string> {
  key: K;
  dir: SortDir;
}

/** Spaces, `+`, dashes and brackets carry no meaning in a number someone types. */
export function normaliseDid(value: string): string {
  return value.replace(/[\s+\-()]/g, '');
}

function compare(a: SortValue, b: SortValue, dir: SortDir): number {
  // Nulls last in both directions: flipping the sort must not move "Not set"
  // rows to the top, where they would bury every row that has a value.
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;

  let order: number;
  if (typeof a === 'bigint' && typeof b === 'bigint') order = a < b ? -1 : a > b ? 1 : 0;
  else if (typeof a === 'number' && typeof b === 'number') order = a - b;
  else order = String(a).localeCompare(String(b), undefined, { numeric: true });
  return dir === 'asc' ? order : -order;
}

export function useNumberTable<T extends { id: string; did: string }, K extends string>(
  rows: T[],
  {
    columns,
    defaultSort,
    filter,
    searchText,
  }: {
    columns: Record<K, (row: T) => SortValue>;
    defaultSort: SortState<NoInfer<K>>;
    /** An extra predicate beside the search, such as a status filter. */
    filter?: (row: T) => boolean;
    /**
     * What the search box matches against, when it is more than the number —
     * the campaigns and agents using it, say. Absent, the number alone.
     */
    searchText?: (row: T) => string;
  },
) {
  const [sort, setSort] = useState<SortState<K>>(defaultSort);
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<Set<string>>(() => new Set());

  // Recomputed per render rather than memoised: the lists are small, and the
  // caller's `columns` and `filter` are inline literals that would defeat a
  // memo anyway. Array.prototype.sort is stable, so ties keep the server's order.
  // Lower-cased as well as stripped of the characters a typed number carries:
  // a search for "winback" has to find "Winback", and the stripping is
  // harmless on a name.
  const needle = normaliseDid(query.trim()).toLowerCase();
  const read = columns[sort.key];
  const visible = rows
    .filter((row) =>
      needle ? normaliseDid(searchText?.(row) ?? row.did).toLowerCase().includes(needle) : true,
    )
    .filter((row) => (filter ? filter(row) : true))
    .sort((a, b) => compare(read(a), read(b), sort.dir));

  // A refresh after a release removes rows; a selection still naming them
  // would count numbers that are no longer on the page and send them again.
  // Derived rather than pruned in an effect, so there is no render in which
  // the count includes a number that has gone.
  const present = new Set(rows.map((row) => row.id));
  const selected = new Set([...picked].filter((id) => present.has(id)));

  // And pruned for real when the rows change — React's adjust-state-during-
  // render pattern, not an effect — so a number that leaves and later comes
  // back (released, then rented again) is not silently ticked again.
  const [seenRows, setSeenRows] = useState(rows);
  if (seenRows !== rows) {
    setSeenRows(rows);
    if (selected.size !== picked.size) setPicked(selected);
  }

  const toggleSort = (key: K) => {
    setSort((current) =>
      current.key === key
        ? { key, dir: current.dir === 'asc' ? 'desc' : 'asc' }
        : { key, dir: 'asc' },
    );
  };

  const toggle = (id: string) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setPicked(next);
  };

  const visibleIds = visible.map((row) => row.id);
  const selectedVisible = visibleIds.filter((id) => selected.has(id)).length;
  const allSelected = visibleIds.length > 0 && selectedVisible === visibleIds.length;
  const someSelected = selectedVisible > 0 && !allSelected;
  /** Ticked rows the current search or filter hides — still acted on, so the
   *  count has to say they exist. */
  const hiddenSelected = selected.size - selectedVisible;

  /**
   * Select-all acts on the rows on screen, never on rows a search has hidden —
   * "release all" under a search for one prefix must not take the rest too.
   * With every shown row ticked it unticks them; otherwise it adds them to
   * whatever was already ticked.
   */
  const toggleAll = () => {
    const next = new Set(selected);
    for (const id of visibleIds) {
      if (allSelected) next.delete(id);
      else next.add(id);
    }
    setPicked(next);
  };

  const clear = () => setPicked(new Set());

  return {
    rows: visible,
    sort,
    toggleSort,
    query,
    setQuery,
    selected,
    toggle,
    toggleAll,
    clear,
    allSelected,
    someSelected,
    hiddenSelected,
  };
}
