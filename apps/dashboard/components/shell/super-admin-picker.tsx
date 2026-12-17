'use client';

import { useEffect, useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import { useApi } from '@/lib/api';
import { AvatarBadge } from '@/components/ui/avatar-badge';
import type { SuperAdminWorkspace } from '@/lib/types';

interface Page {
  items: SuperAdminWorkspace[];
  page: number;
  limit: number;
  total: number;
}

const LIMIT = 20;

/**
 * Every workspace on the platform, for a super admin to open one.
 *
 * Grouped by the owning account's email because that is how staff know a
 * customer; the workspace name alone is often "Main". The list is a search
 * result, not a directory: it is paged at the API's cap and says how many
 * matched, so a short list is legible as "few matched" rather than "few exist".
 */
export function SuperAdminPicker({
  onPick,
  onClose,
  pendingId,
}: {
  onPick: (id: string) => void;
  onClose: () => void;
  /** The row whose switch is still out being fetched, if any. */
  pendingId?: string | null;
}) {
  const api = useApi();
  const [query, setQuery] = useState('');
  const [debounced, setDebounced] = useState('');
  const [page, setPage] = useState<Page | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(query.trim()), 250);
    return () => clearTimeout(t);
  }, [query]);

  useEffect(() => {
    let cancelled = false;
    // Typing is one search per pause, not one search. The flag below stops
    // the write, which is the correctness half; this stops the request, which
    // is a socket and the reader's bandwidth held to `useApi`'s 20 second
    // ceiling for an answer nothing is left to read.
    const controller = new AbortController();
    const params = new URLSearchParams();
    if (debounced) params.set('q', debounced);
    params.set('limit', String(LIMIT));
    setError(null);
    setBusy(true);
    api<Page>(`/api/super-admin/workspaces?${params}`, { signal: controller.signal })
      .then((result) => {
        if (cancelled) return;
        setPage(result);
        setBusy(false);
      })
      .catch(() => {
        if (cancelled) return;
        setError('Could not search workspaces.');
        // The rows answer the previous query, and this one failed, so there
        // is nothing on screen they are the answer to. Left up under the
        // error they read as "and here is what we have" and stay clickable —
        // a click, or Enter, opening a customer's workspace nobody asked for.
        setPage(null);
        setBusy(false);
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [api, debounced]);

  const groups = useMemo(() => {
    const byOwner = new Map<string, SuperAdminWorkspace[]>();
    for (const w of page?.items ?? []) {
      const list = byOwner.get(w.account.email) ?? [];
      list.push(w);
      byOwner.set(w.account.email, list);
    }
    return [...byOwner.entries()];
  }, [page]);

  // Enter acts only on a list that answers the query on screen: while the
  // input is debouncing or the search is in flight, the rows still belong to
  // the previous query, and the first of those is the wrong workspace. An
  // errored search has no answer at all, so it has no first row either.
  const first =
    !busy && !error && debounced === query.trim() ? page?.items[0] : undefined;

  /**
   * The one sentence about the result, for a reader who is not looking at it.
   *
   * `aria-busy` is a property of an element, not a live region: it is read
   * only by somebody already standing on it. Nothing else here announces how
   * many came back, that none did, or — the part with no visible equivalent at
   * all — which workspace Enter is about to open. It names `first` rather than
   * the top row, so it stays true while a stale list is still on screen.
   */
  const status = useMemo(() => {
    if (error) return error;
    if (busy) return 'Searching workspaces…';
    if (!page) return '';
    if (page.items.length === 0) return 'No workspaces match.';
    const count = `${page.items.length} workspace${page.items.length === 1 ? '' : 's'} match.`;
    return first ? `${count} Enter opens ${first.name}.` : count;
  }, [error, busy, page, first]);

  // The enclosing dropdown is the dialog; rows are plain buttons, since this
  // is a search result and not a menu.
  return (
    <div className="w-[320px]">
      <label className="flex items-center gap-2 border-b border-[var(--border)] px-3 py-2">
        <Search size={14} className="shrink-0 text-[var(--text-faint)]" />
        <input
          type="search"
          aria-label="Search workspaces"
          autoFocus
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') onClose();
            if (e.key === 'Enter' && first) {
              e.preventDefault();
              onPick(first.id);
            }
          }}
          placeholder="Search by account email or workspace"
          className="min-w-0 flex-1 bg-transparent text-[13px] outline-none"
        />
      </label>

      <p role="status" className="sr-only">
        {status}
      </p>

      {/* Busy while a search is in flight, so "no match" is only ever said
          about the query on screen and not flashed for the previous one. */}
      <div
        data-testid="super-admin-results"
        aria-busy={busy}
        className="max-h-[360px] overflow-y-auto py-1"
      >
        {/* Both mirror the status line above, which is what is announced;
            hidden here so the same sentence is not read out twice. */}
        {error ? (
          <p aria-hidden="true" className="px-3 py-2 text-[12.5px] text-[var(--danger)]">
            {error}
          </p>
        ) : null}
        {!busy && page && page.items.length === 0 ? (
          <p aria-hidden="true" className="px-3 py-2 text-[12.5px] text-[var(--text-muted)]">
            No workspaces match.
          </p>
        ) : null}
        {groups.map(([email, workspaces]) => (
          <div key={email} role="group" aria-label={email}>
            <p className="truncate px-3 pb-0.5 pt-1.5 text-[10.5px] font-medium uppercase tracking-[0.04em] text-[var(--text-faint)]">
              {email}
            </p>
            {workspaces.map((w) => (
              <button
                key={w.id}
                type="button"
                onClick={() => onPick(w.id)}
                aria-busy={w.id === pendingId}
                className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[13px] hover:bg-[var(--surface-hover)]"
              >
                <AvatarBadge name={w.name} color={w.color} size={18} />
                <span className="min-w-0 flex-1 truncate">{w.name}</span>
                {/* Opening one is a round trip, and the row that is being
                    opened is the only thing on screen that can say so. */}
                {w.id === pendingId ? (
                  <span className="text-[10.5px] text-[var(--text-faint)]">Opening…</span>
                ) : w.isMember ? (
                  <span className="text-[10.5px] text-[var(--text-faint)]">member</span>
                ) : null}
              </button>
            ))}
          </div>
        ))}
      </div>

      {page && page.total > page.items.length ? (
        <p className="border-t border-[var(--border)] px-3 py-1.5 text-[11.5px] text-[var(--text-faint)]">
          Showing {page.items.length} of {page.total}. Narrow the search to find the rest.
        </p>
      ) : null}
    </div>
  );
}
