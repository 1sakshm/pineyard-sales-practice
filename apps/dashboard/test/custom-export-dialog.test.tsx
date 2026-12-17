import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { CustomExportDialog, EXPORT_GROUPS } from '@/components/campaigns/custom-export-dialog';

/**
 * The custom export dialog: which groups it asks for, in what order, over
 * which range, and that a refusal is shown rather than swallowed.
 */

vi.mock('@clerk/nextjs', () => ({
  useAuth: () => ({ getToken: async () => 'session-token' }),
}));

vi.mock('@/lib/api', () => ({ API_BASE: 'http://backend.test' }));

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  URL.createObjectURL = vi.fn(() => 'blob:fake') as unknown as typeof URL.createObjectURL;
  URL.revokeObjectURL = vi.fn() as unknown as typeof URL.revokeObjectURL;
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const ok = () => ({
  ok: true,
  status: 200,
  blob: async () => new Blob(['Lead ID\r\n'], { type: 'text/csv' }),
  json: async () => ({}),
});

const range = { from: new Date('2026-09-01T00:00:00Z'), to: new Date('2026-09-15T23:59:59.999Z') };

const dialog = (props: Partial<React.ComponentProps<typeof CustomExportDialog>> = {}) => (
  <CustomExportDialog
    workspaceId="ws_1"
    campaignId="cmp_1"
    campaignName="September Touchbase"
    onClose={props.onClose ?? (() => {})}
    {...props}
  />
);

const box = (label: string) => screen.getByRole('checkbox', { name: new RegExp(`^${label}`) });
const requested = () => new URL(fetchMock.mock.calls[0][0] as string);

describe('CustomExportDialog', () => {
  it('offers every group, with attempts and credits ticked by default', () => {
    render(dialog());

    for (const group of EXPORT_GROUPS) expect(box(group.label)).toBeTruthy();
    expect((box('Attempt outcome') as HTMLInputElement).checked).toBe(true);
    expect((box('Credits') as HTMLInputElement).checked).toBe(true);
    expect((box('Transcript') as HTMLInputElement).checked).toBe(false);
  });

  /** Canonical order in the query, whatever order the boxes were ticked in. */
  it('asks for the ticked groups in canonical order, with the token', async () => {
    fetchMock.mockResolvedValue(ok());

    render(dialog());
    fireEvent.click(box('Session metadata'));
    fireEvent.click(box('Transcript'));
    fireEvent.click(box('Credits'));
    fireEvent.click(screen.getByRole('button', { name: 'Download CSV' }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());

    const url = requested();
    expect(url.pathname).toBe('/api/workspaces/ws_1/campaigns/cmp_1/export/custom');
    expect(url.searchParams.get('fields')).toBe('attempts,transcript,session');
    expect(url.searchParams.get('from')).toBeNull();
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer session-token');
  });

  it('bounds the request to the range it was given, and says so', async () => {
    fetchMock.mockResolvedValue(ok());

    render(dialog({ range }));
    expect(screen.getByText(/dials started/i)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Download CSV' }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());

    const url = requested();
    expect(url.searchParams.get('from')).toBe(range.from.toISOString());
    expect(url.searchParams.get('to')).toBe(range.to.toISOString());
  });

  it('will not download with nothing ticked', () => {
    render(dialog());
    fireEvent.click(box('Attempt outcome'));
    fireEvent.click(box('Credits'));

    expect(screen.getByRole('button', { name: 'Download CSV' })).toHaveProperty('disabled', true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('closes after a download and stays open on a refusal, showing why', async () => {
    const onClose = vi.fn();
    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 400,
      json: async () => ({ error: { message: 'Unknown export field group: bogus.' } }),
    });

    render(dialog({ onClose }));
    fireEvent.click(screen.getByRole('button', { name: 'Download CSV' }));

    expect((await screen.findByRole('alert')).textContent).toContain('Unknown export field group');
    expect(onClose).not.toHaveBeenCalled();

    fetchMock.mockResolvedValueOnce(ok());
    fireEvent.click(screen.getByRole('button', { name: 'Download CSV' }));

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  /** A custom export can carry every transcript of a campaign; the fieldset
   *  greys and the button spins, and the sentence says the wait is expected. */
  it('says the file is being prepared while it downloads', async () => {
    fetchMock.mockReturnValue(new Promise(() => {}));

    render(dialog());
    fireEvent.click(screen.getByRole('button', { name: 'Download CSV' }));

    const saying = await screen.findByText(/preparing the csv/i);
    expect(saying.closest('[role="status"]')).not.toBeNull();
  });

  it('names the file from a reduced campaign name', async () => {
    fetchMock.mockResolvedValue(ok());
    const anchors: string[] = [];
    const click = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      anchors.push(this.download);
    };

    try {
      render(dialog());
      fireEvent.click(screen.getByRole('button', { name: 'Download CSV' }));
      await waitFor(() => expect(anchors).toHaveLength(1));
    } finally {
      HTMLAnchorElement.prototype.click = click;
    }

    expect(anchors[0]).toMatch(/^September_Touchbase_custom_\d{8}_\d{6}\.csv$/);
  });
});
