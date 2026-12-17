'use client';

import { Pagination } from '@heroui/react';

/**
 * Paging over a set nobody has counted.
 *
 * The backends behind these lists answer `hasMore`, not a total: measuring the
 * set would cost a walk of every row, so they deliberately do not. That rules
 * out the usual pagination — a last page, "1 of 12", a jump to the end — and
 * the honest shape is what this draws: the first page, the current page with
 * a neighbour each side, the next one offered while `hasMore` holds, and an
 * ellipsis standing in for however many lie beyond it. When `hasMore` goes
 * false the trailing ellipsis goes with it, and the last number on the row is
 * the last page there is.
 *
 * The row is windowed, not unrolled: a stale link to `?page=200` names one
 * page, not two hundred buttons. `pageRange` below is the one algorithm for
 * this — the counted pagers (`PagePager`, the billing history) draw from the
 * same function with a known last page.
 *
 * Previous and Next are named in text, not only by their arrows, so the
 * controls a screen reader lands on say what they do.
 */

/** Pages at either edge that are always drawn. */
const BOUNDARY = 1;
/** Pages either side of the current one that are always drawn. */
const SIBLINGS = 1;

export type PageSlot = number | '…';

/**
 * The page numbers to draw, with `'…'` where a run of pages is left out.
 *
 * `last` is the highest page that can be named: the page count when the set
 * is counted, or the page after this one when the backend only says
 * `hasMore`. The row keeps the first page, the current page with a sibling
 * each side, and — when the set is counted — the last page, widened at the
 * edges so the row shows the same number of pages wherever the reader is.
 * An ellipsis is only ever drawn over a run of two or more pages: an ellipsis
 * hiding exactly one page would take the same room as the page itself.
 *
 * With `hasMore` there is no far edge to keep or widen towards, so the row
 * ends at `last` and a trailing `'…'` stands in for whatever lies beyond.
 */
export function pageRange({
  page,
  last,
  hasMore = false,
}: {
  page: number;
  last: number;
  hasMore?: boolean;
}): PageSlot[] {
  const all = (from: number, to: number) =>
    Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i);

  const count = Math.max(1, Math.floor(last));
  const current = Math.min(Math.max(Math.floor(page), 1), count);
  const tail = hasMore ? 0 : BOUNDARY;

  // The window around the current page, widened at the edges so the row
  // always shows the same number of pages wherever the reader is.
  const width = SIBLINGS * 2 + 3;
  let start = Math.max(current - SIBLINGS, BOUNDARY + 1);
  let end = Math.min(current + SIBLINGS, count - tail);
  if (current - SIBLINGS <= BOUNDARY + 1) end = width;
  if (!hasMore && current + SIBLINGS >= count - tail) start = count - width + 1;
  start = Math.max(start, BOUNDARY + 1);
  end = Math.min(end, count - tail);

  const range: PageSlot[] = all(1, Math.min(BOUNDARY, count));
  if (start > BOUNDARY + 2) range.push('…');
  else range.push(...all(BOUNDARY + 1, start - 1));
  range.push(...all(start, end));
  if (hasMore) {
    range.push('…');
  } else {
    if (end < count - tail - 1) range.push('…');
    else range.push(...all(end + 1, count - tail));
    range.push(...all(Math.max(count - tail + 1, BOUNDARY + 1), count));
  }
  return range;
}

export function Pager({
  page,
  hasMore,
  onPage,
  label = 'Pages',
  className = '',
}: {
  /** The page currently shown, from 1. */
  page: number;
  /** Whether the backend said a page follows this one. */
  hasMore: boolean;
  onPage: (page: number) => void;
  /** The navigation's accessible name; distinguish it if a view has two. */
  label?: string;
  className?: string;
}) {
  const last = hasMore ? page + 1 : page;

  return (
    <Pagination aria-label={label} className={className}>
      <Pagination.Content>
        <Pagination.Item>
          <Pagination.Previous isDisabled={page <= 1} onPress={() => onPage(page - 1)}>
            <Pagination.PreviousIcon />
            Previous
          </Pagination.Previous>
        </Pagination.Item>
        {pageRange({ page, last, hasMore }).map((slot, i) =>
          slot === '…' ? (
            // Keyed by position: there are at most two, one each side of the
            // window, and neither one is "the same" ellipsis as the page turns.
            <Pagination.Item key={`ellipsis-${i}`}>
              <Pagination.Ellipsis data-testid="pager-ellipsis" />
            </Pagination.Item>
          ) : (
            <Pagination.Item key={slot}>
              <Pagination.Link
                isActive={slot === page}
                aria-label={`Page ${slot}`}
                aria-current={slot === page ? 'page' : undefined}
                onPress={() => onPage(slot)}
              >
                {slot}
              </Pagination.Link>
            </Pagination.Item>
          ),
        )}
        <Pagination.Item>
          <Pagination.Next isDisabled={!hasMore} onPress={() => onPage(page + 1)}>
            Next
            <Pagination.NextIcon />
          </Pagination.Next>
        </Pagination.Item>
      </Pagination.Content>
    </Pagination>
  );
}
