/**
 * Where to send somebody after they sign in (S1).
 *
 * `redirect_url` arrives in a link anybody can write, and the value ends up in
 * `router.push` and in Clerk's `redirectUrlComplete`. Next's router hands a
 * `javascript:` URL to `location.assign`, which runs it in this origin with a
 * live Clerk session; `https://evil` and `//evil` are plain open redirects.
 *
 * So only a same-origin relative PATH is ever used: it starts with exactly one
 * `/`, carries no backslash (browsers read `/\evil` as `//evil`), no control
 * character or whitespace (the URL parser strips tabs and newlines, so
 * `/\t/evil` would become `//evil`), and still resolves to this origin. Anything
 * else is the fallback — never an error, since the person is signing in either
 * way and only the destination was suspicious.
 */

const PROBE_ORIGIN = 'https://practice.invalid';
const MAX_LENGTH = 2048;

/** The auth pages themselves: landing back on one after signing in is a loop. */
const AUTH_PATHS = ['/sign-in', '/sign-up', '/sso-callback'];

export function safeRedirectPath(raw: string | null | undefined, fallback = '/'): string {
  if (typeof raw !== 'string') return fallback;
  const value = raw;
  if (value.length === 0 || value.length > MAX_LENGTH) return fallback;
  if (value[0] !== '/') return fallback;
  if (value.startsWith('//')) return fallback;
  if (value.includes('\\')) return fallback;
  // Controls, whitespace and the C1/Unicode line separators.
  if (hasUnsafeChar(value)) return fallback;
  // The same checks once more after one decode: anything that decodes the
  // value again (Clerk, a later redirect hop) would turn `/%0a/evil` into
  // `/\n/evil` and `/%2f/evil` into `//evil`.
  let decoded: string;
  try {
    decoded = decodeURIComponent(value);
  } catch {
    return fallback;
  }
  if (decoded.startsWith('//') || decoded.includes('\\') || hasUnsafeChar(decoded)) return fallback;

  let url: URL;
  try {
    url = new URL(value, PROBE_ORIGIN);
  } catch {
    return fallback;
  }
  if (url.origin !== PROBE_ORIGIN) return fallback;

  // Dot segments normalise away: `/.//evil` resolves to the path `//evil`, which
  // is protocol-relative the moment it is used as a URL again.
  if (url.pathname.startsWith('//')) return fallback;

  const path = url.pathname.replace(/\/+$/, '') || '/';
  if (AUTH_PATHS.some((p) => path === p || path.startsWith(`${p}/`))) return fallback;

  const result = `${url.pathname}${url.search}${url.hash}`;
  return result.startsWith('//') ? fallback : result;
}

/**
 * Reads `redirect_url` from a query string and returns a safe destination.
 * Accepts the `URLSearchParams` shape `useSearchParams()` hands back.
 */
export function redirectFromSearch(params: { get(name: string): string | null } | null | undefined): string {
  return safeRedirectPath(params?.get('redirect_url') ?? null);
}

/** Controls, whitespace, DEL, C1 controls and the Unicode line/paragraph separators. */
function hasUnsafeChar(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i);
    if (c <= 0x20 || (c >= 0x7f && c <= 0x9f) || c === 0x2028 || c === 0x2029 || c === 0xfeff) return true;
  }
  return false;
}