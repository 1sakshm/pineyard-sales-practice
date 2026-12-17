import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { toast as heroToast } from '@heroui/react';
import type { Campaign, CampaignStatus } from '@/lib/types';
import { campaignStats } from './helpers/campaign-stats';
import { readField, step, stubReactAria } from './helpers/time-field';

/**
 * The lifecycle cluster, as the detail page wires it.
 *
 * The lib decides which actions a status offers and is tested next door. What
 * is tested here is everything that surrounds the click: the confirmation that
 * says what the label cannot, the blocked Start that stays reachable, the
 * refusal that reloads the campaign, and the MEMBER who is shown facts but no
 * controls.
 *
 * The outcome of every press is a toast, so the toast region the dash layout
 * mounts is rendered beside the page here. `fetch` never runs: `useApi` is a
 * spy, and each test says what the one mutation it expects was.
 */

const replace = vi.fn();
const push = vi.fn();
let search = new URLSearchParams();

// The page's header now carries the campaign export controls, which mint a
// Clerk session token for the authenticated CSV routes. Mocked here rather
// than wrapped in a real <ClerkProvider>: these cases are about the page's own
// data flow, and a provider would pull a network-backed auth stack into every
// one of them.
vi.mock('@clerk/nextjs', () => ({
  useAuth: () => ({ getToken: async () => 'session-token' }),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace, push }),
  useSearchParams: () => search,
  useParams: () => ({ id: 'camp_1' }),
}));

const activeWorkspace = { id: 'ws_1', name: 'Ours', role: 'ADMIN', isOwner: true };
vi.mock('@/components/workspace-provider', () => ({
  useWorkspace: () => ({ activeWorkspace }),
}));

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

const { default: CampaignDetail } = await import('@/app/(dash)/campaigns/[id]/page');
const { DuplicateButton } = await import('@/components/campaigns/duplicate-button');
const { ToastRegion } = await import('@/components/ui/toast');
const { scheduleSeed } = await import('@/lib/campaigns/lifecycle');

/** The page with the layout's toast region beside it, as it is in the app. */
function renderPage() {
  return render(
    <>
      <CampaignDetail />
      <ToastRegion />
    </>,
  );
}

/** Every request that was not a read. */
const mutations = () =>
  api.mock.calls.filter(([, init]) => init?.method && init.method !== 'GET');

/** The `startAt` the schedule POST carried. */
const scheduledStartAt = () => {
  const call = api.mock.calls.find(
    ([path, init]) => /\/schedule$/.test(path) && init?.method === 'POST',
  );
  return (call?.[1] as { body: { startAt: string } } | undefined)?.body.startAt;
};

/** The one input holding a field's segments (React Aria names its group too). */
const scheduleField = (id: 'schedule-date' | 'schedule-time') => screen.getByTestId(id);

function campaign(over: Partial<Campaign> = {}): Campaign {
  return {
    id: 'camp_1',
    name: 'Q3 outreach',
    agentId: 'agent_1',
    agent: { id: 'agent_1', name: 'Ana', status: 'ready' },
    phoneNumberId: 'did_1',
    phoneNumber: { id: 'did_1', did: '+14155550100' },
    phoneNumberIds: ['did_1'],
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
    totalContacts: 12,
    completedCount: 0,
    failedCount: 0,
    skippedCount: 0,
    startedAt: null,
    pausedAt: null,
    completedAt: null,
    stoppedAt: null,
    createdAt: '2026-08-01T00:00:00.000Z',
    updatedAt: '2026-08-01T00:00:00.000Z',
    contactCount: 12,
    ...over,
  };
}

/** Answers every request the page makes, so one surface's absence never looks
 *  like another's failure. `mutate` decides what a POST/DELETE does. */
function serve(row: Campaign, mutate?: (path: string, init?: { method?: string }) => unknown) {
  api.mockImplementation((path: string, init?: { method?: string }) => {
    if (init?.method && init.method !== 'GET') {
      return mutate ? Promise.resolve(mutate(path, init)) : Promise.resolve(row);
    }
    if (/\/campaigns\/camp_1$/.test(path)) return Promise.resolve(row);
    if (path.includes('/stats')) {
      return Promise.resolve(
        campaignStats({
          total: 12,
          dialer: {
            enabled: true,
            inFlight: 0,
            campaignConcurrency: 2,
            accountInFlight: 0,
            accountConcurrency: 5,
            spendCredits: '0',
            window: { state: 'open' },
          },
        }),
      );
    }
    if (path.includes('/attempts')) return Promise.resolve({ attempts: [], total: 0 });
    if (path.includes('/contacts')) return Promise.resolve({ contacts: [], total: 0 });
    // The agents and numbers the Overview form still asks for. Answered so a
    // failure there never looks like a failure of the cluster under test.
    if (path.endsWith('/agents') || path.endsWith('/phone-numbers')) return Promise.resolve([]);
    return Promise.resolve({ campaigns: [] });
  });
}

