import { ApiError } from '@/lib/api';

/**
 * Copy that is safe to render.
 *
 * Unlike the customer app, this console may show the backend's own wording:
 * its readers are the people who operate the backend, and a message naming
 * what actually failed is what they need. The curated entries exist because a
 * few codes have a better sentence than the API's.
 */
const CURATED: Record<string, string> = {
  UNAUTHORIZED: 'That staff token was not accepted. Sign in again.',
  RATE_LIMITED: 'The API is rate limiting this console. Wait a moment and retry.',
  UPSTREAM_ERROR: 'The voice platform is temporarily unavailable.',
  // The API's wording names the reference; this says what to do about it.
  DUPLICATE_REFERENCE:
    'An adjustment for this account already cites that reference. Nothing was applied. If this is genuinely a second correction, give it its own reference.',
  ROUTE_NOT_SERVED: 'The API this console is pointed at does not serve that endpoint.',
};

export function userMessage(err: unknown, fallback: string): string {
  if (!(err instanceof ApiError)) {
    console.error('[api] unexpected error:', err);
    return fallback;
  }

  return CURATED[err.code] ?? err.message ?? fallback;
}
