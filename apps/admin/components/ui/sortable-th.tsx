import Link from 'next/link';
import { formatSort, nextSort, type SortDirection, type SortState } from '@/lib/sort';
import { Th } from './table';

/**
 * A column header that sorts the listing, as a link.
 *
 * A link for the same reason the filter tabs are: each order is a real
 * address. `aria-sort` sits on the header cell, where assistive technology
 * reads it, and the arrow beside the label says the same thing to everyone
 * else — the active column is never marked by colour alone.
 */
export function SortableTh<K extends string>({
  column,
  sort,
  href,
  firstDir = 'asc',
  align = 'left',
  children,
}: {
  column: K;
  sort: SortState<K> | null;
  /** The address for a `?sort=` value. */
  href: (sort: string) => string;
  /** The direction a first click asks for. */
  firstDir?: SortDirection;
  align?: 'left' | 'right';
  children: string;
}) {
  const active = sort?.key === column ? sort.dir : null;
  const next = nextSort(sort, column, firstDir);

  return (
    <Th
      align={align}
      ariaSort={active === 'asc' ? 'ascending' : active === 'desc' ? 'descending' : 'none'}
    >
      <Link
        href={href(formatSort(next))}
        className={`inline-flex items-center gap-1 hover:text-[var(--text)] ${
          active ? 'text-[var(--text)]' : ''
        }`}
      >
        {children}
        <span aria-hidden="true" className={active ? '' : 'opacity-40'}>
          {active === 'asc' ? '↑' : active === 'desc' ? '↓' : '↕'}
        </span>
        <span className="sr-only">
          {`, sort ${next.dir === 'asc' ? 'ascending' : 'descending'}`}
        </span>
      </Link>
    </Th>
  );
}
