import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The actions behind moving a campaign between workspaces.
 *
 * Two things here are claims rather than plumbing: the write revalidates *both*
 * workspace pages, and a refusal arrives carrying the backend's own sentence
 * rather than a rewrite of it. Each names a way staff get hurt — a source page
 * still listing a campaign it no longer holds invites a second move, and
 * "nothing was moved" in place of "it had 400 contacts and has 402 now" throws
 * away the only part that says what to do next.
 */

const apiFetch = vi.fn();
const revalidatePath = vi.fn();

// `lib/api` is imported for real (for `ApiError`), and it is server-only. The
// rest of the suite stubs the marker the same way.
vi.mock('server-only', () => ({}));
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  apiFetch: (...args: unknown[]) => apiFetch(...args),
}));
vi.mock('next/cache', () => ({ revalidatePath: (...args: unknown[]) => revalidatePath(...args) }));

const { ApiError, UnauthorizedError } = await import('@/lib/api');
const { moveCampaign, previewCampaignTransfer, searchWorkspaces } = await import(
  '@/app/(console)/workspaces/[id]/actions'
);

const PLAN = {
  campaign: { id: 'camp-1', name: 'Diwali outreach', status: 'PAUSED' },
  source: { id: 'ws-src', name: 'Moomba Foods' },
  target: { id: 'ws-tgt', name: 'Moomba Retail' },
  counts: {
    contacts: 400,
    contactsExisting: 120,
    contactsCreated: 280,
    doNotCall: 17,
    attemptsStaying: 1203,
  },
  detaching: { agentName: 'Sales bot', phoneNumbers: ['+911111', '+912222'] },
};

// Braces, not a concise arrow: `mockReset()` returns the mock, and Vitest
// treats a value returned from `beforeEach` as a teardown callback.
beforeEach(() => {
  apiFetch.mockReset();
  revalidatePath.mockReset();
});

describe('searchWorkspaces', () => {
  it('asks the listing for the typed text and keeps the true total beside it', async () => {
    apiFetch.mockResolvedValue({
      items: [
        {
          id: 'ws-tgt',
          name: 'Moomba Retail',
          slug: 'moomba-retail',
          color: null,
          owner: null,
          member_count: 1,
          agent_count: 0,
          campaign_count: 2,
          created_at: '2026-01-01T00:00:00.000Z',
          deleted_at: null,
        },
      ],
      page: 1,
      limit: 20,
      total: 340,
    });

    await expect(searchWorkspaces('  moomba  ')).resolves.toEqual({
      ok: true,
      workspaces: [
        { id: 'ws-tgt', name: 'Moomba Retail', slug: 'moomba-retail', deleted_at: null },
      ],
      total: 340,
    });
    expect(apiFetch).toHaveBeenCalledWith('/api/admin/workspaces?q=moomba&limit=20');
  });

  /** The picker shows deleted workspaces greyed out rather than hiding them, so
   *  the flag has to survive the trip. */
  it('carries a deleted workspace through instead of dropping it', async () => {
    apiFetch.mockResolvedValue({
      items: [
        {
          id: 'ws-gone',
          name: 'Old client',
          slug: 'old-client',
          color: null,
          owner: null,
          member_count: 0,
          agent_count: 0,
          campaign_count: 0,
          created_at: '2025-01-01T00:00:00.000Z',
          deleted_at: '2026-08-30T09:00:00.000Z',
        },
      ],
      page: 1,
      limit: 20,
      total: 1,
    });

    const result = await searchWorkspaces('old');

    expect(result).toMatchObject({ ok: true });
    expect(result.ok && result.workspaces[0]).toEqual({
      id: 'ws-gone',
      name: 'Old client',
      slug: 'old-client',
      deleted_at: '2026-08-30T09:00:00.000Z',
    });
  });
});

