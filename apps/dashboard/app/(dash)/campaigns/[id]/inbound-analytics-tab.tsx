'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Clock, Coins, Download, Loader2, PhoneIncoming, Repeat, Users } from 'lucide-react';
import { useApi } from '@/lib/api';
import { userMessage } from '@/lib/errors';
import { Button } from '@/components/ui/primitives';
import { CustomExportDialog } from '@/components/campaigns/custom-export-dialog';
import { Donut } from '@/components/analytics/donut';
import { LeadBucketsPanel } from '@/components/analytics/lead-buckets-panel';
import { RangePicker } from '@/components/analytics/range-picker';
import { StatTile } from '@/components/analytics/stat-tile';
import { slotColor } from '@/lib/analytics-palette';
import { DEFAULT_DAYS, rangeParams, resolveRange, type PresetDays } from '@/lib/analytics-range';
import { callOutcomeLabel, dispositionLabel, formatTalkTime } from '@/lib/campaigns/inbound';
import type {
  CampaignAnalytics,
  CampaignInboundReport,
  InboundOutcomeCount,
} from '@/lib/types';

/**
 * What a campaign that only ANSWERS has been doing.
 *
 * The tab this replaces is built on `CallAttempt`, which exists only for a call
 * the dialer placed — so every figure it produces for an INBOUND campaign is a
 * truthful zero about dialing that says nothing at all about the calls the
 * campaign actually took. The tab was hidden for exactly that reason; this is
 * what makes it worth showing again.
 *
 * The range lives in component state rather than the query string, matching the
 * outbound tab. **Not** a shared URL key, which an earlier draft of the plan
 * assumed: that tab deliberately keeps its range local, because the detail page
 * already owns `?tab=` and a second parameter written by a child would have to
 * be threaded through the parent's navigation for no gain. Two tabs that
 * disagree about where their range lives is worse than neither being linkable.
 *
 * **`formatTalkTime`, not the outbound tab's `longDuration`.** Both are
 * defensible; what is not defensible is a third spelling of a duration on one
 * product. This one wins here because the Overview strip of the *same campaign*
 * already uses it, so the two tabs an operator switches between cannot
 * disagree about what 18,480 seconds is called — and because it takes `null`
 * natively, which is exactly what an unmeasured average is.
 *
 * **The export here is the custom one.** The two fixed sheets read the dial
 * log and would hand an operator an empty CSV; the custom export walks the
 * inbound calls as well, so it is the one control this tab offers, bounded by
 * the range the picker shows.
 */

/** The verdict's colour, fixed by the verdict and never by its size — a reader
 *  who has learned which hue "asked not to be called" is has learned something
 *  about the breakdown, and assigning by rank would repaint it every week. */
const OUTCOME_SLOT: Record<string, number> = {
  completed: 0,
  incomplete: 1,
  stop: 2,
};

function outcomeSegment(entry: InboundOutcomeCount) {
  return {
    id: entry.outcome ?? 'unknown',
    // `null` is a real bucket and is always drawn: no note at all, or a verdict
    // this build cannot read. Both mean the same thing to a reader — we do not
    // know how it went — and splitting them would put a segment on the chart
    // about our JSON rather than about the calls.
    label: entry.outcome === null ? 'No note' : (callOutcomeLabel(entry.outcome) ?? entry.outcome),
    count: entry.count,
    color: slotColor(entry.outcome === null ? 3 : (OUTCOME_SLOT[entry.outcome] ?? 3)),
  };
}

/** `Rang once` reads; `Rang 1 times` does not. */
function timesLabel(calls: number): string {
  if (calls === 1) return 'Rang once';
  if (calls === 2) return 'Rang twice';

  return `Rang ${calls.toLocaleString()} times`;
}

