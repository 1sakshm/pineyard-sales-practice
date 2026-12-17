/**
 * Column sorting for the listings whose endpoint returns everything at once.
 *
 * The same reasoning as `lib/paginate`: the whole set is in hand, so sorting it
 * here sorts every row rather than the visible page. The order lives in the
 * URL as `?sort=<column>` (ascending) or `?sort=-<column>` (descending), so a
 * sorted listing is a page staff can paste to each other like a filtered one.
 */

export type SortDirection = 'asc' | 'desc';

export interface SortState<K extends string> {
  key: K;
  dir: SortDirection;
}

/** A column's sortable value. `null` is "not set", and always sorts last. */
export type SortValue = string | number | null;

/**
 * Reads `?sort=`. A column this listing does not sort by is no sort at all
 * rather than an error: a stale or hand-edited link lands on the default order.
 */
export function parseSort<K extends string>(
  raw: string | undefined,
  keys: readonly K[],
): SortState<K> | null {
  if (!raw) return null;
  const dir: SortDirection = raw.startsWith('-') ? 'desc' : 'asc';
  const key = (dir === 'desc' ? raw.slice(1) : raw) as K;
  return keys.includes(key) ? { key, dir } : null;
}

export function formatSort<K extends string>(sort: SortState<K>): string {
  return sort.dir === 'desc' ? `-${sort.key}` : sort.key;
}

/**
 * What clicking a column header asks for. The active column flips; any other
 * column starts at its own first direction — a date column is usually wanted
 * newest first, a number column in order.
 */
export function nextSort<K extends string>(
  current: SortState<K> | null,
  key: K,
  firstDir: SortDirection = 'asc',
): SortState<K> {
  if (current?.key === key) return { key, dir: current.dir === 'asc' ? 'desc' : 'asc' };
  return { key, dir: firstDir };
}

/**
 * A copy of `rows` in the requested order. Nulls sort last in both
 * directions — a column of "Not set" rows ahead of the real dates is a page of
 * nothing to read. Strings compare numerically (`+91 2` before `+91 10`), and
 * ties keep the API's order, since `Array.prototype.sort` is stable.
 */
export function sortRows<T, K extends string>(
  rows: readonly T[],
  sort: SortState<K> | null,
  columns: Record<K, (row: T) => SortValue>,
): T[] {
  if (!sort) return [...rows];
  const value = columns[sort.key];
  const sign = sort.dir === 'asc' ? 1 : -1;

  return [...rows].sort((a, b) => {
    const left = value(a);
    const right = value(b);
    if (left === null && right === null) return 0;
    if (left === null) return 1;
    if (right === null) return -1;
    if (typeof left === 'number' && typeof right === 'number') return (left - right) * sign;
    return String(left).localeCompare(String(right), undefined, { numeric: true }) * sign;
  });
}

/** An ISO timestamp as a sortable number; unparseable or missing is `null`. */
export function timeOf(iso: string | null): number | null {
  if (!iso) return null;
  const at = new Date(iso).getTime();
  return Number.isFinite(at) ? at : null;
}
