import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import type { Campaign, CampaignContact } from '@/lib/types';

/**
 * The contacts table.
 *
 * Two claims carry most of this file. The add panel is gated on `stoppedAt`
 * and not on the status, because `complete` relabels a stopped campaign and a
 * status-keyed gate would offer the uploader again one menu click later. And a
 * booked callback consumes no retry, so it counts as a call spent — a row
 * saying "Callback booked" beside "0 calls used" is the one thing we know for
 * certain is false.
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

const { ContactsTab, attemptTally } = await import('@/app/(dash)/campaigns/[id]/contacts-tab');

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
    totalContacts: 1,
    completedCount: 0,
    failedCount: 0,
    skippedCount: 0,
    startedAt: null,
    pausedAt: null,
    completedAt: null,
    stoppedAt: null,
    createdAt: '2026-08-01T00:00:00.000Z',
    updatedAt: '2026-08-01T00:00:00.000Z',
    contactCount: 1,
    ...over,
  };
}

function contact(over: Partial<CampaignContact> = {}): CampaignContact {
  return {
    id: 'cc-1',
    status: 'PENDING',
    attempts: 0,
    lastAttemptAt: null,
    nextEligibleAt: null,
    callbackAt: null,
    callbackCount: 0,
    callbackPending: false,
    disposition: null,
    answeredBy: null,
    lastSessionId: null,
    createdAt: '2026-08-01T00:00:00.000Z',
    contactId: 'c-1',
    phone: '+919876543210',
    name: 'Ada',
    email: null,
    tags: [],
    metadata: {},
    ...over,
  };
}

const onChanged = vi.fn();
const onFilter = vi.fn();
const onPage = vi.fn();
const onSearch = vi.fn();
const onSource = vi.fn();

function serve(
  contacts: CampaignContact[] = [contact()],
  total = contacts.length,
  fail = false,
) {
  api.mockImplementation((path: string, init?: { method?: string }) => {
    if (init?.method === 'DELETE') return Promise.resolve({ id: 'cc-1', status: 'EXCLUDED' });
    if (path.includes('/campaigns/camp_1/contacts')) {
      return fail
        ? Promise.reject(new ApiError('INTERNAL_ERROR', 'Boom.', 500))
        : Promise.resolve({ contacts, total });
    }
    // The add panel's own library read.
    return Promise.resolve({ contacts: [], total: 0, tags: [] });
  });
}

function mount(
  over: Partial<Campaign> = {},
  props: {
    canEdit?: boolean;
    filter?: 'ALL';
    page?: number;
    search?: string;
    source?: 'ALL' | 'DASHBOARD' | 'API';
    journey?: boolean;
  } = {},
) {
  return render(
    <ContactsTab
      campaign={campaign(over)}
      workspaceId="ws_1"
      canEdit={props.canEdit ?? true}
      onChanged={onChanged}
      filter={props.filter ?? 'ALL'}
      page={props.page ?? 1}
      search={props.search ?? ''}
      source={props.source ?? 'ALL'}
      onFilter={onFilter}
      onSource={onSource}
      onPage={onPage}
      onSearch={onSearch}
      onOpenJourney={props.journey ? () => {} : undefined}
    />,
  );
}

beforeEach(() => {
  api.mockReset();
  onChanged.mockReset();
  onFilter.mockReset();
  onPage.mockReset();
  onSearch.mockReset();
  onSource.mockReset();
  serve();
});

afterEach(cleanup);

describe('attemptTally', () => {
  /** The retry budget alone — every campaign without a goal. */
  const budget = (retryCount: number) => campaign({ retryCount });

  it('counts a booked callback as a call spent, even with no retry consumed', () => {
    expect(attemptTally(contact({ callbackCount: 1 }), budget(2))).toEqual({
      spent: 1,
      total: 3,
      dialed: true,
      followUps: 0,
    });
  });

  it('spends nothing on a contact nobody has dialled', () => {
    expect(attemptTally(contact(), budget(2))).toEqual({
      spent: 0,
      total: 3,
      dialed: false,
      followUps: 0,
    });
  });

  it('treats any status past waiting as dialled', () => {
    expect(attemptTally(contact({ status: 'FAILED' }), budget(2)).spent).toBe(1);
  });

  it('never spends more than the budget, which can be lowered underneath it', () => {
    expect(attemptTally(contact({ status: 'FAILED', attempts: 9 }), budget(2)).spent).toBe(3);
  });

  it('always has at least the first call in it', () => {
    expect(attemptTally(contact(), budget(0)).total).toBe(1);
  });

  it('counts follow-ups apart from the retry budget', () => {
    // Neither a callback nor a follow-up draws on the retry ladder, so
    // folding them in would draw a contact as over a budget it never touched.
    expect(attemptTally(contact({ attempts: 1, followUpCount: 2 }), budget(2))).toEqual({
      spent: 2,
      total: 3,
      dialed: true,
      followUps: 2,
    });
  });

  it('reads a follow-up as a dial on a contact with no retry spent', () => {
    expect(attemptTally(contact({ followUpCount: 1 }), budget(2)).dialed).toBe(true);
  });

  /**
   * The retry count is the whole budget. It used to be the lower of it and
   * the goal's own `maxTotalDials`, because a contact at that ceiling was
   * unclaimable in every lane; the goal has had no budget since 2026-09-06,
   * and the stored column is inert. Asserted with both a lower and a higher
   * stored value, which is the only way to prove a column is unread.
   */
  it('ignores a stored maxTotalDials, however it disagrees', () => {
    expect(
      attemptTally(contact(), campaign({ retryCount: 8, goalEnabled: true, maxTotalDials: 6 }))
        .total,
    ).toBe(9);
    expect(
      attemptTally(contact(), campaign({ retryCount: 8, goalEnabled: false, maxTotalDials: 99 }))
        .total,
    ).toBe(9);
  });
});

