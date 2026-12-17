import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

/**
 * The one control on the concurrency page that can do something wrong.
 *
 * Two of its outcomes look almost identical in a table and mean opposite
 * things: clearing returns an account to the platform default, and saving `0`
 * stops it dialing entirely. Everything here is about keeping those apart.
 */

const setAccountConcurrency = vi.fn();

vi.mock('@/app/(console)/concurrency/actions', () => ({
  setAccountConcurrency: (...args: unknown[]) => setAccountConcurrency(...args),
}));

const { LimitCell } = await import('@/app/(console)/concurrency/limit-cell');

afterEach(() => {
  cleanup();
  setAccountConcurrency.mockReset();
});

const field = () => screen.getByLabelText(/simultaneous calls/i);
const save = () => screen.getByRole('button', { name: /^save$/i });
const clear = () => screen.queryByRole('button', { name: /^clear$/i });

const cell = (props: Partial<Parameters<typeof LimitCell>[0]> = {}) => (
  <LimitCell
    accountId="acct_1"
    limit={10}
    resolved={10}
    defaultConcurrency={2}
    {...props}
  />
);

describe('what the field refuses to send', () => {
  it('refuses a fractional allotment', async () => {
    setAccountConcurrency.mockResolvedValue({ ok: true, message: 'ok' });
    render(cell());

    fireEvent.change(field(), { target: { value: '2.5' } });
    fireEvent.click(save());

    // Lines are counted, not measured.
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/whole number/i));
    expect(setAccountConcurrency).not.toHaveBeenCalled();
  });

  it('refuses a negative allotment', async () => {
    render(cell());

    fireEvent.change(field(), { target: { value: '-1' } });
    fireEvent.click(save());

    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    expect(setAccountConcurrency).not.toHaveBeenCalled();
  });

  /**
   * The important one. An empty box must never be read as "restore the
   * default": that is one keystroke away from silently returning an account
   * staff had deliberately stopped to service.
   */
  it('refuses an empty submit rather than guessing what it meant', async () => {
    render(cell());

    fireEvent.change(field(), { target: { value: '' } });
    fireEvent.click(save());

    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/use Clear/i));
    expect(setAccountConcurrency).not.toHaveBeenCalled();
  });
});

describe('the two ways a row can end up looking empty', () => {
  it('sends null only through Clear', async () => {
    setAccountConcurrency.mockResolvedValue({ ok: true, message: 'Cleared.' });
    render(cell({ limit: 10 }));

    fireEvent.click(clear()!);

    await waitFor(() => expect(setAccountConcurrency).toHaveBeenCalledWith('acct_1', null));
  });

  it('sends a real zero when zero is typed', async () => {
    setAccountConcurrency.mockResolvedValue({ ok: true, message: 'Stopped.' });
    render(cell({ limit: 10 }));

    fireEvent.change(field(), { target: { value: '0' } });
    fireEvent.click(save());

    // 0, not null. These are different acts.
    await waitFor(() => expect(setAccountConcurrency).toHaveBeenCalledWith('acct_1', 0));
  });

  it('offers no Clear on a row that has nothing to clear', () => {
    render(cell({ limit: null, resolved: 2 }));

    expect(clear()).toBeNull();
  });
});

describe('what the row says about itself', () => {
  it('names the default an unset account is falling back to', () => {
    render(cell({ limit: null, resolved: 2 }));

    expect(screen.getByText(/Falling back to the default \(2\)/i)).toBeTruthy();
  });

  /**
   * Zero is a stop, and it is said as one. "0 lines" reads as a number; "cannot
   * place calls" reads as the thing that actually happened.
   */
  it('says a zero allotment is a stop, not a number', () => {
    render(cell({ limit: 0, resolved: 0 }));

    expect(screen.getByText(/Stopped — this account cannot place calls/i)).toBeTruthy();
    expect(screen.queryByText(/Falling back/i)).toBeNull();
  });

  it('says a set allotment is set, so it is not mistaken for the default', () => {
    render(cell({ limit: 10, resolved: 10 }));

    expect(screen.getByText(/10 lines, set for this account/i)).toBeTruthy();
  });

  it('carries the fallback in the placeholder, where an empty field is read', () => {
    render(cell({ limit: null, resolved: 2 }));

    expect(field().getAttribute('placeholder')).toMatch(/2 \(default\)/);
  });
});

describe('reporting the result', () => {
  it('repeats what the API said it did rather than saying "Saved"', async () => {
    setAccountConcurrency.mockResolvedValue({
      ok: true,
      message: 'Set to 0 — this account can no longer place any calls.',
    });
    render(cell({ limit: 10 }));

    fireEvent.change(field(), { target: { value: '0' } });
    fireEvent.click(save());

    await waitFor(() =>
      expect(screen.getByText(/can no longer place any calls/i)).toBeTruthy(),
    );
  });

  it('renders a refusal as an error, not as a success', async () => {
    setAccountConcurrency.mockResolvedValue({ ok: false, message: 'The allotment did not change.' });
    render(cell());

    fireEvent.change(field(), { target: { value: '5' } });
    fireEvent.click(save());

    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toMatch(/did not change/i),
    );
  });
});
