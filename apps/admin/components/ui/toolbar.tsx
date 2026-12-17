import Link from 'next/link';

/**
 * The band between a listing's title and its rows.
 *
 * One row, always in the same order — search, then filters, then whatever
 * clears them. Filters live in the URL rather than in component state, so a
 * filtered listing is a page staff can paste to each other and a browser Back
 * returns to the view they were reading, not to an unfiltered one.
 */
export function TableToolbar({ children }: { children: React.ReactNode }) {
  return (
    <div className="mb-3 flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
      {children}
    </div>
  );
}

export interface FilterOption {
  key: string;
  label: string;
  /** Rendered beside the label when known. A filter that cannot say how many it
   *  will match is still worth offering; one that can should. */
  count?: number;
}

/**
 * A set of mutually exclusive filters, as links.
 *
 * Links rather than buttons because each one is a real address. `aria-current`
 * marks the active one, and the active state is carried by fill *and* weight,
 * so it survives being read without colour.
 */
export function FilterTabs({
  options,
  active,
  href,
  label,
}: {
  options: readonly FilterOption[];
  active: string;
  href: (key: string) => string;
  /** What the set filters, for readers who reach it out of context. */
  label: string;
}) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap items-center gap-1">
      {options.map((option) => {
        const current = option.key === active;

        return (
          <Link
            key={option.key}
            href={href(option.key)}
            aria-current={current ? 'true' : undefined}
            className={`rounded-[var(--radius-sm)] px-2.5 py-1 text-[13px] transition-colors duration-[var(--dur-fast)] ease-[var(--ease)] ${
              current
                ? 'bg-[var(--accent-soft)] font-medium text-[var(--accent)]'
                : 'text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]'
            }`}
          >
            {option.label}
            {option.count === undefined ? null : (
              <span className="ml-1.5 tabular-nums opacity-70">{option.count}</span>
            )}
          </Link>
        );
      })}
    </div>
  );
}

/**
 * The way back to the unfiltered listing.
 *
 * Rendered only when something is actually filtered. A permanent "Clear" on an
 * unfiltered table is a control that does nothing, and a control that does
 * nothing teaches the reader to stop trusting the ones that do.
 */
export function ClearFilters({ href, children = 'Clear filters' }: { href: string; children?: string }) {
  return (
    <Link
      href={href}
      className="rounded-[var(--radius-sm)] px-2 py-1 text-[13px] text-[var(--accent)] hover:underline"
    >
      {children}
    </Link>
  );
}

/** A caveat about the rows below — a capped picker, an unreconciled mirror.
 *  Stated above the data it qualifies, because a reader who has already drawn a
 *  conclusion from the table will not go looking for a footnote. */
export function ToolbarNote({ children }: { children: React.ReactNode }) {
  return (
    <p className="mb-3 rounded-[var(--radius)] border border-[var(--warning)]/30 bg-[var(--warning-soft)] px-3 py-2 text-[12.5px] text-[var(--warning)]">
      {children}
    </p>
  );
}
