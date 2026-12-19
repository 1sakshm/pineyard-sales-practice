'use client';

import { useAuth } from '@clerk/nextjs';
import { ClerkOfflineError } from '@clerk/nextjs/errors';
import { useCallback, useEffect, useRef } from 'react';

const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001';

/** Error codes the backend returns in `{ success: false, error }`. */
export type ApiErrorCode =
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'VALIDATION_ERROR'
  | 'INVITE_EMAIL_MISMATCH'
  | 'ALREADY_MEMBER'
  | 'ALREADY_INVITED'
  | 'CANNOT_MODIFY_OWNER'
  | 'UPSTREAM_ERROR'
  | 'RECORDING_NOT_AVAILABLE'
  | 'CALL_HISTORY_UNAVAILABLE'
  | 'AGENT_NAME_TAKEN'
  | 'NAME_TAKEN'
  | 'PAYLOAD_TOO_LARGE'
  | 'MALFORMED_JSON'
  | 'AGENT_IN_USE'
  | 'AGENT_CREATED_UNASSIGNED'
  | 'UPLOAD_TOO_LARGE'
  | 'UNSUPPORTED_FILE_TYPE'
  | 'RESOURCE_NOT_FOUND'
  | 'INSUFFICIENT_CREDITS'
  | 'PHONE_NUMBER_TAKEN'
  | 'NOT_ENOUGH_NUMBERS'
  | 'PHONE_NUMBER_IN_USE'
  | 'TIMEOUT'
  | 'INVALID_CAMPAIGN_TRANSITION'
  | 'CAMPAIGN_NOT_DELETABLE'
  | 'CAMPAIGN_AGENT_REQUIRED'
  // The dialer's refusals. Each names a different thing to fix, so each gets
  // its own sentence on the campaign page rather than one generic apology.
  | 'DIALER_DISABLED'
  | 'CAMPAIGN_PHONE_NUMBER_REQUIRED'
  | 'CAMPAIGN_RATE_UNAVAILABLE'
  | 'CAMPAIGN_WINDOW_INCOMPLETE'
  | 'CAMPAIGN_DID_NOT_CALL_READY'
  | 'CAMPAIGN_AGENT_NOT_FOUND'
  | 'CAMPAIGN_REQUIRES_PENDING_CONTACTS'
  | 'CAMPAIGN_CONTACTS_LOCKED'
  // The campaign locks. Each names a different thing that cannot be changed
  // and why, so each gets its own sentence rather than one generic refusal.
  | 'CAMPAIGN_CONFIG_LOCKED'
  | 'CAMPAIGN_AGENT_LOCKED'
  | 'CAMPAIGN_PHONE_NUMBER_LOCKED'
  | 'CAMPAIGN_PHONE_NUMBER_NOT_FOUND'
  // Marking a stopped campaign complete while calls it already placed are
  // still connected. The message carries the live count.
  | 'CAMPAIGN_CALLS_IN_FLIGHT'
  // The browser-test refusals. Each names a different thing to fix — a rate
  // nobody set, a session already running, every line busy, a retired agent —
  // so each gets its own sentence rather than one generic apology.
  | 'TEST_SESSION_IN_PROGRESS'
  | 'TEST_SESSION_UNAVAILABLE'
  | 'TEST_SESSION_RATE_UNAVAILABLE'
  | 'TEST_SESSION_STARTED_UNTRACKED'
  | 'AGENT_NOT_USABLE'
  | 'RATE_LIMITED'
  | 'CSV_FILE_REQUIRED'
  | 'CSV_PARSE_ERROR'
  | 'CSV_PHONE_COLUMN_MISSING'
  // Deleting a workspace. Each names a different thing standing in the way and
  // arrives with the specifics in `details`, so each gets its own list under
  // the server's sentence rather than one generic "something is in use".
  | 'WORKSPACE_HAS_PHONE_NUMBERS'
  | 'WORKSPACE_HAS_LIVE_CAMPAIGNS'
  | 'WORKSPACE_HAS_CALLS_IN_FLIGHT'
  | 'WORKSPACE_HAS_ACTIVE_TEST_SESSION'
  | 'INTERNAL_ERROR';

