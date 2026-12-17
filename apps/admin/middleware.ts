import { NextResponse, type NextRequest } from 'next/server';
import { SESSION_COOKIE } from '@/lib/session';

/**
 * Sends a caller with no session to the login screen.
 *
 * A convenience, not the enforcement point: the cookie's *presence* is all
 * this can see, and whether its value is a valid staff token is the backend's
 * answer to give. Every page still calls the API with it and still renders the
 * login screen when that comes back 401.
 */
export function middleware(request: NextRequest): NextResponse {
  const signedIn = Boolean(request.cookies.get(SESSION_COOKIE)?.value);
  const onLogin = request.nextUrl.pathname === '/login';

  if (!signedIn && !onLogin) {
    const login = new URL('/login', request.url);
    // So signing in lands where they were headed rather than on the home page.
    if (request.nextUrl.pathname !== '/') login.searchParams.set('next', request.nextUrl.pathname);
    return NextResponse.redirect(login);
  }

  if (signedIn && onLogin) {
    return NextResponse.redirect(new URL('/', request.url));
  }

  return NextResponse.next();
}

export const config = {
  // Everything but Next's own assets and the session endpoint, which is how a
  // caller with no session signs in.
  matcher: ['/((?!api/session|_next/static|_next/image|favicon.ico).*)'],
};
