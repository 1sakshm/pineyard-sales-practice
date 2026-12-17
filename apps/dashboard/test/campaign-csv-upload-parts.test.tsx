import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Campaign } from '@/lib/types';

/**
 * A file too big for one request travels as several.
 *
 * Production reaches the API through the dashboard's own origin, where Vercel
 * refuses a body over 4.5 MB before the backend sees it. The cap is shrunk
 * here so a few rows make several parts; the rule under test is that the
 * operator still sees ONE upload: one set of totals, rejected rows numbered in
 * their own file, and an honest account of how far a failed import got.
 */

class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

const api = vi.fn();
const upload = vi.fn();

vi.mock('@/lib/api', () => ({
  useApi: () => api,
  useUpload: () => upload,
  API_BASE: 'http://backend.test',
  ApiError,
}));

// Header `phone,name\n` is 11 bytes and each row below 18, so two rows a part.
vi.mock('@/lib/campaigns/csv-import', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/campaigns/csv-import')>()),
  UPLOAD_PART_BYTES: 50,
}));

const { CsvUpload } = await import('@/components/campaigns/csv-upload');

function campaign(over: Partial<Campaign> = {}): Campaign {
  return {
    id: 'camp_1',
    name: 'Q3 outreach',
    agentId: 'agent_1',
    agent: { id: 'agent_1', name: 'Ana', status: 'ready' },
    phoneNumberId: null,
    phoneNumber: null,
    phoneNumberIds: [],
    status: 'DRAFT',
    description: null,
    fromTime: null,
    toTime: null,
    timezone: null,
    defaultCountry: null,
    retryCount: 2,
    cooldownMinutes: 30,
    retryDelaysMinutes: [],
    concurrencyLimit: 2,
    retryConcurrency: 0,
    retrySharePercent: 0,
    callbackEnabled: true,
    goalEnabled: false,
    // The follow-up lane, live since 2026-09-09. Zero follow-ups keeps these
    // fixtures describing what they always did: one conversation and no more.
    maxGoalFollowUps: 0,
    followUpDelayHours: 24,
    maxDialsPerDay: 2,
    variableMap: null,
    scheduledStartAt: null,
    scheduleError: null,
    totalContacts: 0,
    completedCount: 0,
    failedCount: 0,
    skippedCount: 0,
    startedAt: null,
    pausedAt: null,
    completedAt: null,
    stoppedAt: null,
    createdAt: '2026-08-01T00:00:00.000Z',
    updatedAt: '2026-08-01T00:00:00.000Z',
    contactCount: 0,
    ...over,
  };
}

const onImported = vi.fn();

// Five rows, so parts of 2 + 2 + 1.
const FIVE =
  'phone,name\n+919876543210,Ada\n+919876543211,Bob\n+919876543212,Cy\n' +
  '+919876543213,Di\n+919876543214,Ed\n';

async function importFile(body = FIVE) {
  render(
    <CsvUpload
      campaign={campaign()}
      workspaceId="ws_1"
      agentVariables={[]}
      onClose={vi.fn()}
      onImported={onImported}
    />,
  );
  const input = screen.getByLabelText('Choose CSV files') as HTMLInputElement;
  fireEvent.change(input, { target: { files: [new File([body], 'big.csv', { type: 'text/csv' })] } });
  await screen.findByText('Map columns');
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  fireEvent.click(screen.getByRole('button', { name: /Import 5 contacts/ }));
  await screen.findByText('Upload complete');
}

function alertText() {
  return screen
    .getAllByRole('alert')
    .map((node) => node.textContent)
    .join(' ');
}

beforeEach(() => {
  api.mockReset();
  upload.mockReset();
  onImported.mockReset();
});

afterEach(cleanup);

