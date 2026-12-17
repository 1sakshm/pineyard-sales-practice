/**
 * A refusal from the backend's `{ success: false, error, details? }` envelope.
 *
 * Kept apart from `lib/api.ts` (which imports Clerk) so pure helpers and tests
 * can construct one without pulling in the auth client.
 */
export class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
    /** A sibling of `error` in the envelope, never inside it. */
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export function isApiError(err: unknown, code?: string): err is ApiError {
  return err instanceof ApiError && (code === undefined || err.code === code);
}
