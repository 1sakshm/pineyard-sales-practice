'use client';

import { Loader2 } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button, Spinner } from '@/components/ui/primitives';

/**
 * The three states every live tab shows, written once so they cannot drift
 * apart between tabs — and, more importantly, so that "empty" and "failed"
 * cannot quietly become the same rendering.
 */

export function TabLoading({ what }: { what: string }) {
  return (
    <p className="flex items-center gap-2 py-6 text-[13px] text-[var(--text-muted)]">
      <Loader2 size={14} className="animate-spin" /> Loading {what}…
    </p>
  );
}

/**
 * A failure, with a retry.
 *
 * Never an empty list: telling a reader their agent has no documents when the
 * platform is merely unreachable is a false statement about their agent, and
 * they would act on it.
 */
export function TabError({
  title,
  message,
  onRetry,
}: {
  title: string;
  message: string;
  /** Omitted when a retry can only get the same answer back. */
  onRetry?: () => void;
}) {
  return (
    <div
      role="alert"
      className="rounded-[var(--radius-lg)] border border-[var(--border)] px-5 py-8 text-center"
    >
      <p className="text-[13.5px] font-medium">{title}</p>
      <p className="mx-auto mt-1 max-w-[52ch] text-[13px] text-[var(--text-muted)]">{message}</p>
      {onRetry ? (
        <Button className="mt-4" onClick={onRetry}>
          Try again
        </Button>
      ) : null}
    </div>
  );
}

/** Nothing here yet, and why that is a normal state rather than a fault. */
export function TabEmpty({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="rounded-[var(--radius-lg)] border border-[var(--border)] px-5 py-10 text-center">
      <p className="text-[13.5px] font-medium">{title}</p>
      {children ? (
        <p className="mx-auto mt-1 max-w-[52ch] text-[13px] text-[var(--text-muted)]">{children}</p>
      ) : null}
    </div>
  );
}

/**
 * What the server is doing right now, in one plain sentence.
 *
 * The spinner on the pressed button says that something is happening; it does
 * not say what, or that the wait is expected. A write that builds on the voice
 * platform — a direction change, a restore, an upload — can take the better
 * part of a minute, and a screen that only greys one control out reads as
 * frozen. This line is what tells the reader to wait rather than press again.
 *
 * `role="status"`, so it is announced politely when it appears and not
 * repeated; rendered only while the wait lasts, so there is never a stale
 * "working" line on screen.
 */
export function PendingNotice({
  children,
  className = '',
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <p
      role="status"
      className={`flex items-center gap-2 text-[13px] text-[var(--text-muted)] ${className}`}
    >
      <Spinner />
      <span>{children}</span>
    </p>
  );
}

/**
 * A region the reader cannot change while a write that will re-read it is in
 * flight.
 *
 * The write ends by re-baselining the form from the server, so anything typed
 * during the wait would be wiped with nothing said. `inert` takes the whole
 * region out of focus and pointer reach at once — every input, every nested
 * button — which a per-field `disabled` would have to be threaded through a
 * dozen components to match; the dimming is what tells a sighted reader why
 * their click did nothing.
 */
export function Frozen({ frozen, children }: { frozen: boolean; children: ReactNode }) {
  return (
    <div
      inert={frozen}
      aria-busy={frozen || undefined}
      className={frozen ? 'opacity-60 transition-opacity' : 'transition-opacity'}
    >
      {children}
    </div>
  );
}
