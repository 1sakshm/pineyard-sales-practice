import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import type { Campaign } from '@/lib/types';

/**
 * Where a campaign with no timezone opens.
 *
 * The seed moved with the form: it lived on the Overview until that tab became
 * a read-only report, and it is the same rule under the Settings tab's draft
 * shape. The test came with it rather than being rewritten, because what it
 * pins is the rule and not the screen.
 *
 * The seed is the one part of the dialing window a reader cannot verify by
 * looking at one campaign: it is read from the *workspace's* other campaigns,
 * and getting it wrong is invisible — the field simply shows a plausible zone
 * that is not the one this workspace dials in.
 */

async function settle() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

const routes = new Map<string, unknown>();
const failing = new Set<string>();

vi.mock('@clerk/nextjs', () => ({ useAuth: () => ({ getToken: async () => 'token' }) }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));

const api = vi.fn(async (path: string) => {
  const key = [...routes.keys()].find((r) => path.includes(r));
  if (key && failing.has(key)) throw new Error('nope');
  return key ? routes.get(key) : [];
});

vi.mock('@/lib/api', () => ({
  useApi: () => api,
  ApiError: class extends Error {},
}));

import { SettingsTab } from '@/app/(dash)/campaigns/[id]/settings-tab';

const campaign = (over: Partial<Campaign> = {}): Campaign =>
  ({
    id: 'c1',
    name: 'Q3',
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
    ...over,
  }) as Campaign;

async function renderTab(c: Campaign) {
  render(<SettingsTab campaign={c} workspaceId="ws-1" canEdit onSaved={vi.fn()} />);
  await settle();
  return screen.getByLabelText(/timezone/i) as HTMLSelectElement;
}

beforeEach(() => {
  routes.clear();
  failing.clear();
  api.mockClear();
  routes.set('/agents', []);
  routes.set('/phone-numbers', []);
});

afterEach(cleanup);

describe('the timezone a campaign opens on', () => {
  it('takes the workspace’s most recently updated choice', async () => {
    routes.set('/campaigns?include=none', {
      campaigns: [
        campaign({ id: 'c2', timezone: 'Europe/London', updatedAt: '2026-08-01T00:00:00Z' }),
        campaign({ id: 'c3', timezone: 'Asia/Dubai', updatedAt: '2026-08-20T00:00:00Z' }),
      ],
    });

    expect((await renderTab(campaign())).value).toBe('Asia/Dubai');
  });

  it('falls back to Asia/Kolkata rather than "Not set"', async () => {
    routes.set('/campaigns?include=none', { campaigns: [] });

    expect((await renderTab(campaign())).value).toBe('Asia/Kolkata');
  });

  it('falls back quietly when the list cannot be read', async () => {
    routes.set('/campaigns?include=none', { campaigns: [] });
    failing.add('/campaigns?include=none');

    const select = await renderTab(campaign());
    expect(select.value).toBe('Asia/Kolkata');
    // The operator did not ask for this request. A banner about it, for a field
    // that already has a sensible value, is noise.
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('never overrides a timezone the campaign already has', async () => {
    routes.set('/campaigns?include=none', {
      campaigns: [campaign({ id: 'c2', timezone: 'Asia/Dubai', updatedAt: '2026-08-20T00:00:00Z' })],
    });

    const select = await renderTab(campaign({ timezone: 'Europe/London' }));
    expect(select.value).toBe('Europe/London');
    // And it does not even ask: a campaign with a zone has nothing to seed.
    expect(api.mock.calls.some(([p]) => /\/campaigns(\?|$)/.test(p as string))).toBe(false);
  });
});
