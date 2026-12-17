import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { Campaign, CampaignContact } from '@/lib/types';

/**
 * The queue tab.
 *
 * One fetch, one empty state and one blurb per group — and the empty states
 * are the part worth pinning. "Nothing is cooling down" on a campaign whose
 * retries are off tells an operator to wait for something that will never
 * happen, and the tab that separates a promise from a retry must not describe
 * one as the other. The resume group is the sharpest case of that rule: the
 * campaign chose those times, so any word suggesting the lead did is a false
 * claim about the row somebody might ring back to apologise for.
 */

const api = vi.fn();

vi.mock('@/lib/api', () => ({
  useApi: () => api,
  API_BASE: 'http://backend.test',
  ApiError: class extends Error {},
}));

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));

const { QueueTab } = await import('@/app/(dash)/campaigns/[id]/queue-tab');

function campaign(over: Partial<Campaign> = {}): Campaign {
  return {
    id: 'camp_1',
    name: 'Q3 outreach',
    agentId: 'agent_1',
    agent: { id: 'agent_1', name: 'Ana', status: 'ready' },
    phoneNumberId: null,
    phoneNumber: null,
    phoneNumberIds: [],
    status: 'PAUSED',
    description: null,
    fromTime: null,
    toTime: null,
    timezone: null,
    defaultCountry: null,
    retryCount: 3,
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
    totalContacts: 40,
    completedCount: 0,
    failedCount: 0,
    skippedCount: 0,
    startedAt: null,
    pausedAt: null,
    completedAt: null,
    stoppedAt: null,
    createdAt: '2026-08-01T00:00:00.000Z',
    updatedAt: '2026-08-01T00:00:00.000Z',
    ...over,
  };
}

function contact(over: Partial<CampaignContact> = {}): CampaignContact {
  return {
    id: 'cc_1',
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
    contactId: 'ct_1',
    phone: '+919000000001',
    name: 'Asha',
    email: null,
    tags: [],
    metadata: {},
    ...over,
  };
}

/** Answers each of the three queue views with its own page. */
function serve(pages: Partial<Record<string, { contacts: CampaignContact[]; total: number }>>) {
  api.mockImplementation(async (path: string) => {
    const queue = /queue=([a-z_]+)/.exec(path)?.[1] ?? '';

    return pages[queue] ?? { contacts: [], total: 0 };
  });
}

