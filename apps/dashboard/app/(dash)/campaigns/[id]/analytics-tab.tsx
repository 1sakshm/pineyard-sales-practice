'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useApi } from '@/lib/api';
import { routeNotServed, userMessage } from '@/lib/errors';
import type { CampaignInsights } from '@/lib/types';
import { Button } from '@/components/ui/primitives';
import { ActionListsSection } from '@/components/campaign-insights/action-lists-section';
import { CohortsSection } from '@/components/campaign-insights/cohorts-section';
import { clock, safeZone } from '@/components/campaign-insights/format';
import { FreshnessBanner } from '@/components/campaign-insights/freshness';
import { FunnelSection } from '@/components/campaign-insights/funnel-section';
import { ReportToc } from '@/components/campaign-insights/report-toc';
import { RetrySection } from '@/components/campaign-insights/retry-section';
import { SegmentsSection } from '@/components/campaign-insights/segments-section';
import { SendSummaryButton } from '@/components/campaign-insights/send-summary';
import { SignalsSection } from '@/components/campaign-insights/signals-section';
import { SummarySection } from '@/components/campaign-insights/summary-section';
import { VoiceSection } from '@/components/campaign-insights/voice-section';

/** The report moves on the order of a call's length; a faster refresh redraws the same numbers. */
const POLL_MS = 30_000;

/** The query a report was read for. */
interface View {
  segmentA: string | null;
  segmentB: string | null;
  category: string | null;
}

/**
 * How one outbound (or BOTH) campaign is doing: the eight-section report over
 * `GET .../campaigns/:id/insights`.
 *
 * Every field on the payload is optional, because this dashboard deploys
 * ahead of the backend that serves it. A section the server does not send yet
 * says so in words; nothing absent is ever drawn as a zero.
 *
 * The three query parameters — two segment fields and a retry category — are
 * held here rather than in the URL: the detail page owns `?tab=`, and nobody
 * links to a retry-ladder category.
 */
