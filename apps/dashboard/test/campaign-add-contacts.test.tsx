import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Campaign } from '@/lib/types';

/**
 * The add panel — a CSV importer, and nothing else.
 *
 * It used to offer three ways in: pick contacts out of the workspace library,
 * add everyone carrying a tag, or upload a file. The two library modes are
 * gone. Nobody assembles a campaign by ticking twenty-five boxes at a time out
 * of a list of fifteen hundred unnamed numbers, and the picker opening first
 * made that the thing the tab looked like it was for.
 *
 * So most of this file is about what the panel must NOT do: no library read,
 * no tag read, no submit button of its own. The dialog it opens does the
 * adding and reports its own result.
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

vi.mock('@/lib/api', () => ({
  useApi: () => api,
  useUpload: () => vi.fn(),
  API_BASE: 'http://backend.test',
  ApiError,
}));

/**
 * The importer, as a stub: this file tests the wiring into it — which agent
 * variables it is handed, and what closing and importing do to the page —
 * never the dialog itself, which has a suite of its own.
 */
vi.mock('@/components/campaigns/csv-upload', () => ({
  CsvUpload: ({
    agentVariables,
    variablesUnavailable,
    onClose,
    onImported,
  }: {
    agentVariables: string[];
    variablesUnavailable: boolean;
    onClose: () => void;
    onImported: () => void;
  }) => (
    <div role="dialog" aria-label="Import contacts">
      <p>{`variables: ${agentVariables.join(',') || 'none'}`}</p>
      {variablesUnavailable ? <p>variables unavailable</p> : null}
      <button type="button" onClick={onImported}>
        Stub import
      </button>
      <button type="button" onClick={onClose}>
        Stub close
      </button>
    </div>
  ),
}));

const { AddContacts } = await import('@/components/campaigns/add-contacts');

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

const onAdded = vi.fn();

/** Answers the one request the panel makes. */
function serve({ variables = ['plan'], fail = false }: { variables?: string[]; fail?: boolean } = {}) {
  api.mockImplementation((path: string) => {
    if (path.includes('/agents/')) {
      return fail
        ? Promise.reject(new ApiError('INTERNAL_ERROR', 'Boom.', 500))
        : Promise.resolve({ variables });
    }

    return Promise.reject(new Error(`unexpected request: ${path}`));
  });
}

function mount(over: Partial<Campaign> = {}) {
  return render(<AddContacts campaign={campaign(over)} workspaceId="ws_1" onAdded={onAdded} />);
}

beforeEach(() => {
  api.mockReset();
  onAdded.mockReset();
  serve();
});

afterEach(cleanup);

describe('the panel', () => {
  it('offers the importer and no way to choose a mode', async () => {
    mount();

    expect(await screen.findByRole('button', { name: /Choose file/ })).toBeTruthy();
    expect(screen.queryByRole('group', { name: 'How to add contacts' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Pick contacts' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'By tag' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Upload CSV' })).toBeNull();
  });

  it('never reads the contact library or the tag list', async () => {
    mount();
    await screen.findByRole('button', { name: /Choose file/ });

    const paths = api.mock.calls.map(([path]) => String(path));
    expect(paths.some((path) => path.includes('/contacts?'))).toBe(false);
    expect(paths.some((path) => path.includes('/contacts/tags'))).toBe(false);
  });

  it('has no submit button of its own — the dialog submits itself', async () => {
    mount();
    await screen.findByRole('button', { name: /Choose file/ });

    expect(screen.queryByRole('button', { name: 'Add to campaign' })).toBeNull();
  });

  it('reads the agent before offering the mapper', async () => {
    mount();

    // Never a mapper over an unread agent: that renders as an agent with no
    // variables, which is a different and false claim.
    expect(screen.getByText(/Reading this campaign’s agent…/)).toBeTruthy();

    await waitFor(() => expect(api).toHaveBeenCalledWith('/api/workspaces/ws_1/agents/agent_1'));
    expect(await screen.findByRole('button', { name: /Choose file/ })).toBeTruthy();
  });
});

