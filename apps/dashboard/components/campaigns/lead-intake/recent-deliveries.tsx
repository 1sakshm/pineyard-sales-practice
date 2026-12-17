'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { RefreshCw } from 'lucide-react';
import { useApi } from '@/lib/api';
import { userMessage } from '@/lib/errors';
import { absoluteTime, relativeTime } from '@/lib/format';
import { reasonSentence } from '@/lib/lead-intake/reasons';
import { deliveryCounts, deliverySummary } from '@/lib/lead-intake/deliveries';
import { Button } from '@/components/ui/primitives';
import { TabLoading } from '@/components/agents/tab-state';
import { ReplayRejected } from '@/components/campaigns/lead-intake/replay-rejected';
import type { LeadDelivery, SkipRule } from '@/lib/types';

/**
 * The last twenty requests either door received for this campaign, newest
 * first. It answers "my lead never arrived" without anyone reading logs: a
 * delivery that came in and was turned away says why, and one that never
 * came is simply not here.
 *
 * Its own read and its own failure, so a log that could not be fetched never
 * takes the URL card or the format control down with it — and never renders
 * as "nothing has arrived", which is a claim about the sender a failed request
 * cannot make.
 */

const VIA: Record<string, string> = {
  HOOK: 'Secret URL',
  KEY: 'API key',
  REPLAY: 'Replay',
};

/** How many masked numbers a row prints before saying how many more. */
const PHONES_SHOWN = 3;

/**
 * `…1234`, whatever shape the backend masked it in. Only the last four digits
 * are ever kept, so nothing longer is shown even if more were sent.
 */
export function maskedPhone(value: string): string | null {
  const digits = value.replace(/\D/g, '');
  return digits ? `…${digits.slice(-4)}` : null;
}

export function RecentDeliveries({
  workspaceId,
  campaignId,
  skipRules = [],
  refreshKey = 0,
  heading,
  canReplay = false,
}: {
  /** Offer to replay refused requests. Off on a stopped campaign, which takes no more leads. */
  canReplay?: boolean;
  /** Replaces the plain heading, for an owner that numbers its parts. */
  heading?: ReactNode;
  workspaceId: string;
  campaignId: string;
  /** The saved mapping's rules, so a lone rule can be named when it skips a lead. */
  skipRules?: readonly SkipRule[];
  /** A change re-reads the log: the owner knows a delivery just arrived. */
  refreshKey?: number;
}) {
  const api = useApi();
  const [deliveries, setDeliveries] = useState<LeadDelivery[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const shownRef = useRef(workspaceId);
  shownRef.current = workspaceId;
  /** Only the newest read paints: a slow one must not overwrite a Refresh. */
  const seq = useRef(0);

  const path = `/api/workspaces/${encodeURIComponent(workspaceId)}/campaigns/${encodeURIComponent(campaignId)}/lead-deliveries`;

  const load = useCallback(
    async (guard: () => boolean) => {
      const mine = ++seq.current;
      const current = () => guard() && mine === seq.current;
      setLoading(true);
      setError(null);
      try {
        const data = await api<{ deliveries?: LeadDelivery[] }>(path);
        if (!current()) return;
        setDeliveries(data?.deliveries ?? []);
      } catch (err) {
        if (!current()) return;
        setDeliveries(null);
        setError(userMessage(err, 'The request did not come back with an answer.'));
      } finally {
        if (current()) setLoading(false);
      }
    },
    [api, path],
  );

  useEffect(() => {
    let active = true;
    setDeliveries(null);
    void load(() => active && shownRef.current === workspaceId);
    return () => {
      active = false;
    };
  }, [load, workspaceId]);

  const refresh = () => void load(() => shownRef.current === workspaceId);

  // Only a CHANGE of the key re-reads; the mount effect above covers the
  // first read and a workspace switch, and must not be doubled here.
  const seenRefreshKey = useRef(refreshKey);
  useEffect(() => {
    if (seenRefreshKey.current === refreshKey) return;
    seenRefreshKey.current = refreshKey;
    void load(() => shownRef.current === workspaceId);
  }, [refreshKey, load, workspaceId]);

  return (
    <div>
      <div className="flex items-center justify-between gap-3">
        {heading ?? <h3 className="text-[13px] font-medium">Recent deliveries</h3>}
        <div className="flex items-center gap-1">
          {canReplay ? (
            <ReplayRejected workspaceId={workspaceId} campaignId={campaignId} onReplayed={refresh} />
          ) : null}
          <Button variant="ghost" onClick={refresh} loading={loading && deliveries !== null}>
            {loading && deliveries !== null ? null : <RefreshCw size={13} aria-hidden />}
            Refresh
          </Button>
        </div>
      </div>

      {loading && deliveries === null && !error ? <TabLoading what="deliveries" /> : null}

      {error ? (
        <p role="alert" className="mt-1.5 text-[13px] text-[var(--danger)]">
          Could not load recent deliveries. {error}
        </p>
      ) : null}

      {deliveries && deliveries.length === 0 ? (
        <p className="mt-1.5 max-w-[60ch] text-[13px] text-[var(--text-muted)]">
          Nothing has arrived yet. Each request the secret URL or an API key sends to this
          campaign shows up here, with what became of its leads.
        </p>
      ) : null}

      {deliveries && deliveries.length > 0 ? (
        <div className="mt-2 overflow-x-auto rounded-[var(--radius)] border border-[var(--border)]">
          <table className="w-full min-w-[620px] text-left">
            <thead>
              <tr className="border-b border-[var(--border)] text-[11.5px] font-medium uppercase tracking-[0.07em] text-[var(--text-faint)]">
                <th className="px-3 py-2 font-medium">Received</th>
                <th className="px-3 py-2 font-medium">Via</th>
                <th className="px-3 py-2 font-medium">What happened</th>
              </tr>
            </thead>
            <tbody>
              {deliveries.map((delivery) => (
                <DeliveryRow key={delivery.id} delivery={delivery} skipRules={skipRules} />
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}

function DeliveryRow({ delivery, skipRules }: { delivery: LeadDelivery; skipRules: readonly SkipRule[] }) {
  const phones = (delivery.maskedPhones ?? [])
    .map(maskedPhone)
    .filter((p): p is string => p !== null);
  const more = phones.length - PHONES_SHOWN;
  const summary = deliverySummary(delivery, skipRules);
  // The reason in its own words, unless the summary already is that reason
  // (a request refused whole) or already says it (a skip).
  const reason =
    delivery.firstReason && delivery.firstReason !== 'SKIPPED_BY_RULE'
      ? reasonSentence(delivery.firstReason)
      : null;

  return (
    <tr
      title={deliveryCounts(delivery)}
      className="border-b border-[var(--border)] align-top text-[13px] last:border-b-0"
    >
      <td className="px-3 py-2 whitespace-nowrap text-[var(--text-muted)]">
        <span title={absoluteTime(delivery.receivedAt)}>{relativeTime(delivery.receivedAt)}</span>
      </td>
      <td className="px-3 py-2 whitespace-nowrap">{VIA[delivery.via] ?? delivery.via}</td>
      <td className="px-3 py-2">
        <p className="text-[var(--text)]">{summary}</p>
        {reason && reason !== summary ? <p className="text-[var(--text-muted)]">{reason}</p> : null}
        {phones.length > 0 ? (
          <p className="font-mono text-[12px] text-[var(--text-faint)]">
            {phones.slice(0, PHONES_SHOWN).join(', ')}
            {more > 0 ? <span className="font-sans"> and {more} more</span> : null}
          </p>
        ) : null}
      </td>
    </tr>
  );
}
