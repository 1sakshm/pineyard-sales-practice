'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Bell, Loader2 } from 'lucide-react';
import { useWorkspace } from '@/components/workspace-provider';
import { useApi } from '@/lib/api';
import { userMessage } from '@/lib/errors';
import { relativeTime, absoluteTime } from '@/lib/format';
import { safeInternalPath } from '@/lib/safe-path';
import type { AppNotification, MarkedResult, NotificationPage, UnreadCount } from '@/lib/types';

/**
 * How often the badge asks the backend what it should say.
 *
 * A minute, not a second: this is a badge, not a call. The endpoint is a
 * single indexed count, but a workspace of twenty people polling it every
 * five seconds is 240 requests a minute to tell nineteen of them nothing has
 * changed. Live delivery is a websocket problem and is deliberately not in
 * this version — a minute of staleness is the price, and the tab refetches
 * the moment it is looked at again, so the stale window is bounded by
 * inattention rather than by the interval.
 */
const POLL_INTERVAL_MS = 60_000;

/** How many rows the dropdown shows. Recent, not exhaustive — the feed has a
 *  page beyond this, and nothing in this version needs to walk it. */
const RECENT_LIMIT = 15;

export function NotificationBell() {
  const { activeWorkspace } = useWorkspace();
  const api = useApi();
  const router = useRouter();

  const [open, setOpen] = useState(false);
  const [count, setCount] = useState<number | null>(null);
  const [items, setItems] = useState<AppNotification[] | null>(null);
  const [listLoading, setListLoading] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [markError, setMarkError] = useState<string | null>(null);

  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const workspaceId = activeWorkspace?.id;

  // Read at await boundaries so a request spanning a workspace switch can tell
  // it has been superseded. Switching workspaces does not navigate, so this
  // component is never unmounted by it.
  //
  // Written in a layout effect rather than during render: a render that React
  // starts and then abandons must not leave this pointing at a workspace that
  // was never committed, which would invert every guard below. A layout effect
  // runs only for the render that actually landed, and runs before paint, so
  // no await boundary can observe the stale value.
  const activeWorkspaceRef = useRef(workspaceId);
  useLayoutEffect(() => {
    activeWorkspaceRef.current = workspaceId;
  }, [workspaceId]);

  /**
   * True while the response being awaited still belongs to the workspace on
   * screen. Every path that writes state checks it: without one, a slow
   * request for the previous workspace can resolve last and paint its count
   * under the new one.
   */
  const isCurrent = useCallback(() => activeWorkspaceRef.current === workspaceId, [workspaceId]);

  const loadCount = useCallback(
    async (guard: () => boolean) => {
      if (!workspaceId) return;
      try {
        const data = await api<UnreadCount>(
          `/api/workspaces/${workspaceId}/notifications/unread-count`,
        );
        if (guard()) setCount(data.count);
      } catch (err) {
        // Fails closed: `null` removes the badge. Rendering 0 would claim
        // "nothing new", which a request that did not arrive cannot know.
        if (guard()) setCount(null);
        console.error('[notifications] could not load the unread count:', err);
      }
    },
    [api, workspaceId],
  );

  // Bumped for every list request started. A response whose ticket is no longer
  // the current one is a superseded request — "Try again" pressed while the
  // first attempt is still in flight, or the dropdown reopened — and must not
  // paint over a newer one. The workspace guard alone does not catch this,
  // because both requests belong to the same workspace.
  const listTicket = useRef(0);

  const loadList = useCallback(
    async (guard: () => boolean) => {
      if (!workspaceId) return;

      const ticket = (listTicket.current += 1);
      const current = () => guard() && listTicket.current === ticket;

      setListLoading(true);
      setListError(null);
      try {
        const data = await api<NotificationPage>(
          `/api/workspaces/${workspaceId}/notifications?limit=${RECENT_LIMIT}`,
        );
        if (current()) setItems(data.notifications);
      } catch (err) {
        // An empty feed and a failed one are different facts and never share a
        // message: one says nothing happened, the other that we do not know.
        if (current()) setListError(userMessage(err, 'Could not load notifications.'));
      } finally {
        // Deliberately not behind the workspace guard. A request abandoned by a
        // workspace switch still has to put the spinner down, or `listLoading`
        // stays true forever — nothing else can clear it, because every other
        // writer is guarded by the workspace that has already gone.
        if (listTicket.current === ticket) setListLoading(false);
      }
    },
    [api, workspaceId],
  );

  // Everything on screen belongs to one workspace. When that changes, none of
  // it is true any more — including the open dropdown, which would otherwise
  // still be showing the previous workspace's rows.
  useEffect(() => {
    setOpen(false);
    setCount(null);
    setItems(null);
    setListError(null);
    setListLoading(false);
    setMarkError(null);
    // Abandons any list request still in flight, so its `finally` cannot put
    // the spinner back down under the new workspace.
    listTicket.current += 1;
  }, [workspaceId]);

  useEffect(() => {
    if (!workspaceId) return;
    let active = true;
    const guard = () => active && isCurrent();

    void loadCount(guard);

    const tick = () => {
      // A hidden tab has nobody to tell. It refetches on the way back.
      if (typeof document !== 'undefined' && document.hidden) return;
      void loadCount(guard);
    };
    const timer = setInterval(tick, POLL_INTERVAL_MS);

    const onVisible = () => {
      if (!document.hidden) void loadCount(guard);
    };
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      active = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [workspaceId, loadCount, isCurrent]);

  // Click-away and Escape dismiss, matching the workspace switcher.
  useEffect(() => {
    if (!open) return;

    const onClick = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      // Without this, dismissing from a focused row unmounts the focused
      // element and focus falls to <body> — the keyboard reader loses their
      // place in the page entirely.
      triggerRef.current?.focus();
    };

    document.addEventListener('mousedown', onClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const toggle = () => {
    const next = !open;
    setOpen(next);
    if (next) void loadList(isCurrent);
  };

  /**
   * Optimistic, and rolled back on failure — a dot that vanishes on a write
   * that never landed tells the reader they have seen something they have not.
   *
   * The rollback is **per id**, never a snapshot of the whole array. Restoring
   * a snapshot throws away everything that happened to the list in between:
   * notifications a reload fetched while this write was in flight would be
   * deleted from the reader's view by an unrelated failure, and two marks
   * overlapping would have the loser revert the winner's row. Only the ids this
   * call actually changed are its to put back.
   */
  const markRead = useCallback(
    async (ids: string[]) => {
      if (!workspaceId || ids.length === 0) return;

      // Only the rows this call is actually flipping. An id already read — a
      // second click, or another tab got there first — is not ours to roll
      // back, and must not be counted against the badge either.
      const flipped = new Set((items ?? []).filter((r) => !r.read && ids.includes(r.id)).map((r) => r.id));
      if (flipped.size === 0) return;

      setMarkError(null);
      setItems((rows) => rows?.map((row) => (flipped.has(row.id) ? { ...row, read: true } : row)) ?? rows);
      setCount((c) => (c === null ? c : Math.max(0, c - flipped.size)));

      try {
        await api<MarkedResult>(`/api/workspaces/${workspaceId}/notifications/read`, {
          method: 'POST',
          body: { ids: [...flipped] },
        });
        if (isCurrent()) void loadCount(isCurrent);
      } catch (err) {
        if (isCurrent()) {
          setItems(
            (rows) => rows?.map((row) => (flipped.has(row.id) ? { ...row, read: false } : row)) ?? rows,
          );
          setCount((c) => (c === null ? c : c + flipped.size));
          // Silence here is indistinguishable from a UI glitch: the dots would
          // spring back with no account of why.
          setMarkError(userMessage(err, 'Could not mark as read.'));
        }
        console.error('[notifications] could not mark read:', err);
      }
    },
    [api, workspaceId, items, isCurrent, loadCount],
  );

  const markAllRead = async () => {
    if (!workspaceId) return;

    const flipped = new Set((items ?? []).filter((r) => !r.read).map((r) => r.id));

    setMarkError(null);
    setItems((rows) => rows?.map((row) => ({ ...row, read: true })) ?? rows);
    setCount(0);

    try {
      await api<MarkedResult>(`/api/workspaces/${workspaceId}/notifications/read-all`, {
        method: 'POST',
      });
      if (isCurrent()) void loadCount(isCurrent);
    } catch (err) {
      if (isCurrent()) {
        setItems(
          (rows) => rows?.map((row) => (flipped.has(row.id) ? { ...row, read: false } : row)) ?? rows,
        );
        setMarkError(userMessage(err, 'Could not mark everything as read.'));
        // The true count is the server's, and this call never learned it —
        // re-ask rather than restore a number that may already be stale.
        void loadCount(isCurrent);
      }
      console.error('[notifications] could not mark everything read:', err);
    }
  };

  const openRow = (row: AppNotification) => {
    if (!row.read) void markRead([row.id]);
    // The backend only ever writes in-app paths, but the check that makes a
    // link safe to follow belongs where it is followed: anything off-site is
    // not followed at all.
    const href = row.href ? safeInternalPath(row.href, '') : '';
    if (href) {
      setOpen(false);
      router.push(href);
    }
  };

  if (!activeWorkspace) return null;

  const unread = count ?? 0;
  /**
   * Gated on the server's own total, not on the fifteen rows fetched here.
   *
   * `items` is one page; `count` is the workspace. Gating on the page strands
   * the reader whenever the two disagree — read the newest fifteen while older
   * ones are still unread (what reading top-down does) and the badge says `9+`
   * while the only control that could clear it is hidden. So does a list that
   * failed or has not loaded, where `items` is null. There is no other route to
   * zero, so the control has to follow the number the badge is drawn from.
   *
   * `hasUnreadOnScreen` still counts, for the one case `count` cannot speak to:
   * the count request failed (`null`) but the list came back with unread rows.
   */
  const hasUnreadOnScreen = (items ?? []).some((row) => !row.read);
  const canMarkAll = count === null ? hasUnreadOnScreen : count > 0;

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        onClick={toggle}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={
          count === null
            ? 'Notifications'
            : `Notifications, ${unread} unread`
        }
        className="relative flex h-8 w-8 items-center justify-center rounded-[var(--radius)] text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
      >
        <Bell size={16} />
        {/* Only ever rendered from a count we actually have. */}
        {count !== null && count > 0 ? (
          <span
            data-testid="unread-badge"
            className="absolute -right-0.5 -top-0.5 min-w-[15px] rounded-full bg-[var(--accent)] px-1 text-[10px] font-semibold leading-[15px] text-[var(--accent-fg)]"
          >
            {count > 9 ? '9+' : count}
          </span>
        ) : null}
      </button>

      {open ? (
        <div
          // Not `role="menu"`: that role promises arrow-key navigation and a
          // roving tabindex this does not implement, and its children must all
          // be menuitems — "Mark all as read" is not one. A labelled dialog
          // describes what this actually is, and Tab already moves through it.
          role="dialog"
          aria-label="Notifications"
          style={{ boxShadow: 'var(--shadow-menu)' }}
          className="absolute right-0 top-full z-30 mt-1 w-[340px] overflow-hidden rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--bg)]"
        >
          <div className="flex items-center justify-between border-b border-[var(--border)] px-3.5 py-2">
            <p className="text-[12px] font-medium text-[var(--text-muted)]">Notifications</p>
            {/* Hidden rather than disabled: a greyed control promises a
                capability, and there is nothing here to mark. */}
            {canMarkAll ? (
              <button
                type="button"
                onClick={() => void markAllRead()}
                className="text-[12px] text-[var(--text-muted)] underline-offset-2 hover:text-[var(--text)] hover:underline"
              >
                Mark all as read
              </button>
            ) : null}
          </div>

          {/* A failed mark is reported, not just rolled back. Rows springing
              back to unread with no explanation reads as a UI fault. */}
          {markError ? (
            <p
              role="alert"
              className="border-b border-[var(--border)] px-3.5 py-2 text-[12.5px] text-[var(--text-muted)]"
            >
              {markError}
            </p>
          ) : null}

          <div className="max-h-[380px] overflow-y-auto">
            {listLoading && !items ? (
              <p className="flex items-center gap-2 px-3.5 py-6 text-[13px] text-[var(--text-muted)]">
                <Loader2 size={14} className="animate-spin" /> Loading…
              </p>
            ) : null}

            {listError ? (
              <div role="alert" className="px-3.5 py-6 text-center">
                <p className="text-[13px] font-medium">Could not load notifications</p>
                <p className="mx-auto mt-1 max-w-[36ch] text-[12.5px] text-[var(--text-muted)]">
                  {listError}
                </p>
                <button
                  type="button"
                  onClick={() => void loadList(isCurrent)}
                  className="mt-3 text-[12.5px] text-[var(--text)] underline underline-offset-2"
                >
                  Try again
                </button>
              </div>
            ) : null}

            {!listError && items && items.length === 0 ? (
              <p className="px-3.5 py-8 text-center text-[13px] text-[var(--text-muted)]">
                No notifications yet.
              </p>
            ) : null}

            {!listError && items
              ? items.map((row) => (
                  <button
                    key={row.id}
                    type="button"
                    onClick={() => openRow(row)}
                    className="flex w-full gap-2.5 border-b border-[var(--border)] px-3.5 py-2.5 text-left transition-colors last:border-b-0 hover:bg-[var(--surface-hover)]"
                  >
                    {/* Read state as hidden text rather than an `aria-label`.
                        A label *replaces* the accessible name, so labelling the
                        row with its state and title left the body and the
                        timestamp unreadable to a screen reader while a sighted
                        reader saw all three. Composed this way the name is
                        state + title + body + time, and unread is still never
                        conveyed by a coloured shape alone. */}
                    <span className="sr-only">{row.read ? 'Read' : 'Unread'}: </span>
                    <span className="mt-1.5 flex h-1.5 w-1.5 shrink-0">
                      {!row.read ? (
                        <span
                          aria-hidden
                          className="h-1.5 w-1.5 rounded-full bg-[var(--accent)]"
                        />
                      ) : null}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[13px] font-medium">{row.title}</span>
                      <span className="mt-0.5 block text-[12.5px] text-[var(--text-muted)]">
                        {row.body}
                      </span>
                      <span
                        title={absoluteTime(row.createdAt)}
                        className="mt-1 block text-[11.5px] text-[var(--text-faint)]"
                      >
                        {relativeTime(row.createdAt)}
                      </span>
                    </span>
                  </button>
                ))
              : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
