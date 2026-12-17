import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { Campaign, CampaignContact, CampaignContactPage } from '@/lib/types';

/**
 * Everyone who has called an inbound campaign's number. The contacts
 * endpoint, read as people rather than as a dial roster: no attempt pips,
 * no next action, no upload panel.
 */

const api = vi.fn();
vi.mock('@/lib/api', () => ({
  useApi: () => api,
  useUpload: () => vi.fn(),
  API_BASE: 'http://backend.test',
  ApiError: class ApiError extends Error {},
}));

const { InboundCallersTab } = await import('@/app/(dash)/campaigns/[id]/inbound-callers-tab');

const campaign = { id: 'camp_1', status: 'RUNNING', type: 'INBOUND' } as Campaign;

function caller(over: Partial<CampaignContact> = {}): CampaignContact {
  return {
    id: 'cc_1',
    status: 'COMPLETED',
    attempts: 0,
    lastAttemptAt: null,
    nextEligibleAt: null,
    callbackAt: null,
    callbackCount: 0,
    callbackPending: false,
    armKind: 'FRESH',
    disposition: 'completed',
    answeredBy: null,
    followUpCount: 0,
    goalAchieved: null,
    lastSessionId: null,
    createdAt: '2026-09-10T00:00:00.000Z',
    contactId: 'c_1',
    phone: '+919876543210',
    name: 'Rahul',
    email: null,
    tags: [],
    metadata: {},
    goal: { memory: null, lastCallNote: '', goalMissing: null },
    inbound: { calls: 40, talkSecs: 5400, lastCallAt: '2026-09-10T20:55:12.000Z' },
    ...over,
  } as CampaignContact;
}

function page(contacts: CampaignContact[], total = contacts.length): CampaignContactPage {
  return { contacts, total };
}

beforeEach(() => api.mockReset());
afterEach(() => cleanup());

describe('InboundCallersTab', () => {
  it('lists each caller with their calls, last call and talk time', async () => {
    api.mockResolvedValue(page([caller(), caller({ id: 'cc_2', contactId: 'c_2', name: null, phone: '+910000000009', inbound: { calls: 1, talkSecs: 20, lastCallAt: null } })]));
    render(<InboundCallersTab campaign={campaign} workspaceId="ws_1" page={1} search="" onPage={() => {}} onSearch={() => {}} onOpenJourney={() => {}} />);

    expect(await screen.findByText('Rahul')).toBeTruthy();
    expect(screen.getByText('40')).toBeTruthy();
    expect(screen.getByText('1h 30m')).toBeTruthy();
    expect(screen.getByText('Unnamed caller')).toBeTruthy();
    expect(screen.queryByText(/Next action/)).toBeNull();
    expect(screen.queryByText(/Choose file/)).toBeNull();
    expect(api.mock.calls[0]![0]).toContain('/campaigns/camp_1/contacts?limit=50&offset=0');
  });

  it('opens a caller’s journey', async () => {
    const onOpenJourney = vi.fn();
    api.mockResolvedValue(page([caller()]));
    render(<InboundCallersTab campaign={campaign} workspaceId="ws_1" page={1} search="" onPage={() => {}} onSearch={() => {}} onOpenJourney={onOpenJourney} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Journey' }));
    expect(onOpenJourney).toHaveBeenCalledWith(expect.objectContaining({ id: 'cc_1' }));
  });

  it('says nobody has called yet rather than drawing an empty table', async () => {
    api.mockResolvedValue(page([]));
    render(<InboundCallersTab campaign={campaign} workspaceId="ws_1" page={1} search="" onPage={() => {}} onSearch={() => {}} onOpenJourney={() => {}} />);

    expect(await screen.findByText('Nobody has called yet')).toBeTruthy();
  });

  /**
   * An older backend sends no `inbound` block per contact. Four separate
   * guards were written for it and none of them was covered — the block being
   * absent must read as MISSING, never as a caller who has never called.
   */
  it('reads an absent per-contact block as missing, not as zero calls', async () => {
    api.mockResolvedValue(page([caller({ inbound: undefined })]));
    render(<InboundCallersTab campaign={campaign} workspaceId="ws_1" page={1} search="" onPage={() => {}} onSearch={() => {}} onOpenJourney={() => {}} />);

    expect(await screen.findByText('Rahul')).toBeTruthy();
    expect(screen.queryByText('0')).toBeNull();
    expect(screen.queryByText('0s')).toBeNull();
  });

  it('searches, and starts that search at the first page', async () => {
    const onSearch = vi.fn();
    api.mockResolvedValue(page([caller()]));
    render(<InboundCallersTab campaign={campaign} workspaceId="ws_1" page={1} search="" onPage={() => {}} onSearch={onSearch} onOpenJourney={() => {}} />);

    await screen.findByText('Rahul');
    const box = screen.getByLabelText('Search callers');
    fireEvent.change(box, { target: { value: ' rahul ' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    // Trimmed once, here — the URL is written trimmed, so committing the raw
    // draft would store a value the round trip could never return.
    expect(onSearch).toHaveBeenCalledWith('rahul');
  });

  it('sends the search to the contacts endpoint', async () => {
    api.mockResolvedValue(page([caller()]));
    render(<InboundCallersTab campaign={campaign} workspaceId="ws_1" page={1} search="rahul" onPage={() => {}} onSearch={() => {}} onOpenJourney={() => {}} />);

    await screen.findByText('Rahul');
    expect(api.mock.calls[0]![0]).toContain('&search=rahul');
  });

  /**
   * A page past the end of a list is a different answer from an empty one, and
   * the pager only renders when there is more than one page — so `?cpage=7` on
   * a 20-caller campaign was a dead end.
   */
  it('offers a way back when the page is past the end of the list', async () => {
    const onPage = vi.fn();
    api.mockResolvedValue(page([], 20));
    render(<InboundCallersTab campaign={campaign} workspaceId="ws_1" page={7} search="" onPage={onPage} onSearch={() => {}} onOpenJourney={() => {}} />);

    expect(await screen.findByText('No callers on this page')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Back to the first page' }));
    expect(onPage).toHaveBeenCalledWith(1);
  });
});
