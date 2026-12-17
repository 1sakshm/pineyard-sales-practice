import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { SectionCount } from '@/components/ui/section-count';

describe('a section heading’s count', () => {
  it('reports the total when the list holds all of it', () => {
    render(<h2><SectionCount shown={7} total={7} /></h2>);

    expect(screen.getByRole('heading')).toHaveTextContent('(7)');
    expect(screen.queryByText(/first/)).toBeNull();
  });

  it('reports the true total, not the page size, when the list is capped', () => {
    // The API caps a detail view at 100 rows. Counting the rows it handed back
    // would say a workspace has 100 members when it has 340.
    render(<h2><SectionCount shown={100} total={340} /></h2>);

    expect(screen.getByRole('heading')).toHaveTextContent('(340)');
    expect(screen.getByText('first 100 shown')).toBeInTheDocument();
  });

  it('handles an empty list', () => {
    render(<h2><SectionCount shown={0} total={0} /></h2>);

    expect(screen.getByRole('heading')).toHaveTextContent('(0)');
  });
});
