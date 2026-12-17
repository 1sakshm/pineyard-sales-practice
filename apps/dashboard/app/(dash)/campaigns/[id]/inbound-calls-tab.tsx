'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useApi } from '@/lib/api';
import { userMessage } from '@/lib/errors';
import { buttonClass } from '@/components/ui/primitives';
import { callOutcomeLabel, dispositionLabel, formatTalkTime } from '@/lib/campaigns/inbound';
import { formatInstant } from '@/lib/campaigns/presentation';
import { formatCredits } from '@/lib/credits';
import type { Campaign, CampaignInboundCall, CampaignInboundCallPage } from '@/lib/types';

/**
 * The calls an inbound campaign received, one row each, newest first.
 *
 * This is the page on which the hundred calls behind a "4 callers" row are
 * visible at all. Each row carries who called, when, how long, what the bot
 * decided, and what it cost — and a link to the call's own page when the
 * platform gave it an id, withheld otherwise rather than offered dead.
 */

const PAGE_SIZE = 50;

export function InboundCallsTab({
  campaign,
  workspaceId,
  page,
  onPage,
  onOpenCall,
}: {
  campaign: Campaign;
  workspaceId: string;
  page: number;
  onPage: (next: number) => void;
  /**
   * Open one call beside this list. The page owns the URL key and the rail;
   * this tab owns knowing which rows have something to open — the same
   * division `onPage` already has.
   */
  onOpenCall: (callId: string) => void;
}) {
  const api = useApi();
  const [data, setData] = useState<CampaignInboundCallPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const campaignId = campaign.id;
  const showing = useRef({ workspaceId, campaignId, page });
  showing.current = { workspaceId, campaignId, page };

  const load = useCallback(async () => {
    const asked = { workspaceId, campaignId, page };
    const current = () =>
      showing.current.workspaceId === asked.workspaceId &&
      showing.current.campaignId === asked.campaignId &&
      showing.current.page === asked.page;

    setLoading(true);
    try {
      const next = await api<CampaignInboundCallPage>(
        `/api/workspaces/${workspaceId}/campaigns/${campaignId}/inbound-calls?limit=${PAGE_SIZE}&page=${page}`,
      );
      if (!current()) return;
      setData(next);
      setError(null);
    } catch (err) {
      if (!current()) return;
      /**
       * `NOT_FOUND` is deliberately absent from the curated codes, so during
       * the window where this app is live and the backend that serves
       * `/inbound-calls` is not, the tab rendered "Could not load the calls."
       * over a Try again that could never succeed. The Overview handles that
       * window gracefully; this says the same thing.
       */
      setError(
        userMessage(err, 'Could not load the calls.', {
          NOT_FOUND: 'Calls received are not available yet for this campaign.',
        }),
      );
    } finally {
      if (current()) setLoading(false);
    }
  }, [api, workspaceId, campaignId, page]);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading && !data) {
    return (
      <p className="flex items-center gap-2 text-[13px] text-[var(--text-muted)]">
        <Loader2 size={14} className="animate-spin" aria-hidden />
        Loading calls…
      </p>
    );
  }

  if (error && !data) {
    return (
      <div
        role="status"
        className="rounded-[var(--radius-lg)] border border-[var(--danger)] px-4 py-3 text-[13px]"
      >
        <p className="text-[var(--danger)]">{error}</p>
        <button type="button" className={`${buttonClass('secondary')} mt-2`} onClick={() => void load()}>
          Try again
        </button>
      </div>
    );
  }

  const items = data?.items ?? [];
  const total = data?.total ?? 0;
  // Off the ENVELOPE, not the request: the backend clamps `limit` and echoes
  // what it actually used, so deriving the page count from what we asked for
  // is right only for as long as the two agree.
  const pageSize = data?.limit || PAGE_SIZE;
  const pages = Math.max(1, Math.ceil(total / pageSize));

  if (items.length === 0) {
    /**
     * "Past the end" and "genuinely empty" are different answers and need
     * different ways out. This used to return before the pager below, so a
     * reader on `?ipage=7` of a three-page list got a sentence and no control
     * at all — no Previous, no way back — and the only escape was editing the
     * address. The roster solved this already; same shape, same words.
     */
    return (
      <div className="py-6 text-center">
        <p className="text-[13.5px] font-medium">
          {total > 0 ? 'No calls on this page' : 'No calls received yet'}
        </p>
        <p className="mx-auto mt-1 max-w-[52ch] text-[13px] text-[var(--text-muted)]">
          {total > 0
            ? 'This list has fewer pages than the address asks for.'
            : 'Calls appear here as soon as somebody rings this campaign’s number.'}
        </p>
        {total > 0 ? (
          <button
            type="button"
            onClick={() => onPage(1)}
            className="mt-4 text-[13px] text-[var(--accent)] hover:underline"
          >
            Back to the first page
          </button>
        ) : null}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <p className="flex items-center gap-2 text-[13px] text-[var(--text-muted)]">
        {total.toLocaleString()} {total === 1 ? 'call' : 'calls'} received, newest first.
        {/* `page` is a prop and advances the moment the reader clicks, while
            `data` is still the previous page — so without this the footer reads
            "Page 2 of 5" under page 1's rows and nothing says why. */}
        {loading ? <Loader2 size={13} className="animate-spin" aria-label="Loading" /> : null}
      </p>

      <div className="overflow-x-auto rounded-[var(--radius-lg)] border border-[var(--border)]">
        <table className="w-full min-w-[46rem] text-[13px]">
          <thead>
            <tr className="border-b border-[var(--border)] bg-[var(--surface)] text-left text-[11.5px] font-medium tracking-[0.06em] text-[var(--text-faint)] uppercase">
              <th scope="col" className="px-3.5 py-2">Caller</th>
              <th scope="col" className="px-3.5 py-2">When</th>
              <th scope="col" className="px-3.5 py-2">Length</th>
              {/* Two columns, because they answer two questions: how the CALL
                  ended (the carrier's disposition) and what the BOT decided
                  (the call note's verdict). Folded into one, a call that rang
                  out — `no_answer` with no verdict at all — rendered as "Not
                  reported", which is less than the row already knows. */}
              <th scope="col" className="px-3.5 py-2">Call</th>
              <th scope="col" className="px-3.5 py-2">Outcome</th>
              <th scope="col" className="px-3.5 py-2 text-right">Credits</th>
              <th scope="col" className="px-3.5 py-2">
                <span className="sr-only">Open</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {items.map((call) => (
              <CallRow key={call.id} call={call} onOpen={onOpenCall} />
            ))}
          </tbody>
        </table>
      </div>

      {pages > 1 ? (
        <nav aria-label="Calls pages" className="flex items-center justify-between text-[13px]">
          <button
            type="button"
            className={buttonClass('secondary')}
            disabled={page <= 1}
            onClick={() => onPage(page - 1)}
          >
            Previous
          </button>
          <span className="text-[var(--text-muted)]">
            Page {page} of {pages}
          </span>
          <button
            type="button"
            className={buttonClass('secondary')}
            disabled={page >= pages}
            onClick={() => onPage(page + 1)}
          >
            Next
          </button>
        </nav>
      ) : null}
    </div>
  );
}