describe('the importer', () => {
  it('hands the dialog the agent’s declared variables', async () => {
    serve({ variables: ['plan', 'city'] });
    mount();

    fireEvent.click(await screen.findByRole('button', { name: /Choose file/ }));

    expect(screen.getByRole('dialog', { name: 'Import contacts' })).toBeTruthy();
    expect(screen.getByText('variables: plan,city')).toBeTruthy();
    expect(screen.queryByText('variables unavailable')).toBeNull();
  });

  it('still opens over an agent that could not be read, and says so', async () => {
    serve({ fail: true });
    mount();

    fireEvent.click(await screen.findByRole('button', { name: /Choose file/ }));

    expect(screen.getByText('variables: none')).toBeTruthy();
    expect(screen.getByText('variables unavailable')).toBeTruthy();
  });

  it('refreshes the page’s counts once an import lands', async () => {
    mount();
    fireEvent.click(await screen.findByRole('button', { name: /Choose file/ }));

    fireEvent.click(screen.getByRole('button', { name: 'Stub import' }));

    expect(onAdded).toHaveBeenCalled();
  });

  it('closes back to the panel rather than to a mode that no longer exists', async () => {
    mount();
    fireEvent.click(await screen.findByRole('button', { name: /Choose file/ }));

    fireEvent.click(screen.getByRole('button', { name: 'Stub close' }));

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('button', { name: /Choose file/ })).toBeTruthy();
  });
});

/**
 * The sample file.
 *
 * The importer matches a variable by its exact name, so an operator who does
 * not already know the agent's declared names cannot build a file that maps —
 * and nothing else on this tab names them. The control exists to hand those
 * names over as a file, which is why every test here reads what actually
 * lands in the blob rather than that a click happened.
 */
describe('the sample CSV', () => {
  /**
   * jsdom implements neither object-URL method, so they are assigned rather
   * than spied on — `vi.spyOn` refuses a property that is not there — and the
   * anchor's own click is captured for the filename.
   */
  const url = URL as unknown as Record<string, unknown>;
  const clickSpy = HTMLAnchorElement.prototype.click;

  function captureDownload() {
    const saved: { blob: Blob | null; filename: string | null } = { blob: null, filename: null };

    url.createObjectURL = (blob: Blob) => {
      saved.blob = blob;

      return 'blob:sample';
    };
    url.revokeObjectURL = () => {};
    HTMLAnchorElement.prototype.click = function click(this: HTMLAnchorElement) {
      saved.filename = this.download;
    };

    return saved;
  }

  afterEach(() => {
    delete url.createObjectURL;
    delete url.revokeObjectURL;
    HTMLAnchorElement.prototype.click = clickSpy;
  });

  it('offers the download beside Choose file, once the agent has been read', async () => {
    mount();

    expect(screen.queryByRole('button', { name: /sample CSV/i })).toBeNull();

    expect(await screen.findByRole('button', { name: /sample CSV/i })).toBeTruthy();
  });

  it('writes the phone column, the name column and a column per declared variable', async () => {
    const saved = captureDownload();
    serve({ variables: ['plan', 'city'] });
    mount();

    fireEvent.click(await screen.findByRole('button', { name: /sample CSV/i }));

    await waitFor(() => expect(saved.blob).not.toBeNull());
    expect(await saved.blob!.text()).toBe('phone,name,plan,city');
  });

  it('names the file after the campaign', async () => {
    const saved = captureDownload();
    mount();

    fireEvent.click(await screen.findByRole('button', { name: /sample CSV/i }));

    await waitFor(() => expect(saved.filename).not.toBeNull());
    expect(saved.filename).toBe('Q3_outreach_sample_contacts.csv');
  });

  /**
   * The campaign's own key, not the variable name — otherwise the upload adds
   * a second key for a variable this campaign already maps, and the first one
   * resolves against nothing on every file afterwards.
   */
  it('uses the storage key this campaign already maps to a variable', async () => {
    const saved = captureDownload();
    serve({ variables: ['plan'] });
    mount({ variableMap: { subscription_tier: 'plan' } });

    fireEvent.click(await screen.findByRole('button', { name: /sample CSV/i }));

    await waitFor(() => expect(saved.blob).not.toBeNull());
    expect(await saved.blob!.text()).toBe('phone,name,subscription_tier');
  });

  /**
   * A `phone,name` file here would look complete while silently omitting every
   * variable column — worse than no file, because nothing on it says the agent
   * was never read.
   */
  it('is disabled with the reason when the agent could not be read', async () => {
    serve({ fail: true });
    mount();

    const button = await screen.findByRole('button', { name: /sample CSV/i });

    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByText(/could not be read/i)).toBeTruthy();
  });

  it('downloads nothing while it is disabled', async () => {
    const saved = captureDownload();
    serve({ fail: true });
    mount();

    fireEvent.click(await screen.findByRole('button', { name: /sample CSV/i }));

    expect(saved.blob).toBeNull();
  });

  it('still downloads for an agent that declares no variables', async () => {
    const saved = captureDownload();
    serve({ variables: [] });
    mount();

    fireEvent.click(await screen.findByRole('button', { name: /sample CSV/i }));

    await waitFor(() => expect(saved.blob).not.toBeNull());
    expect(await saved.blob!.text()).toBe('phone,name');
  });
});
