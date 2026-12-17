import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import type { Campaign } from '@/lib/types';
import { campaignStats } from './helpers/campaign-stats';

/**
 * The campaign a workspace switch leaves behind.
 *
 * Switching workspaces does not unmount this page: the route is the same and
 * only the id it asks under changes. Two things follow, and neither is
 * reachable by hand — you have to be inside the window where the previous
 * workspace's request is still in flight.
 *
 * - a response for the workspace just left must not paint under the new one;
 * - a 404 from the workspace just left must not survive into it. "Not found"
 *   was latched and never cleared, so a round trip through another workspace
 *   stranded the page on an empty state that no request had asserted.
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

// The page's header now carries the campaign export controls, which mint a
// Clerk session token for the authenticated CSV routes. Mocked here rather
// than wrapped in a real <ClerkProvider>: these cases are about the page's own
// data flow, and a provider would pull a network-backed auth stack into every
// one of them.
vi.mock('@clerk/nextjs', () => ({
  useAuth: () => ({ getToken: async () => 'session-token' }),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({ id: 'camp_1' }),
}));

const activeWorkspace = { current: { id: 'ws_1', name: 'One', role: 'ADMIN', isOwner: true } };
vi.mock('@/components/workspace-provider', () => ({
  useWorkspace: () => ({ activeWorkspace: activeWorkspace.current }),
}));

vi.mock('@/lib/api', () => ({
  useApi: () => api,
  useUpload: () => vi.fn(),
  API_BASE: 'http://backend.test',
  ApiError,
}));

const { default: CampaignDetail } = await import('@/app/(dash)/campaigns/[id]/page');

function campaign(over: Partial<Campaign> = {}): Campaign {
  return {
    id: 'camp_1',
    name: 'Q3 outreach',
    agentId: null,
    agent: null,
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

/** Everything the tabs under the header ask for, so one surface's absence
 *  never reads as another one's failure. */
function otherReads(path: string) {
  if (path.includes('/stats')) return Promise.resolve(campaignStats());
  if (path.includes('/attempts')) return Promise.resolve({ items: [], total: 0, page: 1, limit: 20 });
  return Promise.resolve({ contacts: [], total: 0 });
}

const isDetail = (path: string) => /\/campaigns\/camp_1(\?|$)/.test(path);
const forWorkspace = (path: string, id: string) => path.startsWith(`/api/workspaces/${id}/`);

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

/** Lets every queued microtask run inside React's act scope. */
async function settle() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

beforeEach(() => {
  api.mockReset();
  activeWorkspace.current = { id: 'ws_1', name: 'One', role: 'ADMIN', isOwner: true };
});

afterEach(cleanup);

describe('the campaign detail page across a workspace switch', () => {
  it('clears “not found” when the reader moves to the workspace that has it', async () => {
    api.mockImplementation((path: string) => {
      if (!isDetail(path)) return otherReads(path);

      return forWorkspace(path, 'ws_1')
        ? Promise.reject(new ApiError('NOT_FOUND', 'Campaign not found.', 404))
        : Promise.resolve(campaign());
    });

    const { rerender } = render(<CampaignDetail />);
    expect(await screen.findByText('Campaign not found')).toBeTruthy();

    activeWorkspace.current = { id: 'ws_2', name: 'Two', role: 'ADMIN', isOwner: true };
    await act(async () => {
      rerender(<CampaignDetail />);
    });
    await settle();

    expect(screen.queryByText('Campaign not found')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Q3 outreach' })).toBeTruthy();
  });

  it('discards a campaign that lands after the workspace changed', async () => {
    const one = deferred<unknown>();
    const two = deferred<unknown>();

    api.mockImplementation((path: string) => {
      if (!isDetail(path)) return otherReads(path);
      return forWorkspace(path, 'ws_1') ? one.promise : two.promise;
    });

    const { rerender } = render(<CampaignDetail />);
    await waitFor(() => expect(api).toHaveBeenCalled());

    activeWorkspace.current = { id: 'ws_2', name: 'Two', role: 'ADMIN', isOwner: true };
    await act(async () => {
      rerender(<CampaignDetail />);
    });

    two.resolve(campaign({ name: 'Belongs to two' }));
    await settle();
    expect(screen.getByRole('heading', { name: 'Belongs to two' })).toBeTruthy();

    // Workspace one's slow response lands last, naming a campaign the reader
    // is no longer looking at.
    one.resolve(campaign({ name: 'Belongs to one' }));
    await settle();

    expect(screen.queryByRole('heading', { name: 'Belongs to one' })).toBeNull();
    expect(screen.getByRole('heading', { name: 'Belongs to two' })).toBeTruthy();
  });

  it('discards a 404 that lands after the workspace changed', async () => {
    const one = deferred<unknown>();
    const two = deferred<unknown>();

    api.mockImplementation((path: string) => {
      if (!isDetail(path)) return otherReads(path);
      return forWorkspace(path, 'ws_1') ? one.promise : two.promise;
    });

    const { rerender } = render(<CampaignDetail />);
    await waitFor(() => expect(api).toHaveBeenCalled());

    activeWorkspace.current = { id: 'ws_2', name: 'Two', role: 'ADMIN', isOwner: true };
    await act(async () => {
      rerender(<CampaignDetail />);
    });

    two.resolve(campaign({ name: 'Belongs to two' }));
    await settle();

    one.resolve(Promise.reject(new ApiError('NOT_FOUND', 'Campaign not found.', 404)));
    await settle();

    expect(screen.queryByText('Campaign not found')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Belongs to two' })).toBeTruthy();
  });
});
