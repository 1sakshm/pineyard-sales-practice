import { clerkMiddleware } from '@clerk/nextjs/server';
import { NextResponse } from 'next/server';
import { authRedirect } from '@/lib/auth-routing';

/**
 * Sign-in routing. The decision itself lives in `lib/auth-routing.ts`:
 * invite tickets go to /sign-up with their whole query string (B3), signed-out
 * visits go to /sign-in carrying the full path + query, and signed-in visits to
 * an entry page go to a SAFE `redirect_url` only (S1).
 *
 * Security headers are set in next.config.ts (S13), not here.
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
