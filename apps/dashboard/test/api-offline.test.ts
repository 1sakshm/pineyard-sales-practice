import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { ClerkOfflineError } from '@clerk/nextjs/errors';

/**
 * Clerk Core 3 changed `getToken()` from returning `null` when the browser is
 * offline to throwing `ClerkOfflineError`. The call sits before the fetch's
 * own error handling, so without a guard an offline user got a raw Clerk
 * error instead of the app's "could not reach" message. The guard must turn
 * only that error into NETWORK_ERROR, and leave every other error alone.
 */

const getToken = vi.fn<() => Promise<string | null>>();
vi.mock('@clerk/nextjs', () => ({ useAuth: () => ({ getToken }) }));

const { ApiError, useApi, useUpload } = await import('@/lib/api');

afterEach(() => {
  vi.unstubAllGlobals();
  getToken.mockReset();
});

describe('getToken throwing ClerkOfflineError', () => {
  it('useApi rejects with NETWORK_ERROR and never calls fetch', async () => {
    getToken.mockRejectedValue(new ClerkOfflineError('offline'));
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    const { result } = renderHook(() => useApi());
    const err = await result.current('/api/thing').catch((e: unknown) => e);

    expect(err).toBeInstanceOf(ApiError);
    expect((err as InstanceType<typeof ApiError>).code).toBe('NETWORK_ERROR');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('useUpload rejects with NETWORK_ERROR too', async () => {
    getToken.mockRejectedValue(new ClerkOfflineError('offline'));
    vi.stubGlobal('fetch', vi.fn());

    const { result } = renderHook(() => useUpload());
    const err = await result.current('/api/upload', new File(['x'], 'a.csv')).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(ApiError);
    expect((err as InstanceType<typeof ApiError>).code).toBe('NETWORK_ERROR');
  });
});

describe('getToken throwing anything else', () => {
  it('passes the original error through unchanged', async () => {
    const boom = new Error('clerk exploded');
    getToken.mockRejectedValue(boom);
    vi.stubGlobal('fetch', vi.fn());

    const { result } = renderHook(() => useApi());

    await expect(result.current('/api/thing')).rejects.toBe(boom);
  });
});