async function renderTab(over: Partial<Campaign> = {}, onOpenJourney?: (c: CampaignContact) => void) {
  render(
    <QueueTab
      campaign={campaign(over)}
      workspaceId="ws_1"
      settingsHref="/campaigns/camp_1?tab=settings"
      onOpenJourney={onOpenJourney}
    />,
  );
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

/** The section drawn under a heading, so each group is asserted on its own. */
function group(title: string): HTMLElement {
  return screen.getByRole('heading', { name: new RegExp(title, 'i') }).closest('section')!;
}

beforeEach(() => {
  api.mockReset();
  serve({});
});

afterEach(cleanup);

describe('the groups', () => {
  /** Four views on every campaign. The resume group used to be conditional
   *  on the goal switch, when only that path armed one; every campaign picks
   *  a dropped conversation back up now. */
  it('asks the server for each view, in the order the page reads', async () => {
    await renderTab();

    const queues = api.mock.calls.map(([path]) => /queue=([a-z_]+)/.exec(path as string)?.[1]);
    expect(queues).toEqual(['callback_overdue', 'callback', 'resume', 'retry']);
    // Ten rows a group, not the contacts tab's fifty.
    expect(api.mock.calls[0][0]).toContain('limit=10');
  });

  /** The stored switch buys no exemption: it is an inert column, and a page
   *  reading it would draw three groups where the queue has four. */
  it('asks for the resume view even when the stored switch says false', async () => {
    await renderTab({ goalEnabled: false });

    const queues = api.mock.calls.map(([path]) => /queue=([a-z_]+)/.exec(path as string)?.[1]);
    expect(queues).toEqual(['callback_overdue', 'callback', 'resume', 'retry']);
  });

  it('names what a promised callback and an automatic retry have in common', async () => {
    await renderTab();

    expect(screen.getByText(/only the reason differs/i)).toBeTruthy();
  });

  it('counts the group from the server’s total, not the page on screen', async () => {
    serve({
      callback: { contacts: [contact({ callbackAt: '2026-09-01T10:00:00.000Z' })], total: 42 },
    });
    await renderTab();

    expect(within(group('Upcoming callbacks')).getByText('42')).toBeTruthy();
  });
});

describe('a row', () => {
  it('shows the instant it is waiting on, and the relative phrasing beside it', async () => {
    serve({
      callback: {
        contacts: [
          contact({
            callbackAt: '2099-01-01T10:00:00.000Z',
            nextEligibleAt: '2099-01-01T10:00:00.000Z',
            callbackCount: 2,
          }),
        ],
        total: 1,
      },
    });
    await renderTab();

    const rows = within(group('Upcoming callbacks'));
    expect(rows.getByText('Callback #2')).toBeTruthy();
    expect(rows.getByText(/Callback scheduled/)).toBeTruthy();
    // The absolute time is a real rendering of the instant, not a dash.
    expect(rows.getByText(/2099/)).toBeTruthy();
  });

  it('renders a dash for an instant the API did not send, never today’s date', async () => {
    serve({ retry: { contacts: [contact({ attempts: 1, nextEligibleAt: null })], total: 1 } });
    await renderTab();

    const rows = within(group('Retry cooldowns'));
    expect(rows.getByText('—')).toBeTruthy();
    expect(rows.getByText('Retries used 1/3')).toBeTruthy();
  });

  it('offers the journey only when there is somewhere to open it', async () => {
    serve({ retry: { contacts: [contact({ attempts: 1 })], total: 1 } });
    const open = vi.fn();
    await renderTab({}, open);

    fireEvent.click(within(group('Retry cooldowns')).getByRole('button', { name: 'Journey' }));
    expect(open).toHaveBeenCalledWith(expect.objectContaining({ id: 'cc_1' }));

    cleanup();
    serve({ retry: { contacts: [contact({ attempts: 1 })], total: 1 } });
    await renderTab();
    expect(within(group('Retry cooldowns')).queryByRole('button', { name: 'Journey' })).toBeNull();
  });
});

describe('the empty states', () => {
  it('says a callback lands in the overdue group when a campaign is paused past its time', async () => {
    await renderTab();

    expect(
      within(group('Overdue callbacks')).getByText(/still ahead of its time/i),
    ).toBeTruthy();
  });

  it('tells a campaign with retries off that nothing will ever wait there', async () => {
    await renderTab({ retryCount: 0 });

    const cooldowns = within(group('Retry cooldowns'));
    expect(cooldowns.getByText(/Retries are turned off for this campaign/i)).toBeTruthy();
    // And links the place it can be changed, rather than naming a tab.
    expect(cooldowns.getByRole('link', { name: /settings/i }).getAttribute('href')).toBe(
      '/campaigns/camp_1?tab=settings',
    );
  });

  it('says nothing is cooling down when retries are on', async () => {
    await renderTab({ retryCount: 2 });

    const cooldowns = within(group('Retry cooldowns'));
    expect(cooldowns.getByText(/Nothing is cooling down/i)).toBeTruthy();
    expect(cooldowns.queryByText(/turned off/i)).toBeNull();
  });
});

/**
 * The resume group, which exists because a dropped call is not a promise.
 */
describe('dropped calls being resumed', () => {
  const RESUMING = contact({
    attempts: 1,
    followUpCount: 1,
    armKind: 'RESUME',
    nextEligibleAt: '2099-01-01T10:00:00.000Z',
    // Stale history from a callback this contact was once given. Read as the
    // instant this row is waiting on, it prints the wrong hour.
    callbackAt: '2026-08-01T10:00:00.000Z',
  });

  it('orders on the eligible instant, never on a stale promise', async () => {
    serve({ resume: { contacts: [RESUMING], total: 1 } });
    await renderTab({ goalEnabled: true });

    const rows = within(group('Dropped calls picked back up'));
    expect(rows.getByText(/2099/)).toBeTruthy();
    expect(rows.queryByText(/2026/)).toBeNull();
  });

  it('says the campaign chose the time, not the lead', async () => {
    serve({ resume: { contacts: [RESUMING], total: 1 } });
    await renderTab({ goalEnabled: true });

    const section = group('Dropped calls picked back up');
    expect(section.textContent).toMatch(/nobody asked for this time/i);
    expect(within(section).getByText('Resuming a dropped call')).toBeTruthy();
    expect(within(section).queryByText(/callback/i)).toBeNull();
  });

  it('names no counter it does not have', async () => {
    // `callbackCount` counts promises and `followUpCount` counts every
    // follow-up; neither is "times this call has dropped".
    serve({ resume: { contacts: [RESUMING], total: 1 } });
    await renderTab({ goalEnabled: true });

    expect(
      within(group('Dropped calls picked back up')).getByText('Dropped mid-conversation'),
    ).toBeTruthy();
  });

  /**
   * ABSENT with no rows, since 2026-09-09. The engine's resume lane has been
   * switched off since 2026-09-08, so nothing new lands here — an empty group
   * describing a three-minute resume would promise a behaviour no campaign
   * has. Rows armed before the switch still exist and are still claimed, so
   * the group appears the moment there is one.
   */
  it('is absent entirely when nothing is waiting', async () => {
    await renderTab({ goalEnabled: true });

    expect(screen.queryByText('Dropped calls picked back up')).toBeNull();
    expect(screen.queryByText('Dropped calls being resumed')).toBeNull();
  });
});

describe('a failed group', () => {
  it('reports the request and offers a retry, never "the queue is empty"', async () => {
    api.mockImplementation(async (path: string) => {
      if ((path as string).includes('queue=retry')) throw new Error('nope');

      return { contacts: [], total: 0 };
    });
    await renderTab();

    const cooldowns = within(group('Retry cooldowns'));
    expect(cooldowns.getByRole('status')).toBeTruthy();
    expect(cooldowns.getByRole('button', { name: /try again/i })).toBeTruthy();
    // The other two groups are unaffected: one request, one failure.
    expect(within(group('Upcoming callbacks')).getByText(/No callbacks scheduled/i)).toBeTruthy();
    expect(cooldowns.queryByText(/Nothing is cooling down/i)).toBeNull();
  });
});

/**
 * A contact waiting for a follow-up, sitting in the cooldown group.
 *
 * The tab's whole job is saying what each waiting contact is waiting for, so
 * this is the surface where "Retry scheduled" over a goal follow-up costs
 * most: the operator lowers the retry budget, and nothing stops.
 */
describe('follow-ups in the cooldown group', () => {
  const FOLLOWING_UP = contact({
    attempts: 1,
    followUpCount: 1,
    nextEligibleAt: '2099-01-01T10:00:00.000Z',
  });

  it('says a follow-up is waiting, not a retry', async () => {
    serve({ retry: { contacts: [FOLLOWING_UP], total: 1 } });
    await renderTab();

    const rows = within(group('Retry cooldowns'));
    expect(rows.getByText(/Follow-up scheduled/)).toBeTruthy();
    expect(rows.queryByText(/Retry scheduled/)).toBeNull();
  });

  it('tells every campaign that the group holds follow-ups too', async () => {
    // The server's `retry` view is `attempts > 0`, which a followed-up contact
    // satisfies. Left claiming every row here reached no one, the group
    // describes one of its own rows falsely — and every campaign can now put
    // a follow-up here, so the sentence is unconditional.
    serve({ retry: { contacts: [FOLLOWING_UP], total: 1 } });
    await renderTab({ goalEnabled: false });

    expect(
      within(group('Retry cooldowns')).getByText(/unfinished conversation waits the same cooldown/i),
    ).toBeTruthy();
  });
});
