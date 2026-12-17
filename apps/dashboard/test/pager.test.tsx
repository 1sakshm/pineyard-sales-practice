import { beforeAll, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { Pager } from '@/components/ui/pager';
import { stubReactAria } from './helpers/react-aria-stubs';

beforeAll(stubReactAria);

const pageButtons = (nav: HTMLElement) =>
  within(nav)
    .getAllByRole('button', { name: /^Page \d+$/ })
    .map((b) => b.textContent);

describe('Pager', () => {
  it('numbers the pages seen so far, offers the next, and stands an ellipsis in for the rest', () => {
    render(<Pager page={3} hasMore onPage={vi.fn()} />);
    const nav = screen.getByRole('navigation', { name: 'Pages' });

    expect(pageButtons(nav)).toEqual(['1', '2', '3', '4']);
    expect(within(nav).getByRole('button', { name: 'Page 3' }).getAttribute('aria-current')).toBe('page');
    expect(within(nav).getByTestId('pager-ellipsis')).toBeTruthy();
  });

  it('drops the ellipsis on the last page, where the last number is the last page there is', () => {
    render(<Pager page={3} hasMore={false} onPage={vi.fn()} />);
    const nav = screen.getByRole('navigation', { name: 'Pages' });

    expect(pageButtons(nav)).toEqual(['1', '2', '3']);
    expect(within(nav).queryByTestId('pager-ellipsis')).toBeNull();
    expect(within(nav).getByRole('button', { name: 'Next' }).hasAttribute('disabled')).toBe(true);
  });

  it('windows a far page instead of unrolling every page before it', () => {
    // A stale link to `?page=200` — the calls page still draws the Pager on its
    // "No calls on this page" branch — is one page, not two hundred buttons.
    render(<Pager page={200} hasMore onPage={vi.fn()} />);
    const nav = screen.getByRole('navigation', { name: 'Pages' });

    expect(pageButtons(nav)).toEqual(['1', '199', '200', '201']);
    expect(within(nav).getByRole('button', { name: 'Page 200' }).getAttribute('aria-current')).toBe('page');
    // One ellipsis over the pages skipped, one for the pages still beyond.
    expect(within(nav).getAllByTestId('pager-ellipsis')).toHaveLength(2);
  });

  it('keeps the far window when there is no more, without the trailing ellipsis', () => {
    render(<Pager page={200} hasMore={false} onPage={vi.fn()} />);
    const nav = screen.getByRole('navigation', { name: 'Pages' });

    expect(pageButtons(nav)).toEqual(['1', '196', '197', '198', '199', '200']);
    expect(within(nav).getAllByTestId('pager-ellipsis')).toHaveLength(1);
    expect(within(nav).getByRole('button', { name: 'Next' }).hasAttribute('disabled')).toBe(true);
  });

  it('never offers a total or a jump to the end — the set is not measured', () => {
    render(<Pager page={2} hasMore onPage={vi.fn()} />);

    expect(screen.queryByText(/of \d+/)).toBeNull();
    expect(screen.queryByRole('button', { name: /last/i })).toBeNull();
  });

  it('reports Previous, Next and a numbered page as the page asked for', () => {
    const onPage = vi.fn();
    render(<Pager page={2} hasMore onPage={onPage} />);
    const nav = screen.getByRole('navigation', { name: 'Pages' });

    fireEvent.click(within(nav).getByRole('button', { name: 'Previous' }));
    fireEvent.click(within(nav).getByRole('button', { name: 'Next' }));
    fireEvent.click(within(nav).getByRole('button', { name: 'Page 1' }));

    expect(onPage.mock.calls.map((c) => c[0])).toEqual([1, 3, 1]);
  });

  it('disables Previous on the first page', () => {
    render(<Pager page={1} hasMore={false} onPage={vi.fn()} />);

    expect(screen.getByRole('button', { name: 'Previous' }).hasAttribute('disabled')).toBe(true);
  });

  it('takes its own accessible name, for a view with two of them', () => {
    render(<Pager page={1} hasMore={false} onPage={vi.fn()} label="Contacts pages" />);

    expect(screen.getByRole('navigation', { name: 'Contacts pages' })).toBeTruthy();
  });
});
