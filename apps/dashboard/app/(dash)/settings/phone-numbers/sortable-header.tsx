'use client';

import { ArrowDown, ArrowUp, ChevronsUpDown } from 'lucide-react';
import type { SortState } from './use-number-table';

/** The header class every phone-number table already used, kept in one place. */
export const HEADER_CELL =
  'px-3.5 py-2 text-[11.5px] font-medium uppercase tracking-[0.06em] text-[var(--text-faint)]';

/**
 * A column header that sorts its table.
 *
 * A real button inside the `<th>`, so it is reachable by keyboard, and
 * `aria-sort` on the cell itself — that is where assistive technology reads it.
 * The direction is drawn as an arrow and also said by `aria-sort`; the
 * unsorted columns carry a faint double chevron so the reader can see which
 * headers are controls at all.
 */
export function SortableHeader<K extends string>({
  label,
  sortKey,
  sort,
  onSort,
  className = '',
}: {
  label: string;
  sortKey: K;
  sort: SortState<K>;
  onSort: (key: K) => void;
  className?: string;
}) {
  const active = sort.key === sortKey;
  const Icon = !active ? ChevronsUpDown : sort.dir === 'asc' ? ArrowUp : ArrowDown;

  return (
    <th
      scope="col"
      aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
      className={`${HEADER_CELL} ${className}`}
    >
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        className={`-mx-1 inline-flex items-center gap-1 rounded-[var(--radius)] px-1 uppercase tracking-[0.06em] hover:text-[var(--text)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--accent)] ${
          active ? 'text-[var(--text)]' : ''
        }`}
      >
        {label}
        <Icon aria-hidden size={12} className={active ? '' : 'opacity-60'} />
      </button>
    </th>
  );
}
