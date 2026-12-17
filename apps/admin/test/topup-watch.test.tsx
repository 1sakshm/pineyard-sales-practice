import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

const pollTopup = vi.fn();
vi.mock('@/app/(console)/wallet/actions', () => ({
  pollTopup: (...a: unknown[]) => pollTopup(...a),
}));
const refresh = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));

const { TopupWatch } = await import('@/app/(console)/wallet/topup-watch');

const base = {
  payment_order_id: 'po_1',
  short_url: 'https://rzp.io/i/x',
  amount_rupees: 5000,
  gst_rupees: 900,
  total_rupees: 5900,
  status: 'CREATED' as const,
  expires_at: '2099-01-01T00:00:00.000Z',
  credited_at: null,
  created_at: '2026-09-07T10:00:00.000Z',
  updated_at: '2026-09-07T10:00:00.000Z',
};

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  pollTopup.mockReset();
  refresh.mockReset();
});

/** One poll tick, with the promise it starts flushed. */
async function tick(ms = 30_000) {
  await act(async () => {
    vi.advanceTimersByTime(ms);
  });
}

describe('watching a payment link', () => {
  it('shows the link and polls every 30 seconds while open', async () => {
    pollTopup.mockResolvedValue({ ok: true, topup: { ...base, status: 'ATTEMPTED' } });
    render(<TopupWatch initial={base} onReset={vi.fn()} />);
    expect(screen.getByRole('link', { name: /open payment page/i })).toHaveAttribute(
      'href',
      base.short_url,
    );
    expect(screen.getByText('Created')).toBeInTheDocument();

    await tick();
    expect(pollTopup).toHaveBeenCalledWith('po_1');
    expect(screen.getByText('Attempted')).toBeInTheDocument();
  });

  it('says the money landed on CREDITED and refreshes the page', async () => {
    pollTopup.mockResolvedValue({
      ok: true,
      topup: { ...base, status: 'CREDITED', credited_at: '2026-09-07T10:04:12.000Z' },
    });
    render(<TopupWatch initial={base} onReset={vi.fn()} />);
    await tick();
    expect(screen.getByText(/added to the wallet/i)).toHaveTextContent('₹5,000');
    expect(refresh).toHaveBeenCalled();

    await tick(60_000);
    expect(pollTopup).toHaveBeenCalledTimes(1);
  });

  it('stops on its own clock once the link has expired', async () => {
    render(
      <TopupWatch initial={{ ...base, expires_at: '2000-01-01T00:00:00.000Z' }} onReset={vi.fn()} />,
    );
    await tick(60_000);
    expect(pollTopup).not.toHaveBeenCalled();
    // The pill exactly, not /expired/i: the sentence beneath it says
    // "has expired" too, and a loose match here would pass on either alone.
    expect(screen.getByText('Expired')).toBeInTheDocument();
    expect(screen.getByText(/nothing was charged/i)).toBeInTheDocument();
  });

  it('names the support address and the id on MISMATCH', () => {
    render(<TopupWatch initial={{ ...base, status: 'MISMATCH' }} onReset={vi.fn()} />);
    expect(screen.getByText(/support@vocobase.com/)).toBeInTheDocument();
    expect(screen.getByText(/po_1/)).toBeInTheDocument();
  });

  it('keeps the last known state and says the check failed', async () => {
    pollTopup.mockResolvedValue({
      ok: false,
      code: 'UPSTREAM_ERROR',
      message: 'The status check failed.',
    });
    render(<TopupWatch initial={base} onReset={vi.fn()} />);
    await tick();
    expect(screen.getByText(/status check failed/i)).toBeInTheDocument();
    expect(screen.getByText('Created')).toBeInTheDocument();
  });

  it('offers a new link from a terminal state', () => {
    const onReset = vi.fn();
    render(<TopupWatch initial={{ ...base, status: 'EXPIRED' }} onReset={onReset} />);
    fireEvent.click(screen.getByRole('button', { name: /create a new link/i }));
    expect(onReset).toHaveBeenCalled();
  });
});
