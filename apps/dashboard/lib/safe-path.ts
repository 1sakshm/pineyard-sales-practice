/**
 * An in-app path taken from somewhere this app does not control — a
 * `?redirect_url=` on the sign-in page, a notification's `href` — or the
 * fallback when it is anything else.
 *
 * `router.push` treats an absolute URL (`https://evil.tld`) and a
 * protocol-relative one (`//evil.tld`) as a navigation off the site, so an
 * unchecked value is an open redirect: a phishing link that lands somebody on a
 * look-alike page straight after a real sign-in. The browser's URL parser also
 * strips tabs and newlines and reads `\` as `/`, which turns `/\tevil.tld` or
 * `/\evil.tld` into `//evil.tld` — so a prefix check alone is not enough. The
 * value is resolved against a fixed origin and must stay on it.
 */
const ORIGIN = 'https://in-app.invalid';

export function safeInternalPath(value: string | null | undefined, fallback = '/'): string {
  if (!value || !value.startsWith('/')) return fallback;
  // Control characters (tab, CR, LF and the rest) and backslashes have no
  // business in a path this app wrote; refusing them outright closes every
  // parser trick rather than one at a time.
  if (/[\u0000-\u001f\u007f\\]/.test(value)) return fallback;
  if (value.startsWith('//')) return fallback;
  try {
    const url = new URL(value, ORIGIN);
    if (url.origin !== ORIGIN) return fallback;
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return fallback;
  }
}

/**
 * Whether a value can stand as one path segment. `encodeURIComponent` leaves
 * `.` and `..` alone, and `fetch` resolves those (and `%2E`) as directory
 * steps, so an id of `..` from a crafted link would send the request, with
 * the reader's token, to a different route.
 */
export function isUsableId(value: string): boolean {
  return value !== '' && !/^(\.|%2e){1,2}$/i.test(value);
}

/** An id as one encoded path segment; throws on one that would step out of it. */
export function pathSegment(value: string): string {
  if (!isUsableId(value)) throw new Error('That link is not valid.');
  return encodeURIComponent(value);
}