async function openMenu() {
  const trigger = await screen.findByRole('button', { name: 'More campaign actions' });
  fireEvent.click(trigger);
}

beforeAll(stubReactAria);

beforeEach(() => {
  api.mockReset();
  replace.mockClear();
  push.mockClear();
  activeWorkspace.role = 'ADMIN';
  search = new URLSearchParams();
});

afterEach(() => {
  cleanup();
  // The queue is global; a toast left over from one test would be found by
  // the next.
  heroToast.clear();
});

describe('the forward action', () => {
  /**
   * Start is the one forward action this cluster does not perform. It commits
   * the Settings tab and hands over to the review, whose own button starts the
   * campaign — so nobody starts one without having seen what it will do, and
   * the edit on screen is saved rather than lost to the remount the transition
   * causes.
   */
  it('takes a draft to the review instead of starting it', async () => {
    serve(campaign());
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: 'Start' }));

    await waitFor(() => expect(push).toHaveBeenCalledWith('/campaigns/camp_1/start'));

    // Nothing was started from here, and nothing was claimed to have been.
    expect(mutations()).toHaveLength(0);
    expect(screen.queryByText('Campaign started')).toBeNull();
  });

  it('says a pause and a resume happened, and asks for nothing else', async () => {
    serve(campaign({ status: 'RUNNING' }));
    const { unmount } = renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Pause' }));

    expect(await screen.findByText('Campaign paused')).toBeTruthy();
    expect(mutations()).toEqual([
      ['/api/workspaces/ws_1/campaigns/camp_1/pause', { method: 'POST' }],
    ]);
    unmount();
    cleanup();
    heroToast.clear();

    api.mockReset();
    serve(campaign({ status: 'PAUSED' }));
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Resume' }));

    expect(await screen.findByText('Campaign resumed')).toBeTruthy();
    expect(mutations()).toEqual([
      ['/api/workspaces/ws_1/campaigns/camp_1/resume', { method: 'POST' }],
    ]);
  });

  it('raises the toast in a live region, so the outcome is announced', async () => {
    serve(campaign({ status: 'RUNNING' }));
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Pause' }));

    const title = await screen.findByText('Campaign paused');
    expect(title.closest('[role="alertdialog"]')).toBeTruthy();
    expect(title.closest('[role="region"]')).toBeTruthy();
  });

  it('keeps a blocked Start reachable, and says why beside it', async () => {
    // `disabled` would drop the button out of the tab order, so a
    // screen-reader user would never reach it and never hear the reason.
    serve(campaign({ totalContacts: 0, contactCount: 0 }));
    renderPage();

    const start = await screen.findByRole('button', { name: 'Start' });
    expect(start.getAttribute('aria-disabled')).toBe('true');
    expect(start.hasAttribute('disabled')).toBe(false);

    const reason = screen.getByText(/nobody to call yet/i);
    expect(start.getAttribute('aria-describedby')).toBe(reason.closest('p')?.id);

    fireEvent.click(start);
    expect(api).not.toHaveBeenCalledWith(
      '/api/workspaces/ws_1/campaigns/camp_1/start',
      expect.anything(),
    );
  });

  it('offers Pause on a running campaign and Resume on a paused one', async () => {
    serve(campaign({ status: 'RUNNING' }));
    const { unmount } = renderPage();
    await screen.findByRole('button', { name: 'Pause' });
    unmount();
    cleanup();

    serve(campaign({ status: 'PAUSED' }));
    renderPage();
    await screen.findByRole('button', { name: 'Resume' });
  });

  it('offers no forward action on a finished campaign, and says it is read-only', async () => {
    serve(campaign({ status: 'COMPLETED' }));
    renderPage();

    expect(await screen.findByText(/read-only, but you can still add contacts/i)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^(Start|Pause|Resume)$/ })).toBeNull();
  });
});

