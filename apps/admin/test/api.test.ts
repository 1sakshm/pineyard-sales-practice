import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// The runtime bindings come from a dynamic import below, after the mocks are
// registered; the type is safe to pull in statically.
import type { ApiError as ApiErrorType } from '@/lib/api';

/**
 * `lib/api.ts` is the only way this console talks to the backend, and every
 * fail-closed rule the console has runs through it: no cookie is the same
 * answer as a rejected one, a 401 becomes the login screen rather than an
 * error page, and a 404 that is not this API's envelope means the route is not
 * served at all rather than that an id names nothing.
 *
 * None of that was covered. These drive the module directly with a stubbed
 * `fetch` and a stubbed cookie jar.
 */

const cookieValue = { current: undefined as string | undefined };

vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === 'pineyard_staff_token' && cookieValue.current !== undefined
        ? { name, value: cookieValue.current }
        : undefined,
  }),
}));

const { apiFetch, ApiError, RouteNotServedError, UnauthorizedError, segment } = await import(
  '@/lib/api'
);

/** A `fetch` that answers once with the given status and body. */
function answering(status: number, body: unknown, options: { json?: boolean } = {}) {
  const json = options.json ?? true;

  return vi.fn(async () => ({
    status,
    json: async () => {
      if (!json) throw new SyntaxError('Unexpected token < in JSON at position 0');
      return body;
    },
  })) as unknown as typeof fetch;
}

beforeEach(() => {
  cookieValue.current = 'staff-token';
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('authentication', () => {
  it('refuses to call the API at all when there is no cookie', async () => {
    cookieValue.current = undefined;
    const fetchMock = answering(200, { success: true, data: {} });
    vi.stubGlobal('fetch', fetchMock);

    await expect(apiFetch('/api/admin/overview')).rejects.toBeInstanceOf(UnauthorizedError);
    // The point of the check: an unauthenticated request is never sent.
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends the cookie’s token in the staff header', async () => {
    const fetchMock = answering(200, { success: true, data: { ok: true } });
    vi.stubGlobal('fetch', fetchMock);

    await apiFetch('/api/admin/overview');

    const [, init] = (fetchMock as unknown as ReturnType<typeof vi.fn>).mock.calls[0]!;
    expect((init as RequestInit).headers).toMatchObject({ 'X-Admin-Token': 'staff-token' });
  });

  it('prefers an explicitly passed token, which is how sign-in checks one', async () => {
    cookieValue.current = 'the-cookie';
    const fetchMock = answering(200, { success: true, data: {} });
    vi.stubGlobal('fetch', fetchMock);

    await apiFetch('/api/admin/overview', { token: 'the-candidate' });

    const [, init] = (fetchMock as unknown as ReturnType<typeof vi.fn>).mock.calls[0]!;
    expect((init as RequestInit).headers).toMatchObject({ 'X-Admin-Token': 'the-candidate' });
  });

  it('turns a rejected token into UnauthorizedError, whatever the message', async () => {
    vi.stubGlobal(
      'fetch',
      answering(401, { success: false, error: { code: 'UNAUTHORIZED', message: 'Nope.' } }),
    );

    await expect(apiFetch('/api/admin/overview')).rejects.toBeInstanceOf(UnauthorizedError);
  });

  it('never caches an operations read', async () => {
    const fetchMock = answering(200, { success: true, data: {} });
    vi.stubGlobal('fetch', fetchMock);

    await apiFetch('/api/admin/accounts');

    const [, init] = (fetchMock as unknown as ReturnType<typeof vi.fn>).mock.calls[0]!;
    expect((init as RequestInit).cache).toBe('no-store');
  });
});

describe('failures', () => {
  it('tells a route this API does not serve from a row that does not exist', async () => {
    // Express answers an unrouted path with its own HTML, so the body is not
    // this API's envelope and parsing it throws.
    vi.stubGlobal('fetch', answering(404, null, { json: false }));

    const err = await apiFetch('/api/admin/phone-numbers').catch((e: unknown) => e);

    expect(err).toBeInstanceOf(RouteNotServedError);
    expect((err as ApiErrorType).code).toBe('ROUTE_NOT_SERVED');
    expect((err as Error).message).toContain('/api/admin/phone-numbers');
  });

  it('reports a routed 404 as the API worded it, and not as a missing route', async () => {
    vi.stubGlobal(
      'fetch',
      answering(404, {
        success: false,
        error: { code: 'NOT_FOUND', message: 'Account not found.' },
      }),
    );

    const err = await apiFetch('/api/admin/accounts/nope').catch((e: unknown) => e);

    expect(err).toBeInstanceOf(ApiError);
    expect(err).not.toBeInstanceOf(RouteNotServedError);
    expect((err as ApiErrorType).code).toBe('NOT_FOUND');
  });

  it('carries the API’s own code and status through', async () => {
    vi.stubGlobal(
      'fetch',
      answering(409, {
        success: false,
        error: { code: 'DUPLICATE_REFERENCE', message: 'Already cited.' },
      }),
    );

    const err = (await apiFetch('/x').catch((e: unknown) => e)) as ApiErrorType;

    expect(err.code).toBe('DUPLICATE_REFERENCE');
    expect(err.status).toBe(409);
  });

  it('says the backend is unreachable rather than blaming the token', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('fetch failed');
      }),
    );

    const err = (await apiFetch('/x').catch((e: unknown) => e)) as ApiErrorType;

    expect(err.code).toBe('NETWORK_ERROR');
    expect(err).not.toBeInstanceOf(UnauthorizedError);
  });

  it('does not mistake an unparseable non-404 for a missing route', async () => {
    vi.stubGlobal('fetch', answering(502, null, { json: false }));

    const err = (await apiFetch('/x').catch((e: unknown) => e)) as ApiErrorType;

    expect(err.code).toBe('INTERNAL_ERROR');
    expect(err.status).toBe(502);
  });
});

describe('segment', () => {
  it('escapes a value that would otherwise change which endpoint is called', () => {
    expect(segment('acc_1')).toBe('acc_1');
    expect(segment('../workspaces')).toBe('..%2Fworkspaces');
    expect(segment('a?b=c')).toBe('a%3Fb%3Dc');
  });
});