describe('previewCampaignTransfer', () => {
  it('names the campaign in the path and the target in the query', async () => {
    apiFetch.mockResolvedValue(PLAN);

    await expect(previewCampaignTransfer('camp/1', 'ws-tgt')).resolves.toEqual({
      ok: true,
      plan: PLAN,
    });
    // Escaped: an id carrying a slash would otherwise change which endpoint is
    // called.
    expect(apiFetch).toHaveBeenCalledWith(
      '/api/admin/campaigns/camp%2F1/transfer-preview?target=ws-tgt',
    );
  });

  it('reports a refusal as a message rather than throwing', async () => {
    apiFetch.mockRejectedValue(
      new ApiError(
        'CAMPAIGN_NOT_TRANSFERABLE',
        'This campaign is running or scheduled to start. Stop it before moving it.',
        409,
      ),
    );

    await expect(previewCampaignTransfer('camp-1', 'ws-tgt')).resolves.toEqual({
      ok: false,
      message: 'This campaign is running or scheduled to start. Stop it before moving it.',
    });
  });
});

describe('moveCampaign', () => {
  it('sends the target and the reviewed contact count, and nothing else', async () => {
    apiFetch.mockResolvedValue(PLAN);

    await moveCampaign('camp-1', 'ws-tgt', 400, 'ws-src');

    expect(apiFetch).toHaveBeenCalledWith('/api/admin/campaigns/camp-1/transfer', {
      method: 'POST',
      body: { targetWorkspaceId: 'ws-tgt', expectedContactCount: 400 },
    });
  });

  /**
   * Both pages, not one. The campaign left the source and arrived at the
   * target; a source page that still lists it is how the same campaign gets
   * moved a second time, out of a workspace that no longer holds it.
   */
  it('revalidates the source page as well as the target page', async () => {
    apiFetch.mockResolvedValue(PLAN);

    await moveCampaign('camp-1', 'ws-tgt', 400, 'ws-src');

    const paths = revalidatePath.mock.calls.map(([path]) => path);
    expect(paths).toContain('/workspaces/ws-src');
    expect(paths).toContain('/workspaces/ws-tgt');
  });

  it('says where the campaign is now and what it cannot do yet', async () => {
    apiFetch.mockResolvedValue(PLAN);

    const result = await moveCampaign('camp-1', 'ws-tgt', 400, 'ws-src');

    expect(result.ok).toBe(true);
    expect(result.message).toContain('Moomba Retail');
    expect(result.message).toMatch(/paused/i);
    expect(result.message).toMatch(/agent and a phone number/i);
  });

  /**
   * The drift refusal's sentence names both counts, which is what tells the
   * operator whether the campaign grew by two or by two thousand. Rewriting it
   * to "nothing was moved" would leave them nothing to act on.
   */
  it('renders the drift refusal verbatim and revalidates nothing', async () => {
    apiFetch.mockRejectedValue(
      new ApiError(
        'CONCURRENT_MODIFICATION',
        'This campaign had 400 contacts when the preview was taken and has 402 now. Nothing was moved — review it again.',
        409,
      ),
    );

    await expect(moveCampaign('camp-1', 'ws-tgt', 400, 'ws-src')).resolves.toEqual({
      ok: false,
      message:
        'This campaign had 400 contacts when the preview was taken and has 402 now. Nothing was moved — review it again.',
    });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it('renders a deleted target refusal verbatim', async () => {
    apiFetch.mockRejectedValue(
      new ApiError(
        'CAMPAIGN_NOT_TRANSFERABLE',
        'The target workspace has been deleted. Nothing can be moved into it.',
        409,
      ),
    );

    await expect(moveCampaign('camp-1', 'ws-gone', 400, 'ws-src')).resolves.toEqual({
      ok: false,
      message: 'The target workspace has been deleted. Nothing can be moved into it.',
    });
  });

  it('turns an expired session into a sign-in instruction, not a stack trace', async () => {
    apiFetch.mockRejectedValue(new UnauthorizedError());

    await expect(moveCampaign('camp-1', 'ws-tgt', 400, 'ws-src')).resolves.toEqual({
      ok: false,
      message: 'Your session has expired. Sign in again.',
    });
  });
});
