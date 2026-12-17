import { describe, expect, it } from 'vitest';
import { pageRange } from '@/components/ui/pager';

/**
 * The row of page numbers every pager draws — `PagePager` on the campaigns
 * list, the billing history, and the uncounted `Pager` — from the one
 * `pageRange` in `components/ui/pager.tsx`.
 *
 * Counted: every page is named while they fit; past seven the first and last
 * stay, the current page keeps a neighbour each side, and an ellipsis covers
 * the rest — never an ellipsis over a single page, which would take the room
 * of the page itself.
 *
 * Uncounted (`hasMore`): there is no last page to keep, so the row ends at
 * the page offered next and a trailing ellipsis stands in for the rest.
 */
describe('pageRange', () => {
  it('names every page while they fit', () => {
    expect(pageRange({ page: 1, last: 1 })).toEqual([1]);
    expect(pageRange({ page: 3, last: 5 })).toEqual([1, 2, 3, 4, 5]);
    expect(pageRange({ page: 4, last: 7 })).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it('elides the far end from the first pages', () => {
    expect(pageRange({ page: 1, last: 10 })).toEqual([1, 2, 3, 4, 5, '…', 10]);
    expect(pageRange({ page: 3, last: 10 })).toEqual([1, 2, 3, 4, 5, '…', 10]);
  });

  it('elides both ends around a middle page', () => {
    expect(pageRange({ page: 5, last: 10 })).toEqual([1, '…', 4, 5, 6, '…', 10]);
    expect(pageRange({ page: 20, last: 40 })).toEqual([1, '…', 19, 20, 21, '…', 40]);
  });

  it('elides the near end from the last pages', () => {
    expect(pageRange({ page: 10, last: 10 })).toEqual([1, '…', 6, 7, 8, 9, 10]);
    expect(pageRange({ page: 8, last: 10 })).toEqual([1, '…', 6, 7, 8, 9, 10]);
  });

  it('never hides exactly one page behind an ellipsis', () => {
    // Page 4 of ten: 2 and 3 are both drawn rather than 1 … 3 4 5.
    expect(pageRange({ page: 4, last: 10 })).toEqual([1, 2, 3, 4, 5, '…', 10]);
    expect(pageRange({ page: 7, last: 10 })).toEqual([1, '…', 6, 7, 8, 9, 10]);
    for (let count = 8; count <= 30; count++) {
      for (let page = 1; page <= count; page++) {
        const row = pageRange({ page: page, last: count });
        row.forEach((slot, i) => {
          if (slot !== '…') return;
          const before = row[i - 1] as number;
          const after = row[i + 1] as number;
          expect(after - before).toBeGreaterThan(2);
        });
      }
    }
  });

  it('clamps a page past either end', () => {
    expect(pageRange({ page: 99, last: 10 })).toEqual([1, '…', 6, 7, 8, 9, 10]);
    expect(pageRange({ page: 0, last: 10 })).toEqual([1, 2, 3, 4, 5, '…', 10]);
  });

  describe('over a set nobody has counted', () => {
    it('names every page seen so far while they fit, then offers the next behind an ellipsis', () => {
      expect(pageRange({ page: 1, last: 2, hasMore: true })).toEqual([1, 2, '…']);
      expect(pageRange({ page: 3, last: 4, hasMore: true })).toEqual([1, 2, 3, 4, '…']);
      expect(pageRange({ page: 4, last: 5, hasMore: true })).toEqual([1, 2, 3, 4, 5, '…']);
    });

    it('keeps the first page, the current page and one neighbour each side, and no more', () => {
      // A stale `?page=200` is one page, not two hundred buttons.
      expect(pageRange({ page: 5, last: 6, hasMore: true })).toEqual([1, '…', 4, 5, 6, '…']);
      expect(pageRange({ page: 200, last: 201, hasMore: true })).toEqual([1, '…', 199, 200, 201, '…']);
    });

    it('drops the trailing ellipsis once the backend says there is no more', () => {
      expect(pageRange({ page: 3, last: 3 })).toEqual([1, 2, 3]);
      expect(pageRange({ page: 200, last: 200 })).toEqual([1, '…', 196, 197, 198, 199, 200]);
    });

    it('never hides exactly one page behind an ellipsis', () => {
      for (let page = 1; page <= 40; page++) {
        const row = pageRange({ page, last: page + 1, hasMore: true });
        expect(row.at(-1)).toBe('…');
        row.slice(0, -1).forEach((slot, i) => {
          if (slot !== '…') return;
          const before = row[i - 1] as number;
          const after = row[i + 1] as number;
          expect(after - before).toBeGreaterThan(2);
        });
      }
    });
  });
});
