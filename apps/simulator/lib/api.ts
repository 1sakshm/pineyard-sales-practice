'use client';

import { useAuth } from '@clerk/nextjs';
import { ClerkOfflineError } from '@clerk/nextjs/errors';
import { useCallback, useEffect, useRef } from 'react';
import { ApiError } from './api-error';
import { API_BASE } from './config';

export { ApiError };

export interface ApiRequest {
  method?: 'GET' | 'POST';
  body?: unknown;
  timeoutMs?: number;
}

/** A stalled connection must not leave the screen waiting forever. */
const TIMEOUT_MS = 20_000;

type Envelope<T> =
  | { success: true; data: T }
  // `details` sits beside `error`, never inside it.
  | { success: false; error: { code: string; message: string }; details?: unknown };

/**
 * Calls the backend with the Clerk session token attached and unwraps the
 * `{ success, data | error }` envelope, throwing ApiError on failure.
 *
 * The returned function is stable for the life of the component: the latest
 * Clerk `getToken` is read at call time. Keyed on `getToken` itself, a
 * `getToken` that changed identity on a render rebuilt the client, re-ran every
 * effect that fetches and rendered again — a request storm (seen with the local
 * demo's Clerk stub: ~1,500 GET /api/practice/me in 10 s on an idle home page).
 */
export function useApi() {
  const { getToken: currentGetToken } = useAuth();
  const latest = useRef(currentGetToken);
  useEffect(() => {
    latest.current = currentGetToken;
  }, [currentGetToken]);
  const getToken = useCallback(async () => {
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

  return useCallback(
    async <T,>(path: string, { method = 'GET', body, timeoutMs = TIMEOUT_MS }: ApiRequest = {}): Promise<T> => {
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
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (err) {
        if (err instanceof DOMException && err.name === 'TimeoutError') {
          throw new ApiError('TIMEOUT', 'The request took too long. Try again.', 0);
        }
        throw new ApiError('NETWORK_ERROR', 'Could not reach the server. Check your connection.', 0);
      }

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
