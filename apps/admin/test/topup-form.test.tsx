import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

/**
 * No `waitFor` in this file. It polls on real timers, and the debounce under
 * test needs a fake clock — so a `waitFor` here never re-checks and every
 * assertion after one times out. `act` around an advance flushes the effect
 * and the promise it starts, which is all these need.
 */

const quoteTopup = vi.fn();
const createTopup = vi.fn();
vi.mock('@/app/(console)/wallet/actions', () => ({
  quoteTopup: (...a: unknown[]) => quoteTopup(...a),
  createTopup: (...a: unknown[]) => createTopup(...a),
}));

const { TopupForm } = await import('@/app/(console)/wallet/topup-form');

const config = { presets: [1000, 5000], min: 1000, max: 400000, gst_rate_bps: 1800 };
const openLink = {
  payment_order_id: 'po_open',
  short_url: 'https://rzp.io/i/open',
  amount_rupees: 1000,
  gst_rupees: 180,
  total_rupees: 1180,
  status: 'CREATED' as const,
  expires_at: '2026-12-31T10:00:00.000Z',
  credited_at: null,
  created_at: '2026-09-07T10:00:00.000Z',
  updated_at: '2026-09-07T10:00:00.000Z',
};

beforeEach(() => {
  vi.useFakeTimers();
  quoteTopup.mockResolvedValue({ ok: true, quote: { base: 5000, gst: 900, total: 5900 } });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  quoteTopup.mockReset();
  createTopup.mockReset();
});

const amount = () => screen.getByLabelText(/amount/i);

describe('the top-up form', () => {
  it('fills the amount from a preset and quotes it after a pause', async () => {
    const onCreated = vi.fn();
    render(<TopupForm config={config} openLinks={[]} onCreated={onCreated} />);

    fireEvent.click(screen.getByRole('button', { name: '₹5,000' }));
    expect(amount()).toHaveValue(5000);
    expect(quoteTopup).not.toHaveBeenCalled();

    await act(async () => {
      vi.advanceTimersByTime(300);
    });
    expect(quoteTopup).toHaveBeenCalledWith(5000);
    expect(screen.getByText(/payer is charged/i)).toHaveTextContent('₹5,900');
    expect(screen.getByRole('button', { name: /create ₹5,900 payment link/i })).toBeEnabled();
  });

  it('states the range instead of quoting an amount outside it', async () => {
    render(<TopupForm config={config} openLinks={[]} onCreated={vi.fn()} />);
    fireEvent.change(amount(), { target: { value: '500' } });
    await act(async () => {
      vi.advanceTimersByTime(300);
    });
    expect(quoteTopup).not.toHaveBeenCalled();
    expect(screen.getByText(/between ₹1,000 and ₹4,00,000/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /create/i })).toBeDisabled();
  });

  it('hands the created link up', async () => {
    const onCreated = vi.fn();
    createTopup.mockResolvedValue({
      ok: true,
      topup: { ...openLink, payment_order_id: 'po_new', amount_rupees: 5000 },
    });
    render(<TopupForm config={config} openLinks={[]} onCreated={onCreated} />);
    fireEvent.click(screen.getByRole('button', { name: '₹5,000' }));
    await act(async () => {
      vi.advanceTimersByTime(300);
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /create ₹5,900 payment link/i }));
    });
    expect(onCreated).toHaveBeenCalledWith(
      expect.objectContaining({ payment_order_id: 'po_new' }),
    );
  });

  /**
   * The button names what the payer will be charged, and `submit` sends the
   * input's amount. If a slow quote for an old amount can land after a fast
   * one for the new amount, those two disagree and the operator mints a link
   * for a number the button never showed. A pause mid-number is ordinary
   * typing, so this is reachable without doing anything strange.
   */
  it('ignores a stale quote that resolves after a newer one', async () => {
    let landStale!: (v: unknown) => void;
    quoteTopup.mockImplementation((amt: number) =>
      amt === 5000
        ? new Promise((resolve) => {
            landStale = resolve;
          })
        : Promise.resolve({ ok: true, quote: { base: 50000, gst: 9000, total: 59000 } }),
    );

    render(<TopupForm config={config} openLinks={[]} onCreated={vi.fn()} />);

    fireEvent.change(amount(), { target: { value: '5000' } });
    await act(async () => {
      vi.advanceTimersByTime(300);
    });

    fireEvent.change(amount(), { target: { value: '50000' } });
    await act(async () => {
      vi.advanceTimersByTime(300);
    });
    expect(screen.getByRole('button', { name: /create ₹59,000 payment link/i })).toBeEnabled();

    await act(async () => {
      landStale({ ok: true, quote: { base: 5000, gst: 900, total: 5900 } });
    });

    expect(amount()).toHaveValue(50000);
    expect(screen.getByRole('button', { name: /create ₹59,000 payment link/i })).toBeEnabled();
    expect(screen.queryByText(/₹5,900/)).not.toBeInTheDocument();
  });

  it('shows the open links on OPEN_ORDER_LIMIT rather than an error', async () => {
    createTopup.mockResolvedValue({
      ok: false,
      code: 'OPEN_ORDER_LIMIT',
      message: '5 links are already open.',
    });
    render(<TopupForm config={config} openLinks={[openLink]} onCreated={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: '₹5,000' }));
    await act(async () => {
      vi.advanceTimersByTime(300);
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /create ₹5,900 payment link/i }));
    });
    expect(screen.getByText(/five payment links open/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /pay ₹1,180/i })).toHaveAttribute(
      'href',
      'https://rzp.io/i/open',
    );
  });
});
