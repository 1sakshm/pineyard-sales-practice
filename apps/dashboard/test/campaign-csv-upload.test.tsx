import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Campaign } from '@/lib/types';

/**
 * The upload dialog.
 *
 * The stages are the point. The upload creates the contacts and assigns them
 * in one call; the variable map is a second, separate request that can be
 * refused on its own — and when it is, the contacts stay assigned and the
 * refusal is reported rather than undone.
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

const onClose = vi.fn();
const onImported = vi.fn();

function open(over: Partial<Campaign> = {}, variables = ['order_number']) {
  return render(
    <CsvUpload
      campaign={campaign(over)}
      workspaceId="ws_1"
      agentVariables={variables}
      onClose={onClose}
      onImported={onImported}
    />,
  );
}

function csv(name: string, body: string): File {
  return new File([body], name, { type: 'text/csv' });
}

async function pick(...files: File[]) {
  const input = screen.getByLabelText('Choose CSV files') as HTMLInputElement;
  fireEvent.change(input, { target: { files } });
  await waitFor(() => expect(input.value).toBe(''));
}

const GOOD = 'Mobile,Full Name,Order Number\n+919876543210,Ada,A-1\n+919876543211,Bo,A-2\n';

beforeEach(() => {
  api.mockReset();
  upload.mockReset();
  onClose.mockReset();
  onImported.mockReset();
  api.mockResolvedValue({});
  upload.mockResolvedValue({ added: 2, duplicates: 0, reopened: false, invalid: [] });
});

afterEach(cleanup);

describe('the file step', () => {
  it('tells a file with no header apart from one with no rows under it', async () => {
    open();

    await pick(csv('empty.csv', ''));
    await screen.findByText('That file has no header row. The first line must name the columns.');

    await pick(csv('headers.csv', 'phone,name\n'));
    await screen.findByText('That file has a header row but no contacts under it.');
  });

  it('clears the input so the same file can be picked again after a fix', async () => {
    open();

    await pick(csv('a.csv', 'phone\n'));
    // Cleared unconditionally: a file input fires no change for a repeat pick.
    expect((screen.getByLabelText('Choose CSV files') as HTMLInputElement).value).toBe('');
  });

  it('names which file of the queue is on screen', async () => {
    open();

    await pick(csv('one.csv', GOOD), csv('two.csv', GOOD));

    expect(screen.getByText(/File 1 of 2/)).toBeTruthy();
    expect(screen.getByText('one.csv')).toBeTruthy();
  });
});

describe('the map step', () => {
  it('does not carry a half-typed name from one file onto the next', async () => {
    // The mapper holds its free-text drafts in its own state, and skipping a
    // file never unmounts it — so a draft keyed by column index reappeared on
    // the next file's column of that index, hiding that row's badge while the
    // mapping underneath it said something else.
    open(undefined, ['plan']);

    await pick(csv('one.csv', 'Mobile,plan\n+919876543210,Gold\n'), csv('two.csv', 'Mobile,plan\n+919876543211,Silver\n'));
    await screen.findByText('Map columns');

    fireEvent.change(screen.getByLabelText('Destination for column plan'), {
      target: { value: '__free_text__' },
    });
    fireEvent.change(screen.getByLabelText('New variable name for column plan'), {
      target: { value: 'half_typed' },
    });

    fireEvent.click(screen.getByRole('button', { name: /Skip this file/ }));
    await waitFor(() => expect(screen.getByText('two.csv')).toBeTruthy());

    // Back to a destination picker on the fresh file, not the previous file's
    // half-finished box.
    expect(screen.queryByDisplayValue('half_typed')).toBeNull();
    expect(screen.getByLabelText('Destination for column plan')).toBeTruthy();
  });

  it('refuses Continue until a column is pointed at the phone number', async () => {
    open();

    await pick(csv('a.csv', 'ref,city\n1,Pune\n'));
    await screen.findByText('Map a column to Phone number to continue.');

    expect(screen.getByRole('button', { name: 'Continue' })).toHaveProperty('disabled', true);

    fireEvent.change(screen.getByLabelText('Destination for column ref'), {
      target: { value: 'contact:phone' },
    });

    expect(screen.getByRole('button', { name: 'Continue' })).toHaveProperty('disabled', false);
  });

  it('refuses Continue while two columns claim one agent variable', async () => {
    open(undefined, ['plan']);

    await pick(csv('a.csv', 'phone,a,b\n+911,x,y\n'));
    await screen.findByText('Map columns');

    fireEvent.change(screen.getByLabelText('Destination for column a'), {
      target: { value: 'var:plan' },
    });
    fireEvent.change(screen.getByLabelText('Destination for column b'), {
      target: { value: 'var:plan' },
    });

    expect(screen.getByRole('button', { name: 'Continue' })).toHaveProperty('disabled', true);
  });
});

describe('the review step', () => {
  async function toReview(body = GOOD, over: Partial<Campaign> = {}) {
    open(over);
    await pick(csv('a.csv', body));
    await screen.findByText('Map columns');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  }

  it('counts what is ready and says the platform decides the rest', async () => {
    await toReview();

    expect(screen.getByText('Ready to send')).toBeTruthy();
    expect(screen.getByText(/decided when the file is sent/)).toBeTruthy();
    expect(screen.getByText(/existing details are\s+kept/)).toBeTruthy();
  });

  it('names the campaign’s own default country rather than deriving one', async () => {
    await toReview(GOOD, { defaultCountry: 'US' });

    expect(screen.getByText(/Numbers with no country code are read as US\./)).toBeTruthy();
  });

  it('says a plain ten-digit number is read as India when the campaign has no default', async () => {
    await toReview();

    expect(screen.getByText(/Plain 10-digit mobile numbers are read as India \(\+91\)/)).toBeTruthy();
  });

  it('says the same for a campaign whose default is India', async () => {
    await toReview(GOOD, { defaultCountry: 'IN' });

    expect(screen.getByText(/Plain 10-digit mobile numbers are read as India \(\+91\)/)).toBeTruthy();
  });

  it('lists the rows it can already rule out, by the line in the operator’s file', async () => {
    await toReview('phone,name\n,Ada\nnot a number,Bo\n+919876543210,Cy\n');

    expect(screen.getByText('Rows that cannot be sent')).toBeTruthy();
    expect(screen.getByText('No phone number in the mapped column.')).toBeTruthy();
    // Header is line 1, so the blank row is line 2.
    expect(screen.getAllByRole('row')[1].textContent).toContain('2');
  });
});

describe('submitting', () => {
  async function toReview(body = GOOD, over: Partial<Campaign> = {}, variables = ['order_number']) {
    open(over, variables);
    await pick(csv('a.csv', body));
    await screen.findByText('Map columns');
    fireEvent.change(screen.getByLabelText('Destination for column Order Number'), {
      target: { value: 'var:order_number' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
  }

  it('sends the operator’s file with the header row rewritten to what the server reads', async () => {
    await toReview();

    fireEvent.click(screen.getByRole('button', { name: /Import 2 contacts/ }));
    await screen.findByText('Upload complete');

    expect(upload).toHaveBeenCalledTimes(1);
    const [path, sent] = upload.mock.calls[0] as [string, File];
    expect(path).toBe('/api/workspaces/ws_1/campaigns/camp_1/contacts:upload');
    expect(await sent.text()).toBe(
      'phone,name,Order Number\n+919876543210,Ada,A-1\n+919876543211,Bo,A-2\n',
    );
  });

  it('patches the variable map as the only key, merged onto what is stored', async () => {
    await toReview(GOOD, { variableMap: { existing: 'kept' } });

    fireEvent.click(screen.getByRole('button', { name: /Import 2 contacts/ }));
    await screen.findByText('Upload complete');

    expect(api).toHaveBeenCalledWith('/api/workspaces/ws_1/campaigns/camp_1', {
      method: 'PATCH',
      body: { variableMap: { existing: 'kept', 'order number': 'order_number' } },
    });
    expect(screen.getByText('Variable mappings saved')).toBeTruthy();
    expect(screen.getByText('1')).toBeTruthy();
  });

  it('sends only what it told the operator it would send, and the report adds up', async () => {
    // Ten rows: three unusable, two repeating a number an earlier row carried,
    // five to send. The dialog says five are skipped before the upload, so
    // those five must not be in the file — sent, they come back a second time
    // as server rejections and as "already on this campaign", and the result
    // step then describes more rows than the operator's file has.
    upload.mockResolvedValue({ added: 4, duplicates: 1, reopened: false, invalid: [] });

    open();
    await pick(
      csv(
        'ten.csv',
        'phone,name\n+911,a\n,b\n+912,c\nnot a number,d\n+911,e\n+913,f\n+914,g\ncall me,h\n' +
          '+912,i\n+915,j\n',
      ),
    );
    await screen.findByText('Map columns');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    fireEvent.click(screen.getByRole('button', { name: /Import 5 contacts/ }));
    await screen.findByText('Upload complete');

    const [, sent] = upload.mock.calls[0] as [string, File];
    expect(await sent.text()).toBe('phone,name\n+911,a\n+912,c\n+913,f\n+914,g\n+915,j\n');

    // 4 added + 1 already on it + 0 rejected + 5 skipped = the ten rows in the
    // file they picked.
    const figures = screen.getAllByRole('definition').map((node) => node.textContent);
    expect(screen.getByText('Skipped before upload')).toBeTruthy();
    expect(figures).toContain('4');
    expect(figures).toContain('1');
    expect(figures).toContain('5');
  });

  it('does not patch when nothing was mapped to a variable', async () => {
    open();
    await pick(csv('a.csv', GOOD));
    await screen.findByText('Map columns');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    fireEvent.click(screen.getByRole('button', { name: /Import 2 contacts/ }));
    await screen.findByText('Upload complete');

    expect(api).not.toHaveBeenCalled();
    expect(screen.queryByText('Variable mappings saved')).toBeNull();
  });

  it('reports a refused mapping and keeps the contacts that landed', async () => {
    api.mockRejectedValue(
      new ApiError('CAMPAIGN_CONFIG_LOCKED', 'Cannot change variableMap on a running campaign.', 400),
    );
    await toReview(GOOD, { status: 'RUNNING', variableMap: { 'order number': 'other' } });

    fireEvent.click(screen.getByRole('button', { name: /Import 2 contacts/ }));
    await screen.findByText('Upload complete');

    expect(screen.getByText('2 contacts added to this campaign.')).toBeTruthy();
    expect(
      screen.getByText(/its column mapping can no longer be changed/),
    ).toBeTruthy();
    expect(screen.getByText('none')).toBeTruthy();
    // Reported, never retried: a second attempt would be refused identically.
    expect(api).toHaveBeenCalledTimes(1);
  });

  it('builds each file of a queue on the mapping the file before it saved', async () => {
    // `campaign` is a page-load snapshot and the detail page reloads only
    // through `onImported` — which does not fire when nothing landed, and is
    // async even when it does. Seeding the second PATCH from the prop alone
    // dropped the key the first one added, and the backend refuses a dropped
    // key exactly as firmly as a re-pointed one.
    upload.mockResolvedValue({ added: 0, duplicates: 2, reopened: false, invalid: [] });
    open({ status: 'RUNNING' }, ['city', 'company']);

    await pick(csv('one.csv', 'Mobile,city\n+919876543210,Pune\n'), csv('two.csv', 'Mobile,company\n+919876543211,Acme\n'));
    await screen.findByText('Map columns');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    fireEvent.click(screen.getByRole('button', { name: /Import 1 contact/ }));
    await screen.findByText('Upload complete');

    expect(api).toHaveBeenNthCalledWith(1, expect.any(String), {
      method: 'PATCH',
      body: { variableMap: { city: 'city' } },
    });
    // Nothing landed, so the page was never told to reload.
    expect(onImported).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Map next file' }));
    await screen.findByText('Map columns');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    fireEvent.click(screen.getByRole('button', { name: /Import 1 contact/ }));
    await screen.findByText('Upload complete');

    // Carries the first file's key rather than dropping it.
    expect(api).toHaveBeenNthCalledWith(2, expect.any(String), {
      method: 'PATCH',
      body: { variableMap: { city: 'city', company: 'company' } },
    });
  });

  it('reports a failed upload without claiming the mapping saved anything', async () => {
    upload.mockRejectedValue(new ApiError('CAMPAIGN_CONTACTS_LOCKED', 'This campaign was stopped.', 400));
    await toReview();

    fireEvent.click(screen.getByRole('button', { name: /Import 2 contacts/ }));
    await screen.findByText('Upload complete');

    expect(screen.getByText('Nothing was imported.')).toBeTruthy();
    expect(onImported).not.toHaveBeenCalled();
  });

  it('restates a rejected row by the line in the operator’s own file', async () => {
    upload.mockResolvedValue({
      added: 1,
      duplicates: 0,
      reopened: false,
      // The server counted lines in what we sent, which had the blank line out.
      invalid: [{ row: 2, phone: 'nope', reason: 'Not a valid phone number.' }],
    });

    open();
    await pick(csv('a.csv', 'phone\n\n+919876543210\n'));
    await screen.findByText('Map columns');
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    fireEvent.click(screen.getByRole('button', { name: /Import 1 contact/ }));
    await screen.findByText('Upload complete');

    const rows = screen.getAllByRole('row');
    expect(rows[rows.length - 1].textContent).toContain('3');
  });

  /** An upload of a few thousand rows takes a while; the button's label
   *  says "Importing…" and the sentence says the wait is expected. */
  it('says what the import is doing until it answers', async () => {
    let release: (value: unknown) => void = () => {};
    upload.mockReturnValue(new Promise((resolve) => (release = resolve)));

    await toReview();
    fireEvent.click(screen.getByRole('button', { name: /Import 2 contacts/ }));

    const saying = await screen.findByText(/importing the contacts/i);
    expect(saying.closest('[role="status"]')).not.toBeNull();

    release({ added: 2, duplicates: 0, reopened: false, invalid: [] });
    await screen.findByText('Upload complete');
    expect(screen.queryByText(/importing the contacts/i)).toBeNull();
  });

  it('refuses to be dismissed while a stage is in flight', async () => {
    let release: (value: unknown) => void = () => {};
    upload.mockReturnValue(new Promise((resolve) => (release = resolve)));

    await toReview();
    fireEvent.click(screen.getByRole('button', { name: /Import 2 contacts/ }));

    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.click(screen.getByLabelText('Close'));

    expect(onClose).not.toHaveBeenCalled();

    release({ added: 2, duplicates: 0, reopened: false, invalid: [] });
    await screen.findByText('Upload complete');

    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(onClose).toHaveBeenCalled();
  });
});
