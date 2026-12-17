import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

/**
 * The two controls on the tiers page that can do something wrong.
 *
 * A price field that submits a value the backend reads as a different number,
 * and a default-tier control that offers a slot an unpriced tier cannot fill.
 */

const setTierPrice = vi.fn();
const setDefaultTier = vi.fn();

vi.mock('@/app/(console)/tiers/actions', () => ({
  setTierPrice: (...args: unknown[]) => setTierPrice(...args),
  setDefaultTier: (...args: unknown[]) => setDefaultTier(...args),
  syncTiers: vi.fn(),
}));

const { PriceCell } = await import('@/app/(console)/tiers/price-cell');
const { DefaultCell } = await import('@/app/(console)/tiers/default-cell');

afterEach(() => {
  cleanup();
  setTierPrice.mockReset();
  setDefaultTier.mockReset();
});

const field = () => screen.getByLabelText(/list price/i);
const save = () => screen.getByRole('button', { name: /^save$/i });

describe('PriceCell', () => {
  it('refuses a malformed amount before sending it', async () => {
    render(<PriceCell tierId="t1" tierName="Studio" price="1" accountCount={0} />);

    fireEvent.change(field(), { target: { value: '1.5.2' } });
    fireEvent.click(save());

    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/amount/i));
    expect(setTierPrice).not.toHaveBeenCalled();
  });

  it('refuses a negative price, which would be a refund per minute', async () => {
    render(<PriceCell tierId="t1" tierName="Studio" price="1" accountCount={0} />);

    fireEvent.change(field(), { target: { value: '-1' } });
    fireEvent.click(save());

    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    expect(setTierPrice).not.toHaveBeenCalled();
  });

  it('refuses more precision than the backend can hold', async () => {
    render(<PriceCell tierId="t1" tierName="Studio" price="1" accountCount={0} />);

    fireEvent.change(field(), { target: { value: '1.234567' } });
    fireEvent.click(save());

    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    expect(setTierPrice).not.toHaveBeenCalled();
  });

  it('sends a valid amount unchanged, as a string', async () => {
    setTierPrice.mockResolvedValue({ ok: true, message: 'done' });
    render(<PriceCell tierId="t1" tierName="Studio" price="1" accountCount={0} />);

    fireEvent.change(field(), { target: { value: '0.0125' } });
    fireEvent.click(save());

    await waitFor(() => expect(setTierPrice).toHaveBeenCalledWith('t1', '0.0125'));
  });

  /**
   * Said before the click. A tier rate is a standing rate, so editing the list
   * price moves everyone on the tier without one of their own.
   */
  it('warns how many accounts an edit will move, before it is saved', async () => {
    render(<PriceCell tierId="t1" tierName="Studio" price="1" accountCount={4} />);

    expect(screen.queryByText(/4 accounts/i)).toBeNull();
    fireEvent.change(field(), { target: { value: '2' } });

    expect(screen.getByText(/4 accounts/i)).toBeTruthy();
  });

  it('offers no clear control for a tier that is already unpriced', () => {
    render(<PriceCell tierId="t1" tierName="Studio" price={null} accountCount={0} />);

    expect(screen.queryByRole('button', { name: /clear/i })).toBeNull();
  });

  it('clears through an explicit control, never by saving an empty box', async () => {
    setTierPrice.mockResolvedValue({ ok: true, message: 'done' });
    render(<PriceCell tierId="t1" tierName="Studio" price="1" accountCount={0} />);

    fireEvent.change(field(), { target: { value: '' } });
    fireEvent.click(save());
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    expect(setTierPrice).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /clear/i }));
    // The button opens the dialog and nothing more: an unpriced tier is off,
    // not free, so it takes the tier's own name to get there.
    expect(setTierPrice).not.toHaveBeenCalled();
    expect(screen.getByRole('alertdialog')).toBeTruthy();
  });

  /**
   * Clearing is a withdrawal, not an edit. The dialog is the whole of the
   * protection, so both halves of it are pinned: it does nothing until the
   * tier's own name is typed, and it sends `null` once it is.
   */
  it('will not clear a price until the tier is named back', async () => {
    setTierPrice.mockResolvedValue({ ok: true, message: 'done' });
    render(<PriceCell tierId="t1" tierName="Studio" price="1" accountCount={2} />);

    fireEvent.click(screen.getByRole('button', { name: /clear/i }));
    fireEvent.click(screen.getByRole('button', { name: /clear the price/i }));
    expect(setTierPrice).not.toHaveBeenCalled();

    const dialog = screen.getByRole('alertdialog');
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'Studio' } });
    fireEvent.click(screen.getByRole('button', { name: /clear the price/i }));

    await waitFor(() => expect(setTierPrice).toHaveBeenCalledWith('t1', null));
  });

  it('says how many accounts a withdrawal takes the tier away from', () => {
    render(<PriceCell tierId="t1" tierName="Studio" price="1" accountCount={2} />);

    fireEvent.click(screen.getByRole('button', { name: /clear/i }));

    expect(screen.getByRole('alertdialog').textContent).toMatch(/2 accounts hold this tier/i);
  });

  it('reports a refusal from the API rather than appearing to have worked', async () => {
    setTierPrice.mockResolvedValue({ ok: false, message: 'The price did not change.' });
    render(<PriceCell tierId="t1" tierName="Studio" price="1" accountCount={0} />);

    fireEvent.change(field(), { target: { value: '2' } });
    fireEvent.click(save());

    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/did not change/i));
  });
});

