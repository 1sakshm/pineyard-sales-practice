'use client';

import { CircleCheck, Flame, PhoneCall, Users } from 'lucide-react';
import { MetricTile } from '@/components/analytics/metric-tile';
import { ChartCard } from '@/components/analytics/chart-card';
import { CategoryBars } from '@/components/analytics/category-bars';
import { Donut, type DonutSegment } from '@/components/analytics/donut';
import { MAX_SLOTS, formatShare, share, slotColor } from '@/lib/analytics-palette';
import type { LeadOutcomePayload } from '@/lib/types';

/**
 * A rate as a percentage, or null.
 *
 * Through `formatShare`, which is the one place the rounding rule lives.
 * `Math.round` alone printed `0%` above a note reading "1 of 400 reached" —
 * a contradiction on the page's largest numeral, and exactly what
 * `formatShare`'s `<1%` and `>99%` arms exist to prevent. Every other share
 * on this page already went through it; the three biggest figures did not.
 */
const percent = (rate: number | null): string | null =>
  rate === null ? null : formatShare(rate * 100);

/**
 * How the leads this workspace called turned out.
 *
 * Every ring and bar below the tiles is drawn over `population` — the leads
 * an attempt actually reached — which is a **smaller set than the tiles
 * above them**. That is deliberate and matches the reference product: a lead
 * nobody spoke to has no interest level, no qualification and no goal
 * verdict, so putting it in a ring would draw "we never reached them" as a
 * slice of how the conversations went. Every card prints its own total so
 * the difference is stated rather than discovered by subtraction.
 */
