import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ExportButton } from '@/components/analytics/export-button';

/**
 * The download.
 *
 * Not a plain `<a href>`, which is what it wants to be: the export route is
 * authenticated by the Clerk session token and an anchor cannot carry an
 * `Authorization` header. So it is a fetch, a blob URL, and a synthetic click —
 * and the failure mode a fetch introduces is silence, which is what these
 * cover.
 */

vi.mock('@clerk/nextjs', () => ({
  useAuth: () => ({ getToken: async () => 'session-token' }),
}));

vi.mock('@/lib/api', () => ({ API_BASE: 'http://backend.test' }));

const range = {
  from: new Date('2026-08-01T00:00:00.000Z'),
  to: new Date('2026-08-31T23:59:59.999Z'),
};

const fetchMock = vi.fn();
const createObjectURL = vi.fn(() => 'blob:fake');
const revokeObjectURL = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  createObjectURL.mockClear();
  revokeObjectURL.mockClear();

  vi.stubGlobal('fetch', fetchMock);
  // jsdom implements neither.
  URL.createObjectURL = createObjectURL as unknown as typeof URL.createObjectURL;
  URL.revokeObjectURL = revokeObjectURL as unknown as typeof URL.revokeObjectURL;
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function ok(body = 'call_id\r\n') {
  return {
    ok: true,
    status: 200,
    blob: async () => new Blob([body], { type: 'text/csv' }),
    json: async () => ({}),
  };
}

describe('ExportButton', () => {
  it('sends the session token and the range', async () => {
    fetchMock.mockResolvedValue(ok());

    render(<ExportButton workspaceId="ws_1" range={range} />);
    fireEvent.click(screen.getByRole('button', { name: /export csv/i }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain('/api/workspaces/ws_1/analytics/export');
    expect(url).toContain(`from=${encodeURIComponent(range.from.toISOString())}`);
    expect(init.headers.Authorization).toBe('Bearer session-token');
  });

  it('says the file is being prepared while it downloads', async () => {
    fetchMock.mockReturnValue(new Promise(() => {}));

    render(<ExportButton workspaceId="ws_1" range={range} />);
    fireEvent.click(screen.getByRole('button', { name: /export csv/i }));

    const saying = await screen.findByText(/preparing the csv/i);
    expect(saying.closest('[role="status"]')).not.toBeNull();
  });

  it('narrows to a campaign when given one', async () => {
    fetchMock.mockResolvedValue(ok());

    render(<ExportButton workspaceId="ws_1" range={range} campaignId="cmp_1" />);
    fireEvent.click(screen.getByRole('button', { name: /export csv/i }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(fetchMock.mock.calls[0][0]).toContain('campaignId=cmp_1');
  });

  it('revokes the object URL rather than holding it for the tab', async () => {
    fetchMock.mockResolvedValue(ok());

    render(<ExportButton workspaceId="ws_1" range={range} />);
    fireEvent.click(screen.getByRole('button', { name: /export csv/i }));

    // Deferred a tick past the click rather than revoked synchronously — see
    // the component. That ordering is not asserted here: doing so means spying
    // on `setTimeout`, which tests the implementation rather than the promise,
    // and `waitFor` cannot see a window that small.
    await waitFor(() => expect(revokeObjectURL).toHaveBeenCalledWith('blob:fake'));
  });

  it('reports a refused export instead of doing nothing', async () => {
    // A button that silently does nothing reads as a broken browser, and the
    // reader retries the wrong thing.
    fetchMock.mockResolvedValue({
      ok: false,
      status: 404,
      json: async () => ({ success: false, error: { code: 'NOT_FOUND', message: 'Campaign not found.' } }),
      blob: async () => new Blob(),
    });

    render(<ExportButton workspaceId="ws_1" range={range} campaignId="cmp_gone" />);
    fireEvent.click(screen.getByRole('button', { name: /export csv/i }));

    expect(await screen.findByText('Campaign not found.')).toBeTruthy();
  });

  /** A stalled export must not leave the control disabled until a reload. The
   *  fetch carries a timeout signal, and the timeout reads as its own message. */
  it('bounds the wait, and says so when it runs out', async () => {
    fetchMock.mockImplementation(async (_url: string, init: RequestInit) => {
      expect(init.signal).toBeInstanceOf(AbortSignal);
      throw new DOMException('signal timed out', 'TimeoutError');
    });

    render(<ExportButton workspaceId="ws_1" range={range} />);
    fireEvent.click(screen.getByRole('button'));

    // By its text: while the export is in flight there is a second status
    // line, the one saying it is being prepared.
    const failure = await screen.findByText(/took too long/);
    expect(failure.closest('[role="status"]')).not.toBeNull();
    await waitFor(() => expect(screen.getByRole('button')).toHaveProperty('disabled', false));
  });

  it('reports a network failure too', async () => {
    fetchMock.mockRejectedValue(new Error('offline'));

    render(<ExportButton workspaceId="ws_1" range={range} />);
    fireEvent.click(screen.getByRole('button', { name: /export csv/i }));

    expect(await screen.findByRole('status')).toBeTruthy();
  });

  it('clears a previous failure when the reader tries again', async () => {
    fetchMock.mockRejectedValueOnce(new Error('offline'));

    render(<ExportButton workspaceId="ws_1" range={range} />);
    const button = screen.getByRole('button', { name: /export csv/i });

    fireEvent.click(button);
    await screen.findByRole('status');

    fetchMock.mockResolvedValue(ok());
    fireEvent.click(button);

    await waitFor(() => expect(screen.queryByRole('status')).toBeNull());
  });
});
