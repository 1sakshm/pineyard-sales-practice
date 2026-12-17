import { describe, expect, it, vi } from 'vitest';

/**
 * The redirect rules. A convenience rather than the enforcement point — the
 * cookie's presence is all this can see, and whether its value is a valid
 * staff token is the backend's answer — but it is the thing that decides where
 * an unauthenticated reader lands, and it was untested.
 */

vi.mock('server-only', () => ({}));

const { middleware } = await import('@/middleware');

/** Just the surface the middleware touches. */
function requestFor(path: string, options: { signedIn?: boolean } = {}) {
  const url = new URL(path, 'https://console.pineyard.test');

  return {
    url: url.toString(),
    nextUrl: url,
    cookies: {
      get: (name: string) =>
        options.signedIn && name === 'pineyard_staff_token' ? { name, value: 'tok' } : undefined,
    },
  } as unknown as Parameters<typeof middleware>[0];
}

function locationOf(res: ReturnType<typeof middleware>): URL | null {
  const header = res.headers.get('location');
  return header === null ? null : new URL(header);
}

describe('a caller with no session', () => {
  it('is sent to the login screen', () => {
    const location = locationOf(middleware(requestFor('/accounts')));

    expect(location?.pathname).toBe('/login');
  });

  it('is sent back where they were headed after signing in', () => {
    const location = locationOf(middleware(requestFor('/workspaces/ws_1')));

    expect(location?.searchParams.get('next')).toBe('/workspaces/ws_1');
  });

  it('carries no `next` from the home page, which is where they would land anyway', () => {
    const location = locationOf(middleware(requestFor('/')));

    expect(location?.pathname).toBe('/login');
    expect(location?.searchParams.get('next')).toBeNull();
  });

  it('is left alone on the login screen itself, or it would redirect forever', () => {
    expect(locationOf(middleware(requestFor('/login')))).toBeNull();
  });
});

describe('a caller with a session', () => {
  it('passes through', () => {
    expect(locationOf(middleware(requestFor('/accounts', { signedIn: true })))).toBeNull();
  });

  it('is bounced off the login screen', () => {
    const location = locationOf(middleware(requestFor('/login', { signedIn: true })));

    expect(location?.pathname).toBe('/');
  });
});

describe('the matcher', () => {
  it('leaves the session endpoint reachable, which is how a caller signs in', async () => {
    const { config } = await import('@/middleware');
    const pattern = new RegExp(`^${config.matcher[0]}$`);

    expect(pattern.test('/api/session')).toBe(false);
    expect(pattern.test('/accounts')).toBe(true);
  });

  it('does not run on Next’s own assets', async () => {
    const { config } = await import('@/middleware');
    const pattern = new RegExp(`^${config.matcher[0]}$`);

    expect(pattern.test('/_next/static/chunk.js')).toBe(false);
    expect(pattern.test('/favicon.ico')).toBe(false);
  });
});