describe('while a lifecycle change is in flight', () => {
  /** A write the test settles by hand. */
  function held() {
    let resolve!: (value: unknown) => void;
    const promise = new Promise((res) => {
      resolve = res;
    });
    return { promise, resolve };
  }

  /**
   * Pausing and resuming tell the dialer, then re-read the campaign — seconds,
   * during which the only sign used to be the button's spinner, with Stop and
   * Delete still live in the menu beside it. The wait is said, and nothing
   * that would contradict it can be pressed.
   */
  it('says the pause is happening and holds the rest of the cluster', async () => {
    const write = held();
    serve(campaign({ status: 'RUNNING' }), () => write.promise);
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: 'Pause' }));

    const saying = await screen.findByText(/pausing the campaign/i);
    expect(saying.closest('[role="status"]')).not.toBeNull();
    await openMenu();
    expect(
      screen.getByRole('menuitem', { name: /stop campaign/i }).getAttribute('aria-disabled'),
    ).toBe('true');

    write.resolve(campaign({ status: 'PAUSED' }));
    await waitFor(() => expect(screen.queryByText(/pausing the campaign/i)).toBeNull());
  });

  it('says what a confirmed stop is doing inside its dialog', async () => {
    const write = held();
    serve(campaign({ status: 'RUNNING' }), () => write.promise);
    renderPage();
    await openMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Stop campaign' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Stop campaign' }));

    await waitFor(() =>
      expect(within(screen.getByRole('dialog')).getByRole('status').textContent).toMatch(
        /stopping the campaign/i,
      ),
    );
    write.resolve(campaign({ status: 'STOPPED' }));
  });
});

