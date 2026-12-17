import Link from 'next/link';

/**
 * Page links for a listing.
 *
 * The counts are stated rather than implied ("26–50 of 1,284"): staff act on
 * what a filter matched as often as on the rows themselves, so the total is
 * part of the answer, not decoration.
 */
export function Pagination({
  page,
  limit,
  total,
  basePath,
  params = {},
}: {
  page: number;
  limit: number;
  total: number;
  basePath: string;
  params?: Record<string, string | undefined>;
}) {
  const pages = Math.max(1, Math.ceil(total / limit));
  // A stale link can ask for page 40 of a list that now has one page. The API
  // answers that with an empty `items` rather than an error, which is right —
  // but the range read off the requested page then says "976–3 of 3". Clamped,
  // so the summary describes rows that could exist.
  const current = Math.min(page, pages);
  const beyond = page > pages;
  const first = total === 0 ? 0 : (current - 1) * limit + 1;
  const last = Math.min(current * limit, total);

  function href(target: number): string {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value) query.set(key, value);
    }
    if (target > 1) query.set('page', String(target));

    const suffix = query.toString();
    return suffix ? `${basePath}?${suffix}` : basePath;
  }

  const linkClass =
    'rounded-[var(--radius)] border border-[var(--border-control)] px-2.5 py-1 text-[13px] hover:bg-[var(--surface-hover)]';

  return (
    <div className="mt-3 flex items-center justify-between">
      <p className="text-[12.5px] text-[var(--text-muted)] tabular-nums">
        {total === 0
          ? 'No rows'
          : beyond
            ? `No rows on page ${page}. ${total} in all.`
            : `${first}–${last} of ${total}`}
      </p>

      <div className="flex items-center gap-2">
        {/* Rendered as text, not as a disabled link: a control that looks
            clickable and is not reads as a fault in the page. */}
        {page > 1 ? (
          // From past the end, "Previous" goes to the last real page rather
          // than to page 39 of 1 — the reader wants back into the data.
          <Link href={href(beyond ? pages : page - 1)} className={linkClass}>
            Previous
          </Link>
        ) : (
          <span className="px-2.5 py-1 text-[13px] text-[var(--text-faint)]">Previous</span>
        )}
        <span className="text-[12.5px] text-[var(--text-muted)] tabular-nums">
          Page {page} of {pages}
        </span>
        {page < pages ? (
          <Link href={href(page + 1)} className={linkClass}>
            Next
          </Link>
        ) : (
          <span className="px-2.5 py-1 text-[13px] text-[var(--text-faint)]">Next</span>
        )}
      </div>
    </div>
  );
}