describe('the add gate', () => {
  it('offers the panel on a finished campaign that was never stopped', async () => {
    mount({ status: 'COMPLETED' });

    expect(await screen.findByText('Add contacts')).toBeTruthy();
  });

  it('refuses it on a stopped campaign that was then marked complete', async () => {
    mount({ status: 'COMPLETED', stoppedAt: '2026-08-02T00:00:00.000Z' });

    expect(await screen.findByText(/no new contacts can be added/)).toBeTruthy();
    expect(screen.queryByText('Add contacts')).toBeNull();
  });

  it('shows a MEMBER neither the panel nor a disabled one', async () => {
    mount({}, { canEdit: false });

    await screen.findByText('Ada');
    expect(screen.queryByText('Add contacts')).toBeNull();
  });
});

describe('the status caption', () => {
  it('says nothing on a draft, which has nothing to explain', async () => {
    mount();

    await screen.findByText('Add contacts');
    expect(screen.queryByText(/join the back of the queue/)).toBeNull();
  });

  it('sends a paused campaign to Resume rather than promising a dial', async () => {
    mount({ status: 'PAUSED' });

    expect(await screen.findByText(/an upload on its own does not restart it/)).toBeTruthy();
  });

  it('sends an out-of-credits campaign to a top-up first', async () => {
    mount({ status: 'CREDIT_EXHAUSTED' });

    expect(await screen.findByText(/top up your credits and press Resume/)).toBeTruthy();
  });

  it('says a finished campaign re-opens holding just the new contacts', async () => {
    mount({ status: 'COMPLETED' });

    expect(await screen.findByText(/re-opens it as paused/)).toBeTruthy();
  });

  it('tells a running campaign its new contacts join the back of the queue', async () => {
    mount({ status: 'RUNNING' });

    expect(await screen.findByText(/dialled with this campaign’s existing settings/)).toBeTruthy();
  });
});

