import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { CampaignExportMenu } from '@/components/campaigns/export-menu';

/**
 * The campaign's `Reports` menu.
 *
 * Three exports behind one worded trigger. The mechanics are shared with the
 * analytics export and covered there; what is graded here is that each item
 * asks for the right file, that the custom item opens the dialog rather than
 * downloading, and that a failure is visible.
 */

vi.mock('@clerk/nextjs', () => ({
  useAuth: () => ({ getToken: async () => 'session-token' }),
}));

vi.mock('@/lib/api', () => ({ API_BASE: 'http://backend.test' }));

const fetchMock = vi.fn();
const createObjectURL = vi.fn(() => 'blob:fake');
const revokeObjectURL = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  URL.createObjectURL = createObjectURL as unknown as typeof URL.createObjectURL;
  URL.revokeObjectURL = revokeObjectURL as unknown as typeof URL.revokeObjectURL;
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const ok = (body = 'Lead Link\r\n') => ({
  ok: true,
  status: 200,
  blob: async () => new Blob([body], { type: 'text/csv' }),
  json: async () => ({}),
});

const menu = () => <CampaignExportMenu workspaceId="ws_1" campaignId="cmp_1" campaignName="September Touchbase" />;

const open = () => fireEvent.click(screen.getByRole('button', { name: 'Reports' }));
const choose = (name: RegExp) => {
  open();
  fireEvent.click(screen.getByRole('menuitem', { name }));
};

describe('CampaignExportMenu', () => {
  it('is one worded trigger holding the three exports', () => {
    render(menu());

    expect(screen.queryByRole('menu')).toBeNull();
    open();
    const items = screen.getAllByRole('menuitem').map((el) => el.textContent);
    expect(items[0]).toMatch(/^Leads CSV/);
    expect(items[1]).toMatch(/^Call detail CSV/);
    expect(items[2]).toMatch(/^Custom export/);
  });

  /** The two dial-log sheets would hand an inbound campaign an empty file. */
  it('on an inbound-only campaign, disables the two sheets with the reason and keeps custom export live', () => {
    render(<CampaignExportMenu workspaceId="ws_1" campaignId="cmp_1" campaignName="Support" inboundOnly />);
    open();

    const leads = screen.getByRole('menuitem', { name: /leads/i });
    expect(leads.getAttribute('aria-disabled')).toBe('true');
    expect(leads.textContent).toContain('Inbound campaigns have no dial log');
    expect(screen.getByRole('menuitem', { name: /call detail/i }).getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByRole('menuitem', { name: /^Custom export/ }).getAttribute('aria-disabled')).toBeNull();

    fireEvent.click(leads);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('asks for the leads file, with the session token', async () => {
    fetchMock.mockResolvedValue(ok());

    render(menu());
    choose(/leads/i);

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('http://backend.test/api/workspaces/ws_1/campaigns/cmp_1/export/leads');
    expect(init.headers.Authorization).toBe('Bearer session-token');
  });

  it('asks for the call detail from the other item', async () => {
    fetchMock.mockResolvedValue(ok());

    render(menu());
    choose(/call detail/i);

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());

    expect(fetchMock.mock.calls[0][0]).toBe(
      'http://backend.test/api/workspaces/ws_1/campaigns/cmp_1/export/calls',
    );
  });

  /** The custom item opens the dialog and downloads nothing on its own. */
  it('opens the custom export dialog rather than downloading', async () => {
    render(menu());
    choose(/custom export/i);

    expect(await screen.findByRole('dialog', { name: 'Custom export' })).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
    // From the header the whole campaign is walked, and the dialog says so.
    expect(screen.getByText(/every dial this campaign has placed/i)).toBeTruthy();
  });

  it('says so when the export is refused', async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 404,
      json: async () => ({ error: { message: 'Campaign not found.' } }),
    });

    render(menu());
    choose(/leads/i);

    await waitFor(() =>
      expect(screen.getAllByRole('status').some((el) => el.textContent?.includes('Campaign not found.'))).toBe(true),
    );
  });

  /** One sheet at a time: both are the same walk over the same campaign. The
   *  items stay in the menu with a reason rather than vanishing. */
  it('disables both sheets while one downloads, says which is coming, and frees them after', async () => {
    let release: (value: unknown) => void = () => {};
    fetchMock.mockReturnValue(
      new Promise((resolve) => {
        release = resolve;
      }),
    );

    render(menu());
    choose(/leads/i);

    expect((await screen.findByRole('status')).textContent).toContain('Preparing leads CSV');

    open();
    expect(screen.getByRole('menuitem', { name: /leads/i }).getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByRole('menuitem', { name: /call detail/i }).getAttribute('aria-disabled')).toBe('true');
    // The custom export is a different walk and stays available.
    expect(screen.getByRole('menuitem', { name: /custom/i }).getAttribute('aria-disabled')).toBeNull();
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });

    release(ok());

    await waitFor(() => expect(screen.queryByRole('status')).toBeNull());
    open();
    expect(screen.getByRole('menuitem', { name: /leads/i }).getAttribute('aria-disabled')).toBeNull();
  });

  it('clears a previous failure when the reader tries again', async () => {
    fetchMock.mockRejectedValueOnce(new Error('offline'));

    render(menu());
    choose(/leads/i);
    await waitFor(() =>
      expect(screen.getAllByRole('status').some((el) => el.textContent?.includes('offline'))).toBe(true),
    );

    fetchMock.mockResolvedValue(ok());
    choose(/leads/i);

    await waitFor(() => expect(screen.queryByRole('status')).toBeNull());
  });

  it('names the leads file from a reduced campaign name and a stamp', async () => {
    fetchMock.mockResolvedValue(ok());
    const anchors: string[] = [];
    const click = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {
      anchors.push(this.download);
    };

    try {
      render(menu());
      choose(/leads/i);
      await waitFor(() => expect(anchors).toHaveLength(1));
    } finally {
      HTMLAnchorElement.prototype.click = click;
    }

    expect(anchors[0]).toMatch(/^September_Touchbase_leads_\d{8}_\d{6}\.csv$/);
  });
});
