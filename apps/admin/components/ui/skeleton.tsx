/**
 * The shape of what is coming.
 *
 * Sized to the real thing rather than to a generic block: the point of a
 * skeleton is that the page does not move when the data lands. A pulse that
 * settles into a different layout is worse than a blank screen, because the
 * reader has already started reading.
 *
 * The pulse is decoration and stops under `prefers-reduced-motion` — the
 * skeleton still communicates by occupying the space.
 */
export function Skeleton({
  className = '',
  style,
}: {
  className?: string;
  style?: React.CSSProperties;
}) {
  return (
    <span
      aria-hidden
      style={style}
      className={`block animate-pulse rounded-[var(--radius-sm)] bg-[var(--surface-hover)] ${className}`}
    />
  );
}

/** A table's frame with placeholder rows at the row height it will use. */
export function TableSkeleton({ columns, rows = 8 }: { columns: number; rows?: number }) {
  return (
    <div
      role="status"
      aria-busy="true"
      className="overflow-hidden rounded-[var(--radius-lg)] border border-[var(--border)]"
    >
      <span className="sr-only">Loading rows…</span>
      <div className="flex gap-4 border-b border-[var(--border-strong)] bg-[var(--surface)] px-3 py-2.5">
        {Array.from({ length: columns }, (_, i) => (
          <Skeleton key={i} className="h-3 flex-1" />
        ))}
      </div>
      {Array.from({ length: rows }, (_, row) => (
        <div key={row} className="flex gap-4 border-b border-[var(--border)] px-3 py-[11px]">
          {Array.from({ length: columns }, (_, col) => (
            <div key={col} className="flex-1">
              {/* Uneven widths, because a grid of identical bars reads as a
                  rendering fault rather than as data on its way. Derived from
                  the cell's position, not from Math.random(): these render on
                  the server and again on the client, and the two must agree. */}
              <Skeleton
                className="h-3.5"
                style={{ width: `${55 + ((row * 7 + col * 13) % 5) * 10}%` }}
              />
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

/** The header a page paints before its data arrives, at the header's real
 *  height so the table below it does not shift down. */
export function PageHeaderSkeleton({ withAction = true }: { withAction?: boolean }) {
  return (
    <div className="mb-5 flex items-start justify-between gap-4">
      <div className="flex-1">
        <Skeleton className="h-4 w-[160px]" />
        <Skeleton className="mt-2 h-3 w-[320px] max-w-full" />
      </div>
      {withAction ? <Skeleton className="h-9 w-[220px]" /> : null}
    </div>
  );
}

/**
 * A form's frame, at the height its fieldsets will occupy.
 *
 * The same rule the table skeleton follows: the point is that the page does not
 * move when the data lands, and a form whose pickers arrive taller than their
 * placeholder pushes the submit button out from under the cursor.
 */
export function FormSkeleton({ blocks = 2 }: { blocks?: number }) {
  return (
    <div className="space-y-5">
      {Array.from({ length: blocks }).map((_, block) => (
        <div key={block} className="rounded-[var(--radius-lg)] border border-[var(--border)] p-4">
          <Skeleton className="h-3.5 w-[120px]" />
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <div>
              <Skeleton className="h-2.5 w-[80px]" />
              <Skeleton className="mt-1.5 h-9 w-full" />
            </div>
            <div>
              <Skeleton className="h-2.5 w-[80px]" />
              <Skeleton className="mt-1.5 h-9 w-full" />
            </div>
          </div>
        </div>
      ))}
      <Skeleton className="h-9 w-[96px]" />
    </div>
  );
}
