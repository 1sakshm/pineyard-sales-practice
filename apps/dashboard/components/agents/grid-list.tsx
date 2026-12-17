'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';

/**
 * A list built from a shared grid template rather than a `<table>`.
 *
 * The header and every row are laid out by the *same* `columns` string,
 * declared once, so a column can never drift a pixel between the heading and
 * the thing it names. A `<td>` grid cannot do that, and it fights the two
 * things these rows need: a whole-row link, and a trailing control that is not
 * a cell of data.
 *
 * The roles are set explicitly, because dropping the table elements would
 * otherwise drop the semantics a screen reader uses to announce "column 3 of
 * 6". `grid`, not `table`: every list on this surface carries links, switches
 * or buttons inside its cells, and `table` is defined as static content — a
 * focusable element inside a `cell` is not something the table pattern
 * accounts for, and assistive technology handles it inconsistently. `grid` is
 * the pattern for exactly this. It also allows arrow-key cell navigation,
 * which is not implemented here; tab order reaches every control, so nothing
 * is unreachable, but a reader used to grid navigation gets tab order rather
 * than arrows.
 *
 * **The row is never itself the link.** Putting `role="row"` on an `<a>`
 * replaces the link role rather than adding to it: the row stops being
 * announced as a link and disappears from the screen reader's list of links,
 * which is one of the primary ways people navigate a page. So the link lives
 * inside the first cell — `RowLink` — and is stretched over the row with a
 * pseudo-element, which keeps the whole-row hit target *and* the link.
 */

export interface GridColumn {
  key: string;
  label: string;
  /** The accessible name for a column whose header is deliberately blank —
   *  an actions column still needs announcing as something. */
  srLabel?: string;
  /** Right-aligns the header and cells. For counts and timestamps, which are
   *  compared down the column and read better against a common edge. */
  align?: 'end';
}

export function GridList({
  columns,
  template,
  children,
  label,
}: {
  columns: GridColumn[];
  /** A `grid-template-columns` value shared by the header and every row. */
  template: string;
  children: ReactNode;
  label: string;
}) {
  return (
    <div
      role="grid"
      aria-label={label}
      className="overflow-hidden rounded-[var(--radius-lg)] border border-[var(--border)]"
    >
      <div role="rowgroup">
        <div
          role="row"
          style={{ gridTemplateColumns: template }}
          className="grid items-center gap-x-4 border-b border-[var(--border)] bg-[var(--surface)] px-4 py-2"
        >
          {columns.map((column) => (
            <span
              key={column.key}
              role="columnheader"
              className={`text-[11.5px] font-medium tracking-[0.06em] text-[var(--text-faint)] uppercase ${
                column.align === 'end' ? 'text-right' : ''
              }`}
            >
              {column.label || <span className="sr-only">{column.srLabel ?? 'Actions'}</span>}
            </span>
          ))}
        </div>
      </div>
      <div role="rowgroup">{children}</div>
    </div>
  );
}

/**
 * One row.
 *
 * `interactive` positions the row so a `RowLink` inside it can stretch to the
 * row's own bounds, and moves the hover feedback onto the row — a much larger
 * target than the name alone, and where a reader actually clicks.
 */
export function GridRow({
  template,
  children,
  interactive,
  className = '',
}: {
  template: string;
  children: ReactNode;
  interactive?: boolean;
  className?: string;
}) {
  return (
    <div
      role="row"
      style={{ gridTemplateColumns: template }}
      className={`grid items-center gap-x-4 border-b border-[var(--border)] px-4 py-2.5 last:border-b-0 ${
        interactive ? 'relative transition-colors hover:bg-[var(--surface)]' : ''
      } ${className}`}
    >
      {children}
    </div>
  );
}

/**
 * The link that makes a whole row navigable.
 *
 * A real `<a>` with its real role, stretched over the row by a pseudo-element
 * so the click target is the row while the accessible object is a link with
 * the row's name as its text.
 */
export function RowLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link
      href={href}
      className="truncate rounded-[var(--radius)] outline-[var(--accent)] after:absolute after:inset-0 after:content-[''] focus-visible:outline-2 focus-visible:outline-offset-2"
    >
      {children}
    </Link>
  );
}

export function GridCell({
  children,
  align,
  /** Lifts a control above a `RowLink`'s row-sized hit area, so it stays
   *  clickable in its own right. */
  raised,
  className = '',
}: {
  children: ReactNode;
  align?: 'end';
  raised?: boolean;
  className?: string;
}) {
  return (
    <span
      role="gridcell"
      className={`min-w-0 truncate text-[13px] ${align === 'end' ? 'text-right' : ''} ${
        raised ? 'relative z-10' : ''
      } ${className}`}
    >
      {children}
    </span>
  );
}

/**
 * What a list shows when it has run out of rows.
 *
 * Deliberately distinct from an error state. "This agent has no documents" and
 * "we could not reach the platform" are different claims, and a UI that says
 * the first when it means the second tells the reader their agent knows
 * nothing when it may know a great deal.
 */
export function EmptyRow({ children }: { children: ReactNode }) {
  return (
    <p className="px-4 py-10 text-center text-[13px] text-[var(--text-faint)]">{children}</p>
  );
}