export class ApiError extends Error {
  constructor(
    readonly code: ApiErrorCode | string,
    message: string,
    readonly status: number,
    /**
     * The refusal's specifics, when the backend sent any.
     *
     * A **sibling** of `error` in the envelope, not a field inside it — the
     * backend's `fail()` carries a comment saying exactly that, and reading it
     * off `error.details` gets `undefined` with no type error to warn of it.
     * Untyped here because every code shapes it differently; the surface that
     * knows the code narrows it.
     *
     * Dropped before this existed, which made a 409 that named the four phone
     * numbers blocking a delete indistinguishable from one that named nothing.
     */
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface ApiRequest {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  /** Overridable per call; see `TIMEOUT_MS`. */
  timeoutMs?: number;
  /**
   * The caller's own abort, combined with the timeout rather than replacing
   * it — a caller that cancels must not also be opting out of `TIMEOUT_MS`.
   *
   * For a caller whose answer can arrive after it has stopped wanting one: an
   * effect whose subject changed, a dialog that closed. A flag checked on the
   * way out stops the *write*, which is the correctness half; this stops the
   * *request*, which is the socket and the reader's bandwidth. Aborting is
   * the caller asking, so it is re-thrown as it came rather than dressed up
   * as a network failure nobody asked to hear about.
   */
  signal?: AbortSignal;
}

/**
 * How long any one request may hang before it is treated as failed.
 *
 * Without this a stalled connection left a request pending forever, and the
 * surfaces that block interaction while one is in flight — the confirmation
 * dialog, which refuses Escape, the backdrop and Cancel mid-request so a stray
 * click cannot leave the reader unsure whether their money moved — had no way
 * back. A reload was the only exit, on the screen where that is the least
 * comfortable thing to do.
 */
const TIMEOUT_MS = 20_000;

type Envelope<T> =
  | { success: true; data: T }
  // `details` sits beside `error`, never inside it — see `ApiError.details`.
  | { success: false; error: { code: string; message: string }; details?: unknown };

/**
 * Clerk's `getToken`, behind a function whose identity never changes.
 *
 * Every page memoises on the client `useApi` returns, and many effects depend
 * on it. Keyed on `getToken` itself, a `getToken` that changed identity on a
 * render (Clerk does not promise otherwise; the local demo stub did exactly
 * this) built a new client, re-ran every effect that fetches, set state, and
 * rendered again — a request storm that remounted panels and closed editors.
 * The latest `getToken` is read at call time instead.
 */
function useStableGetToken(): () => Promise<string | null> {
  const { getToken } = useAuth();
  const latest = useRef(getToken);
  useEffect(() => {
    latest.current = getToken;
  }, [getToken]);
  return useCallback(async () => {
    try {
      return await latest.current();
    } catch (err) {
      // Clerk Core 3 throws this offline where Core 2 returned null. Surface it
      // as the same NETWORK_ERROR a failed fetch gives, not a raw Clerk error.
      if (ClerkOfflineError.is(err)) {
        throw new ApiError('NETWORK_ERROR', "You're offline. Check your connection and try again.", 0);
      }
      throw err;
    }
  }, []);
}

/**
 * Calls the backend with the Clerk session token attached and unwraps the
 * `{ success, data | error }` envelope, throwing ApiError on failure.
 * The returned function is stable for the life of the component.
 */
export function useApi() {
  const getToken = useStableGetToken();

  return useCallback(
    async <T,>(
      path: string,
      { method = 'GET', body, timeoutMs = TIMEOUT_MS, signal }: ApiRequest = {},
    ): Promise<T> => {
      const token = await getToken();

      const headers: Record<string, string> = {};
      if (token) headers.Authorization = `Bearer ${token}`;
      if (body !== undefined) headers['Content-Type'] = 'application/json';

      let res: Response;
      try {
        res = await fetch(`${API_BASE}${path}`, {
          method,
          headers,
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: signal
            ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])
            : AbortSignal.timeout(timeoutMs),
        });
      } catch (err) {
        // The caller's own abort is the caller's business. It asked for this,
        // so it is not a failure to report and must not be reported as one —
        // a surface that renders every rejection would otherwise paint "could
        // not reach the API" onto a request it cancelled itself.
        if (signal?.aborted) throw err;

        // A timeout is a different fact from an unreachable backend, and on an
        // action that may have moved money it is the more important one: the
        // request could still be in flight upstream, so "it failed" would be a
        // stronger claim than we can make.
        if (err instanceof DOMException && err.name === 'TimeoutError') {
          throw new ApiError(
            'TIMEOUT',
            'The request took too long. Refresh to see whether it went through.',
            0,
          );
        }

        throw new ApiError(
          'NETWORK_ERROR',
          `Could not reach the API at ${API_BASE}. Is the backend running?`,
          0,
        );
      }

      // A success with nothing in it — the backend answers some writes this
      // way, ending a test session among them. There is no envelope to read,
      // and reading one threw for a request that had landed.
      if (res.status === 204) return undefined as T;

      let payload: Envelope<T>;
      try {
        payload = (await res.json()) as Envelope<T>;
      } catch {
        throw new ApiError('INTERNAL_ERROR', `Unexpected response (HTTP ${res.status}).`, res.status);
      }

      if (!payload.success) {
        throw new ApiError(payload.error.code, payload.error.message, res.status, payload.details);
      }

      return payload.data;
    },
    [getToken],
  );
}

/**
 * Uploads a file as multipart/form-data.
 *
 * Separate from `useApi` because that hook JSON-encodes its body and sets
 * Content-Type. For FormData the browser has to set that header itself so it
 * can include the boundary. Unwraps the same envelope.
 */
export function useUpload() {
  const getToken = useStableGetToken();

  return useCallback(
    async <T,>(path: string, file: File, field = 'file'): Promise<T> => {
      const token = await getToken();
      const form = new FormData();
      form.append(field, file);

      const headers: Record<string, string> = {};
      if (token) headers.Authorization = `Bearer ${token}`;

      let res: Response;
      try {
        res = await fetch(`${API_BASE}${path}`, { method: 'POST', headers, body: form });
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
        // The proxy in front of the API (Vercel, through `BACKEND_PROXY_ORIGIN`)
        // refuses a body over 4.5 MB in plain text before the backend sees it.
        // Its one fact is the size, so it is reported as that.
        if (res.status === 413) {
          throw new ApiError('UPLOAD_TOO_LARGE', 'That file is too large to send.', 413);
        }
        throw new ApiError('INTERNAL_ERROR', `Unexpected response (HTTP ${res.status}).`, res.status);
      }

      if (!payload.success) {
        throw new ApiError(payload.error.code, payload.error.message, res.status, payload.details);
      }

      return payload.data;
    },
    [getToken],
  );
}

export { API_BASE };
