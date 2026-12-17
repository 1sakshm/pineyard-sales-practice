'use client';

import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { TabError } from '@/components/agents/tab-state';
import { ApiError } from '@/lib/api';
import { routeNotServed, userMessage } from '@/lib/errors';

/**
 * Whether Evals is not switched on behind this server: the backend answers
 * 501 `EVALS_UNAVAILABLE` when the voice platform has not shipped it, and an
 * older backend answers its HTML 404. Neither is helped by asking again.
 */
export function evalsUnavailable(error: unknown): boolean {
  return (
    routeNotServed(error) ||
    (error instanceof ApiError && (error.code === 'EVALS_UNAVAILABLE' || error.status === 501))
  );
}

/**
 * Loading, empty and failed, for every Evals screen.
 *
 * Three different facts and three different drawings: an empty state is about
 * the workspace and says what to do next; a failure is about the request and
 * offers a retry; loading holds the shape of what is coming so the page does
 * not jump when it lands.
 */

/** Grey bars in the shape of the content, never a spinner in the middle of it. */
export function Skeleton({ className = '' }: { className?: string }) {
  return <span aria-hidden className={`block animate-pulse rounded-[6px] bg-[var(--surface-hover)] ${className}`} />;
}

export function SkeletonRows({ rows = 5, label }: { rows?: number; label: string }) {
  return (
    <div
      role="status"
      aria-label={label}
      className="overflow-hidden rounded-[var(--radius-lg)] border border-[var(--border)]"
    >
      <div className="border-b border-[var(--border)] bg-[var(--surface)] px-4 py-2.5">
        <Skeleton className="h-3 w-40" />
      </div>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-4 border-b border-[var(--border)] px-4 py-3 last:border-b-0">
          <Skeleton className="h-3.5 w-[28%]" />
          <Skeleton className="h-3.5 w-[18%]" />
          <Skeleton className="ml-auto h-5 w-10 rounded-full" />
        </div>
      ))}
      <span className="sr-only">{label}</span>
    </div>
  );
}

export function EmptyState({
  icon: Icon,
  title,
  children,
  action,
}: {
  icon?: LucideIcon;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="rounded-[var(--radius-lg)] border border-dashed border-[var(--border-strong)] px-5 py-12 text-center">
      {Icon ? (
        <span
          aria-hidden
          className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-[10px] bg-[var(--surface)] text-[var(--text-muted)]"
        >
          <Icon size={18} />
        </span>
      ) : null}
      <p className="text-[14px] font-medium">{title}</p>
      {children ? (
        <p className="mx-auto mt-1 max-w-[56ch] text-[13px] text-[var(--text-muted)]">{children}</p>
      ) : null}
      {action ? <div className="mt-4 flex flex-wrap justify-center gap-2">{action}</div> : null}
    </div>
  );
}

/**
 * A failed read, said as a fact about the request.
 *
 * An environment without Evals switched on gets its own sentence and
 * no retry: asking again cannot help, and "could not be loaded" with a button
 * would have somebody press it all afternoon.
 */
export function LoadError({
  error,
  what,
  onRetry,
}: {
  error: unknown;
  what: string;
  onRetry?: () => void;
}) {
  if (evalsUnavailable(error)) {
    return (
      <TabError
        title="Evals isn't enabled on this environment yet"
        message="Scorecards, test callers and reports appear here as soon as Evals is switched on for this environment. Nothing needs doing on your side."
      />
    );
  }
  return (
    <TabError
      title={`Could not load ${what}`}
      message={userMessage(error, `Nothing about ${what} could be read, so nothing is shown rather than something that might be wrong.`)}
      onRetry={onRetry}
    />
  );
}
