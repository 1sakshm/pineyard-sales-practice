import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Campaign } from '@/lib/types';
import { stubReactAria } from './helpers/time-field';

/**
 * The review an operator passes through on the way to Start.
 *
 * The case it exists for: a campaign set up on the Settings tab and never
 * saved, because Start flipped the status and the form remounted on its
 * `id:status` key. It dialled its whole list on the defaults it was created
 * with, agent and numbers included, none of which can be changed once a
 * campaign is running. Two properties here follow from that — the form is
 * committed before this screen is reached, and every row states its absent
 * case in words rather than being left blank.
 */

const push = vi.fn();
const replace = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace }),
  useParams: () => ({ id: 'camp_1' }),
  useSearchParams: () => new URLSearchParams(),
}));

const activeWorkspace = { id: 'ws_1', name: 'Ours', role: 'ADMIN', isOwner: true };
let role = 'ADMIN';
vi.mock('@/components/workspace-provider', () => ({
  useWorkspace: () => ({ activeWorkspace: { ...activeWorkspace, role } }),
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

const { default: StartReview } = await import('@/app/(dash)/campaigns/[id]/start/page');
const { ToastRegion } = await import('@/components/ui/toast');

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
    fromTime: '09:00',
    toTime: '19:00',
    timezone: 'Asia/Kolkata',
    defaultCountry: 'IN',
    retryCount: 2,
    cooldownMinutes: 30,
    retryDelaysMinutes: [],
    concurrencyLimit: 3,
    retryConcurrency: 0,
    retrySharePercent: 0,
    callbackEnabled: true,
    variableMap: null,
    scheduledStartAt: null,
    scheduleError: null,
    totalContacts: 1240,
    completedCount: 0,
    failedCount: 0,
    skippedCount: 0,
    startedAt: null,
    pausedAt: null,
    completedAt: null,
    stoppedAt: null,
    createdAt: '2026-09-01T00:00:00.000Z',
    updatedAt: '2026-09-01T00:00:00.000Z',
    ...over,
  } as Campaign;
}

const READY = {
  ok: true,
  checks: [
    { key: 'dialer', label: 'Outbound calling', status: 'ok', detail: null, code: null },
    { key: 'caller_number', label: 'Caller number', status: 'ok', detail: null, code: null },
    { key: 'dialing_window', label: 'Dialing window', status: 'ok', detail: null, code: null },
    { key: 'voice_tier', label: 'Call pricing', status: 'ok', detail: null, code: null },
    { key: 'credits', label: 'Credit balance', status: 'ok', detail: null, code: null },
  ],
};

/** Answers the two reads this screen makes, and optionally the one mutation. */
function serve(next: Campaign, report: unknown = READY, onStart?: () => void) {
  api.mockImplementation(async (path: string, init?: { method?: string }) => {
    if (init?.method === 'POST') {
      onStart?.();
      return {};
    }
    if (path.endsWith('/preflight')) return report;
    return next;
  });
}

const renderPage = () =>
  render(
    <>
      <StartReview />
      <ToastRegion />
    </>,
  );

const startButton = () => screen.getByRole('button', { name: /start campaign/i });

beforeAll(stubReactAria);

beforeEach(() => {
  role = 'ADMIN';
  api.mockReset();
  push.mockReset();
  replace.mockReset();
});

afterEach(cleanup);

describe('the review', () => {
  it('shows what the campaign will do', async () => {
    serve(campaign({ goalEnabled: true }));
    renderPage();

    expect(await screen.findByText(/a conversation the agent marks incomplete is followed up/i)).toBeTruthy();
    expect(screen.getByText('Ana')).toBeTruthy();
    expect(screen.getByText('1,240 to call')).toBeTruthy();
    expect(screen.getByText('+14155550100')).toBeTruthy();
    expect(screen.getByText('3')).toBeTruthy();
  });

  /**
   * This screen is read by somebody deciding whether to dial a list, so the
   * row states what will happen rather than reporting a setting. It used to
   * branch on the goal switch and say "Off. This campaign will call its list
   * once" — a state no campaign is in any more.
   */
  it('states the follow-ups as a fact, whatever the stored switch says', async () => {
    serve(campaign({ goalEnabled: false }));
    renderPage();

    expect(
      await screen.findByText(/a conversation the agent marks incomplete is followed up/i),
    ).toBeTruthy();
    expect(screen.queryByText(/not pursue anything further/i)).toBeNull();
  });

  /** The claim the header used to make and the API no longer keeps: the goal
   *  was DRAFT-only, so "a goal cannot be added later" was true and load
   *  bearing. There is nothing to add now, and a reader who believes the old
   *  sentence rebuilds a campaign they never had to. */
  it('no longer says a goal cannot be added after the start', async () => {
    serve(campaign({ goalEnabled: false }));
    renderPage();

    await screen.findByText(/followed up/i);
    expect(screen.queryByText(/cannot be added after it starts/i)).toBeNull();
    expect(screen.queryByText(/a goal in particular cannot be added later/i)).toBeNull();
  });

  /**
   * The switch is gone from every form, so the header's promise that callbacks
   * "stay editable whenever the campaign is paused" named a control that no
   * longer exists. Asserted over everything the screen renders rather than
   * against that one sentence — the phrasing is what changed, and a query
   * quoting it could only ever have found the copy it was written from.
   */
  it('says nothing about callbacks at all', async () => {
    serve(campaign({ goalEnabled: false }));
    renderPage();

    await screen.findByText(/followed up/i);
    expect(document.body.textContent).not.toMatch(/callback/i);
  });

  it('starts the campaign, then returns to it', async () => {
    const started = vi.fn();
    serve(campaign({ goalEnabled: true }), READY, started);
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: /start campaign/i }));

    await waitFor(() => expect(started).toHaveBeenCalled());
    await waitFor(() => expect(push).toHaveBeenCalledWith('/campaigns/camp_1'));
  });
});

