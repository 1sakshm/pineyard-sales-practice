import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import AccountsLoading from '@/app/(console)/accounts/loading';
import SuperAdminActivityLoading from '@/app/(console)/super-admin-activity/loading';

/**
 * A skeleton's whole job is that the page does not move when the data lands.
 * A header skeleton that reserves nothing for a search box collapses the
 * header slot and re-pops it on every search submit — on the one page whose
 * reader is submitting searches repeatedly.
 */

afterEach(cleanup);

/** The header skeleton is one row: the title block, and the action slot when
 *  the page has something in it. */
function headerSlots(container: HTMLElement): number {
  return container.querySelector('.mb-5')?.children.length ?? 0;
}

describe('the listing loading states', () => {
  it('reserves the search box’s space on the super admin activity page', () => {
    const { container } = render(<SuperAdminActivityLoading />);

    expect(headerSlots(container)).toBe(2);
  });

  /** The other page that renders a `SearchField` in `actions`, for comparison:
   *  the two are the same page shape and reserve the same space. */
  it('reserves it on the accounts page, as it already did', () => {
    const { container } = render(<AccountsLoading />);

    expect(headerSlots(container)).toBe(2);
  });
});
