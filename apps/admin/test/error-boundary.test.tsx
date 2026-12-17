import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import ConsoleError from '@/app/(console)/error';

/**
 * Next replaces a server-side error's message with a placeholder in a
 * production build and keeps only the digest. The page's whole purpose is to
 * tell staff what failed, so it has to notice that and lead with the thing
 * that still identifies the failure.
 */
describe('the console error page', () => {
  it('shows a real message as the reason', () => {
    render(
      <ConsoleError
        error={Object.assign(new Error('page must be a whole number between 1 and 1000000.'), {
          digest: undefined,
        })}
        reset={vi.fn()}
      />,
    );

    expect(
      screen.getByText('page must be a whole number between 1 and 1000000.'),
    ).toBeInTheDocument();
  });

  it('does not present Next’s placeholder as the reason', () => {
    render(
      <ConsoleError
        error={Object.assign(
          new Error(
            'An error occurred in the Server Components render. The specific message is omitted in production builds to avoid leaking sensitive details.',
          ),
          { digest: '3752491074' },
        )}
        reset={vi.fn()}
      />,
    );

    expect(screen.queryByText(/specific message is omitted/)).toBeNull();
    expect(screen.getByText(/The server did not say what/)).toBeInTheDocument();
    // The digest is what finds it in the API's log, so it is on the page.
    expect(screen.getByText('3752491074')).toBeInTheDocument();
  });

  it('says so when there is neither a message nor a digest', () => {
    render(<ConsoleError error={new Error('')} reset={vi.fn()} />);

    expect(screen.getByText('No digest was attached to this failure.')).toBeInTheDocument();
  });

  it('offers a retry', () => {
    const reset = vi.fn();
    render(<ConsoleError error={new Error('boom')} reset={reset} />);

    screen.getByRole('button', { name: 'Try again' }).click();
    expect(reset).toHaveBeenCalled();
  });
});
