import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { TopupRow, TopupStatus } from '@/lib/types';

/**
 * The Remove control on a top-up row.
 *
 * Assertions on the two facts the dialog exists to carry use `toBeVisible()`,
 * not `toBeInTheDocument()`. The latter matches a hidden node, so a dialog
 * that rendered either sentence invisibly would pass — which is exactly how a
 * sibling console change shipped two unmissable sentences that could be hidden
 * without a test noticing.
 */

const deleteTopup = vi.fn();
vi.mock('@/app/(console)/wallet/actions', () => ({
  deleteTopup: (...a: unknown[]) => deleteTopup(...a),
}));

const { RemoveTopup } = await import('@/app/(console)/wallet/remove-topup');

function topup(over: Partial<TopupRow> = {}): TopupRow {
  return {
    payment_order_id: 'po_1',
    short_url: 'https://rzp.io/i/x',
    amount_rupees: 25000,
    gst_rupees: 4500,
    total_rupees: 29500,
    status: 'CREATED',
    expires_at: '2026-09-12T12:03:00.000Z',
    credited_at: null,
    created_at: '2026-09-11T12:03:00.000Z',
    updated_at: '2026-09-11T12:03:00.000Z',
    ...over,
  };
}

const openDialog = () => fireEvent.click(screen.getByRole('button', { name: 'Remove' }));

beforeEach(() => {
  deleteTopup.mockReset();
  deleteTopup.mockResolvedValue({ ok: true });
});

afterEach(cleanup);

describe('which rows offer the control', () => {
  it.each(['CREATED', 'ATTEMPTED', 'FAILED', 'EXPIRED'] as TopupStatus[])(
    'offers Remove on a %s link, which nobody has paid',
    (status) => {
      render(<RemoveTopup topup={topup({ status })} />);
      expect(screen.getByRole('button', { name: 'Remove' })).toBeVisible();
    },
  );

  /**
   * Not a disabled button. The backend refuses these, so a disabled control
   * would promise a capability that is not coming — and the cell is not blank
   * either, which in a column of buttons reads as a row that failed to render.
   */
  it.each(['CREDITED', 'MISMATCH'] as TopupStatus[])(
    'offers no control at all on a %s link, and does not leave the cell blank',
    (status) => {
      const { container } = render(<RemoveTopup topup={topup({ status })} />);
      expect(screen.queryByRole('button')).toBeNull();
      expect(container.textContent?.trim()).not.toBe('');
    },
  );

  /**
   * MISMATCH is the one that is easy to get wrong: it is NOT credited, so a
   * rule written against `credited_at` or against the terminal set would offer
   * to delete the only record of a payment that did not match its link.
   */
  it('withholds the control from a mismatched payment, which has no credited_at', () => {
    render(<RemoveTopup topup={topup({ status: 'MISMATCH', credited_at: null })} />);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('offers Remove on an EXPIRED link, which is terminal but was never paid', () => {
    render(<RemoveTopup topup={topup({ status: 'EXPIRED' })} />);
    expect(screen.getByRole('button', { name: 'Remove' })).toBeVisible();
  });
});

describe('the dialog', () => {
  it('does not call the server until the removal is confirmed', () => {
    render(<RemoveTopup topup={topup()} />);
    openDialog();
    expect(deleteTopup).not.toHaveBeenCalled();
  });

  /** The fact that surprises people: the link is still payable afterwards. */
  it('says that removing does not cancel the link', () => {
    render(<RemoveTopup topup={topup()} />);
    openDialog();
    expect(screen.getByText(/does not cancel the link/i)).toBeVisible();
    expect(screen.getByText(/stays live and payable/i)).toBeVisible();
  });

  /** The other one: it is not the way out of the five-open-link refusal. */
  it('says that removing does not free a slot against the open-link limit', () => {
    render(<RemoveTopup topup={topup()} />);
    openDialog();
    expect(screen.getByText(/still counts against the five-open-link limit/i)).toBeVisible();
  });

  it('names the amount so the operator confirms the row they meant', () => {
    render(<RemoveTopup topup={topup({ amount_rupees: 25000 })} />);
    openDialog();
    expect(screen.getByText(/25,000/)).toBeVisible();
  });

  it('removes the link the row is for', async () => {
    render(<RemoveTopup topup={topup({ payment_order_id: 'po_9' })} />);
    openDialog();
    fireEvent.click(screen.getByRole('button', { name: 'Remove link' }));

    await waitFor(() => expect(deleteTopup).toHaveBeenCalledWith('po_9'));
  });

  it('closes on success', async () => {
    render(<RemoveTopup topup={topup()} />);
    openDialog();
    fireEvent.click(screen.getByRole('button', { name: 'Remove link' }));

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  });

  /**
   * The dialog stays open on a refusal. Closing it would make the operator
   * repeat the action to learn why, and the reason — this link was paid after
   * the page was drawn — is the whole point of the refusal.
   */
  it('keeps the dialog open and shows the server sentence when the removal is refused', async () => {
    deleteTopup.mockResolvedValue({
      ok: false,
      code: 'TOPUP_PAID',
      message: 'That link has been paid and credited to the wallet.',
    });

    render(<RemoveTopup topup={topup()} />);
    openDialog();
    fireEvent.click(screen.getByRole('button', { name: 'Remove link' }));

    await waitFor(() =>
      expect(
        screen.getByText('That link has been paid and credited to the wallet.'),
      ).toBeVisible(),
    );
    expect(screen.getByRole('alertdialog')).toBeVisible();
  });

  it('does not carry a stale refusal into the next attempt', async () => {
    deleteTopup.mockResolvedValue({ ok: false, code: 'TOPUP_PAID', message: 'Paid already.' });

    render(<RemoveTopup topup={topup()} />);
    openDialog();
    fireEvent.click(screen.getByRole('button', { name: 'Remove link' }));
    await waitFor(() => expect(screen.getByText('Paid already.')).toBeVisible());

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    openDialog();

    expect(screen.queryByText('Paid already.')).toBeNull();
  });

  it('cancels without calling the server', () => {
    render(<RemoveTopup topup={topup()} />);
    openDialog();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(deleteTopup).not.toHaveBeenCalled();
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });
});
