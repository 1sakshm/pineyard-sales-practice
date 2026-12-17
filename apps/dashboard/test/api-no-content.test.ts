import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';

vi.mock('@clerk/nextjs', () => ({ useAuth: () => ({ getToken: async () => 'token' }) }));

const { ApiError, useApi } = await import('@/lib/api');

/**
 * A `204 No Content` is a success with nothing in it.
 *
 * The backend answers some writes that way — ending a browser test session is
 * one — and reading a body off it threw `Unexpected response (HTTP 204)` for a
 * request that had landed. The test panel swallowed that into a console error
 * on every call end, and any caller that did not would have reported a
 * successful write as a failure.
 */

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('a 204 No Content answer', () => {
  it('resolves rather than throwing', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 204 })));

    const { result } = renderHook(() => useApi());

    await expect(
      result.current('/api/workspaces/w1/test-sessions/s1/end', { method: 'POST' }),
    ).resolves.toBeUndefined();
  });
});

describe('a 200 whose body is not the envelope', () => {
  // The other half of the rule: only an answer that SAYS it has no content is
  // taken as empty. A 200 carrying something unreadable is still a fault.
  it('still throws, so a broken body is never mistaken for an empty one', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>', { status: 200 })));

    const { result } = renderHook(() => useApi());

    await expect(result.current('/api/thing')).rejects.toBeInstanceOf(ApiError);
  });
});