describe('the filter row', () => {
  it('offers Skipped and Removed, and asks the page to change', async () => {
    mount();
    await screen.findByText('Ada');

    const group = screen.getByRole('group', { name: 'Filter contacts by status' });
    expect(group.textContent).toContain('Skipped');
    expect(group.textContent).toContain('Removed');

    fireEvent.click(screen.getByRole('button', { name: 'Removed' }));

    expect(onFilter).toHaveBeenCalledWith('EXCLUDED');
  });
});

/**
 * Where each lead came from.
 *
 * A lead an outside system pushed through the API lands on the same roster as
 * the ones somebody uploaded here, and an operator asking "did the integration
 * send them?" has to be able to see which is which and narrow to either.
 * "Dashboard" is the CSV upload and the library pick together: to the person
 * reading the roster both are "added here".
 */
describe('the lead source', () => {
  /** The query string of the most recent roster read. */
  function lastRosterPath() {
    const paths = api.mock.calls
      .map(([path]) => path as string)
      .filter((path) => path.includes('/campaigns/camp_1/contacts?'));
    return paths[paths.length - 1];
  }

  it('badges a lead the API pushed, and only that one', async () => {
    serve([
      contact({ id: 'cc-api', name: 'Pushed', source: 'API' }),
      contact({ id: 'cc-csv', name: 'Uploaded', source: 'CSV' }),
      // An older backend sends no source at all, which is not the API.
      contact({ id: 'cc-old', name: 'Unmarked' }),
    ]);
    mount();

    const pushed = (await screen.findByText('Pushed')).closest('tr')!;
    expect(within(pushed).getByText('API').getAttribute('title')).toBe('Added through the API');
    expect(within(screen.getByText('Uploaded').closest('tr')!).queryByText('API')).toBeNull();
    expect(within(screen.getByText('Unmarked').closest('tr')!).queryByText('API')).toBeNull();
  });

  it('offers the three sources and asks the page to change', async () => {
    mount();
    await screen.findByText('Ada');

    const group = screen.getByRole('group', { name: 'Filter contacts by source' });
    expect(
      within(group)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual(['All sources', 'Dashboard', 'API']);
    expect(
      within(group).getByRole('button', { name: 'All sources' }).getAttribute('aria-pressed'),
    ).toBe('true');

    fireEvent.click(within(group).getByRole('button', { name: 'API' }));
    expect(onSource).toHaveBeenCalledWith('API');
    fireEvent.click(within(group).getByRole('button', { name: 'Dashboard' }));
    expect(onSource).toHaveBeenCalledWith('DASHBOARD');
    // The page resets itself in the same address write; this tab asks for
    // nothing on its own.
    expect(onPage).not.toHaveBeenCalled();
  });

  it('asks the server for the source it is given, with Dashboard covering CSV and library', async () => {
    mount({}, { source: 'API' });
    await screen.findByText('Ada');
    expect(lastRosterPath()).toContain('&source=API');
    expect(
      screen
        .getByRole('group', { name: 'Filter contacts by source' })
        .querySelector('[aria-pressed="true"]')?.textContent,
    ).toBe('API');
    cleanup();

    mount({}, { source: 'DASHBOARD' });
    await screen.findByText('Ada');
    expect(lastRosterPath()).toContain('&source=CSV,LIBRARY');
    cleanup();

    mount({}, { source: 'ALL' });
    await screen.findByText('Ada');
    expect(lastRosterPath()).not.toContain('source=');
  });

  it('offers a way out of a source with nobody in it', async () => {
    serve([], 0);
    mount({}, { source: 'API' });

    expect(await screen.findByText('No contacts from that source')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Clear the source filter' }));
    expect(onSource).toHaveBeenCalledWith('ALL');
  });

  it('offers to clear the source as well when a search under it matches nothing', async () => {
    serve([], 0);
    mount({}, { search: 'zed', source: 'DASHBOARD' });

    expect(await screen.findByRole('button', { name: 'Clear the source filter' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Clear the search' })).toBeTruthy();
  });
});

/**
 * The roster's search box.
 *
 * A campaign this size is a wall of unnamed numbers, so the only question an
 * operator asks of the list is about one person — and they have that person's
 * number written the way people write numbers, not the way E.164 stores it.
 * The box therefore commits **what was typed**, unedited, and the server does
 * the forgiving; anything cleverer here would be a second, weaker matcher that
 * disagrees with the one that answers.
 *
 * It commits on a pause rather than per keystroke, and at once on Enter: a
 * half-typed number is not a question, and one request per character walks the
 * roster of a fifteen-hundred-contact campaign ten times to answer nothing.
 */
describe('the search box', () => {
  it('asks the server once the typing stops, not once per keystroke', async () => {
    vi.useFakeTimers();
    try {
      mount();
      const box = screen.getByLabelText('Search contacts');

      for (const value of ['93', '932', '93203']) {
        fireEvent.change(box, { target: { value } });
        act(() => void vi.advanceTimersByTime(100));
      }

      expect(onSearch).not.toHaveBeenCalled();

      act(() => void vi.advanceTimersByTime(400));

      expect(onSearch).toHaveBeenCalledTimes(1);
      expect(onSearch).toHaveBeenCalledWith('93203');
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps what is being typed when the committed term round-trips trimmed', async () => {
    vi.useFakeTimers();
    try {
      const view = mount();
      const box = screen.getByLabelText('Search contacts');

      /*
       * A space between a first and a last name, with a pause on it — which is
       * how anybody types "Asha Menon". The commit trims, so the value coming
       * back down is NOT the value that went up, and a box that reconciled
       * against the raw draft pulled the space back out and turned the next
       * keystrokes into "AshaMenon".
       */
      fireEvent.change(box, { target: { value: 'Asha ' } });
      act(() => void vi.advanceTimersByTime(400));

      expect(onSearch).toHaveBeenCalledWith('Asha');

      // The parent now feeds the trimmed value back, as the URL holds it.
      view.rerender(
        <ContactsTab
          campaign={campaign()}
          workspaceId="ws_1"
          canEdit
          onChanged={onChanged}
          filter="ALL"
          page={1}
          search="Asha"
          onFilter={onFilter}
          onPage={onPage}
          onSearch={onSearch}
          source="ALL"
          onSource={onSource}
        />,
      );

      expect((box as HTMLInputElement).value).toBe('Asha ');

      fireEvent.change(box, { target: { value: 'Asha Menon' } });
      act(() => void vi.advanceTimersByTime(400));

      expect(onSearch).toHaveBeenLastCalledWith('Asha Menon');
    } finally {
      vi.useRealTimers();
    }
  });

  it('ignores a slow answer to a search that has already been replaced', async () => {
    const row = (phone: string) => contact({ id: `cc_${phone}`, phone, name: null });

    /*
     * Routed by the term in the URL, not by call order: the add panel makes a
     * read of its own, so a queue of one-shot mocks answers the wrong request.
     * The '98' search is held open and released LAST — without a generation
     * guard its rows and its total paint over the fresher '987' answer, under
     * a box and a URL that both read '987'.
     */
    let settle98: (() => void) | null = null;
    api.mockReset();
    api.mockImplementation((path: string, init?: { method?: string }) => {
      if (init?.method === 'DELETE') return Promise.resolve({ id: 'cc-1', status: 'EXCLUDED' });
      if (path.includes('/campaigns/camp_1/contacts')) {
        if (path.includes('search=987')) {
          return Promise.resolve({ contacts: [row('+919870000000')], total: 1 });
        }
        if (path.includes('search=98')) {
          return new Promise((res) => {
            settle98 = () => res({ contacts: [row('+989999999999')], total: 42 });
          });
        }
        return Promise.resolve({ contacts: [row('+910000000000')], total: 7 });
      }
      return Promise.resolve({ contacts: [], total: 0, tags: [] });
    });

    const view = mount({}, { search: '' });
    await screen.findByText('+910000000000');

    const rerenderWith = (search: string) =>
      view.rerender(
        <ContactsTab
          campaign={campaign()}
          workspaceId="ws_1"
          canEdit
          onChanged={onChanged}
          filter="ALL"
          page={1}
          search={search}
          onFilter={onFilter}
          onPage={onPage}
          onSearch={onSearch}
          source="ALL"
          onSource={onSource}
        />,
      );

    rerenderWith('98');
    rerenderWith('987');

    await screen.findByText('+919870000000');

    await act(async () => {
      settle98?.();
      await Promise.resolve();
    });

    expect(screen.queryByText('+989999999999')).toBeNull();
    expect(screen.getByText('+919870000000')).toBeTruthy();
  });

  it('commits at once on Enter', async () => {
    mount();
    const box = screen.getByLabelText('Search contacts');

    fireEvent.change(box, { target: { value: '93203 33688' } });
    fireEvent.keyDown(box, { key: 'Enter' });

    expect(onSearch).toHaveBeenCalledWith('93203 33688');
  });

  it('sends the search to the server exactly as it was typed', async () => {
    mount({}, { search: '93203 33688' });

    await waitFor(() =>
      expect(
        api.mock.calls.some(([path]) =>
          String(path).includes(`search=${encodeURIComponent('93203 33688')}`),
        ),
      ).toBe(true),
    );
  });

  it('follows the address bar, so Back returns the box to what it was showing', async () => {
    const { rerender } = mount({}, { search: '93203' });
    await screen.findByText('Ada');

    expect((screen.getByLabelText('Search contacts') as HTMLInputElement).value).toBe('93203');

    rerender(
      <ContactsTab
        campaign={campaign()}
        workspaceId="ws_1"
        canEdit
        onChanged={onChanged}
        filter="ALL"
        page={1}
        search=""
        onFilter={onFilter}
        onPage={onPage}
        onSearch={onSearch}
        source="ALL"
        onSource={onSource}
      />,
    );

    expect((screen.getByLabelText('Search contacts') as HTMLInputElement).value).toBe('');
  });

  it('says a search matched nothing rather than that the campaign is empty', async () => {
    serve([], 0);
    mount({}, { search: '9999' });

    expect(await screen.findByText('No contacts match that search')).toBeTruthy();
    expect(screen.queryByText('No contacts yet')).toBeNull();

    // Two ways back, named differently on purpose: the box's own cross, and a
    // link in the empty state saying what pressing it leaves behind.
    expect(screen.getByRole('button', { name: 'Clear search' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Show every contact' }));

    expect(onSearch).toHaveBeenCalledWith('');
  });
});

describe('the table', () => {
  it('names a contact with no name and shows the number in mono', async () => {
    serve([contact({ name: null })]);
    mount();

    expect(await screen.findByText('Unnamed contact')).toBeTruthy();
    expect(screen.getByText('+919876543210').className).toContain('font-mono');
  });

  it('says how much of the call budget is spent, in words as well as pips', async () => {
    serve([contact({ status: 'FAILED', attempts: 1 })]);
    mount();

    expect(await screen.findByLabelText('2 of 3 calls used')).toBeTruthy();
  });

  it('drops the pips for the two numbers they are made of past six calls', async () => {
    serve([contact({ status: 'FAILED', attempts: 3 })]);
    mount({ retryCount: 20 });

    expect(await screen.findByText('4 / 21')).toBeTruthy();
  });

  it('shows the outcome as a disposition, with who answered underneath', async () => {
    serve([contact({ status: 'COMPLETED', disposition: 'voicemail', answeredBy: 'machine' })]);
    mount();

    expect(await screen.findByText('Voicemail')).toBeTruthy();
    expect(screen.getByText('Answered by a machine')).toBeTruthy();
  });

  it('does not add an answerer line to a contact with no outcome', async () => {
    mount();

    await screen.findByText('No call outcome yet');
    expect(screen.queryByText('Answerer not reported')).toBeNull();
  });

  it('renders the derived next action, not the raw status', async () => {
    serve([
      contact({
        attempts: 1,
        nextEligibleAt: new Date(Date.now() + 3_600_000).toISOString(),
      }),
    ]);
    mount();

    expect(await screen.findByText('Retry scheduled')).toBeTruthy();
    expect(screen.getByText(/Eligible in about 1 hour/)).toBeTruthy();
  });

  it('removes a contact by its assignment id, not the person’s', async () => {
    mount();
    fireEvent.click(await screen.findByLabelText('Remove Ada from this campaign'));

    await waitFor(() =>
      expect(api).toHaveBeenCalledWith(
        '/api/workspaces/ws_1/campaigns/camp_1/contacts/cc-1',
        { method: 'DELETE' },
      ),
    );
    expect(onChanged).toHaveBeenCalled();
  });

  it('offers no remove once the contact has been worked', async () => {
    serve([contact({ status: 'COMPLETED' })]);
    mount();

    await screen.findByText('Ada');
    expect(screen.queryByLabelText(/^Remove Ada/)).toBeNull();
  });

  it('hides the journey button until something can open it', async () => {
    mount();

    await screen.findByText('Ada');
    expect(screen.queryByRole('button', { name: 'Journey' })).toBeNull();

    cleanup();
    mount({}, { journey: true });

    expect(await screen.findByRole('button', { name: 'Journey' })).toBeTruthy();
  });

  it('pages by offset and says which page of how many', async () => {
    serve(Array.from({ length: 50 }, (_, index) => contact({ id: `cc-${index}` })), 120);
    mount();

    expect(await screen.findByText('Page 1 of 3')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(onPage).toHaveBeenCalledWith(2);
  });
});

describe('the states', () => {
  it('reports a failed read as a failed read, never as a campaign with nobody on it', async () => {
    serve([], 0, true);
    mount();

    // The curated sentence, not the backend's: an INTERNAL_ERROR message is
    // assembled server-side and can quote an upstream response.
    expect(await screen.findByText(/Could not load contacts\./)).toBeTruthy();
    expect(screen.queryByText(/Boom\./)).toBeNull();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
    expect(screen.queryByText('No contacts yet')).toBeNull();
  });

  it('tells an empty filter apart from an empty campaign, and offers the way back', async () => {
    serve([], 0);
    mount({}, { filter: 'ALL' });

    expect(await screen.findByText('No contacts yet')).toBeTruthy();
    expect(screen.getByText('Add contacts above. A campaign cannot start with an empty list.'))
      .toBeTruthy();
  });

  // The other way a list fills: a CRM pushing leads in. Offered where an empty
  // campaign is first noticed, to the admin who can set it up.
  it('offers an admin the lead intake tab from an empty campaign', async () => {
    serve([], 0);
    mount({}, { filter: 'ALL' });

    const link = await screen.findByRole('link', { name: 'Connect your CRM' });
    expect(link.getAttribute('href')).toBe('/campaigns/camp_1?tab=intake');
  });

  it('does not offer it to a member', async () => {
    serve([], 0);
    mount({}, { filter: 'ALL', canEdit: false });

    await screen.findByText('No contacts yet');
    expect(screen.queryByRole('link', { name: 'Connect your CRM' })).toBeNull();
  });
});

/**
 * The one claim on this table manual QA cannot reach: you have to switch
 * workspaces inside the window where the previous one's contacts are still in
 * flight. Switching does not unmount this tab, so an unguarded response paints
 * one workspace's roster under another workspace's campaign.
 */
describe('the stale-response guard', () => {
  function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((r) => {
      resolve = r;
    });
    return { promise, resolve };
  }

  async function settle() {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }

  it('discards a roster that lands after the workspace changed', async () => {
    const one = deferred<unknown>();
    const two = deferred<unknown>();

    api.mockImplementation((path: string) => {
      if (path.includes('/campaigns/camp_1/contacts')) {
        return path.startsWith('/api/workspaces/ws_1/') ? one.promise : two.promise;
      }
      return Promise.resolve({ contacts: [], total: 0, tags: [] });
    });

    const props = {
      campaign: campaign(),
      canEdit: true,
      onChanged,
      filter: 'ALL' as const,
      page: 1,
      search: '',
      onFilter,
      onPage,
      onSearch,
      source: 'ALL' as const,
      onSource,
    };

    const { rerender } = render(<ContactsTab {...props} workspaceId="ws_1" />);
    await waitFor(() => expect(api).toHaveBeenCalled());

    await act(async () => {
      rerender(<ContactsTab {...props} workspaceId="ws_2" />);
    });

    two.resolve({ contacts: [contact({ id: 'cc-2', phone: '+12025550111' })], total: 1 });
    await settle();
    expect(screen.queryByText('+12025550111')).not.toBeNull();

    // Workspace one's slow response lands last, and must be dropped.
    one.resolve({ contacts: [contact({ id: 'cc-1', phone: '+919876543210' })], total: 1 });
    await settle();

    expect(screen.queryByText('+919876543210')).toBeNull();
    expect(screen.queryByText('+12025550111')).not.toBeNull();
  });

  it('discards a failure that lands after the workspace changed', async () => {
    // Otherwise the workspace the reader moved to is reported as broken
    // because of a request they left behind.
    const one = deferred<unknown>();
    const two = deferred<unknown>();

    api.mockImplementation((path: string) => {
      if (path.includes('/campaigns/camp_1/contacts')) {
        return path.startsWith('/api/workspaces/ws_1/') ? one.promise : two.promise;
      }
      return Promise.resolve({ contacts: [], total: 0, tags: [] });
    });

    const props = {
      campaign: campaign(),
      canEdit: true,
      onChanged,
      filter: 'ALL' as const,
      page: 1,
      search: '',
      onFilter,
      onPage,
      onSearch,
      source: 'ALL' as const,
      onSource,
    };

    const { rerender } = render(<ContactsTab {...props} workspaceId="ws_1" />);
    await waitFor(() => expect(api).toHaveBeenCalled());

    await act(async () => {
      rerender(<ContactsTab {...props} workspaceId="ws_2" />);
    });

    two.resolve({ contacts: [contact({ id: 'cc-2', phone: '+12025550111' })], total: 1 });
    await settle();

    one.resolve(Promise.reject(new ApiError('INTERNAL_ERROR', 'Boom.', 500)));
    await settle();

    expect(screen.queryByText(/Could not load contacts\./)).toBeNull();
    expect(screen.queryByText('+12025550111')).not.toBeNull();
  });
});

/**
 * A row waiting for a follow-up.
 *
 * The goal re-arm moves `followUpCount` and leaves `attempts` alone, so on
 * the retry columns alone this row is a cooldown. It is not: the operator who
 * lowers the retry budget to stop it will watch it be dialled anyway.
 */
/**
 * The goal column.
 *
 * A verdict, and what the agent has learned. `goalAchieved === false` is
 * worded as settled-without and never as failed — they did talk to us — and
 * an absent record is a dash rather than a sentence nobody wrote.
 *
 * The memory is a paragraph the agent rewrites after every conversation, so
 * on a table row it is truncated and carries the whole of itself in a
 * `title`. Cutting it with no way to see the rest would leave the operator
 * reading half a sentence about their own customer.
 */
describe('the goal column', () => {
  const GOAL = { goalEnabled: true };

  const record = (over: Partial<NonNullable<CampaignContact['goal']>> = {}) => ({
    memory: 'Priya, looking at 2BHKs in Baner.',
    lastCallNote: 'spoke, asked to call back next Tuesday',
    goalMissing: 'their budget',
    ...over,
  });

  it('shows the last-call note while there is no verdict', async () => {
    serve([contact({ goal: record() })]);
    mount(GOAL);

    expect(await screen.findByText('spoke, asked to call back next Tuesday')).toBeTruthy();
  });

  it('leads with the verdict once the contact settles, note beneath', async () => {
    serve([
      contact({
        status: 'COMPLETED',
        goalAchieved: true,
        goal: record({ lastCallNote: 'spoke, gave a budget of 50L', goalMissing: null }),
      }),
    ]);
    mount(GOAL);

    expect(await screen.findByText('Achieved')).toBeTruthy();
    expect(screen.getByText('spoke, gave a budget of 50L')).toBeTruthy();
  });

  it('words a settled partial as settled-without, not as failed', async () => {
    serve([contact({ status: 'COMPLETED', goalAchieved: false, goal: record() })]);
    mount(GOAL);

    const cell = (await screen.findByText('Settled without the goal')).closest('td')!;
    // Scoped to the cell: the page's own status filter has a "Failed" button
    // on it, which is a different claim about a different thing.
    expect(within(cell).queryByText(/failed/i)).toBeNull();
  });

  it('truncates the memory but keeps the whole of it reachable', async () => {
    const memory =
      'Priya, looking at 2BHKs in Baner, budget around 50L, wants to move in before Diwali.';
    serve([contact({ goal: record({ memory }) })]);
    mount(GOAL);

    const shown = await screen.findByText(memory);
    // The full paragraph on the element, and the cut made in CSS rather than
    // by slicing the string — a slice would put an ellipsis into the text a
    // screen reader announces.
    expect(shown.getAttribute('title')).toBe(memory);
    expect(shown.className).toContain('truncate');
  });

  it('says nothing about a memory the agent has not written yet', async () => {
    // `null` is a contact nobody has had a conversation with. An empty line
    // where a paragraph goes reads as a load that failed.
    serve([contact({ goal: record({ memory: null }) })]);
    mount(GOAL);

    const cell = (await screen.findByText('spoke, asked to call back next Tuesday')).closest('td')!;
    // The memory is the only thing in this cell that carries its full self in
    // a `title`; other columns have their own titled controls.
    expect(cell.querySelector('[title]')).toBeNull();
  });

  it('draws a dash rather than an invented note when the row carries no record', async () => {
    // An older backend sends no block at all on a goal campaign's rows.
    serve([contact({ goal: undefined })]);
    mount(GOAL);

    await screen.findByText('Ada');
    expect(screen.queryByText(/spoke,/i)).toBeNull();
  });

  it('draws the same dash for a record whose note is still empty', async () => {
    // What a goal campaign actually sends for a contact nobody has dialled:
    // the record is *present*, and empty. The note is derived on every
    // recorded attempt, so `''` is not a note — it is "no attempt has
    // resolved yet", the same nothing as a missing block, and it has to draw
    // the same dash rather than an empty line where a sentence belongs.
    serve([contact({ goal: record({ memory: null, lastCallNote: '', goalMissing: null }) })]);
    mount(GOAL);

    const row = (await screen.findByText('Ada')).closest('tr')!;
    // Contact, attempts, then the goal column.
    const cell = row.querySelectorAll('td')[2];
    expect(cell.textContent).toBe('—');
    // And no paragraph left behind drawing nothing beneath it.
    expect(cell.querySelector('p')).toBeNull();
  });

  /** The column is drawn on every campaign, the stored switch included: every
   *  campaign follows a conversation up, so every row has a verdict to show or
   *  a reason it has none yet. It was conditional while the goal was a switch,
   *  when a column of dashes would have asked what went wrong with it. */
  it('draws the column even when the stored switch says false', async () => {
    serve([contact({ goal: record() })]);
    mount({ goalEnabled: false });

    await screen.findByText('Ada');
    expect(screen.getByText('spoke, asked to call back next Tuesday')).toBeTruthy();
  });
});

describe('follow-up rows', () => {
  it('says a follow-up is scheduled, not a retry', async () => {
    serve([
      contact({
        attempts: 1,
        followUpCount: 1,
        nextEligibleAt: '2099-01-01T10:00:00.000Z',
        goal: { memory: null, lastCallNote: 'spoke, still deciding', goalMissing: 'a budget' },
      }),
    ]);
    mount({ goalEnabled: true });

    expect(await screen.findByText('Follow-up scheduled')).toBeTruthy();
    expect(screen.queryByText('Retry scheduled')).toBeNull();
    // Beside the note that explains it.
    expect(screen.getByText('spoke, still deciding')).toBeTruthy();
  });
});