describe('a file larger than one request', () => {
  it('sends it as headed parts, one after another, every row once', async () => {
    upload.mockResolvedValue({ added: 1, duplicates: 0, reopened: false, invalid: [] });
    await importFile();

    expect(upload).toHaveBeenCalledTimes(3);
    const texts = await Promise.all(
      (upload.mock.calls as [string, File][]).map(([path, file]) => {
        expect(path).toBe('/api/workspaces/ws_1/campaigns/camp_1/contacts:upload');
        return file.text();
      }),
    );
    expect(texts).toEqual([
      'phone,name\n+919876543210,Ada\n+919876543211,Bob\n',
      'phone,name\n+919876543212,Cy\n+919876543213,Di\n',
      'phone,name\n+919876543214,Ed\n',
    ]);
  });

  it('reports the parts as one upload, rejects numbered in the operator\u2019s file', async () => {
    upload
      .mockResolvedValueOnce({ added: 2, duplicates: 0, reopened: false, invalid: [] })
      .mockResolvedValueOnce({
        added: 1,
        duplicates: 0,
        reopened: false,
        // Line 3 of the second request is the fourth data row: line 5 of the file.
        invalid: [{ row: 3, phone: '+919876543213', reason: 'Not a valid number' }],
      })
      .mockResolvedValueOnce({ added: 0, duplicates: 1, reopened: true, invalid: [] });
    await importFile();

    expect(screen.getByRole('status').textContent).toContain('3 contacts added to this campaign.');
    expect(screen.getByRole('status').textContent).toContain('1 contact were already on it');
    expect(screen.getByRole('status').textContent).toContain('press Resume');
    const rows = screen.getAllByRole('row').map((row) => row.textContent);
    expect(rows.some((text) => text?.startsWith('5+919876543213'))).toBe(true);
    expect(onImported).toHaveBeenCalledTimes(1);
  });

  it('stops at a failed part and says how much landed and that a retry is safe', async () => {
    upload
      .mockResolvedValueOnce({ added: 2, duplicates: 0, reopened: false, invalid: [] })
      .mockRejectedValueOnce(new ApiError('UPSTREAM_ERROR', 'down', 502));
    await importFile();

    expect(upload).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('status').textContent).toBe('2 contacts added to this campaign.');
    const alert = alertText();
    expect(alert).toContain('2 of 5 contacts were imported before it stopped');
    expect(alert).toContain('Uploading the same file again is safe');
    // The landed rows are real, so the campaign behind the dialog refreshes.
    expect(onImported).toHaveBeenCalledTimes(1);
  });

  it('offers a retry after a network failure too', async () => {
    upload
      .mockResolvedValueOnce({ added: 2, duplicates: 0, reopened: false, invalid: [] })
      .mockRejectedValueOnce(new ApiError('NETWORK_ERROR', 'offline', 0));
    await importFile();

    expect(alertText()).toContain('Uploading the same file again is safe');
  });

  /** A stopped campaign refuses the same file again, so retrying is no remedy. */
  it('does not offer a retry when the campaign refused the part', async () => {
    upload
      .mockResolvedValueOnce({ added: 2, duplicates: 0, reopened: false, invalid: [] })
      .mockRejectedValueOnce(new ApiError('CAMPAIGN_CONTACTS_LOCKED', 'This campaign was stopped.', 400));
    await importFile();

    const alert = alertText();
    expect(alert).toContain('2 of 5 contacts were imported before it stopped');
    expect(alert).not.toContain('Uploading the same file again is safe');
  });

  it('counts only contacts the server took, not rows it refused, before a failed part', async () => {
    upload
      // Both rows of the first part refused: nothing from it was imported.
      .mockResolvedValueOnce({
        added: 0,
        duplicates: 0,
        reopened: false,
        invalid: [
          { row: 2, phone: '+919876543210', reason: 'Not a valid number' },
          { row: 3, phone: '+919876543211', reason: 'Not a valid number' },
        ],
      })
      .mockResolvedValueOnce({ added: 1, duplicates: 1, reopened: false, invalid: [] })
      .mockRejectedValueOnce(new ApiError('UPSTREAM_ERROR', 'down', 502));
    await importFile();

    const alert = screen
      .getAllByRole('alert')
      .map((node) => node.textContent)
      .join(' ');
    expect(alert).toContain('2 of 5 contacts were imported before it stopped');
  });

  it('says nothing was imported when every landed row was refused', async () => {
    upload
      .mockResolvedValueOnce({
        added: 0,
        duplicates: 0,
        reopened: false,
        invalid: [
          { row: 2, phone: '+919876543210', reason: 'Not a valid number' },
          { row: 3, phone: '+919876543211', reason: 'Not a valid number' },
        ],
      })
      .mockRejectedValueOnce(new ApiError('UPSTREAM_ERROR', 'down', 502));
    await importFile();

    expect(screen.queryByText(/contacts were imported before it stopped/)).toBeNull();
  });

  it('says nothing about a partial import when the first part fails', async () => {
    upload.mockRejectedValueOnce(new ApiError('CAMPAIGN_CONTACTS_LOCKED', 'This campaign was stopped.', 400));
    await importFile();

    expect(upload).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('status').textContent).toBe('Nothing was imported.');
    expect(screen.queryByText(/imported before it stopped/)).toBeNull();
  });

  it('sends no further parts once the dialog is gone', async () => {
    let land!: (value: unknown) => void;
    upload.mockImplementationOnce(() => new Promise((resolve) => (land = resolve)));
    upload.mockResolvedValue({ added: 1, duplicates: 0, reopened: false, invalid: [] });

    const { unmount } = render(
      <CsvUpload
        campaign={campaign()}
        workspaceId="ws_1"
        agentVariables={[]}
        onClose={vi.fn()}
        onImported={onImported}
      />,
    );
    const input = screen.getByLabelText('Choose CSV files') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File([FIVE], 'big.csv', { type: 'text/csv' })] } });
    await screen.findByText('Map columns');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    fireEvent.click(screen.getByRole('button', { name: /Import 5 contacts/ }));
    await waitFor(() => expect(upload).toHaveBeenCalledTimes(1));

    unmount();
    await act(async () => {
      land({ added: 2, duplicates: 0, reopened: false, invalid: [] });
    });

    expect(upload).toHaveBeenCalledTimes(1);
  });
});