describe('the confirmations', () => {
  it('says what Stop costs before it happens', async () => {
    serve(campaign({ status: 'RUNNING' }));
    renderPage();
    await openMenu();

    fireEvent.click(screen.getByRole('menuitem', { name: 'Stop campaign' }));

    expect(await screen.findByText(/Every contact still waiting is marked skipped/i)).toBeTruthy();
    // Nothing has been asked of the API yet: the dialog is the decision.
    expect(api).not.toHaveBeenCalledWith(
      '/api/workspaces/ws_1/campaigns/camp_1/stop',
      expect.anything(),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Stop campaign' }));

    await waitFor(() =>
      expect(api).toHaveBeenCalledWith('/api/workspaces/ws_1/campaigns/camp_1/stop', {
        method: 'POST',
      }),
    );
  });

  it('calls deleting a live campaign what it is', async () => {
    serve(campaign({ status: 'RUNNING' }));
    renderPage();
    await openMenu();

    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete campaign' }));

    expect(await screen.findByText(/still live/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Stop and delete' })).toBeTruthy();
  });

  it('promises a deleted draft keeps its contacts, then leaves for the list', async () => {
    serve(campaign());
    renderPage();
    await openMenu();

    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete campaign' }));
    expect(await screen.findByText(/contacts themselves stay in your workspace/i)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Delete draft' }));

    await waitFor(() => expect(push).toHaveBeenCalledWith('/campaigns'));
  });

  it('offers Mark complete only on a stopped campaign', async () => {
    serve(campaign({ status: 'STOPPED', stoppedAt: '2026-08-20T09:00:00.000Z' }));
    const { unmount } = renderPage();
    await openMenu();
    expect(screen.getByRole('menuitem', { name: 'Mark complete' })).toBeTruthy();
    unmount();
    cleanup();

    serve(campaign({ status: 'RUNNING' }));
    renderPage();
    await openMenu();
    expect(screen.queryByRole('menuitem', { name: 'Mark complete' })).toBeNull();
  });
});

describe('a refusal', () => {
  it('is a danger toast carrying the server’s own sentence, and re-reads the campaign', async () => {
    const row = campaign({ status: 'RUNNING' });
    serve(row, () => {
      throw new ApiError(
        'INVALID_CAMPAIGN_TRANSITION',
        'This campaign is not running any more, so it cannot be paused.',
        409,
      );
    });
    renderPage();
    const pause = await screen.findByRole('button', { name: 'Pause' });
    const reads = api.mock.calls.filter(([path]) => /campaigns\/camp_1$/.test(path)).length;

    fireEvent.click(pause);

    expect(await screen.findByText('Pause refused')).toBeTruthy();
    const sentence = screen.getByText(/not running any more/i);
    expect(sentence.closest('[data-slot="toast"]')?.className).toContain('toast--danger');
    // Nothing was retried on the reader's behalf.
    expect(mutations()).toEqual([
      ['/api/workspaces/ws_1/campaigns/camp_1/pause', { method: 'POST' }],
    ]);
    await waitFor(() =>
      expect(api.mock.calls.filter(([path]) => /campaigns\/camp_1$/.test(path)).length).toBeGreaterThan(
        reads,
      ),
    );
  });

  it('shows the server’s own sentence and re-reads the campaign', async () => {
    // The refusal means our copy is stale: the buttons on screen are
    // describing a campaign that no longer exists in that state.
    const row = campaign({ status: 'STOPPED' });
    serve(row, () => {
      throw new ApiError(
        'CAMPAIGN_CALLS_IN_FLIGHT',
        '3 calls are still connected on this campaign. Mark it complete once they finish.',
        409,
      );
    });
    renderPage();
    await openMenu();

    fireEvent.click(screen.getByRole('menuitem', { name: 'Mark complete' }));
    const reads = api.mock.calls.filter(([path]) => /campaigns\/camp_1$/.test(path)).length;

    fireEvent.click(screen.getByRole('button', { name: 'Mark complete' }));

    expect(await screen.findByText(/3 calls are still connected/i)).toBeTruthy();
    // Still open: closing would make the reader repeat the action to learn why.
    expect(screen.getByRole('button', { name: 'Mark complete' })).toBeTruthy();
    // And said once, in the dialog — not again as a toast behind it.
    expect(screen.queryByText('That did not work')).toBeNull();
    await waitFor(() =>
      expect(api.mock.calls.filter(([path]) => /campaigns\/camp_1$/.test(path)).length).toBeGreaterThan(
        reads,
      ),
    );
  });

  /**
   * On `resume` rather than `start`, which no longer posts from here. The
   * property is the same and worth keeping: this code's app-wide sentence is
   * about renting a phone number, which a reader pressing Resume never asked
   * for. A campaign refused for credits before it ever starts meets the same
   * sentence on the review screen, beside a Top up link.
   */
  it('keeps the credits refusal about this campaign, and links to billing', async () => {
    serve(campaign({ status: 'PAUSED' }), () => {
      throw new ApiError(
        'INSUFFICIENT_CREDITS',
        'This workspace does not have enough credits to start calling. Top up to continue.',
        402,
      );
    });
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: 'Resume' }));

    expect(await screen.findByText(/enough credits to start calling/i)).toBeTruthy();
    expect(screen.queryByText(/rent this number/i)).toBeNull();
    expect(screen.getByRole('link', { name: 'Go to billing' }).getAttribute('href')).toBe(
      '/settings/billing',
    );
  });
});

describe('scheduling', () => {
  it('books a start from the menu', async () => {
    serve(campaign());
    renderPage();
    await openMenu();

    const before = scheduleSeed();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Schedule start' }));
    expect(await screen.findByText(/same checks Start runs now/i)).toBeTruthy();
    const after = scheduleSeed();

    // Seeded, in both fields, an hour out.
    expect(readField(scheduleField('schedule-date'))).toMatch(/\d/);
    expect(readField(scheduleField('schedule-time'))).toMatch(/^\d\d:\d\d$/);
    expect(screen.getByText('In your own time zone.')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Schedule start' }));

    await waitFor(() =>
      expect(api).toHaveBeenCalledWith(
        '/api/workspaces/ws_1/campaigns/camp_1/schedule',
        expect.objectContaining({ method: 'POST' }),
      ),
    );
    // The same instant the `datetime-local` input sent: the seed, read in the
    // browser's own zone. Two candidates only because a minute can tick
    // between the seed the test took and the one the dialog took.
    expect([before, after].map((seed) => new Date(seed).toISOString())).toContain(
      scheduledStartAt(),
    );
    expect(await screen.findByText('Start scheduled')).toBeTruthy();
  });

  it('sends the chosen date and time as one ISO instant in the reader’s zone', async () => {
    serve(campaign());
    renderPage();
    await openMenu();

    const before = scheduleSeed();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Schedule start' }));
    await screen.findByText(/same checks Start runs now/i);
    const after = scheduleSeed();

    // A day on, and an hour on: both fields feed the one value.
    await step(scheduleField('schedule-date'), 'day', 'up');
    await step(scheduleField('schedule-time'), 'hour', 'up');
    fireEvent.click(screen.getByRole('button', { name: 'Schedule start' }));

    await waitFor(() => expect(scheduledStartAt()).toBeTruthy());
    // Each segment wraps on its own — the day within its month, the hour
    // within its day — exactly as `datetime-local` would have had the reader
    // type it, so the expectation is built the same way.
    const expected = [before, after].map((seed) => {
      const local = new Date(seed);
      const day = local.getDate();
      const daysInMonth = new Date(local.getFullYear(), local.getMonth() + 1, 0).getDate();
      local.setDate(day === daysInMonth ? 1 : day + 1);
      local.setHours((local.getHours() + 1) % 24);
      return local.toISOString();
    });
    expect(expected).toContain(scheduledStartAt());
  });

  it('refuses a time that has passed, in the dialog', async () => {
    serve(campaign());
    renderPage();
    await openMenu();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Schedule start' }));

    await screen.findByText(/same checks Start runs now/i);
    // Last year, on the date field.
    await step(scheduleField('schedule-date'), 'year', 'down');
    fireEvent.click(screen.getByRole('button', { name: 'Schedule start' }));

    expect(await screen.findByText('Choose a time in the future.')).toBeTruthy();
    expect(api).not.toHaveBeenCalledWith(
      '/api/workspaces/ws_1/campaigns/camp_1/schedule',
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('shows a booked start as a sticker that can cancel it, and renames Start', async () => {
    serve(campaign({ scheduledStartAt: '2027-09-01T10:30:00.000Z' }));
    renderPage();

    expect(await screen.findByText(/^Starts /)).toBeTruthy();
    // "Start" beside "Starts tomorrow" reads as the thing already booked.
    expect(screen.getByRole('button', { name: 'Start now' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel schedule' }));

    await waitFor(() =>
      expect(api).toHaveBeenCalledWith('/api/workspaces/ws_1/campaigns/camp_1/schedule', {
        method: 'DELETE',
      }),
    );

    // Booked once, so the menu no longer offers it a second time.
    await openMenu();
    expect(screen.queryByRole('menuitem', { name: 'Schedule start' })).toBeNull();
  });

  it('says a scheduled start failed, and quotes the reason', async () => {
    // A campaign that silently did not run is what this line prevents.
    serve(campaign({ scheduleError: 'Assign an agent before starting this campaign.' }));
    renderPage();

    expect(
      await screen.findByText(/Scheduled start failed: Assign an agent/i),
    ).toBeTruthy();
  });
});

describe('duplicate', () => {
  it('is offered in every status and says the copy arrives empty', async () => {
    for (const status of ['DRAFT', 'RUNNING', 'COMPLETED', 'STOPPED'] as CampaignStatus[]) {
      serve(campaign({ status }));
      const view = renderPage();
      expect(await screen.findByRole('button', { name: 'Duplicate' })).toBeTruthy();
      view.unmount();
      cleanup();
    }

    serve(campaign(), () => ({ id: 'camp_2' }));
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Duplicate' }));

    expect(await screen.findByText(/copy arrives empty/i)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Create the copy' }));

    // Straight to the one thing the copy is missing.
    await waitFor(() => expect(push).toHaveBeenCalledWith('/campaigns/camp_2?tab=contacts'));
  });

  it('says the copy is being made, and holds its name, until the answer', async () => {
    serve(campaign(), () => new Promise(() => {}));
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Duplicate' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Create the copy' }));

    const dialog = within(screen.getByRole('dialog'));
    await waitFor(() => expect(dialog.getByRole('status').textContent).toMatch(/making the copy/i));
    expect((dialog.getByLabelText('Name of the copy') as HTMLInputElement).disabled).toBe(true);
  });

  it('names the copy after the campaign as it is now, not as it was on mount', async () => {
    // Renaming on the Settings tab reloads the campaign in place — this button
    // does not remount — and the dialog would otherwise offer a copy named
    // after a name no longer anywhere on the page.
    const { rerender } = render(
      <DuplicateButton campaign={campaign({ name: 'Q3 outreach' })} workspaceId="ws_1" />,
    );
    rerender(<DuplicateButton campaign={campaign({ name: 'Q4 outreach' })} workspaceId="ws_1" />);

    fireEvent.click(screen.getByRole('button', { name: 'Duplicate' }));

    expect((screen.getByLabelText('Name of the copy') as HTMLInputElement).value).toBe(
      'Q4 outreach (copy)',
    );
  });
});

describe('a member', () => {
  it('is shown the campaign’s state but no controls', async () => {
    activeWorkspace.role = 'MEMBER';
    serve(campaign({ status: 'STOPPED' }));
    renderPage();

    // The note is a fact about the campaign, not an explanation of a button.
    expect(await screen.findByText(/was stopped\. Its configuration/i)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'More campaign actions' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Duplicate' })).toBeNull();
  });
});
