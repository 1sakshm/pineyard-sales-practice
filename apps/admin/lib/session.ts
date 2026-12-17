import 'server-only';

/**
 * Where the staff token lives.
 *
 * An httpOnly cookie, never `localStorage`: this token is the whole of the
 * privileged surface's authentication, and a value readable by script is a
 * value any injected script can post elsewhere. Nothing in the browser ever
 * holds it — pages fetch on the server, read the cookie there, and send the
 * rendered result.
 */
export const SESSION_COOKIE = 'pineyard_staff_token';

/** The backend origin. Server-side only, so it is deliberately not
 *  `NEXT_PUBLIC_`: no request to the API is made from a browser. */
export const API_BASE = process.env.API_URL ?? 'http://localhost:3001';

export const COOKIE_OPTIONS = {
  httpOnly: true,
  sameSite: 'lax',
  path: '/',
  // Set over TLS in production; a `Secure` cookie is simply not stored over
  // plain http, which would make local development silently unauthenticated.
  secure: process.env.NODE_ENV === 'production',
  // A working day. Staff sign in again tomorrow, which is the point.
  maxAge: 60 * 60 * 12,
} as const;
