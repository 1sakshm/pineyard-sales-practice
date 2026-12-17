import 'server-only';

import { cookies } from 'next/headers';
import { API_BASE, SESSION_COOKIE } from './session';

/**
 * The one way this app talks to the backend.
 *
 * Every call is server-side and carries the staff token from the httpOnly
 * cookie, so the token never reaches the browser and no page can be rendered
 * with data the caller was not entitled to.
 */

export type ApiErrorCode =
  | 'UNAUTHORIZED'
  | 'NOT_FOUND'
  | 'VALIDATION_ERROR'
  | 'INSUFFICIENT_CREDITS'
  | 'DUPLICATE_REFERENCE'
  | 'RATE_LIMITED'
  | 'UPSTREAM_ERROR'
  | 'INTERNAL_ERROR'
  | 'NETWORK_ERROR'
  | 'ROUTE_NOT_SERVED'
  // The supplier already has its maximum number of unpaid payment links open.
  // Not a failure: the wallet page shows the open links instead.
  | 'OPEN_ORDER_LIMIT';

/**
 * One path segment, escaped.
 *
 * Ids reach these helpers from the URL, and Next hands back a decoded param —
 * so an id containing a slash or a `?` would otherwise be pasted into the
 * request path and change which endpoint is called. Everything here is behind
 * the staff guard, so this is not a privilege boundary; it is the difference
 * between a 404 and a request nobody meant to make.
 */
export function segment(value: string): string {
  return encodeURIComponent(value);
}

export class ApiError extends Error {
  constructor(
    readonly code: ApiErrorCode | string,
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/**
 * Thrown when the API has no such route at all — as distinct from a route that
 * answered "that id names nothing". A page built ahead of its backend needs to
 * tell those apart, and so does a caller deciding between a 404 page and an
 * error.
 */
export class RouteNotServedError extends ApiError {
  constructor(path: string) {
    super('ROUTE_NOT_SERVED', `This API does not serve ${path}.`, 404);
    this.name = 'RouteNotServedError';
  }
}

/** Thrown when the backend rejects the token. Callers turn this into the login
 *  screen rather than an error page: a wrong token is a sign-in problem, and
 *  an operations console that answers it with a stack trace teaches staff to
 *  ignore error pages. */
export class UnauthorizedError extends ApiError {
  constructor(message = 'That staff token was not accepted.') {
    super('UNAUTHORIZED', message, 401);
    this.name = 'UnauthorizedError';
  }
}

type Envelope<T> =
  | { success: true; data: T; meta?: Record<string, unknown> }
  | { success: false; error: { code: string; message: string } };

/** A listing's payload with the envelope's `meta` kept beside it. */
export interface PageOf<T> {
  data: T;
  meta: Record<string, unknown>;
}

export interface ApiRequest {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  /** Send this token instead of the cookie's — used by the login handler to
   *  check a token before it is stored. */
  token?: string;
}

/**
 * The same request, keeping the envelope's `meta`.
 *
 * A cursor-paginated staff listing carries `meta.next_cursor`, and `apiFetch`
 * drops it — which would leave a page unable to say whether it is showing
 * everything. On this console that is not cosmetic: "nothing is silently
 * truncated" is one of its rules, and a listing that cannot tell cannot keep
 * it.
 */
export async function apiFetchPage<T>(path: string, options: ApiRequest = {}): Promise<PageOf<T>> {
  return request<T>(path, options);
}

export async function apiFetch<T>(path: string, options: ApiRequest = {}): Promise<T> {
  return (await request<T>(path, options)).data;
}

async function request<T>(path: string, options: ApiRequest = {}): Promise<PageOf<T>> {
  const { method = 'GET', body, token } = options;

  const staffToken = token ?? (await cookies()).get(SESSION_COOKIE)?.value;

  // No cookie is the same answer as a rejected one, and for the same reason:
  // the caller is not signed in.
  if (!staffToken) throw new UnauthorizedError('Sign in to continue.');

  const headers: Record<string, string> = { 'X-Admin-Token': staffToken };
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      // Operations data: a cached page of balances is a wrong page of balances.
      cache: 'no-store',
    });
  } catch {
    throw new ApiError(
      'NETWORK_ERROR',
      `Could not reach the API at ${API_BASE}. Is the backend running?`,
      0,
    );
  }

  let payload: Envelope<T>;
  try {
    payload = (await res.json()) as Envelope<T>;
  } catch {
    // Express answers an unrouted path with its own HTML, so a 404 that is not
    // this API's envelope means the route is not served at all — which is a
    // different fact from "that id names nothing", and one a page built ahead
    // of its backend needs to be able to tell.
    if (res.status === 404) {
      throw new RouteNotServedError(path);
    }
    throw new ApiError('INTERNAL_ERROR', `Unexpected response (HTTP ${res.status}).`, res.status);
  }

  if (!payload.success) {
    if (res.status === 401) throw new UnauthorizedError(payload.error.message);
    throw new ApiError(payload.error.code, payload.error.message, res.status);
  }

  return { data: payload.data, meta: payload.meta ?? {} };
}
