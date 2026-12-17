import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * Sign-in and sign-out.
 *
 * The rule worth pinning is that the token is checked against the backend
 * before the cookie is set: a cookie stored on an unverified value sends staff
 * into a console whose every page fails one at a time, instead of to a login
 * screen that says the token is wrong.
 */

vi.mock('server-only', () => ({}));

const apiFetch = vi.fn();

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return { ...actual, apiFetch: (...args: unknown[]) => apiFetch(...args) };
});

const { POST, DELETE } = await import('@/app/api/session/route');
const { UnauthorizedError, ApiError } = await import('@/lib/api');

function post(body: unknown, options: { malformed?: boolean } = {}) {
  return {
    json: async () => {
      if (options.malformed) throw new SyntaxError('bad json');
      return body;
    },
  } as Request;
}

afterEach(() => {
  apiFetch.mockReset();
});

describe('POST /api/session', () => {
  it('checks the token against the API before storing anything', async () => {
    apiFetch.mockResolvedValue({});

    const res = await POST(post({ token: 'staff-token' }));

    expect(apiFetch).toHaveBeenCalledWith('/api/admin/overview', { token: 'staff-token' });
    expect(res.status).toBe(200);
    expect(res.cookies.get('pineyard_staff_token')?.value).toBe('staff-token');
  });

  it('sets the cookie httpOnly, so no script in the page can read the token', async () => {
    apiFetch.mockResolvedValue({});

    const res = await POST(post({ token: 'staff-token' }));
    const cookie = res.cookies.get('pineyard_staff_token');

    expect(cookie?.httpOnly).toBe(true);
    expect(cookie?.sameSite).toBe('lax');
  });

  it('stores nothing when the API rejects the token', async () => {
    apiFetch.mockRejectedValue(new UnauthorizedError());

    const res = await POST(post({ token: 'wrong' }));

    expect(res.status).toBe(401);
    expect(res.cookies.get('pineyard_staff_token')).toBeUndefined();
  });

  it('does not call a rejected token wrong when the API is simply unreachable', async () => {
    apiFetch.mockRejectedValue(new ApiError('NETWORK_ERROR', 'Could not reach the API.', 0));

    const res = await POST(post({ token: 'probably-fine' }));

    // 502, not 401: sending staff hunting for a new token would be the wrong
    // thing to have them do.
    expect(res.status).toBe(502);
    expect(res.cookies.get('pineyard_staff_token')).toBeUndefined();
  });

  it.each([
    ['an empty token', { token: '' }],
    ['whitespace', { token: '   ' }],
    ['a missing field', {}],
    ['a non-string', { token: 42 }],
  ])('refuses %s without calling the API', async (_label, body) => {
    const res = await POST(post(body));

    expect(res.status).toBe(400);
    expect(apiFetch).not.toHaveBeenCalled();
  });

  it('refuses a malformed body rather than throwing', async () => {
    const res = await POST(post(null, { malformed: true }));

    expect(res.status).toBe(400);
    expect(apiFetch).not.toHaveBeenCalled();
  });
});

describe('DELETE /api/session', () => {
  it('clears the cookie', async () => {
    const res = await DELETE();
    const cookie = res.cookies.get('pineyard_staff_token');

    expect(res.status).toBe(200);
    expect(cookie?.value).toBe('');
    expect(cookie?.maxAge).toBe(0);
  });
});
