/**
 * Paging for the listings whose endpoint returns everything at once.
 *
 * `GET /api/admin/agents` and `GET /api/admin/phone-numbers` answer with the
 * complete set rather than a page of it. Paging that set here is honest —
 * the whole thing is in hand, so the total below the table is the true total
 * and a search covers every row, not just the visible ones. It is also the
 * wrong place for it to live at a thousand rows, which is recorded as a wanted
 * endpoint rather than worked around further.
 *
 * The page size matches the staff API's own default, so a listing paged here
 * and a listing paged by the API scroll at the same rate.
 */
export const PAGE_SIZE = 20;

export interface PageSlice<T> {
  items: T[];
  page: number;
  pages: number;
}

export function paginate<T>(rows: T[], requested: string | undefined): PageSlice<T> {
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const asked = Number.parseInt(requested ?? '1', 10);
  // A page number that is not a number is page 1, not NaN — a stale or hand-
  // edited link should land somewhere readable rather than on an empty table.
  const page = Number.isFinite(asked) && asked >= 1 ? asked : 1;

  // Deliberately not clamped: asking for page 40 of a 3-page list returns
  // nothing, and `Pagination` says so in words. Silently showing page 3 instead
  // would make a wrong link look like a right one.
  const start = (page - 1) * PAGE_SIZE;

  return { items: rows.slice(start, start + PAGE_SIZE), page, pages };
}