describe('while it starts', () => {
  /** A start readies the voice platform before the first dial, which takes
   *  seconds; the spinner alone read as a button that had not taken. */
  it('says the campaign is starting until the answer', async () => {
    serve(campaign());
    api.mockImplementation(async (path: string, init?: { method?: string }) => {
      if (init?.method === 'POST') return new Promise(() => {});
      if (path.endsWith('/preflight')) return READY;
      return campaign();
    });
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: /start campaign/i }));

    const saying = await screen.findByText(/starting the campaign/i);
    expect(saying.closest('[role="status"]')).not.toBeNull();
    expect(startButton().getAttribute('aria-busy')).toBe('true');
  });
});

describe('a blocked review', () => {
  const blockedFor = (key: string, label: string, detail: string) => ({
    ok: false,
    checks: READY.checks.map((check) =>
      check.key === key ? { ...check, status: 'blocked', detail, code: 'X' } : check,
    ),
  });

  it('names a blocked gate from the report and refuses to start', async () => {
    serve(
      campaign(),
      blockedFor('caller_number', 'Caller number', 'No usable number is attached.'),
    );
    renderPage();

    expect(await screen.findByText('No usable number is attached.')).toBeTruthy();
    expect(screen.getByText(/clear everything above/i)).toBeTruthy();

    fireEvent.click(startButton());

    // Pressed and refused locally: the campaign was never asked to start.
    await waitFor(() =>
      expect(api.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(0),
    );
  });

  /** Reachable rather than removed: a disabled button leaves the tab order, so
   *  a screen-reader user would never hear why Start cannot be used. */
  it('leaves the refused button reachable and described', async () => {
    serve(campaign(), blockedFor('credits', 'Credit balance', 'Not enough credits.'));
    renderPage();

    await screen.findByText('Not enough credits.');

    expect(startButton().getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByRole('link', { name: 'Top up' }).getAttribute('href')).toBe(
      '/settings/billing',
    );
  });

  it('blocks a campaign with nobody to call, which the report has no view on', async () => {
    serve(campaign({ totalContacts: 0, contactCount: 0 }));
    renderPage();

    expect(await screen.findByText(/nobody to call yet/i)).toBeTruthy();
    expect(startButton().getAttribute('aria-disabled')).toBe('true');
  });

  it('blocks a campaign whose agent is gone', async () => {
    serve(campaign({ agent: null }));
    renderPage();

    expect(await screen.findByText(/no longer available in this workspace/i)).toBeTruthy();
    expect(startButton().getAttribute('aria-disabled')).toBe('true');
  });

  /**
   * The report cannot cover making the caller number outbound-ready — that is
   * a write against a shared partner account, and a preview must not make it.
   * So a clean report can still be followed by a refusal, and it is shown here
   * rather than pretended away.
   */
  it('reports a refusal that only the start itself could discover', async () => {
    api.mockImplementation(async (path: string, init?: { method?: string }) => {
      if (init?.method === 'POST') {
        throw new ApiError(
          'CAMPAIGN_DID_NOT_CALL_READY',
          'This number is not connected for outbound calling yet. Contact support to finish setup.',
          409,
        );
      }
      if (path.endsWith('/preflight')) return READY;
      return campaign({ goalEnabled: true });
    });
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: /start campaign/i }));

    expect(await screen.findByText(/not connected for outbound calling yet/i)).toBeTruthy();
    expect(push).not.toHaveBeenCalled();
  });
});

describe('a campaign that is past this screen', () => {
  it('says so instead of offering to start it again', async () => {
    serve(campaign({ status: 'RUNNING' }));
    renderPage();

    expect(await screen.findByText(/has already started/i)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /start campaign/i })).toBeNull();
  });
});

describe('a MEMBER', () => {
  it('is shown the review but no control', async () => {
    role = 'MEMBER';
    serve(campaign({ goalEnabled: true }));
    renderPage();

    expect(await screen.findByText(/a conversation the agent marks incomplete is followed up/i)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /start campaign/i })).toBeNull();
  });
});