export function InboundAnalyticsTab({
  workspaceId,
  campaignId,
  campaignName,
  canEdit,
}: {
  workspaceId: string;
  campaignId: string;
  /** Names the custom export's file. */
  campaignName: string;
  /** Whether this reader can configure lead buckets. Decides the panel's CTA. */
  canEdit: boolean;
}) {
  const api = useApi();

  const [days, setDays] = useState<PresetDays>(DEFAULT_DAYS);
  const range = useMemo(() => resolveRange(days), [days]);
  const [exporting, setExporting] = useState(false);

  const [data, setData] = useState<CampaignAnalytics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const query = useMemo(() => new URLSearchParams(rangeParams(range)).toString(), [range]);

  /**
   * The campaign AND the workspace a response must still be for.
   *
   * Both, not just the campaign: this tab is not unmounted on a workspace
   * switch, so the same campaign id under the workspace just left could
   * otherwise paint its numbers under the new one. The pair the outbound tab
   * and the call rail both compare, for the same reason.
   */
  const token = `${workspaceId}/${campaignId}?${query}`;
  const current = useRef(token);
  current.current = token;

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);

    const requested = `${workspaceId}/${campaignId}?${query}`;
    try {
      const result = await api<CampaignAnalytics>(
        `/api/workspaces/${workspaceId}/campaigns/${campaignId}/analytics?${query}`,
      );
      if (current.current !== requested) return;
      setData(result);
    } catch (err) {
      if (current.current !== requested) return;
      // Cleared, not left behind: a stale payload under a fresh error message
      // is exactly "an absence rendered as a measurement".
      setData(null);
      setError(userMessage(err, 'Analytics for this campaign could not be loaded.'));
    } finally {
      if (current.current === requested) setLoading(false);
    }
  }, [api, workspaceId, campaignId, query]);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading) {
    return (
      <div className="flex justify-center py-16 text-[var(--text-faint)]">
        <Loader2 size={18} className="animate-spin" />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div
        role="status"
        className="rounded-[var(--radius-lg)] border border-[var(--danger)] px-5 py-6 text-center"
      >
        <p className="text-[13.5px] text-[var(--danger)]">{error}</p>
        <Button className="mt-3" onClick={() => void load()}>
          Try again
        </Button>
      </div>
    );
  }

  /**
   * Read with `?? null`, never `=== undefined`.
   *
   * An explicit `null` on the wire would fall straight through a strict
   * comparison into the property reads after it — the exact shape that took the
   * campaign page down through the `(dash)` error boundary once already.
   */
  const inbound: CampaignInboundReport | null = data.inbound ?? null;

  return (
    <div className="max-w-[860px]">
      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-3">
        <RangePicker days={days} range={range} onChange={setDays} />
        <Button onClick={() => setExporting(true)}>
          <Download size={14} />
          Custom export
        </Button>
      </div>
      {exporting ? (
        <CustomExportDialog
          workspaceId={workspaceId}
          campaignId={campaignId}
          campaignName={campaignName}
          range={range}
          onClose={() => setExporting(false)}
        />
      ) : null}

      {inbound === null ? (
        /*
          Absent is a fact about the DEPLOY, not about the campaign. This app
          ships on Vercel ahead of Render, so a build that knows about the block
          routinely meets a backend that does not send it — and zeroes here
          would tell an operator their live campaign has answered nobody.
        */
        <p role="status" className="mt-4 text-[13px] text-[var(--text-faint)]">
          Not available — this workspace’s backend does not report inbound analytics yet.
        </p>
      ) : (
        <>
          <p className="mb-5 text-[11.5px] text-[var(--text-faint)]">
            Every figure below covers the range above, by the day each call arrived.
          </p>

          <div className="mb-6 grid grid-cols-2 gap-px overflow-hidden rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--border)] md:grid-cols-3">
            <StatTile
              label="Calls received"
              icon={PhoneIncoming}
              accent="var(--chart-1)"
              value={inbound.calls.toLocaleString()}
              note={
                inbound.unknownCalls > 0
                  ? `${inbound.unknownCalls.toLocaleString()} not yet matched to a contact`
                  : undefined
              }
            />
            <StatTile
              label="Callers"
              icon={Users}
              accent="var(--chart-2)"
              /* Distinct numbers, so a stranger who rang three times is one
                 caller whether or not a settle has enrolled them yet — and
                 SMALLER than the lifetime figure on the Overview strip, which
                 counts everyone who has ever rung. Two questions, both
                 labelled; the note is what keeps them from reading as a bug. */
              value={inbound.callers.toLocaleString()}
              note="distinct numbers in this range"
            />
            <StatTile
              label="Repeat callers"
              icon={Repeat}
              accent="var(--chart-3)"
              value={inbound.repeatCallers.toLocaleString()}
              note="rang more than once"
            />
            <StatTile
              label="Talk time"
              icon={Clock}
              accent="var(--chart-4)"
              value={formatTalkTime(inbound.talkSecs)}
              note="across every call"
            />
            <StatTile
              label="Average call"
              icon={Clock}
              accent="var(--chart-5)"
              /* `null` renders the tile's em dash. Never `0s` — zero seconds is
                 a call that ended the instant it arrived, and this is a call
                 whose length nobody has measured yet. */
              value={formatTalkTime(inbound.avgTalkSecs)}
              note={
                inbound.avgTalkSecs === null
                  ? 'No call has a recorded length yet'
                  : 'over calls that have ended'
              }
            />
            <StatTile
              label="Credits"
              icon={Coins}
              accent="var(--chart-6)"
              /* A zero under a credits heading reads as "these calls were
                 free". The backend sends null rather than 0 for exactly that,
                 and the note carries the meaning instead. */
              value={inbound.creditsSpent}
              note={
                inbound.creditsSpent === null
                  ? 'No charges in this range'
                  : 'charged by Pineyard in this range'
              }
            />
          </div>

          <section className="mb-6 rounded-[var(--radius-lg)] border border-[var(--border)] px-4 py-4">
            <h3 className="mb-3 text-[13px] font-medium">How the conversations went</h3>
            <Donut
              segments={inbound.outcomes.map(outcomeSegment)}
              total={inbound.calls}
              centerLabel={inbound.calls === 1 ? 'call' : 'calls'}
              title="The agent’s own verdict on each call it answered"
              emptyNote="No calls in this range."
            />
          </section>

          <section className="mb-6 rounded-[var(--radius-lg)] border border-[var(--border)] px-4 py-4">
            <h3 className="mb-3 text-[13px] font-medium">Calls per day</h3>
            <InboundDayBars points={inbound.series} />
            <p className="mt-2 text-[11.5px] text-[var(--text-faint)]">
              {/* Grouped on the ARRIVAL, so a call that rings at 23:58 and
                  hangs up at 00:04 is on the first day. Said out loud, because
                  the alternative reading is the one a reader assumes. */}
              Days are {data.timezone} days, by the time the call arrived.
            </p>
          </section>

          <section className="mb-6 rounded-[var(--radius-lg)] border border-[var(--border)] px-4 py-4">
            <h3 className="mb-3 text-[13px] font-medium">How the calls ended</h3>
            {/* The carrier's disposition, beside the agent's verdict rather
                than instead of it: they answer different questions, and a call
                that completed perfectly can still leave the caller's business
                unfinished. */}
            {inbound.dispositions.length > 0 ? (
              <ul className="flex flex-col gap-1.5 text-[12.5px]">
                {inbound.dispositions.map((entry) => (
                  <li
                    key={entry.disposition ?? 'none'}
                    className="flex items-baseline justify-between gap-3 border-b border-[var(--border)] pb-1.5 last:border-0"
                  >
                    <span>
                      {dispositionLabel(entry.disposition) ?? (
                        <span className="text-[var(--text-faint)]">Not reported</span>
                      )}
                    </span>
                    <span className="tabular-nums">{entry.count.toLocaleString()}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-[13px] text-[var(--text-muted)]">
                No calls in this range.
              </p>
            )}
          </section>

          <section className="mb-6 rounded-[var(--radius-lg)] border border-[var(--border)] px-4 py-4">
            <h3 className="mb-3 text-[13px] font-medium">Repeat callers</h3>
            {inbound.callerHistogram.length > 0 ? (
              <CallerHistogram rows={inbound.callerHistogram} />
            ) : (
              // An empty histogram is a campaign nobody rang, not a chart that
              // failed to draw.
              <p className="text-[13px] text-[var(--text-muted)]">
                Nobody has rung this campaign in this range.
              </p>
            )}
          </section>
        </>
      )}

      {/* Kept for an inbound campaign, deliberately. Inbound calls count toward
          the lead buckets and the goal, so this panel is meaningful here and is
          already correct for INBOUND — gating it out would hide a reading the
          backend computes. */}
      <LeadBucketsPanel workspaceId={workspaceId} campaignId={campaignId} canEdit={canEdit} />
    </div>
  );
}

const PLOT_HEIGHT = 120;
const MIN_BAR = 2;

/**
 * Calls per day, one bar each.
 *
 * Its own chart rather than `BarChart`, which splits every bar into connected
 * and not — a split an inbound call has no dial to have made. Passing zeroes
 * into that component would draw every day as entirely unconnected and label
 * the chart with a claim about answer rate that nothing here measures.
 */
function InboundDayBars({ points }: { points: { date: string; calls: number; talkSecs: number }[] }) {
  if (points.length === 0) return null;

  const max = Math.max(...points.map((point) => point.calls));
  const total = points.reduce((sum, point) => sum + point.calls, 0);

  return (
    <div
      role="img"
      aria-label={`${total.toLocaleString()} calls received over ${points.length} days`}
      className="flex items-end gap-[2px] border-b border-[var(--border)]"
      style={{ height: PLOT_HEIGHT + 18 }}
    >
      {points.map((point) => {
        // Guarded rather than divided: `0/0` is NaN and a NaN height collapses
        // the row, so an all-zero range would draw no chart at all.
        const height =
          max === 0 || point.calls === 0
            ? 0
            : Math.max((point.calls / max) * PLOT_HEIGHT, MIN_BAR);

        return (
          <div
            key={point.date}
            // The slot exists whether or not the day has a bar in it, so a
            // quiet range reads as "these days happened and nobody rang"
            // rather than as a chart that failed.
            data-bar-slot
            className="flex min-w-0 flex-1 flex-col items-center justify-end"
            title={`${point.date}: ${point.calls} calls, ${formatTalkTime(point.talkSecs) ?? '0s'} talk time`}
          >
            <span className="flex w-full flex-col justify-end" style={{ maxWidth: 28, height }}>
              {height > 0 ? (
                <span
                  data-bar
                  className="w-full rounded-t-[2px] bg-[var(--chart-1)]"
                  style={{ height }}
                />
              ) : null}
            </span>
          </div>
        );
      })}
    </div>
  );
}

/** How many callers rang how many times — the shape of `DialLadderBars`, since
 *  it is the same question about a different axis. */
function CallerHistogram({ rows }: { rows: { calls: number; callers: number }[] }) {
  const busiest = Math.max(...rows.map((row) => row.callers), 0);

  return (
    <ul className="flex flex-col gap-2">
      {rows.map((row) => {
        const width = busiest === 0 ? 0 : (row.callers / busiest) * 100;

        return (
          <li key={row.calls} className="flex items-center gap-3 text-[12.5px]">
            <span className="w-[104px] shrink-0 text-[var(--text-muted)]">
              {timesLabel(row.calls)}
            </span>
            <span className="h-4 flex-1 overflow-hidden rounded-[4px] bg-[var(--chart-track)]">
              <span
                className="block h-full rounded-[4px] bg-[var(--chart-3)]"
                style={{ width: `${width}%` }}
              />
            </span>
            <span className="w-[56px] shrink-0 text-right tabular-nums">
              {row.callers.toLocaleString()}
              <span className="sr-only"> callers</span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}