export function AnalyticsTab({
  workspaceId,
  campaignId,
  canEdit,
}: {
  workspaceId: string;
  campaignId: string;
  /** Kept for the page's call site; the header's export menu names files now. */
  campaignName?: string;
  /** ADMIN. Decides whether "Send day-end summary now" is offered, and whether Summary links Settings. */
  canEdit: boolean;
}) {
  const api = useApi();

  const [segmentA, setSegmentA] = useState<string | null>(null);
  const [segmentB, setSegmentB] = useState<string | null>(null);
  const [category, setCategory] = useState<string | null>(null);

  const query = useMemo(() => {
    const q = new URLSearchParams();
    if (segmentA) q.set('segmentA', segmentA);
    if (segmentB) q.set('segmentB', segmentB);
    if (category) q.set('category', category);
    return q.toString();
  }, [segmentA, segmentB, category]);

  /**
   * The workspace, campaign and query a response must still be for. All
   * three: a slow read for the category the reader has since changed would
   * otherwise paint its ladder under the new category's name.
   */
  const base = `${workspaceId}/${campaignId}`;
  const token = `${base}?${query}`;
  const current = useRef(token);
  current.current = token;

  /**
   * Every read is numbered, and a response older than one already applied is
   * dropped. The token check alone lets two reads of the SAME view land out
   * of order — a poll that stalls behind a newer refresh would otherwise
   * repaint the older figures over the newer ones.
   */
  const issued = useRef(0);
  const applied = useRef(0);

  const [shown, setShown] = useState<{ base: string; token: string; view: View; data: CampaignInsights } | null>(
    null,
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ token: string; message: string } | null>(null);
  /** The backend does not serve the insights route at all. Retrying or
   *  polling a route that is not there cannot help, so both stop. */
  const [unserved, setUnserved] = useState(false);

  const load = useCallback(async () => {
    const requested = `${workspaceId}/${campaignId}?${query}`;
    const view: View = { segmentA, segmentB, category };
    const seq = ++issued.current;
    const stale = () => current.current !== requested || seq < applied.current;
    try {
      const result = await api<CampaignInsights>(
        `/api/workspaces/${workspaceId}/campaigns/${campaignId}/insights${query ? `?${query}` : ''}`,
      );
      if (stale()) return;
      applied.current = seq;
      setShown({ base: `${workspaceId}/${campaignId}`, token: requested, view, data: result ?? {} });
      setError(null);
    } catch (err) {
      if (stale()) return;
      applied.current = seq;
      if (routeNotServed(err)) {
        setUnserved(true);
        return;
      }
      // The report on screen stays either way. A failed refresh of the same
      // view says its figures may be stale; a failed read for a new view puts
      // an error in place of the section the new choice scopes, and leaves
      // the rest — and the picker — so the reader can retry or pick back.
      setError({ token: requested, message: userMessage(err, 'Analytics for this campaign could not be loaded.') });
    } finally {
      if (current.current === requested) setLoading(false);
    }
  }, [api, workspaceId, campaignId, query, segmentA, segmentB, category]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (unserved) return;
    const tick = () => {
      if (document.visibilityState === 'visible') void load();
    };
    const timer = setInterval(tick, POLL_MS);
    // A hidden tab has nobody to show. It refreshes on the way back.
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [load, unserved]);

  const retry = () => {
    setLoading(true);
    setError(null);
    void load();
  };

  if (unserved) {
    // A fact about the server, never "could not be loaded" with a retry that
    // would ask the same missing route again.
    return (
      <div className="rounded-[var(--radius-lg)] border border-dashed border-[var(--border-strong)] px-5 py-10 text-center">
        <p className="text-[13.5px] text-[var(--text-muted)]">Analytics for this campaign need a newer server.</p>
      </div>
    );
  }

  // Another campaign's report is never shown under this one, whatever state
  // the read for this one is in.
  const report = shown && shown.base === base ? shown : null;

  if (!report) {
    if (loading || !error || error.token !== token) {
      return (
        <div className="flex justify-center py-16 text-[var(--text-faint)]">
          <Loader2 size={18} className="animate-spin motion-reduce:animate-none" aria-label="Loading analytics" />
        </div>
      );
    }
    return (
      <div role="status" className="rounded-[var(--radius-lg)] border border-[var(--danger)] px-5 py-6 text-center">
        <p className="text-[13.5px] text-[var(--danger)]">{error.message}</p>
        <Button className="mt-3" onClick={retry}>
          Try again
        </Button>
      </div>
    );
  }

  const onScreen = report.token === token;
  // The refresh of the view on screen failed: the figures may be stale.
  const staleRefresh = error !== null && error.token === report.token;
  // The read for the view the pickers now name failed.
  const viewFailure = !onScreen && error !== null && error.token === token ? { message: error.message, onRetry: retry } : null;
  const segmentsMoved = report.view.segmentA !== segmentA || report.view.segmentB !== segmentB;
  const categoryMoved = report.view.category !== category;

  const data = report.data;
  const zone = safeZone(data.timezone);
  const tiers = data.tiers ?? [];
  const bucketed = (data.bucketKey ?? null) !== null;
  const kpis = data.kpis ?? null;
  const cohortRows = data.cohorts?.rows ?? null;
  const updated = clock(data.generatedAt, zone);
  const empty = kpis !== null && kpis.leads === 0;

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <p className="pt-1.5 text-[12px] text-[var(--text-faint)]">
          {updated ? `Updated ${updated}` : 'Live'} · refreshes every 30 seconds
          {staleRefresh ? (
            <span className="text-[var(--danger)]"> · the last refresh failed, so these figures may be stale</span>
          ) : null}
        </p>
        {canEdit ? <SendSummaryButton workspaceId={workspaceId} campaignId={campaignId} zone={zone} /> : null}
      </div>

      {data.freshness ? <FreshnessBanner campaignId={campaignId} freshness={data.freshness} /> : null}

      {empty ? (
        <div className="rounded-[var(--radius-lg)] border border-dashed border-[var(--border-strong)] px-5 py-10 text-center">
          <p className="text-[13.5px] font-medium">No leads in this campaign yet</p>
          <p className="mx-auto mt-1 max-w-[52ch] text-[13px] text-[var(--text-muted)]">
            The report fills in once contacts are uploaded and the campaign starts dialling.
          </p>
        </div>
      ) : (
        <>
          <ReportToc />
          <div className="flex flex-col gap-3.5">
            <SummarySection
              kpis={kpis}
              tiers={tiers}
              bucketed={bucketed}
              uploadDays={cohortRows ? cohortRows.filter((r) => r.date !== null).length : null}
              importedHistory={cohortRows ? cohortRows.some((r) => r.date === null) : false}
              campaignId={campaignId}
              canEdit={canEdit}
            />
            <FunnelSection
              stages={
                data.funnel
                  ? bucketed
                    ? data.funnel
                    : data.funnel.filter((s) => s.key !== 'won' && s.key !== 'top_tier')
                  : null
              }
            />
            <CohortsSection cohorts={data.cohorts ?? null} days={data.days ?? null} bucketed={bucketed} />
            <SegmentsSection
              segments={data.segments ?? null}
              bucketed={bucketed}
              fieldA={segmentA}
              fieldB={segmentB}
              onPickA={setSegmentA}
              onPickB={setSegmentB}
              pending={segmentsMoved && !viewFailure}
              failure={segmentsMoved ? viewFailure : null}
            />
            <VoiceSection voice={data.voice ?? null} tiers={tiers} bucketed={bucketed} />
            <RetrySection
              retry={data.retry ?? null}
              tiers={tiers}
              bucketed={bucketed}
              timezone={data.timezone ?? null}
              category={category}
              onPickCategory={setCategory}
              pending={categoryMoved && !viewFailure}
              failure={categoryMoved ? viewFailure : null}
            />
            <SignalsSection signals={data.signals ?? null} tiers={tiers} bucketed={bucketed} />
            <ActionListsSection lists={data.actionLists ?? null} tiers={tiers} bucketed={bucketed} zone={zone} />
          </div>
        </>
      )}
    </div>
  );
}
