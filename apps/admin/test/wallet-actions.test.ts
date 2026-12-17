import { beforeEach, describe, expect, it, vi } from 'vitest';

const apiFetch = vi.fn();
// `lib/api` is imported for real here (for `ApiError`), and it is server-only.
// The rest of the suite stubs the marker the same way.
vi.mock('server-only', () => ({}));
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  apiFetch: (...args: unknown[]) => apiFetch(...args),
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

const { ApiError } = await import('@/lib/api');
const { createTopup, deleteTopup, pollTopup, quoteTopup } = await import(
  '@/app/(console)/wallet/actions'
);
const { revalidatePath } = await import('next/cache');

// Braces, not a concise arrow: `mockReset()` returns the mock, and Vitest
// treats a value returned from `beforeEach` as a teardown callback — so the
// concise form calls the still-rejecting mock after every test and fails it on
// an unhandled rejection.
beforeEach(() => {
  apiFetch.mockReset();
});

describe('quoteTopup', () => {
  it('returns the quote', async () => {
    apiFetch.mockResolvedValue({ base: 5000, gst: 900, total: 5900 });
    await expect(quoteTopup(5000)).resolves.toEqual({
      ok: true,
      quote: { base: 5000, gst: 900, total: 5900 },
    });
    expect(apiFetch).toHaveBeenCalledWith('/api/admin/wallet/topup-quote', {
      method: 'POST',
      body: { amount_rupees: 5000 },
    });
  });
});

describe('createTopup', () => {
  it('names the open-link limit rather than reporting a generic failure', async () => {
    apiFetch.mockRejectedValue(new ApiError('OPEN_ORDER_LIMIT', '5 links are already open.', 409));
    await expect(createTopup(5000)).resolves.toEqual({
      ok: false,
      code: 'OPEN_ORDER_LIMIT',
      message: '5 links are already open.',
    });
  });

  it('returns the row on success', async () => {
    apiFetch.mockResolvedValue({ payment_order_id: 'po_1', status: 'CREATED' });
    await expect(createTopup(5000)).resolves.toMatchObject({
      ok: true,
      topup: { payment_order_id: 'po_1' },
    });
  });
});

describe('pollTopup', () => {
  it('reports a failed check as a failure with a message, not a throw', async () => {
    apiFetch.mockRejectedValue(new ApiError('UPSTREAM_ERROR', 'down', 502));
    await expect(pollTopup('po_1')).resolves.toMatchObject({
      ok: false,
      code: 'UPSTREAM_ERROR',
    });
  });
});

describe('deleteTopup', () => {
  it('sends a DELETE for the link and refreshes the page', async () => {
    apiFetch.mockResolvedValue({ payment_order_id: 'po_1' });

    await expect(deleteTopup('po_1')).resolves.toEqual({ ok: true });
    expect(apiFetch).toHaveBeenCalledWith('/api/admin/wallet/topups/po_1', {
      method: 'DELETE',
    });
    expect(vi.mocked(revalidatePath)).toHaveBeenCalledWith('/wallet');
  });

  /**
   * The refusal the operator will actually meet: the link was paid between the
   * page being drawn and the button being pressed. The server's own sentence
   * is what says so, so it is returned rather than replaced by the fallback.
   */
  it('returns the refusal for a link that turned out to be paid', async () => {
    apiFetch.mockRejectedValue(
      new ApiError('TOPUP_PAID', 'That link has been paid and credited to the wallet.', 409),
    );

    await expect(deleteTopup('po_1')).resolves.toEqual({
      ok: false,
      code: 'TOPUP_PAID',
      message: 'That link has been paid and credited to the wallet.',
    });
  });

  /**
   * A refused removal still refetches. The refusal means this row has moved on
   * since it was rendered, so leaving the stale status on screen would leave
   * the same button under the same wrong word.
   */
  it('refreshes the page even when the removal is refused', async () => {
    apiFetch.mockRejectedValue(new ApiError('TOPUP_PAID', 'Paid.', 409));

    await deleteTopup('po_1');

    expect(vi.mocked(revalidatePath)).toHaveBeenCalledWith('/wallet');
  });

  it('escapes an id rather than pasting it into the path', async () => {
    apiFetch.mockResolvedValue({});

    await deleteTopup('po/../wallet');

    expect(apiFetch).toHaveBeenCalledWith(
      `/api/admin/wallet/topups/${encodeURIComponent('po/../wallet')}`,
      { method: 'DELETE' },
    );
  });
});
