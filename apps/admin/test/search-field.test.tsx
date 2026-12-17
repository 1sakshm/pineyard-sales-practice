import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { SearchField } from '@/components/ui/search-field';

/**
 * The box that puts a search term in the URL.
 *
 * Three listings use it with nothing but a `basePath` and a placeholder, so the
 * defaults are a contract: `search` as the query key, the `filter` param kept,
 * `page` dropped, and no length limit. The activity log is the one call site
 * whose API caps the term, and it is the one that asks for a cap.
 */

const push = vi.fn();
let params = new URLSearchParams();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push }),
  useSearchParams: () => params,
}));

beforeEach(() => {
  push.mockReset();
  params = new URLSearchParams();
});

afterEach(cleanup);

describe('SearchField', () => {
  /**
   * The backend caps `q` at 200 characters and answers a longer one with a
   * 400. Staff search this page by pasting a log line, so the cap is reached
   * by ordinary use — and the browser stopping the paste at 200 is cheaper
   * than a round trip that fails.
   */
  it('takes a maximum length when the API has one', () => {
    render(<SearchField basePath="/super-admin-activity" placeholder="Search" maxLength={200} />);

    expect(screen.getByRole('searchbox').getAttribute('maxlength')).toBe('200');
  });

  /** The other three call sites pass none, and their APIs have no maximum. An
   *  attribute invented for them would silently truncate a legitimate term. */
  it('sets no maximum when the caller does not ask for one', () => {
    render(<SearchField basePath="/accounts" placeholder="Search email or name" />);

    expect(screen.getByRole('searchbox').hasAttribute('maxlength')).toBe(false);
  });

  it('submits under `search` and keeps `filter` by default', () => {
    params = new URLSearchParams({ filter: 'unassigned', page: '4' });
    render(<SearchField basePath="/agents" placeholder="Search name, id or workspace" />);

    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '  moomba  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));

    // Trimmed, the filter carried, and `page` dropped: page 4 of the old
    // result set says nothing about the new one.
    expect(push).toHaveBeenCalledWith('/agents?filter=unassigned&search=moomba');
  });

  it('submits under the key the caller names and keeps the params it names', () => {
    params = new URLSearchParams({ accountId: 'acc-1', page: '2' });
    render(
      <SearchField
        basePath="/super-admin-activity"
        placeholder="Search account email or workspace name"
        param="q"
        keep={['accountId', 'workspaceId']}
      />,
    );

    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'alice@pineyard.test' } });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));

    expect(push).toHaveBeenCalledWith('/super-admin-activity?accountId=acc-1&q=alice%40pineyard.test');
  });

  it('returns to the unfiltered path when the term is cleared', () => {
    params = new URLSearchParams({ search: 'moomba' });
    render(<SearchField basePath="/accounts" placeholder="Search email or name" />);

    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '   ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));

    expect(push).toHaveBeenCalledWith('/accounts');
  });
});
