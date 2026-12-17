'use client';

import { Pagination } from '@heroui/react';
import { pageRange } from '@/components/ui/pager';

/**
 * Paging over a set whose size is known.
 *
 * The campaigns list answers the whole workspace in one query and pages in
 * the browser, so the total is a fact and every page can be named: Previous,
 * the numbers, Next. Long lists keep the first and last page and the current
 * page's neighbours, with an ellipsis standing in for the rest, so a
 * workspace with forty pages does not draw forty buttons.
 *
 * Controlled: the page is whatever the caller says it is (the URL, on the
 * list) and every press reports the page asked for. Previous and Next are
 * named in text, not only by their arrows, so the controls a screen reader
 * lands on say what they do.
 *
 * The row of numbers is `pageRange` from `components/ui/pager.tsx`, the same
 * window the uncounted pager and the billing history draw — one algorithm,
 * fed a known last page here.
 */
export function PagePager({
  page,
  pageCount,
  onPage,
  label = 'Pages',
  className = '',
}: {
  /** The page currently shown, from 1. */
  page: number;
  /** How many pages there are; the caller knows the total. */
  pageCount: number;
  onPage: (page: number) => void;
  /** The navigation's accessible name; distinguish it if a view has two. */
  label?: string;
  className?: string;
}) {
  return (
    <Pagination aria-label={label} className={className}>
      <Pagination.Content>
        <Pagination.Item>
          <Pagination.Previous isDisabled={page <= 1} onPress={() => onPage(page - 1)}>
            <Pagination.PreviousIcon />
            Previous
          </Pagination.Previous>
        </Pagination.Item>
        {pageRange({ page, last: pageCount }).map((slot, i) =>
          slot === '…' ? (
            // Keyed by position: there are at most two, one each side of the
            // window, and neither one is "the same" ellipsis as the page turns.
            <Pagination.Item key={`ellipsis-${i}`}>
              <Pagination.Ellipsis />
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
          <Pagination.Next isDisabled={page >= pageCount} onPress={() => onPage(page + 1)}>
            Next
            <Pagination.NextIcon />
          </Pagination.Next>
        </Pagination.Item>
      </Pagination.Content>
    </Pagination>
  );
}
