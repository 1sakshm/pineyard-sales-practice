/**
 * The table shell every listing uses.
 *
 * Dense by design: this console is read by people scanning for one row among
 * hundreds, and whitespace that flatters a marketing page costs them scrolling.
 * Structure comes from 1px rules rather than from fills or shadows — the header
 * rule is the heavier one, so the head reads as a head without a second colour.
 * The wrapper scrolls horizontally on its own so a wide table never makes the
 * page scroll sideways.
 */
export function TableFrame({ children }: { children: React.ReactNode }) {
  return (
    <div className="overflow-x-auto rounded-[var(--radius-lg)] border border-[var(--border)]">
      <table className="w-full border-collapse text-[13px]">{children}</table>
    </div>
  );
}

/**
 * A body row.
 *
 * `focus-within` as well as `hover`: a row whose only affordance is a select or
 * a button is reached by keyboard as often as by mouse here, and a row that
 * highlights for one and not the other loses its place on screen.
 */
export function Tr({ children }: { children: React.ReactNode }) {
  return (
    <tr className="transition-colors duration-[var(--dur-fast)] ease-[var(--ease)] hover:bg-[var(--surface)] focus-within:bg-[var(--surface)]">
      {children}
    </tr>
  );
}

export function Th({
  children,
  align = 'left',
  ariaSort,
}: {
  children: React.ReactNode;
  align?: 'left' | 'right';
  /** Set only on a sortable column — see `SortableTh`. */
  ariaSort?: 'ascending' | 'descending' | 'none';
}) {
  return (
    <th
      scope="col"
      aria-sort={ariaSort}
      className={`whitespace-nowrap border-b border-[var(--border-strong)] bg-[var(--surface)] px-3 py-2.5 text-[11.5px] font-semibold tracking-[0.04em] text-[var(--text-muted)] uppercase ${
        align === 'right' ? 'text-right' : 'text-left'
      }`}
    >
      {children}
    </th>
  );
}

export function Td({
  children,
  align = 'left',
  className = '',
}: {
  children: React.ReactNode;
  align?: 'left' | 'right';
  className?: string;
}) {
  return (
    <td
      // Quantities are right-aligned and set in tabular figures, so a column of
      // numbers can be compared by eye down its own edge rather than read one
      // at a time.
      className={`border-b border-[var(--border)] px-3 py-2 align-top ${
        align === 'right' ? 'text-right tabular-nums' : ''
      } ${className}`}
    >
      {children}
    </td>
  );
}
