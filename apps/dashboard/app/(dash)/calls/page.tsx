'use client';

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { useWorkspace } from '@/components/workspace-provider';
import { useApi } from '@/lib/api';
import { routeNotServed, userMessage } from '@/lib/errors';
import { Button } from '@/components/ui/primitives';
import type { Agent, Campaign, CallLogDetail, CallLogPage, CallLogRow } from '@/lib/types';
import { CallLogTable, isInFlight, type DetailState } from '@/components/calls/call-log-table';
import { CallLogToolbar, type CallLogFilterValues } from '@/components/calls/call-log-toolbar';
import { dayEnd, dayStart } from '@/components/calls/format';
import { readDurationRange } from '@/lib/duration-filter';

/**
 * Every campaign dial and inbound call this workspace owns, newest first.
 *
 * Read-only: nothing on this page places a call.
 *
 * - **The URL is the state.** Page, search and filters live in the query
 *   string, so a filtered view is a link. A filter or search edit `replace`s
 *   and returns to page 1; turning a page `push`es, so Back steps through the
 *   pages rather than leaving the log.
 * - **Search is server-side and debounced 300 ms**, and it spans every page —
 *   filtering the rows in hand would report "no matches" for a call that is
 *   simply on page 4.
 * - **Page 1 polls every 12 s while the tab is visible.** Older pages do not:
 *   a page that shifted under the reader as new calls pushed rows down would
 *   show a different set of calls every twelve seconds. A poll never shows a
 *   spinner, never collapses an open row and never refetches its detail.
 *   While a row is open it does not add or drop rows either, only refresh
 *   the ones on screen: a row pushed off the page would unmount mid-read.
 * - **A row's heavy half is fetched on its first expand only** and kept for
 *   the life of the page — unless it was read while the call was still in
 *   flight. That one has no transcript or summary yet, so once the listing
 *   shows the call ended it is read again: at once if the row is open, on the
 *   next open if not.
 * - **An ended call's transcript lands after its status does.** The listing
 *   says completed on the status update; the transcript and summary follow
 *   with the session's own completion. So an open row whose detail still has
 *   neither is read again on each poll, for about three minutes, then left.
 */

const PAGE_SIZE = 50;
const POLL_MS = 12_000;
const SEARCH_DEBOUNCE_MS = 300;
/** Re-reads of an ended call still waiting on its transcript: three minutes of polls. */
const DETAIL_REREADS = 15;

const FILTER_KEYS = ['campaignId', 'agentId', 'status', 'from', 'to', 'minDur', 'maxDur'] as const;

/** The duration bounds' names on the API, where the URL keeps them short. */
const API_NAME: Partial<Record<(typeof FILTER_KEYS)[number], string>> = {
  minDur: 'minDurationSecs',
  maxDur: 'maxDurationSecs',
};

function readPage(raw: string | null): number {
  // Floored and clamped: a hand-edited ?page=2.7 would otherwise be a 400
  // that "Try again" could never get past.
  return Math.max(1, Math.floor(Number(raw ?? '1')) || 1);
}

/**
 * Whether an ended call's detail may still fill in: no transcript and no
 * summary yet. A call that did not connect never gets either, and says so.
 */
function awaitingTranscript(detail: CallLogDetail): boolean {
  if (detail.summary?.text?.trim()) return false;
  const transcript = detail.transcript;
  if (transcript?.kind === 'turns') return false;
  return !(transcript?.kind === 'unavailable' && transcript.reason === 'not_connected');
}

