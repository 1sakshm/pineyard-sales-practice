import { beforeEach, describe, expect, it, vi } from 'vitest';

const apiFetch = vi.fn();
vi.mock('server-only', () => ({}));
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  apiFetch: (...args: unknown[]) => apiFetch(...args),
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

const { assignPhoneNumber, setPhoneNumberReserved, syncPhoneNumbers } = await import('@/app/(console)/phone-numbers/actions');

const base = {
  imported: 1,
  updated: 2,
  skipped: 0,
  conflicts: 0,
  failed: 0,
  truncated: false,
  unseenAssigned: [],
};

beforeEach(() => {
  apiFetch.mockReset();
});

describe('syncPhoneNumbers', () => {
  it('reads an older API that sends no upstream counts', async () => {
    apiFetch.mockResolvedValue(base);
    await expect(syncPhoneNumbers()).resolves.toEqual({
      ok: true,
      message: '1 imported, 2 refreshed.',
    });
  });

  it('states upstream releases, restores and the cap', async () => {
    apiFetch.mockResolvedValue({
      ...base,
      releasedUpstream: 3,
      restoredUpstream: 1,
      haltedOnUpstreamReleaseCap: true,
    });
    const { message } = await syncPhoneNumbers();
    expect(message).toContain('3 released by the carrier and taken off their workspace');
    expect(message).toContain('1 back in service');
    expect(message).toContain('per-sync limit');
  });
});

describe('setPhoneNumberReserved', () => {
  it('patches the number and reports what the API says it now is', async () => {
    apiFetch.mockResolvedValue({ did: '+911', reserved: true });
    await expect(setPhoneNumberReserved('d/1', true)).resolves.toEqual({
      ok: true,
      message: '+911 is reserved for internal use.',
    });
    expect(apiFetch).toHaveBeenCalledWith('/api/admin/phone-numbers/d%2F1', {
      method: 'PATCH',
      body: { reserved: true },
    });
  });

  it('reports an unreserve', async () => {
    apiFetch.mockResolvedValue({ did: '+911', reserved: false });
    const { message } = await setPhoneNumberReserved('d1', false);
    expect(message).toBe('+911 is back in the public pool.');
  });

  it('does not claim success from an API that does not report reservations', async () => {
    apiFetch.mockResolvedValue({ did: '+911' });
    await expect(setPhoneNumberReserved('d1', true)).resolves.toMatchObject({ ok: false });
  });

  it('turns a refusal into words', async () => {
    const { ApiError } = await import('@/lib/api');
    apiFetch.mockRejectedValue(new ApiError('VALIDATION_ERROR', 'Bad.', 400));
    await expect(setPhoneNumberReserved('d1', true)).resolves.toMatchObject({ ok: false });
  });
});

describe('assignPhoneNumber', () => {
  it('posts the workspace, adding force only when asked', async () => {
    apiFetch.mockResolvedValue({});
    await assignPhoneNumber('d1', 'w1', false);
    expect(apiFetch).toHaveBeenLastCalledWith('/api/admin/phone-numbers/d1/assign', {
      method: 'POST',
      body: { workspaceId: 'w1' },
    });
    await assignPhoneNumber('d1', null, true);
    expect(apiFetch).toHaveBeenLastCalledWith('/api/admin/phone-numbers/d1/assign', {
      method: 'POST',
      body: { workspaceId: null, force: true },
    });
  });

  it("returns any 409 with the backend's own sentence", async () => {
    const { ApiError } = await import('@/lib/api');
    apiFetch.mockRejectedValue(
      new ApiError('PHONE_NUMBER_CHANGED', 'It was assigned elsewhere a moment ago.', 409),
    );
    await expect(assignPhoneNumber('d1', 'w1', false)).resolves.toEqual({
      ok: false,
      message: 'It was assigned elsewhere a moment ago.',
    });
  });

  it('keeps the carrier-release sentence, which names what to check', async () => {
    const { ApiError } = await import('@/lib/api');
    apiFetch.mockRejectedValue(
      new ApiError('PHONE_NUMBER_RELEASED_UPSTREAM', 'VoiceLink released this number.', 409),
    );
    await expect(assignPhoneNumber('d1', 'w1', false)).resolves.toEqual({
      ok: false,
      message: 'VoiceLink released this number.',
    });
  });

  it('tells staff to refresh on a stale holder rather than relaying the API\'s force hint', async () => {
    // The page showed no holder, so no `force` was sent; the number was rented
    // meanwhile. The API's sentence tells an integrator to re-send with
    // `force: true`, which this console has no control for.
    const { ApiError } = await import('@/lib/api');
    apiFetch.mockRejectedValue(
      new ApiError(
        'PHONE_NUMBER_IN_USE',
        'Number is rented by workspace w9. Re-send with force: true to take it back.',
        409,
      ),
    );
    const outcome = await assignPhoneNumber('d1', 'w1', false);
    expect(outcome).toEqual({
      ok: false,
      message: 'The number changed since this page was read. Refresh and try again.',
    });
    expect(outcome.message).not.toContain('force');
  });
});

describe('firstBillingDate', () => {
  it('is one calendar month out, in UTC', async () => {
    const { firstBillingDate } = await import('@/lib/phone-numbers');
    expect(firstBillingDate(Date.UTC(2026, 10, 3, 23, 30))).toBe('03 Dec 2026');
  });

  it("clamps to the month's last day, as the backend's addOneMonth does", async () => {
    const { addOneMonth, firstBillingDate } = await import('@/lib/phone-numbers');
    expect(firstBillingDate(Date.UTC(2026, 0, 31, 12))).toBe('28 Feb 2026');
    expect(firstBillingDate(Date.UTC(2028, 0, 31, 12))).toBe('29 Feb 2028');
    expect(firstBillingDate(Date.UTC(2026, 2, 31, 12))).toBe('30 Apr 2026');
    expect(firstBillingDate(Date.UTC(2026, 11, 31, 12))).toBe('31 Jan 2027');
    expect(addOneMonth(new Date('2026-01-31T10:20:30.400Z')).toISOString()).toBe(
      '2026-02-28T10:20:30.400Z',
    );
  });
});