function CallRow({
  call,
  onOpen,
}: {
  call: CampaignInboundCall;
  onOpen: (callId: string) => void;
}) {
  const outcome = callOutcomeLabel(call.callOutcome);
  const disposition = dispositionLabel(call.disposition);

  return (
    <tr className="border-b border-[var(--border)] last:border-0 hover:bg-[var(--surface)]">
      <td className="px-3.5 py-2.5">
        {call.contact?.name ? <p className="font-medium">{call.contact.name}</p> : null}
        <p className="font-mono text-[12.5px] text-[var(--text-muted)]">{call.fromNumber}</p>
      </td>
      <td className="px-3.5 py-2.5 whitespace-nowrap text-[var(--text-muted)]">
        {formatInstant(call.arrivedAt) ?? '—'}
      </td>
      <td className="px-3.5 py-2.5 tabular-nums">
        {/* A call still open has no length; "0s" would say it ended at once. */}
        {call.endedAt ? (formatTalkTime(call.durationSecs) ?? '—') : (
          <span className="text-[var(--text-faint)]">In progress</span>
        )}
      </td>
      <td className="px-3.5 py-2.5 text-[var(--text-muted)]">
        {disposition ?? <span className="text-[var(--text-faint)]">—</span>}
      </td>
      <td className="px-3.5 py-2.5">
        {outcome ?? <span className="text-[var(--text-faint)]">Not reported</span>}
      </td>
      <td className="px-3.5 py-2.5 text-right tabular-nums">
        {/* Null is a call never billed here — the imported history was charged
            on the platform — and a zero would say it was free. */}
        {call.costCredits === null ? (
          <span className="text-[var(--text-faint)]">—</span>
        ) : (
          formatCredits(call.costCredits)
        )}
      </td>
      <td className="px-3.5 py-2.5 text-right">
        {/* A button, not a link to `/calls/:id`.
            Reaching this tab is not free — a campaign, its calls, a page
            number — and navigating away to read one transcript spends all of
            it again on the way back. The call opens in a rail beside the list
            instead, keyed on `?icall=` so the address is still shareable.

            Withheld entirely without an id, and that is the same rule the
            journey's attempt rows hold: the affordance is the promise, and a
            control that can only reach an apology is worse than no control.
            `upstreamCallId` on the wire is the row's `upstreamPhoneCallId` —
            the only id `GET /calls/:id` resolves. */}
        {call.upstreamCallId ? (
          <button
            type="button"
            onClick={() => onOpen(call.upstreamCallId!)}
            className="cursor-pointer text-[12.5px] text-[var(--accent)] hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
          >
            Open call
          </button>
        ) : null}
      </td>
    </tr>
  );
}
