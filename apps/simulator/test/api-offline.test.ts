import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { ClerkOfflineError } from '@clerk/nextjs/errors';

/**
 * Clerk Core 3 changed `getToken()` from returning `null` when the browser is
 * offline to throwing `ClerkOfflineError`. The call sits before the fetch's
 * own error handling, so without a guard an offline agent got a raw Clerk
 * error instead of "Could not reach the server". The guard must turn only
 * that error into NETWORK_ERROR, and leave every other error alone.
 */

const getToken = vi.fn<() => Promise<string | null>>();
vi.mock('@clerk/nextjs', () => ({ useAuth: () => ({ getToken }) }));

const { ApiError, useApi } = await import('@/lib/api');

afterEach(() => {
  vi.unstubAllGlobals();
  getToken.mockReset();
});

describe('getToken throwing ClerkOfflineError', () => {
  it('rejects with NETWORK_ERROR and never calls fetch', async () => {
    getToken.mockRejectedValue(new ClerkOfflineError('offline'));
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    const { result } = renderHook(() => useApi());
    const err = await result.current('/api/practice/me').catch((e: unknown) => e);

    expect(err).toBeInstanceOf(ApiError);
    expect((err as InstanceType<typeof ApiError>).code).toBe('NETWORK_ERROR');
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('getToken throwing anything else', () => {
  it('passes the original error through unchanged', async () => {
    const boom = new Error('clerk exploded');
    getToken.mockRejectedValue(boom);
    vi.stubGlobal('fetch', vi.fn());

    const { result } = renderHook(() => useApi());

    await expect(result.current('/api/practice/me')).rejects.toBe(boom);
  });
});
