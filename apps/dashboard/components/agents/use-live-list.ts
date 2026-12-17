'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, useApi } from '@/lib/api';
import { userMessage } from '@/lib/errors';

/**
 * A list fetched live from the backend, with the three states it can be in
 * kept apart.
 *
 * **Empty and failed are different claims.** "This agent has no documents" and
 * "we could not reach the platform" look identical if a failure is rendered as
 * an empty list, and the first is a statement about the customer's agent that
 * would be false. Every tab on this surface owns its own loading, empty and
 * error state, and this hook is what makes that cheap enough to always do.
 *
 * The currency guard is the same one the rest of the surface uses: switching
 * workspaces does not unmount these tabs, so a response for the previous
 * workspace can land after the switch and paint under the new one.
 */

export interface LiveList<T> {
  rows: T[] | null;
  loading: boolean;
  error: string | null;
  /**
   * The backend's own code for the failure, when it sent one.
   *
   * `error` is a sentence for the reader; this is for the caller that has to
   * tell one refusal from another. A feature the platform has not shipped yet
   * and a platform that is briefly down both arrive as a failed read, and
   * offering "Try again" for the first is a button that can never work.
   */
  errorCode: string | null;
  reload: () => Promise<void>;
  /** Replaces the rows without a round trip, for an action whose result is
   *  already known. Used sparingly — a refetch is the honest default. */
  setRows: (rows: T[]) => void;
}

export interface LiveListOptions<T> {
  /**
   * The rows out of the response, for an endpoint that answers an envelope
   * rather than a bare list — `{ runs, next_cursor, window }`, say.
   *
   * Must answer an array for anything, the old shape included: a response
   * this build did not expect is an empty list, never a throw in render.
   *
   * Read through a ref so a caller's inline arrow does not re-issue the
   * request on every render.
   */
  select?: (data: unknown) => T[];
}

export function useLiveList<T>(
  path: string | null,
  fallbackMessage: string,
  options: LiveListOptions<T> = {},
): LiveList<T> {
  const api = useApi();
  const selectRef = useRef(options.select);
  selectRef.current = options.select;
  const [rows, setRows] = useState<T[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);

  const shownRef = useRef(path);
  shownRef.current = path;

  // Two requests for the *same* path both satisfy the currency check, so the
  // path alone cannot order them. A tab that reloads after each mutation can
  // have two in flight at once (toggle one row, toggle the next before the
  // first returns); without this the slower, older response wins and the row
  // the reader just changed paints as unchanged. Only the newest issued
  // request is allowed to write.
  const issuedRef = useRef(0);

  const reload = useCallback(async () => {
    if (!path) {
      // Nothing to load is a settled state. Leaving `loading` true here is
      // the one shape that renders a permanent "Loading …" with no error and
      // no retry the moment a caller makes the path conditional.
      //
      // The error goes with it. A path that no longer exists is not a failure
      // to report, and a stale one renders the error state — with a "Try
      // again" whose retry is this early return, so it issues no request and
      // the reader is stuck on a button that does nothing.
      setLoading(false);
      setError(null);
      setErrorCode(null);
      return;
    }

    const ticket = ++issuedRef.current;
    // A retry is a load, not a resolved one. Without this the failed attempt's
    // `rows === null` and the freshly cleared `error` fall through to the empty
    // state, so pressing "Try again" answers a temporarily unreachable platform
    // with "this agent has nothing" — the false claim this hook exists to
    // prevent, on the one path taken when the platform is known to be slow.
    setLoading(true);
    setError(null);
    setErrorCode(null);

    const current = () => shownRef.current === path && issuedRef.current === ticket;

    try {
      const data = await api<unknown>(path);
      const select = selectRef.current;
      // Without a selector the response IS the list; anything else is an
      // empty one rather than a crash in the row loop.
      const rows = select ? select(data) : Array.isArray(data) ? (data as T[]) : [];
      if (current()) setRows(rows);
    } catch (err) {
      if (current()) {
        setRows(null);
        setError(userMessage(err, fallbackMessage));
        setErrorCode(err instanceof ApiError ? err.code : null);
      }
    } finally {
      if (current()) setLoading(false);
    }
  }, [api, path, fallbackMessage]);

  useEffect(() => {
    setRows(null);
    void reload();
  }, [reload]);

  return { rows, loading, error, errorCode, reload, setRows };
}
