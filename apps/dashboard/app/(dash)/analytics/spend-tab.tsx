'use client';

import { Coins, PhoneCall, Target, TrendingUp } from 'lucide-react';
import { MetricTile } from '@/components/analytics/metric-tile';
import { ChartCard } from '@/components/analytics/chart-card';
import { TimelineBars } from '@/components/analytics/timeline-bars';
import type { LeadSpendPayload } from '@/lib/types';

/**
 * What the leads cost.
 *
 * Every figure here is null when there is nothing to divide by, and a null
 * renders as an em dash. A `0` under a credits heading reads as "these calls
 * were free", which is a different and false claim from "nothing was
 * charged".
 */
export function SpendTab({ data }: { data: LeadSpendPayload }) {
  const {
    metered,
    totalSpend,
    costPerConnectedLead,
    costPerGoalLead,
    costPerInterestedLead,
    timeline,
  } = data;

  if (!metered) {
    return (
      <div className="rounded-[var(--radius-lg)] border border-dashed border-[var(--border-strong)] px-5 py-12 text-center">
        <p className="text-[13.5px] font-medium">Calling is not billed on this deployment</p>
        <p className="mx-auto mt-1 max-w-[52ch] text-[13px] text-[var(--text-muted)]">
          There is no per-minute charge for these calls, so there is no spend to report.
        </p>
      </div>
    );
  }

  /*
    Credits are decimal strings on the wire and are parsed to a number ONLY
    for a bar's height. `display` carries the original string, so the figure
    a reader actually sees — in the tooltip and in the accessible table — is
    the one the backend sent rather than a round trip through a float.
  */
  const points = timeline.map((point) => ({
    date: point.date,
    value: Number(point.credits),
    display: point.credits,
  }));

  const spent = timeline.some((point) => Number(point.credits) > 0);

  return (
    <>
      <div className="mb-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <MetricTile
          label="Total spend"
          icon={Coins}
          accent="var(--chart-4)"
          value={totalSpend}
          note={
            totalSpend === null
              ? 'No charges in this range'
              : // `!= null`, loosely, and that is deliberate: this dashboard
                // deploys on Vercel ahead of the backend on Render, so an
                // older payload carries `undefined` here rather than `null`,
                // and a strict check would have rendered
                // "… dialling, undefined answering" for the length of the gap.
                data.inboundSpend != null
                ? // Both halves named the moment there IS an inbound half. The
                  // cost-per-lead tiles beside this one divide only the
                  // outbound spend, so a total that silently covered both
                  // would not reconcile against them.
                  `${data.outboundSpend ?? '0'} dialling, ${data.inboundSpend} answering`
                : 'Credits charged for these calls'
          }
        />
        <MetricTile
          label="Cost per connected lead"
          icon={PhoneCall}
          accent="var(--chart-6)"
          value={costPerConnectedLead}
          // Spending less per lead is doing better, but the arrow is left
          // neutral: a cost that fell because fewer people answered is not
          // an improvement, and this page cannot tell the two apart.
          deltaTone="neutral"
          note={costPerConnectedLead === null ? 'No leads were reached' : undefined}
        />
        <MetricTile
          label="Cost per goal achieved"
          icon={Target}
          accent="var(--chart-3)"
          value={costPerGoalLead}
          deltaTone="neutral"
          note={costPerGoalLead === null ? 'No lead met a goal in this range' : undefined}
        />
        <MetricTile
          label="Cost per interested lead"
          icon={TrendingUp}
          accent="var(--chart-2)"
          value={costPerInterestedLead}
          deltaTone="neutral"
          note={
            costPerInterestedLead === null
              ? 'No campaign in this view marks a bucket as won'
              : undefined
          }
        />
      </div>

      <ChartCard
        title="Spend over time"
        subtitle="Credits charged per day, by the day the call was placed"
        note="Days are UTC days, and a charge is counted on its call's day rather than the day the charge settled."
      >
        {spent ? (
          <TimelineBars points={points} label="Credits per day" unit="Credits" />
        ) : (
          <p className="rounded-[var(--radius)] border border-dashed border-[var(--border-strong)] px-3.5 py-8 text-center text-[13px] text-[var(--text-muted)]">
            Nothing was charged in this range.
          </p>
        )}
      </ChartCard>
    </>
  );
}
