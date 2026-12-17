import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';

vi.mock('@clerk/nextjs', () => ({ useAuth: () => ({ getToken: async () => 'token' }) }));

const { ApiError, useUpload } = await import('@/lib/api');

/**
 * A body too large for the proxy in front of the API.
 *
 * Production reaches the backend through the dashboard's own origin, and
 * Vercel refuses a body over 4.5 MB there with a plain-text
 * `413 FUNCTION_PAYLOAD_TOO_LARGE` the backend never sees. Read as an
 * unparseable body it became `INTERNAL_ERROR`, and the dialog said only that
 * the upload "did not work" — about a file whose one problem was its size.
 */

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('a 413 that is not the envelope', () => {
  it('is reported as a file too large, not as an unexpected response', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('Request Entity Too Large\n\nFUNCTION_PAYLOAD_TOO_LARGE', { status: 413 })),
    );

    const { result } = renderHook(() => useUpload());
    const error = await result
      .current('/api/workspaces/w1/campaigns/c1/contacts:upload', new File(['phone\n'], 'a.csv'))
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ApiError);
    expect((error as InstanceType<typeof ApiError>).code).toBe('UPLOAD_TOO_LARGE');
    expect((error as InstanceType<typeof ApiError>).status).toBe(413);
  });
});
