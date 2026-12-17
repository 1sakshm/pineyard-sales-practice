import { safeInternalPath } from './safe-path';

/**
 * Where the middleware sends a request, decided without Clerk so it can be
 * tested on its own. `null` means "let it through". Mirrors the practice
 * app's `lib/auth-routing.ts` (pineyard-agent-simulator), plus this app's two
 * extras: the same-origin API proxy and the non-production design labs.
 *
 * - An invite link carries `__clerk_ticket` (and `__clerk_status`). A
 *   signed-out visitor holding one goes to /sign-up with the WHOLE query
 *   string, where the ticket strategy creates the account with the invited
 *   email already verified (B3, for sales leads: the backend invites a lead
 *   with `redirectUrl = <dashboard>/sign-up`). Dropping it landed an invited
 *   lead on a blank sign-up form that asked them to verify their email again.
 * - Any other signed-out visit to a protected page goes to /sign-in with
 *   `redirect_url` set to the path AND query it asked for.
 * - A signed-in visitor on an entry page goes to where `redirect_url` pointed,
 *   if that is a safe same-origin path, else home.
 * - The API proxy (`/backend-api`) is never redirected: those requests carry a
 *   Bearer token the backend checks, and a 302 to /sign-in would hand a JSON
 *   caller an HTML page.
 */

const PUBLIC_PREFIXES = ['/sign-in', '/sign-up', '/sso-callback'];
const ENTRY_PREFIXES = ['/sign-in', '/sign-up'];
const API_PROXY_PREFIX = '/backend-api';
const LABS_PREFIX = '/labs';

function under(pathname: string, prefixes: string[]): boolean {
  return prefixes.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

export function isPublicPath(pathname: string, production = process.env.NODE_ENV === 'production'): boolean {
  if (under(pathname, PUBLIC_PREFIXES)) return true;
  // The design labs render fixtures only and 404 in production (see app/labs).
  return !production && under(pathname, [LABS_PREFIX]);
}

export function authRedirect(input: {
  signedIn: boolean;
  pathname: string;
  search: string;
  production?: boolean;
}): string | null {
  const { signedIn, pathname } = input;
  const production = input.production ?? process.env.NODE_ENV === 'production';
  const search = input.search && input.search !== '?' ? (input.search.startsWith('?') ? input.search : `?${input.search}`) : '';
  const params = new URLSearchParams(search);

  if (signedIn) {
    if (under(pathname, ENTRY_PREFIXES)) return safeInternalPath(params.get('redirect_url'));
    return null;
  }

  if (under(pathname, [API_PROXY_PREFIX])) return null;

  if (params.get('__clerk_ticket')) {
    // /sso-callback finishes an OAuth hand-off and must keep its own params.
    if (under(pathname, ['/sign-up', '/sso-callback'])) return null;
    return `/sign-up${search}`;
  }

  if (isPublicPath(pathname, production)) return null;

  const target = safeInternalPath(`${pathname}${search}`);
  if (target === '/') return '/sign-in';
  return `/sign-in?${new URLSearchParams({ redirect_url: target }).toString()}`;
}