export function OutcomeTab({ data }: { data: LeadOutcomePayload }) {
  const { totals, population, leadState, goal, qualification, interest } = data;

  const qualificationSegments: DonutSegment[] = [
    { id: 'qualified', label: 'Qualified', count: qualification.qualified, color: slotColor(5) },
    {
      id: 'not-qualified',
      label: 'Not qualified',
      count: qualification.notQualified,
      color: slotColor(7),
    },
    {
      id: 'in-progress',
      label: 'In progress',
      count: qualification.inProgress,
      color: slotColor(1),
    },
    {
      id: 'not-evaluated',
      label: 'Not evaluated',
      count: qualification.notEvaluated,
      color: 'var(--chart-none)',
    },
  ];

  /*
    The pooled ring's segments, and the tail folded into one.

    `interest.bucketed` is complete while `interest.buckets` is capped, so
    the remainder is exactly the leads in buckets too small to draw — which
    is a real "Other" rather than an invented one, and holds even where a
    single campaign was itself truncated.
  */
  const shown = interest.buckets.reduce((sum, bucket) => sum + bucket.count, 0);
  const otherCount = Math.max(0, interest.bucketed - shown);

  /*
    Only the first `MAX_SLOTS` buckets get a hue; the rest fold into the same
    "Other answers" segment the uncharted tail already uses.

    `slotColor` returns `CHART_OTHER` past the eighth slot, and `CHART_OTHER`
    is `var(--chart-track)` — the colour the donut paints its EMPTY background
    in. So a workspace with a dozen distinct answers drew eight coloured
    slices and one large pale arc that read as "the rest of the ring is
    empty", beside a legend where five rows shared one grey dot and the dot
    identified nothing. The palette's own doc-comment describes this fold
    ("past this the tail folds into one neutral segment that names how many
    things it stands for") and nothing performed it.
  */
  const charted = interest.buckets.slice(0, MAX_SLOTS);
  const uncharted = interest.buckets
    .slice(MAX_SLOTS)
    .reduce((sum, bucket) => sum + bucket.count, 0);
  const otherTotal = otherCount + uncharted;

  const interestSegments: DonutSegment[] = [
    ...charted.map((bucket, index) => ({
      id: bucket.name,
      label: bucket.name,
      count: bucket.count,
      color: slotColor(index),
    })),
    ...(otherTotal > 0
      ? [
          {
            id: '__other__',
            label: 'Other answers',
            count: otherTotal,
            color: 'var(--chart-none)',
          },
        ]
      : []),
  ];

  return (
    <>
      <div className="mb-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <MetricTile
          label="Leads attempted"
          icon={Users}
          accent="var(--chart-1)"
          value={totals.attemptedLeads.toLocaleString()}
          note="People dialled at least once, not calls placed"
        />
        <MetricTile
          label="Leads connected"
          icon={PhoneCall}
          accent="var(--chart-6)"
          value={totals.connectedLeads.toLocaleString()}
          note={
            totals.connectivity === null
              ? 'Nothing was dialled in this range'
              : `${percent(totals.connectivity)} of those attempted`
          }
        />
        <MetricTile
          label="Goal achieved"
          icon={CircleCheck}
          accent="var(--chart-3)"
          // Null, never "0%". A rate with no denominator does not exist; a
          // zero asserts we spoke to people and finished with none of them.
          value={percent(totals.goalAchievedRate)}
          note={
            totals.goalAchievedRate === null
              ? 'No leads reached, so there is nothing to measure'
              : `${goal.yes.toLocaleString()} of ${population.toLocaleString()} reached`
          }
        />
        <MetricTile
          label="Interested leads"
          icon={Flame}
          accent="var(--chart-2)"
          value={
            interest.bucketed === 0 ? null : formatShare(share(interest.won, interest.bucketed))
          }
          note={
            interest.distinctKeys === 0
              ? 'No campaign in this view sorts its leads'
              : `${interest.won.toLocaleString()} of ${interest.bucketed.toLocaleString()} sorted leads`
          }
        />
      </div>

      <div className="mb-5 grid gap-4 lg:grid-cols-2">
        <ChartCard
          title="Lead state"
          subtitle="Where each reached lead's journey stands"
          total={population}
          totalLabel="Leads reached"
        >
          <CategoryBars
            title="Lead state"
            categories={[
              {
                id: 'completed',
                label: 'Completed',
                count: leadState.completed,
                color: slotColor(0),
              },
              { id: 'active', label: 'Active', count: leadState.active, color: slotColor(5) },
            ]}
          />
        </ChartCard>

        <ChartCard
          title="Goal achieved"
          subtitle="Whether the campaign's goal was met"
          total={population}
          totalLabel="Leads reached"
          note={
            goal.notEvaluated > 0
              ? `${goal.notEvaluated.toLocaleString()} not evaluated — either the campaign has no goal, or the lead has not settled. Neither is a missed goal.`
              : null
          }
        >
          <CategoryBars
            title="Goal achieved"
            categories={[
              { id: 'yes', label: 'Yes', count: goal.yes, color: slotColor(5) },
              { id: 'no', label: 'No', count: goal.no, color: slotColor(7) },
              {
                id: 'not-evaluated',
                label: 'Not evaluated',
                count: goal.notEvaluated,
                color: 'var(--chart-none)',
              },
            ]}
          />
        </ChartCard>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <ChartCard
          title="Lead qualification"
          subtitle="Derived from the goal verdict and where the lead stands"
          total={population}
          totalLabel="Leads reached"
        >
          <Donut
            segments={qualificationSegments}
            total={population}
            centerLabel={population === 1 ? 'lead' : 'leads'}
            title="How reached leads qualified"
            emptyNote="No leads were reached in this range."
          />
        </ChartCard>

        <ChartCard
          title="Lead interest"
          subtitle="How each campaign's own extracted answer sorted its leads"
          total={interest.bucketed}
          totalLabel="Sorted leads"
          /*
            The caption that makes the pooling legible.

            These values come from per-campaign extraction keys, so with more
            than one key in view the ring adds answers to different
            questions. That is the decision this page was built to, and the
            only thing that keeps it honest is saying so here.
          */
          note={
            interest.distinctKeys === 0 ? null : (
              <>
                {interest.distinctKeys > 1 ? (
                  <p>
                    Pooled across <strong>{interest.distinctKeys} different extraction keys</strong>{' '}
                    ({interest.keys.join(', ')}). Campaigns sort on their own key, so these answers
                    come from different questions — filter to one campaign for a single-key
                    reading.
                  </p>
                ) : (
                  <p>Sorted on {interest.keys[0]}.</p>
                )}
                {interest.truncated ? (
                  <p className="mt-1">
                    More distinct answers than can be charted; the rest are folded into{' '}
                    <em>Other answers</em>.
                  </p>
                ) : null}
              </>
            )
          }
        >
          <Donut
            segments={interestSegments}
            total={interest.bucketed}
            centerLabel={interest.bucketed === 1 ? 'lead' : 'leads'}
            title="How leads sorted by interest"
            emptyNote={
              interest.distinctKeys === 0
                ? 'No campaign in this view sorts its leads. Set a lead bucket key on a campaign to sort them here.'
                : 'No leads have a sorted answer in this range.'
            }
          />
        </ChartCard>
      </div>
    </>
  );
}
