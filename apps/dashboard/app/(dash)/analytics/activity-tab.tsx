'use client';

import { Clock, Percent, PhoneCall, PhoneIncoming, Users } from 'lucide-react';
import { MetricTile } from '@/components/analytics/metric-tile';
import { ChartCard } from '@/components/analytics/chart-card';
import { CallerIdTable } from '@/components/analytics/caller-id-table';
import { WeeklyHeatmap } from '@/components/analytics/weekly-heatmap';
import { formatShare } from '@/lib/analytics-palette';
import type { LeadActivityPayload } from '@/lib/types';

/**
 * A rate as a percentage, or null.
 *
 * Through `formatShare`, which is where the rounding rule lives: `Math.round`
 * alone renders a real-but-small rate as `0%` and a real-but-not-quite-whole
 * one as `100%`, on the tile a reader believes on sight. Every other share on
 * this page already went through it.
 */
const percent = (rate: number | null): string | null =>
  rate === null ? null : formatShare(rate * 100);

/** `4m 12s` / `42s`, or null. Never `0s` for an unknown duration. */
function duration(seconds: number | null): string | null {
  if (seconds === null) return null;

  const whole = Math.round(seconds);
  const m = Math.floor(whole / 60);
  const s = whole % 60;

  return m > 0 ? `${m}m ${String(s).padStart(2, '0')}s` : `${s}s`;
}

/** How the dialling itself went. */
export function ActivityTab({ data }: { data: LeadActivityPayload }) {
  const { totals, callerIds, weekly, timeZone } = data;

  return (
    <>
      <div className="mb-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <MetricTile
          label="Leads attempted"
          icon={Users}
          accent="var(--chart-1)"
          value={totals.attemptedLeads.toLocaleString()}
          note="People dialled at least once"
        />
        <MetricTile
          label="Leads connected"
          icon={PhoneCall}
          accent="var(--chart-6)"
          value={totals.connectedLeads.toLocaleString()}
          note="Leads an attempt actually reached"
        />
        <MetricTile
          label="Lead connectivity"
          icon={Percent}
          accent="var(--chart-3)"
          value={percent(totals.connectivity)}
          note={
            totals.connectivity === null
              ? 'Nothing was dialled in this range'
              : 'Connected over attempted'
          }
        />
        <MetricTile
          label="Average talk time"
          icon={Clock}
          accent="var(--chart-2)"
          value={duration(totals.avgTalkSecs)}
          // Neither good nor bad on its own: a longer call is a better
          // conversation or a worse one depending on the campaign.
          deltaTone="neutral"
          note={
            totals.avgTalkSecs === null
              ? 'No conversations to measure'
              : 'Per connected call, excluding dials nobody answered'
          }
        />
      </div>

      <div className="mb-5">
        {/*
        The calls this workspace ANSWERED, in their own strip.

        Never folded into the four tiles above: a received call is not a dial,
        so adding it to "Leads attempted" would make connectivity a fraction
        over two populations. Absent, never zeroed, when nothing in scope
        answers calls — a zero would assert that a workspace which answers
        calls took none.
      */}
      {data.inbound ? (
        <section className="mb-5 rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--bg)] px-4 py-3.5">
          <div className="flex items-center gap-2">
            <PhoneIncoming size={14} className="text-[var(--text-muted)]" aria-hidden />
            <h2 className="text-[13px] font-medium">Calls answered</h2>
          </div>
          <p className="mt-0.5 text-[11.5px] text-[var(--text-faint)]">
            Counted separately from the dials above — a received call is not a dial, so the
            connectivity beside it would be a share of two different things.
          </p>
          <dl className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {[
              { label: 'Calls received', value: data.inbound.calls.toLocaleString() },
              { label: 'Distinct callers', value: data.inbound.callers.toLocaleString() },
              {
                label: 'Not yet on a list',
                value: data.inbound.unknownCalls.toLocaleString(),
              },
              {
                label: 'Average talk time',
                value:
                  data.inbound.avgTalkSecs === null
                    ? '—'
                    : `${Math.round(data.inbound.avgTalkSecs)}s`,
              },
            ].map((item) => (
              <div key={item.label}>
                <dt className="text-[11.5px] text-[var(--text-muted)]">{item.label}</dt>
                <dd className="mt-0.5 text-[17px] font-semibold tabular-nums">{item.value}</dd>
              </div>
            ))}
          </dl>
        </section>
      ) : null}

      <ChartCard
          title="Activity by caller ID"
          subtitle="Which of this workspace's numbers are still being picked up"
        >
          <CallerIdTable rows={callerIds} />
        </ChartCard>
      </div>

      <ChartCard
        title="Best time to connect"
        subtitle={`By weekday and hour, in ${timeZone}`}
        note={
          <>
            Hours are <strong>{timeZone}</strong> hours — the zone this browser reports, resolved
            on the server. A call late in the evening falls on that day&rsquo;s local row.
          </>
        }
      >
        <WeeklyHeatmap cells={weekly} />
      </ChartCard>
    </>
  );
}
