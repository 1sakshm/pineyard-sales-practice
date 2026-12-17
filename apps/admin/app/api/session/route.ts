import { NextResponse } from 'next/server';
import { apiFetch, UnauthorizedError } from '@/lib/api';
import { COOKIE_OPTIONS, SESSION_COOKIE } from '@/lib/session';

/**
 * Sign in and out.
 *
 * The token is checked against the backend before it is stored — a cookie set
 * on an unverified value would send staff to a console whose every page fails
 * one at a time, instead of to a login screen that says the token is wrong.
 * `/overview` is the check: it is cheap, it is behind the same guard, and it
 * is the first page they were going to load anyway.
 */

export async function POST(request: Request): Promise<NextResponse> {
  let token: unknown;

  try {
    ({ token } = (await request.json()) as { token?: unknown });
  } catch {
    token = undefined;
  }

  if (typeof token !== 'string' || token.trim() === '') {
    return NextResponse.json(
      { success: false, error: { code: 'VALIDATION_ERROR', message: 'Enter a staff token.' } },
      { status: 400 },
    );
  }

  try {
    await apiFetch('/api/admin/overview', { token });
  } catch (err) {
    if (err instanceof UnauthorizedError) {
      return NextResponse.json(
        { success: false, error: { code: 'UNAUTHORIZED', message: 'That token was not accepted.' } },
        { status: 401 },
      );
    }

    // The backend being unreachable is not a wrong token, and telling staff it
    // is would send them hunting for a new one.
    const message =
      err instanceof Error ? err.message : 'Could not check that token. Try again.';
    return NextResponse.json(
      { success: false, error: { code: 'UPSTREAM_ERROR', message } },
      { status: 502 },
    );
  }

  const response = NextResponse.json({ success: true, data: { ok: true } });
  response.cookies.set(SESSION_COOKIE, token, COOKIE_OPTIONS);

  return response;
}

export async function DELETE(): Promise<NextResponse> {
  const response = NextResponse.json({ success: true, data: { ok: true } });
  response.cookies.set(SESSION_COOKIE, '', { ...COOKIE_OPTIONS, maxAge: 0 });

  return response;
}
