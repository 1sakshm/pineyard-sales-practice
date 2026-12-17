import { clerkMiddleware } from '@clerk/nextjs/server';
import { NextResponse } from 'next/server';
import { authRedirect } from '@/lib/auth-routing';

/**
 * Sign-in routing. The decision itself lives in `lib/auth-routing.ts`, pure and
 * tested: invite tickets go to /sign-up with their whole query string (B3 — a
 * sales lead's invitation lands there), signed-out visits go to /sign-in
 * carrying the full path + query, signed-in visits to an entry page go to a
 * SAFE `redirect_url` only, and the same-origin API proxy (`/backend-api`) is
 * exempt from the session redirect — not from authentication: those requests
 * carry a Bearer token the backend checks, and a 302 to /sign-in would hand a
 * JSON caller an HTML page. /sso-callback is never bounced: the OAuth
 * handshake finishes there after the session exists.
 */
export default clerkMiddleware(async (auth, req) => {
  const { userId } = await auth();
  const to = authRedirect({
    signedIn: Boolean(userId),
    pathname: req.nextUrl.pathname,
    search: req.nextUrl.search,
  });
  if (to) return NextResponse.redirect(new URL(to, req.url));
  return NextResponse.next();
});

export const config = {
  matcher: [
    '/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)',
    '/(api|trpc)(.*)',
  ],
};
