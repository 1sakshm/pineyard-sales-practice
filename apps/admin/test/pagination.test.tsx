import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Pagination } from '@/components/ui/pagination';

/** The range summary is read as a fact about the data, so it has to be one. */
describe('the page range', () => {
  it('states the rows on this page and the total', () => {
    render(<Pagination page={2} limit={25} total={60} basePath="/accounts" />);

    expect(screen.getByText('26–50 of 60')).toBeInTheDocument();
    expect(screen.getByText(/Page 2 of 3/)).toBeInTheDocument();
  });

  it('says so plainly when a stale link asks for a page past the end', () => {
    // Read off the requested page this said "976–3 of 3", which is not a range.
    render(<Pagination page={40} limit={25} total={3} basePath="/accounts" />);

    expect(screen.getByText('No rows on page 40. 3 in all.')).toBeInTheDocument();
  });

  it('offers a way back into the data from past the end', () => {
    render(<Pagination page={40} limit={25} total={60} basePath="/accounts" />);

    // Previous goes to the last real page, not to page 39 of 3.
    expect(screen.getByRole('link', { name: 'Previous' })).toHaveAttribute(
      'href',
      '/accounts?page=3',
    );
  });

  it('reports no rows rather than a range when there are none', () => {
    render(<Pagination page={1} limit={25} total={0} basePath="/accounts" />);

    expect(screen.getByText('No rows')).toBeInTheDocument();
  });

  it('renders the ends as text, so nothing that looks clickable is inert', () => {
    render(<Pagination page={1} limit={25} total={3} basePath="/accounts" />);

    expect(screen.queryByRole('link', { name: 'Previous' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Next' })).toBeNull();
  });

  it('carries the active filters into the page links', () => {
    render(
      <Pagination page={1} limit={25} total={60} basePath="/billing" params={{ type: 'ADJUSTMENT' }} />,
    );

    expect(screen.getByRole('link', { name: 'Next' })).toHaveAttribute(
      'href',
      '/billing?type=ADJUSTMENT&page=2',
    );
  });
});
