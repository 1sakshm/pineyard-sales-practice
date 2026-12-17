import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

/**
 * A tier's billing increment, edited in place.
 *
 * The assertions worth having are the ones where being wrong changes a bill:
 * that an out-of-range value never reaches the API, that per-second billing
 * reads as words rather than as an empty cell, and that the operator is told
 * how many accounts an edit moves **before** the click rather than after it.
 */

const setTierIncrement = vi.fn();

vi.mock('@/app/(console)/tiers/actions', () => ({
  setTierIncrement: (...args: unknown[]) => setTierIncrement(...args),
  setTierPrice: vi.fn(),
  setDefaultTier: vi.fn(),
  syncTiers: vi.fn(),
}));

const { IncrementCell } = await import('@/app/(console)/tiers/increment-cell');

afterEach(() => {
  cleanup();
  setTierIncrement.mockReset();
});

const field = () => screen.getByLabelText(/billing increment/i);
const save = () => screen.getByRole('button', { name: /^save$/i });

function cell(over: { increment?: number | null; accountCount?: number } = {}) {
  return (
    <IncrementCell
      tierId="t1"
      tierName="Studio"
      increment={over.increment === undefined ? null : over.increment}
      accountCount={over.accountCount ?? 0}
    />
  );
}

describe('IncrementCell', () => {
  it('says "per second" in words when no increment is set', () => {
    render(cell({ increment: null }));

    // Never a blank cell. A blank in a billing column reads as a rendering
    // fault, and per-second billing is a real setting rather than an absence.
    expect(screen.getByText(/per second/i)).toBeTruthy();
  });

  it('shows the increment it is set to', () => {
    render(cell({ increment: 30 }));

    expect((field() as HTMLInputElement).value).toBe('30');
  });

  it.each(['0', '601', '1.5', 'abc', '-30'])(
    'refuses %s before sending it',
    async (bad) => {
      render(cell({ increment: 30 }));

      fireEvent.change(field(), { target: { value: bad } });
      fireEvent.click(save());

      await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
      expect(setTierIncrement).not.toHaveBeenCalled();
    },
  );

  it('sends a valid increment as a number, not a string', async () => {
    setTierIncrement.mockResolvedValue({ ok: true, message: 'done' });
    render(cell({ increment: null }));

    fireEvent.change(field(), { target: { value: '30' } });
    fireEvent.click(save());

    await waitFor(() => expect(setTierIncrement).toHaveBeenCalledWith('t1', 30));
  });

  it('accepts both ends of the range', async () => {
    setTierIncrement.mockResolvedValue({ ok: true, message: 'done' });
    render(cell({ increment: 30 }));

    for (const value of ['1', '600']) {
      fireEvent.change(field(), { target: { value } });
      fireEvent.click(save());
      await waitFor(() => expect(setTierIncrement).toHaveBeenCalledWith('t1', Number(value)));
      setTierIncrement.mockClear();
    }
  });

  /**
   * Said before the click, not discovered after it. A tier's increment is a
   * standing setting, so editing it moves every account on the tier that has
   * no increment of its own — and the count is what makes that concrete.
   */
  it('names how many accounts the edit moves, before the click', async () => {
    render(cell({ increment: null, accountCount: 12 }));

    fireEvent.change(field(), { target: { value: '60' } });

    await waitFor(() => expect(screen.getByText(/12 accounts/i)).toBeTruthy());
  });

  it('says nothing about accounts while the field is untouched', () => {
    render(cell({ increment: 30, accountCount: 12 }));

    expect(screen.queryByText(/12 accounts/i)).toBeNull();
  });

  /**
   * The one-click path gets the same consequence-before-the-click as the typed
   * path. Clearing is a single click on a standing billing setting, so it goes
   * through a dialog that names the accounts it moves — nothing reaches the
   * API until the dialog is confirmed.
   */
  it('clears back to per-second billing only after the dialog is confirmed', async () => {
    setTierIncrement.mockResolvedValue({ ok: true, message: 'done' });
    render(cell({ increment: 60, accountCount: 12 }));

    fireEvent.click(screen.getByRole('button', { name: /^per second$/i }));

    // The consequence, named before the write: the tier, and the count.
    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toMatch(/12 accounts/i);
    expect(setTierIncrement).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /bill per second/i }));

    await waitFor(() => expect(setTierIncrement).toHaveBeenCalledWith('t1', null));
  });

  it('sends nothing when the clear dialog is cancelled', async () => {
    render(cell({ increment: 60, accountCount: 12 }));

    fireEvent.click(screen.getByRole('button', { name: /^per second$/i }));
    await screen.findByRole('alertdialog');
    fireEvent.click(screen.getByRole('button', { name: /cancel/i }));

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(setTierIncrement).not.toHaveBeenCalled();
  });

  it('offers no clear control when it is already per second', () => {
    render(cell({ increment: null }));

    expect(screen.queryByRole('button', { name: /^per second$/i })).toBeNull();
  });
});
