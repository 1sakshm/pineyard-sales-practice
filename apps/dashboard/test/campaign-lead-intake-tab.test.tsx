import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import type { Campaign } from '@/lib/types';
import { campaignStats } from './helpers/campaign-stats';

/**
 * Campaign → Lead intake: a tab of its own, because connecting a CRM is a
 * task somebody comes to the campaign to do, not a setting found by
 * scrolling. ADMIN only, like every route it reads, and absent where the
 * campaign takes no leads at all.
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
const search = { current: new URLSearchParams() };

vi.mock('@clerk/nextjs', () => ({
  useAuth: () => ({ getToken: async () => 'session-token' }),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => search.current,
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
    type: 'OUTBOUND',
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
  } as Campaign;
}

let current: Campaign;

function backend(path: string) {
  if (/\/campaigns\/camp_1(\?|$)/.test(path)) return Promise.resolve(current);
  if (path.endsWith('/lead-intake')) return Promise.resolve({ mapping: null, hook: null, sampleReceivedAt: null });
  if (path.endsWith('/lead-deliveries')) return Promise.resolve({ deliveries: [] });
  if (path.includes('/stats')) return Promise.resolve(campaignStats());
  if (path.includes('/attempts')) return Promise.resolve({ items: [], total: 0, page: 1, limit: 20 });
  return Promise.resolve({ contacts: [], total: 0 });
}

async function settle() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

async function renderPage(tab?: string) {
  search.current = new URLSearchParams(tab ? { tab } : {});
  render(<CampaignDetail />);
  await settle();
  await settle();
}

const tabNames = () =>
  within(screen.getByRole('navigation', { name: 'Campaign sections' }))
    .getAllByRole('link')
    .map((link) => link.textContent);

beforeEach(() => {
  api.mockReset();
  api.mockImplementation(backend);
  current = campaign();
  activeWorkspace.current = { id: 'ws_1', name: 'One', role: 'ADMIN', isOwner: true };
});

afterEach(cleanup);

describe('the Lead intake tab', () => {
  it('sits between Analytics and Settings for an admin', async () => {
    await renderPage();
    expect(tabNames()).toEqual(['Overview', 'Contacts', 'Queue', 'Analytics', 'Lead intake', 'Settings']);
  });

  it('opens the lead intake steps', async () => {
    await renderPage('intake');
    expect(screen.getByRole('heading', { name: 'Lead intake' })).toBeTruthy();
    expect(api.mock.calls.some(([p]) => String(p).endsWith('/lead-intake'))).toBe(true);
  });

  it('is not offered to a member, and its address falls back to Overview', async () => {
    activeWorkspace.current = { id: 'ws_1', name: 'One', role: 'MEMBER', isOwner: false };
    await renderPage('intake');

    expect(tabNames()).not.toContain('Lead intake');
    expect(api.mock.calls.some(([p]) => String(p).endsWith('/lead-intake'))).toBe(false);
  });

  it('is not on a campaign that only answers', async () => {
    current = campaign({ type: 'INBOUND' } as Partial<Campaign>);
    await renderPage();
    expect(tabNames()).not.toContain('Lead intake');
  });
});
