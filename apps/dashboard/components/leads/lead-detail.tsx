'use client';

import type { InsightTier, LeadDetail, LeadRow } from '@/lib/types';
import { duration } from '@/lib/format';
import { Button } from '@/components/ui/primitives';
import { TierBadge } from '@/components/campaigns/tier-badge';
import { CallLogDetailPanel } from '@/components/call-log/call-log-detail-panel';
import {
  creditsText,
  latestWhatsapp,
  shortDate,
  statusMixText,
  tierKey,
  wasReached,
  whatsappLine,
} from './format';

/** What a lead's detail is doing: fetched once per lead, on its first open. */
export type LeadDetailState =
  | { status: 'loading' }
  | { status: 'ready'; data: LeadDetail }
  | { status: 'error'; message: string };

function Dash() {
  return <span className="text-[var(--text-faint)]">–</span>;
}

/**
 * One lead, opened: who they are and what calling them cost on the left, and
 * the best call's summary, recording and transcript on the right.
 *
 * The left half renders from the row as soon as the row is open — phone,
 * bucket, attempts and the longest call are all already in hand — and only
 * the figures that live on the detail wait for it. A lead the reader opens
 * should never be a spinner where its own phone number was a moment ago.
 */
export function LeadDetailView({
  workspaceId,
  row,
  tiers,
  state,
  onRetry,
}: {
  workspaceId: string;
  row: LeadRow;
  tiers: readonly Pick<InsightTier, 'key'>[];
  state: LeadDetailState | undefined;
  onRetry: () => void;
}) {
  const detail = state?.status === 'ready' ? state.data : null;
  const loading = !state || state.status === 'loading';
  const pending = loading ? <span className="text-[var(--text-faint)]">…</span> : <Dash />;

  const call = detail?.representativeCall ?? null;
  const whatsapp = whatsappLine(latestWhatsapp(row, detail));
  const mix = statusMixText(detail?.statusMix);
  const cost = creditsText(detail?.costCredits);
  const longest = duration(row.longestCallSecs ?? null);
  const enrolled = row.importedHistory ? 'Imported history' : shortDate(row.enrolledAt);
  const tier = row.tier ? { ...row.tier, key: tierKey(row.tier.key) } : null;

  return (
    <div className="grid gap-4 md:grid-cols-[250px_minmax(0,1fr)]">
      <dl className="grid grid-cols-[96px_1fr] content-start gap-x-2.5 gap-y-[5px] text-[12.5px]">
        <dt className="text-[var(--text-faint)]">Phone</dt>
        <dd className="min-w-0 font-mono [overflow-wrap:anywhere]">{row.phone ?? <Dash />}</dd>

        <dt className="text-[var(--text-faint)]">Bucket</dt>
        <dd className="min-w-0">
          <TierBadge tier={tier} tiers={tiers} />
        </dd>

        <dt className="text-[var(--text-faint)]">Attempts</dt>
        <dd className="tabular-nums">{row.attempts ?? <Dash />}</dd>

        <dt className="text-[var(--text-faint)]">Longest call</dt>
        <dd className="tabular-nums">{longest ?? <Dash />}</dd>

        <dt className="text-[var(--text-faint)]">Cost</dt>
        <dd className="tabular-nums">{cost ?? pending}</dd>

        <dt className="text-[var(--text-faint)]">Calls</dt>
        <dd className="min-w-0 [overflow-wrap:anywhere]">{mix ?? pending}</dd>

        <dt className="text-[var(--text-faint)]">Enrolled</dt>
        <dd>{enrolled ?? <Dash />}</dd>

        <dt className="text-[var(--text-faint)]">WhatsApp</dt>
        <dd>{whatsapp ?? <Dash />}</dd>
      </dl>

      <div className="min-w-0">
        {state?.status === 'error' ? (
          <div className="flex flex-wrap items-center gap-3">
            <p role="alert" className="text-[13px] text-[var(--danger)]">
              {state.message}
            </p>
            <Button onClick={onRetry} className="h-8 text-[12.5px]">
              Try again
            </Button>
          </div>
        ) : loading ? (
          <p role="status" className="flex items-center gap-2 py-2 text-[12.5px] text-[var(--text-muted)]">
            <span
              aria-hidden
              className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-[var(--border-strong)] border-t-[var(--accent)]"
            />
            Loading lead detail…
          </p>
        ) : call && wasReached(row, call) ? (
          <CallLogDetailPanel
            workspaceId={workspaceId}
            detail={call}
            summaryLabel="From the best call"
          />
        ) : (
          <p className="text-[13px] text-[var(--text-muted)]">
            {(row.attempts ?? 0) > 0
              ? 'Dialled but never reached, so there is no conversation to show.'
              : 'Not dialled yet.'}
          </p>
        )}
      </div>
    </div>
  );
}
