import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const setPhoneNumberReserved = vi.fn();
vi.mock('@/app/(console)/phone-numbers/actions', () => ({
  setPhoneNumberReserved: (...args: unknown[]) => setPhoneNumberReserved(...args),
  syncPhoneNumbers: vi.fn(),
}));

const { ReserveCell } = await import('@/app/(console)/phone-numbers/reserve-cell');

afterEach(() => {
  cleanup();
  setPhoneNumberReserved.mockReset();
});

describe('ReserveCell', () => {
  it('confirms before reserving, then reports the result', async () => {
    setPhoneNumberReserved.mockResolvedValue({ ok: true, message: '+911 is reserved for internal use.' });
    render(<ReserveCell didId="d1" did="+911" reserved={false} workspaceName={null} />);

    fireEvent.click(screen.getByRole('button', { name: 'Reserve for internal use' }));
    const dialog = screen.getByRole('alertdialog');
    expect(dialog.textContent).toMatch(/only staff can assign it/);
    expect(setPhoneNumberReserved).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Reserve it' }));
    await waitFor(() =>
      expect(screen.getByRole('status').textContent).toBe('+911 is reserved for internal use.'),
    );
    expect(setPhoneNumberReserved).toHaveBeenCalledWith('d1', true);
  });

  it('says a rented number stays with its workspace and comes back reserved', () => {
    render(<ReserveCell didId="d1" did="+911" reserved={false} workspaceName="Acme" />);
    fireEvent.click(screen.getByRole('button', { name: 'Reserve for internal use' }));
    expect(screen.getByRole('alertdialog').textContent).toMatch(
      /stays with Acme.*returns to the reserved set/,
    );
  });

  it('unreserves, and keeps the dialog open with the error on refusal', async () => {
    setPhoneNumberReserved.mockResolvedValue({ ok: false, message: 'Nope.' });
    render(<ReserveCell didId="d1" did="+911" reserved workspaceName={null} />);

    fireEvent.click(screen.getByRole('button', { name: 'Unreserve' }));
    const dialog = screen.getByRole('alertdialog');
    expect(dialog.textContent).toMatch(/Any workspace can rent this number/);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Unreserve it' }));

    await waitFor(() => expect(within(screen.getByRole('alertdialog')).getByText('Nope.')).toBeInTheDocument());
    expect(setPhoneNumberReserved).toHaveBeenCalledWith('d1', false);
  });
});
