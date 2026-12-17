'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, DifficultyBadge } from './ui';
import { formatCallDate, formatDuration } from '@/lib/format';
import type { RepCall, RepCallList, RepCallStatus } from '@/lib/types';

export const STATUS_LABEL: Record<RepCallStatus, string> = {
  IN_PROGRESS: 'In progress',
  PROCESSING: 'Saving',
  COMPLETED: 'Completed',
  TOO_SHORT: 'Too short to review',
  NOT_CONNECTED: "Didn't connect",
};

const STATUS_TONE: Record<RepCallStatus, string> = {
  IN_PROGRESS: 'text-[var(--accent)]',
  PROCESSING: 'text-[var(--text-muted)]',
  COMPLETED: 'text-[var(--success)]',
  TOO_SHORT: 'text-[var(--warning)]',
  NOT_CONNECTED: 'text-[var(--text-faint)]',
};

const PAGE_SIZE = 20;

/**
 * "My calls": the agent's own history — customer, when, how long, and whether
 * it counted. Score-free by construction: the API returns nothing else.
 */
export function MyCalls({
  workspaceId,
  load,
}: {
  workspaceId: string;
  load: (workspaceId: string, cursor?: string | null, limit?: number) => Promise<RepCallList>;
}) {
  const [items, setItems] = useState<RepCall[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error' | 'more'>('loading');
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const fetchPage = useCallback(
    async (after: string | null) => {
      setState(after ? 'more' : 'loading');
      try {
        const page = await load(workspaceId, after, PAGE_SIZE);
        if (!mounted.current) return;
        setItems((current) => (after ? [...current, ...page.items] : page.items));
        setCursor(page.nextCursor);
        setState('ready');
      } catch {
        if (mounted.current) setState('error');
      }
    },
    [load, workspaceId],
  );

  useEffect(() => {
    void fetchPage(null);
  }, [fetchPage]);

  if (state === 'loading') {
    return <p className="py-6 text-center text-[13.5px] text-[var(--text-muted)]">Loading your calls…</p>;
  }

  if (state === 'error' && items.length === 0) {
    return (
      <div className="py-6 text-center text-[13.5px]">
        <p role="alert" className="text-[var(--text-muted)]">
          We couldn&apos;t load your calls.
        </p>
        <Button className="mt-3" onClick={() => void fetchPage(null)}>
          Try again
        </Button>
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <p className="rounded-[var(--radius)] border border-dashed border-[var(--border-strong)] px-4 py-6 text-center text-[13.5px] text-[var(--text-muted)]">
        No calls yet. Your practice calls will show here.
      </p>
    );
  }

  return (
    <div>
      <ul className="divide-y divide-[var(--border)] overflow-hidden rounded-[var(--radius)] border border-[var(--border)]">
        {items.map((call) => (
          <li key={call.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-3">
            <div className="min-w-0">
              <p className="flex flex-wrap items-center gap-2 text-[14px] font-medium">
                {call.personaName}
                <DifficultyBadge difficulty={call.difficulty} />
              </p>
              <p className="text-[12.5px] text-[var(--text-muted)]">
                <time dateTime={call.startedAt}>{formatCallDate(call.startedAt)}</time>
                {call.durationSecs !== null ? <> · {formatDuration(call.durationSecs)}</> : null}
              </p>
            </div>
            <p className={`text-[12.5px] font-medium ${STATUS_TONE[call.status]}`}>
              {STATUS_LABEL[call.status]}
              {!call.countsTowardProgress && call.status !== 'IN_PROGRESS' && call.status !== 'PROCESSING' ? (
                <span className="sr-only">, doesn&apos;t count toward your progress</span>
              ) : null}
            </p>
          </li>
        ))}
      </ul>
      {state === 'error' ? (
        <p role="alert" className="mt-3 text-[13px] text-[var(--danger)]">
          We couldn&apos;t load more calls.
        </p>
      ) : null}
      {cursor ? (
        <div className="mt-3 flex justify-center">
          <Button onClick={() => void fetchPage(cursor)} disabled={state === 'more'}>
            {state === 'more' ? 'Loading…' : 'Show more'}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
