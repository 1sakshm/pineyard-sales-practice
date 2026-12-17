import { safeRedirectPath } from './safe-redirect';

/**
 * Where the middleware sends a request, decided without Clerk so it can be
 * tested on its own. `null` means "let it through".
 *
 * - An invite link carries `__clerk_ticket` (and `__clerk_status`). A signed-out
 *   visitor holding one goes to /sign-up with the WHOLE query string, where the
 *   ticket strategy creates the account with the invited email already verified
 *   (B3). Dropping it, as the old middleware did, landed invitees on a password
 *   step for an account that did not exist yet.
 * - Any other signed-out visit to a protected page goes to /sign-in with
 *   `redirect_url` set to the path AND query it asked for.
 * - A signed-in visitor on an entry page goes to where `redirect_url` pointed,
 *   if that is a safe same-origin path, else home (S1).
 */

const PUBLIC_PREFIXES = ['/sign-in', '/sign-up', '/sso-callback'];
const ENTRY_PREFIXES = ['/sign-in', '/sign-up'];

function under(pathname: string, prefixes: string[]): boolean {
  return prefixes.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

export function isPublicPath(pathname: string): boolean {
  return under(pathname, PUBLIC_PREFIXES);
}

export function authRedirect(input: { signedIn: boolean; pathname: string; search: string }): string | null {
  const { signedIn, pathname } = input;
  const search = input.search && input.search !== '?' ? (input.search.startsWith('?') ? input.search : `?${input.search}`) : '';
  const params = new URLSearchParams(search);

  if (signedIn) {
    if (under(pathname, ENTRY_PREFIXES)) return safeRedirectPath(params.get('redirect_url'));
    return null;
  }

  if (params.get('__clerk_ticket')) {
    // /sso-callback finishes an OAuth hand-off and must keep its own params.
    if (under(pathname, ['/sign-up', '/sso-callback'])) return null;
    return `/sign-up${search}`;
  }

  if (isPublicPath(pathname)) return null;

  const target = safeRedirectPath(`${pathname}${search}`);
  if (target === '/') return '/sign-in';
  return `/sign-in?${new URLSearchParams({ redirect_url: target }).toString()}`;
}