function CallsPageInner() {
  const { activeWorkspace } = useWorkspace();
  const api = useApi();
  const router = useRouter();
  const params = useSearchParams();

  const workspaceId = activeWorkspace?.id;
  const page = readPage(params.get('page'));
  const q = (params.get('q') ?? '').trim();

  const filters: CallLogFilterValues = useMemo(
    () => ({
      campaignId: params.get('campaignId') ?? '',
      agentId: params.get('agentId') ?? '',
      status: params.get('status') ?? '',
      from: params.get('from') ?? '',
      to: params.get('to') ?? '',
      ...(({ min, max }) => ({ minDur: min, maxDur: max }))(readDurationRange(params)),
    }),
    [params],
  );
  const filtered = FILTER_KEYS.some((key) => filters[key] !== '');

  const [result, setResult] = useState<CallLogPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  /** The backend does not serve the call log at all: a dashboard deployed
   *  ahead of it. Neither a retry nor the poll can help, so both stop. */
  const [unserved, setUnserved] = useState(false);
  const [agents, setAgents] = useState<Agent[] | null>(null);
  const [campaigns, setCampaigns] = useState<Campaign[] | null>(null);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const [details, setDetails] = useState<Record<string, DetailState | undefined>>({});

  /**
   * The workspace a response must still be for to be painted. A workspace
   * switch does not navigate, so this page is never unmounted and a response
   * for the workspace just left can land afterwards.
   */
  const current = useRef<string | undefined>(workspaceId);
  current.current = workspaceId;

  // Details, fetched once per id. The ref, not the state, is the guard: two
  // clicks inside one render would both read the state as "not asked yet".
  const detailRequested = useRef<Set<string>>(new Set());

  /** The ids the last listing answered with. A row kept on screen past them
   *  shows its status as of an older listing, which may no longer be true. */
  const listed = useRef<ReadonlySet<string>>(new Set());
  /** Re-reads spent on each ended call waiting for its transcript, and the
   *  ones still out, so a slow one is not asked for twice. */
  const rereads = useRef<Map<string, number>>(new Map());
  const rereading = useRef<Set<string>>(new Set());

  /** Only the newest listing request may paint: a slow poll or an older search must not win. */
  const sequence = useRef(0);
  const inFlight = useRef(false);

  const query = useMemo(() => {
    const search = new URLSearchParams();
    search.set('page', String(page));
    search.set('pageSize', String(PAGE_SIZE));
    if (q) search.set('q', q);
    for (const key of FILTER_KEYS) {
      const value = filters[key];
      if (!value) continue;
      // The picker gives a bare day, which the API would read as a UTC day.
      // The reader's zone is only known here, so both ends go out as instants.
      if (key === 'from') search.set(key, dayStart(value) ?? value);
      else if (key === 'to') search.set(key, dayEnd(value) ?? value);
      else search.set(API_NAME[key] ?? key, value);
    }
    return search.toString();
  }, [page, q, filters]);

  const load = useCallback(
    async (mode: 'show' | 'quiet' = 'show') => {
      if (!workspaceId) return;
      const requested = workspaceId;
      const mine = ++sequence.current;
      inFlight.current = true;
      if (mode === 'show') {
        setLoading(true);
        setError(null);
      }

      const fresh = () => mine === sequence.current && current.current === requested;
      try {
        const data = await api<CallLogPage>(`/api/workspaces/${requested}/call-log?${query}`);
        if (!fresh()) return;
        listed.current = new Set((data?.items ?? []).map((r) => r.id));
        if (mode === 'quiet' && expandedRef.current.size > 0) {
          // A row is open. The rows on screen stay, in their order, with
          // their values refreshed: new calls prepended would push the open
          // row down, and past fifty off the page — unmounting it, and with
          // it a recording mid-play. The log catches up once it is closed.
          const byId = new Map((data?.items ?? []).map((r) => [r.id, r]));
          setResult((was) =>
            was ? { ...was, items: (was.items ?? []).map((r) => byId.get(r.id) ?? r) } : (data ?? {}),
          );
        } else {
          setResult(data ?? {});
        }
        setError(null);
        setUnserved(false);
      } catch (err) {
        if (!fresh()) return;
        if (routeNotServed(err)) {
          setResult(null);
          setError(null);
          setUnserved(true);
          return;
        }
        // A failed poll keeps the rows on screen: they were true twelve seconds
        // ago, and blanking them over one dropped request helps nobody.
        if (mode === 'quiet') return;
        setResult(null);
        setError(
          userMessage(err, 'The call log could not be loaded.', {
            NOT_FOUND: 'That filter names a campaign or agent this workspace does not have.',
          }),
        );
      } finally {
        if (mine === sequence.current) {
          inFlight.current = false;
          if (current.current === requested) setLoading(false);
        }
      }
    },
    [api, workspaceId, query],
  );

  useEffect(() => {
    void load();
  }, [load]);

  // Rows, open rows, details and the pickers all belong to one workspace. The
  // previous one's rows must not sit dimmed under the new one's name while it loads.
  useEffect(() => {
    setResult(null);
    setAgents(null);
    setCampaigns(null);
    setExpanded(new Set());
    setDetails({});
    detailRequested.current = new Set();
    listed.current = new Set();
    rereads.current = new Map();
    rereading.current = new Set();
  }, [workspaceId]);

  // The poll. Page 1 only, visible tab only, and never on top of a request
  // already in flight — that one is about to answer the same question.
  const live = page === 1 && !!workspaceId && !unserved;
  useEffect(() => {
    if (!live) return;
    const tick = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (inFlight.current) return;
      void load('quiet');
    };
    const timer = setInterval(tick, POLL_MS);
    // Coming back to the tab is when the reader looks: refresh then rather than
    // up to twelve seconds later.
    const onVisible = () => {
      if (document.visibilityState === 'visible') tick();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [live, load]);

  // The filter pickers. A failure costs the pickers and nothing else.
  useEffect(() => {
    if (!workspaceId) return;
    const requested = workspaceId;
    void api<Agent[]>(`/api/workspaces/${requested}/agents`)
      .then((data) => current.current === requested && setAgents(Array.isArray(data) ? data : []))
      .catch(() => current.current === requested && setAgents([]));
    void api<{ campaigns: Campaign[] }>(`/api/workspaces/${requested}/campaigns?include=none`)
      .then((data) => current.current === requested && setCampaigns(data?.campaigns ?? []))
      .catch(() => current.current === requested && setCampaigns([]));
  }, [api, workspaceId]);

  /** Moves the reader (`push`) or edits the view they are on (`replace`). */
  const navigate = useCallback(
    (next: Record<string, string>, mode: 'push' | 'replace') => {
      const search = new URLSearchParams();
      for (const [key, value] of Object.entries(next)) {
        if (value) search.set(key, value);
      }
      const url = `/calls${search.toString() ? `?${search}` : ''}`;
      if (mode === 'push') router.push(url);
      else router.replace(url);
    },
    [router],
  );

  // Read at fire time: a debounce that closed over the filters of the render
  // it was armed in would write a stale filter back over a newer one.
  const latest = useRef({ filters, navigate });
  latest.current = { filters, navigate };

  // The search box holds its own draft, committed to the URL 300 ms after the
  // reader stops typing. `committed` is what the URL last said, so a Back that
  // changes `q` re-seeds the box without the box echoing it straight back.
  const [draft, setDraft] = useState(q);
  const committed = useRef(q);
  useEffect(() => {
    if (q === committed.current) return;
    committed.current = q;
    setDraft(q);
  }, [q]);
  useEffect(() => {
    const next = draft.trim();
    if (next === committed.current) return;
    const timer = setTimeout(() => {
      committed.current = next;
      const { filters: now, navigate: go } = latest.current;
      go({ q: next, ...now, page: '1' }, 'replace');
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [draft]);

  const applyFilters = (next: CallLogFilterValues) =>
    navigate({ q, ...next, page: '1' }, 'replace');

  const clearAll = () => {
    committed.current = '';
    setDraft('');
    navigate({ page: '1' }, 'replace');
  };

  const goToPage = (next: number) => navigate({ q, ...filters, page: String(next) }, 'push');

  const fetchDetail = useCallback(
    async (id: string, mode: 'show' | 'quiet' = 'show') => {
      if (!workspaceId) return;
      const requested = workspaceId;
      // The row's status as this request goes out: a call still in flight
      // has no transcript yet, and its detail is marked to be read again.
      // Only as the latest listing says it — a row kept on screen past that
      // listing carries an old status, and marked live on it would be read
      // again on every poll, without end.
      const live =
        listed.current.has(id) && isInFlight(rowsRef.current.find((r) => r.id === id)?.status);
      detailRequested.current.add(id);
      // A quiet refresh keeps what is on screen until the new one lands.
      if (mode === 'show') setDetails((was) => ({ ...was, [id]: { status: 'loading' } }));
      try {
        const detail = await api<CallLogDetail>(
          `/api/workspaces/${requested}/call-log/${encodeURIComponent(id)}`,
        );
        if (current.current !== requested) return;
        setDetails((was) => ({ ...was, [id]: { status: 'ready', detail: detail ?? { id }, live } }));
      } catch {
        if (current.current !== requested) return;
        // A failed quiet refresh leaves the earlier detail up: it was true
        // when read, and the next open tries again.
        if (mode === 'quiet') {
          detailRequested.current.delete(id);
          return;
        }
        setDetails((was) => ({ ...was, [id]: { status: 'error' } }));
      }
    },
    [api, workspaceId],
  );

  // The rows and open rows as of the last render, for the refresh below and
  // for `fetchDetail`, neither of which should re-run on every poll's render.
  const rowsRef = useRef<CallLogRow[]>([]);
  rowsRef.current = result?.items ?? [];
  const expandedRef = useRef(expanded);
  expandedRef.current = expanded;
  const detailsRef = useRef(details);
  detailsRef.current = details;

  // A detail read while its call was ringing is read again once the listing
  // says the call ended. Keyed on the listing only: a poll is what brings the
  // news, and nothing else here can.
  useEffect(() => {
    for (const row of result?.items ?? []) {
      const held = detailsRef.current[row.id];
      if (held?.status !== 'ready') continue;
      // Ringing only while the latest listing says so. A row kept on screen
      // after newer calls pushed it off that listing has no current status,
      // and waiting on its old one would wait forever.
      if (listed.current.has(row.id) && isInFlight(row.status)) continue;
      if (!held.live) {
        // Ended, and open, and its transcript not in yet: ask again, a
        // bounded number of times.
        const spent = rereads.current.get(row.id) ?? 0;
        if (
          expandedRef.current.has(row.id) &&
          awaitingTranscript(held.detail) &&
          spent < DETAIL_REREADS &&
          !rereading.current.has(row.id)
        ) {
          rereads.current.set(row.id, spent + 1);
          rereading.current.add(row.id);
          void fetchDetail(row.id, 'quiet').finally(() => rereading.current.delete(row.id));
        }
        continue;
      }
      if (expandedRef.current.has(row.id)) {
        // Marked settled first, so the next poll does not ask again while
        // this one is out.
        setDetails((was) => ({ ...was, [row.id]: { ...held, live: false } }));
        void fetchDetail(row.id, 'quiet');
      } else {
        // Nobody is looking at it: forget it, and the next open reads it fresh.
        detailRequested.current.delete(row.id);
        setDetails((was) => {
          const next = { ...was };
          delete next[row.id];
          return next;
        });
      }
    }
  }, [result, fetchDetail]);

  const toggle = (id: string) => {
    const opening = !expanded.has(id);
    setExpanded((was) => {
      const next = new Set(was);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    if (opening && !detailRequested.current.has(id)) void fetchDetail(id);
  };

  if (!activeWorkspace || !workspaceId) return null;

  const items = result?.items ?? [];
  const total = typeof result?.total === 'number' ? result.total : null;
  const totalPages =
    typeof result?.totalPages === 'number'
      ? result.totalPages
      : total !== null
        ? Math.ceil(total / (result?.pageSize ?? PAGE_SIZE))
        : null;
  // Without a count, a full page is the only evidence another may follow.
  const hasOlder = totalPages !== null ? page < totalPages : items.length >= (result?.pageSize ?? PAGE_SIZE);
  const shownPage = result?.page ?? page;
  const firstIndex = (shownPage - 1) * (result?.pageSize ?? PAGE_SIZE) + 1;

  const pager = (
    <nav
      aria-label="Pages"
      className="mt-3 flex flex-wrap items-center justify-between gap-2.5 text-[12.5px] text-[var(--text-muted)]"
    >
      <span className="tabular-nums">
        {totalPages !== null && totalPages > 0
          ? `Page ${page} of ${totalPages.toLocaleString()}`
          : `Page ${page}`}
        {total !== null ? ` · ${total.toLocaleString()} ${total === 1 ? 'call' : 'calls'}` : ''}
      </span>
      <span className="flex gap-1.5">
        <Button className="h-8 px-2.5 text-[12.5px]" disabled={page <= 1} onClick={() => goToPage(page - 1)}>
          ← Newer
        </Button>
        <Button className="h-8 px-2.5 text-[12.5px]" disabled={!hasOlder} onClick={() => goToPage(page + 1)}>
          Older →
        </Button>
      </span>
    </nav>
  );

  return (
    <div className="px-8 py-7 max-md:px-4">
      <header className="mb-5">
        <h1 className="text-[17px] font-semibold tracking-[-0.01em]">Calls</h1>
        <p className="mt-1 text-[13px] text-[var(--text-muted)]">
          Every dial and inbound call across your campaigns, newest first.
        </p>
      </header>

      <CallLogToolbar
        search={draft}
        onSearch={setDraft}
        values={filters}
        onChange={applyFilters}
        agents={agents}
        campaigns={campaigns}
        live={live}
        onClear={q || draft.trim() || filtered ? clearAll : undefined}
      />

      {loading && !result ? (
        <div className="flex justify-center py-16 text-[var(--text-faint)]">
          <Loader2 size={18} className="animate-spin" />
          <span className="sr-only">Loading calls</span>
        </div>
      ) : unserved ? (
        // A fact about the server: never "you have no calls", and no retry
        // that would ask the same missing route again.
        <div className="rounded-[var(--radius-lg)] border border-dashed border-[var(--border-strong)] px-5 py-10 text-center">
          <p className="text-[13.5px] text-[var(--text-muted)]">The call log needs a newer server.</p>
        </div>
      ) : error ? (
        // A failure is a fact about the request, never about the workspace.
        <div className="rounded-[var(--radius-lg)] border border-[var(--danger)] px-5 py-8 text-center">
          <p role="alert" className="text-[13.5px] text-[var(--danger)]">
            {error}
          </p>
          <div className="mt-3 flex flex-wrap justify-center gap-2">
            <Button onClick={() => void load()}>Try again</Button>
            {/* A page past the end is refused, and retrying it never works.
                Clear is no help either — it is not a filter — so this is the
                way back, keeping the search and filters the reader was on. */}
            {page > 1 ? (
              <Button onClick={() => navigate({ q, ...filters, page: '1' }, 'replace')}>Back to page 1</Button>
            ) : null}
          </div>
        </div>
      ) : items.length > 0 ? (
        <>
          <CallLogTable
            workspaceId={workspaceId}
            rows={items}
            firstIndex={firstIndex}
            expanded={expanded}
            details={details}
            onToggle={toggle}
            onRetryDetail={(id) => void fetchDetail(id)}
            busy={loading}
          />
          {pager}
        </>
      ) : page > 1 ? (
        // Past the end is a fact about the page, and the pager comes with it
        // so the reader is never stranded.
        <div className="rounded-[var(--radius-lg)] border border-dashed border-[var(--border-strong)] px-5 py-10 text-center">
          <p className="text-[13.5px] font-medium">No calls on this page</p>
          <p className="mx-auto mt-1 max-w-[52ch] text-[13px] text-[var(--text-muted)]">
            There is nothing beyond the previous page.
          </p>
          {pager}
        </div>
      ) : (
        <div className="rounded-[var(--radius-lg)] border border-dashed border-[var(--border-strong)] px-5 py-10 text-center">
          <p className="text-[13.5px] font-medium">
            {q
              ? 'No calls match that search.'
              : filtered
                ? 'No calls match these filters.'
                : 'No calls yet'}
          </p>
          <p className="mx-auto mt-1 max-w-[52ch] text-[13px] text-[var(--text-muted)]">
            {q
              ? 'Try a phone number, a city, or fewer words.'
              : filtered
                ? 'Try widening the date range, or clearing a filter.'
                : 'Calls your campaigns place or receive will appear here as they happen.'}
          </p>
        </div>
      )}
    </div>
  );
}

export default function CallsPage() {
  // useSearchParams needs a Suspense boundary in the App Router.
  return (
    <Suspense fallback={null}>
      <CallsPageInner />
    </Suspense>
  );
}
