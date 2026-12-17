'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useApi } from '@/lib/api';
import { userMessage } from '@/lib/errors';
import { StatusPill } from '@/components/ui/status-pill';
import { duration } from '@/components/calls/format';
import type { CallAttempt, CallAttemptPage } from '@/lib/types';

/**
 * Every dial this campaign has made.
 *
 * Reuses `components/calls/` deliberately — `duration` and `StatusPill` — so a
 * call rendered here and the same call rendered in the call history read
 * identically. Two formatters for one value is how "0:45" on one page becomes
 * "45s" on another and a reader wonders whether they are looking at the same
 * call.
 */

const PAGE_SIZE = 20;

/** Attempt statuses, and what each one actually asserts. */
const STATUS_LABEL: Record<CallAttempt['status'], string> = {
  QUEUED: 'Queued',
  RINGING: 'Ringing',
  IN_PROGRESS: 'In progress',
  COMPLETED: 'Completed',
  FAILED: 'Failed',
  // Not "Failed". The call may well have happened; what is true is that its
  // outcome never reached us, and a reader must not be told their contact did
  // not answer when nobody knows whether they did.
  ABANDONED: 'No outcome reported',
};

function attemptTime(at: string): string {
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return '—';

  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function AttemptsFeed({
  campaignId,
  workspaceId,
}: {
  campaignId: string;
  workspaceId: string;
}) {
  const api = useApi();
  const [page, setPage] = useState(1);
  const [data, setData] = useState<CallAttemptPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  /** What this feed is currently *for*: a read started under one campaign can
   *  land after the reader has switched workspace or opened another one, and
   *  the Overview around it does not unmount when they do. */
  const showing = useRef({ workspaceId, campaignId });
  showing.current = { workspaceId, campaignId };

  const load = useCallback(async () => {
    const asked = { workspaceId, campaignId };
    const current = () =>
      showing.current.workspaceId === asked.workspaceId &&
      showing.current.campaignId === asked.campaignId;

    try {
      setError(null);
      const next = await api<CallAttemptPage>(
        `/api/workspaces/${workspaceId}/campaigns/${campaignId}/attempts?page=${page}&limit=${PAGE_SIZE}`,
      );
      if (!current()) return;

      setData(next);
    } catch (err) {
      if (!current()) return;
      // Never the backend's own wording: an INTERNAL_ERROR or UPSTREAM_ERROR
      // message is assembled server-side and can quote an upstream response,
      // credential and all. Inherited from before `userMessage` existed.
      setError(userMessage(err, 'Could not load call attempts.'));
    } finally {
      if (current()) setLoading(false);
    }
  }, [api, workspaceId, campaignId, page]);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading && !data) {
    return (
      <div className="flex justify-center py-10 text-[var(--text-faint)]">
        <Loader2 size={18} className="animate-spin" />
      </div>
    );
  }

  /**
   * An error is an error, never an empty list.
   *
   * "This campaign has made no calls" and "we could not find out" are
   * different statements, and only one of them is about the customer's data.
   */
  if (error) {
    return (
      <div
        role="status"
        className="rounded-[var(--radius)] border border-[var(--danger)] px-3.5 py-2.5 text-[13px] text-[var(--danger)]"
      >
        {error}{' '}
        <button type="button" onClick={() => void load()} className="underline underline-offset-2">
          Try again
        </button>
      </div>
    );
  }

  if (!data || data.total === 0) {
    return (
      <p className="rounded-[var(--radius)] border border-[var(--border)] px-3.5 py-2.5 text-[13px] text-[var(--text-faint)]">
        No calls have been placed on this campaign yet.
      </p>
    );
  }

  const pages = Math.max(1, Math.ceil(data.total / data.limit));

  return (
    <div>
      <div className="overflow-x-auto rounded-[var(--radius-lg)] border border-[var(--border)]">
        <table className="w-full min-w-[720px] border-collapse text-[13px]">
          <thead>
            <tr className="border-b border-[var(--border)] text-left text-[12px] text-[var(--text-muted)]">
              <th scope="col" className="px-4 py-2.5 font-medium">Contact</th>
              <th scope="col" className="px-4 py-2.5 font-medium">Attempt</th>
              <th scope="col" className="px-4 py-2.5 font-medium">Status</th>
              {/* Outcome is its own column, never folded into Status. Voicemail
                  is a disposition, and a table showing only Status reports
                  every voicemail as "completed". */}
              <th scope="col" className="px-4 py-2.5 font-medium">Outcome</th>
              <th scope="col" className="px-4 py-2.5 font-medium">Length</th>
              <th scope="col" className="px-4 py-2.5 font-medium">Cost</th>
              <th scope="col" className="px-4 py-2.5 font-medium">Started</th>
            </tr>
          </thead>
          <tbody>
            {data.items.map((attempt) => (
              <tr key={attempt.id} className="border-b border-[var(--border)] last:border-0">
                <td className="px-4 py-2.5">
                  {attempt.contact ? (
                    <>
                      <span className="tabular-nums">{attempt.contact.phone}</span>
                      {attempt.contact.name ? (
                        <span className="ml-2 text-[var(--text-muted)]">{attempt.contact.name}</span>
                      ) : null}
                    </>
                  ) : (
                    <span className="text-[var(--text-faint)]">Not set</span>
                  )}
                </td>
                <td className="px-4 py-2.5 tabular-nums text-[var(--text-muted)]">
                  #{attempt.attempt_no}
                </td>
                <td className="px-4 py-2.5">
                  <span
                    className={
                      attempt.status === 'ABANDONED' ? 'text-[var(--text-muted)]' : undefined
                    }
                  >
                    {STATUS_LABEL[attempt.status]}
                  </span>
                </td>
                <td className="px-4 py-2.5">
                  {/* Free text from whichever carrier placed the call.
                      StatusPill renders an unrecognised value as itself, which
                      is exactly right: the published set grows without this
                      dashboard deploying. */}
                  <StatusPill status={attempt.disposition} />
                  {/* Why, when the pill alone would blame the contact for a
                      dial that never tested their number. The backend wrote
                      the sentence; no code reaches this cell. */}
                  {attempt.failure_reason ? (
                    <p className="mt-1 max-w-[36ch] text-[12.5px] leading-snug text-[var(--text-muted)]">
                      {attempt.failure_reason}
                    </p>
                  ) : null}
                </td>
                <td className="px-4 py-2.5 tabular-nums">
                  {duration(attempt.duration_secs) ?? (
                    <span className="text-[var(--text-faint)]">—</span>
                  )}
                </td>
                <td className="px-4 py-2.5 tabular-nums">
                  {attempt.cost_credits === null ? (
                    <span className="text-[var(--text-faint)]">—</span>
                  ) : attempt.shortfall ? (
                    /* Owed and never taken. Showing the amount alone would
                       tell the reader they had been charged for it. */
                    <span className="text-[var(--danger)]" title="Not charged — you were out of credits">
                      {attempt.cost_credits} unpaid
                    </span>
                  ) : (
                    attempt.cost_credits
                  )}
                </td>
                <td className="px-4 py-2.5 whitespace-nowrap text-[var(--text-muted)]">
                  {attemptTime(attempt.started_at)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Shown because the person reading this feed is the one who can act on
          it — a rejected number is fixed by editing the contact. */}
      {/* Only for rows an older backend sent without their own sentence — a
          row carrying `failure_reason` has already said why, in its cell. */}
      {data.items.some((a) => a.launch_error && !a.failure_reason) ? (
        <p className="mt-2.5 text-[12.5px] text-[var(--text-faint)]">
          Some attempts could not be placed. Rows with no outcome and no length were refused before
          the call was made.
        </p>
      ) : null}

      {pages > 1 ? (
        <div className="mt-3 flex items-center justify-between text-[12.5px]">
          <span className="text-[var(--text-muted)]">
            Page {data.page} of {pages} · {data.total} attempt{data.total === 1 ? '' : 's'}
          </span>
          <span className="flex gap-2">
            <button
              type="button"
              disabled={data.page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="rounded-[var(--radius)] border border-[var(--border)] px-2.5 py-1 disabled:opacity-40"
            >
              Previous
            </button>
            <button
              type="button"
              disabled={data.page >= pages}
              onClick={() => setPage((p) => p + 1)}
              className="rounded-[var(--radius)] border border-[var(--border)] px-2.5 py-1 disabled:opacity-40"
            >
              Next
            </button>
          </span>
        </div>
      ) : null}
    </div>
  );
}