describe('DefaultCell', () => {
  it('states why an unpriced tier cannot be the default, beside the control', () => {
    render(<DefaultCell tierId="t1" tierName="Studio" isDefault={false} priceable={false} currentDefaultName="Base" unassignedAccounts={3} />);

    const button = screen.getByRole('button', { name: /make default/i });
    expect(button.getAttribute('aria-disabled')).toBe('true');
    // Reachable by keyboard and described, not simply absent: the explanation
    // is the actionable part.
    expect(button.hasAttribute('disabled')).toBe(false);
    expect(screen.getByText(/needs a list price/i)).toBeTruthy();
  });

  it('does not move the default when the tier cannot take it', () => {
    render(<DefaultCell tierId="t1" tierName="Studio" isDefault={false} priceable={false} currentDefaultName="Base" unassignedAccounts={3} />);

    fireEvent.click(screen.getByRole('button', { name: /make default/i }));

    expect(setDefaultTier).not.toHaveBeenCalled();
    // Not even as far as the dialog: the reason is the actionable part, and it
    // is already on screen.
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('moves the default for a priced, active tier, once confirmed', async () => {
    setDefaultTier.mockResolvedValue({ ok: true, message: 'done' });
    render(<DefaultCell tierId="t1" tierName="Studio" isDefault={false} priceable currentDefaultName="Base" unassignedAccounts={3} />);

    fireEvent.click(screen.getByRole('button', { name: /make default/i }));
    expect(setDefaultTier).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /make it the default/i }));

    await waitFor(() => expect(setDefaultTier).toHaveBeenCalledWith('t1'));
  });

  /**
   * The reason this needs confirming at all: it re-prices accounts that did
   * nothing to ask for it, and the count is the part a reader checks.
   */
  it('says who a move re-prices, and which tier they are on today', () => {
    render(<DefaultCell tierId="t1" tierName="Studio" isDefault={false} priceable currentDefaultName="Base" unassignedAccounts={3} />);

    fireEvent.click(screen.getByRole('button', { name: /make default/i }));

    const dialog = screen.getByRole('alertdialog');
    expect(dialog.textContent).toMatch(/instead of/i);
    expect(dialog.textContent).toMatch(/Base/);
    expect(dialog.textContent).toMatch(/3 accounts/i);
  });

  it('offers no control on the tier that already is the default', () => {
    render(<DefaultCell tierId="t1" tierName="Studio" isDefault priceable currentDefaultName="Studio" unassignedAccounts={3} />);

    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByText('Default')).toBeTruthy();
  });
});
