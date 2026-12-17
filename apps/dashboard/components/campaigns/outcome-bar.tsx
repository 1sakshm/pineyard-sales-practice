import { DISPOSITION_TIERS, TIER_LABEL, type DispositionTier } from '@/lib/campaigns/presentation';
import type { CampaignOutcomes } from '@/lib/types';

/**
 * How a campaign's contacts landed, as one bar.
 *
 * The four `outcomes` numbers **partition** the roster, which is what makes
 * them drawable as a single bar rather than as four unrelated figures. Three
 * rules keep the drawing honest:
 *
 * - **the bar never speaks alone.** Either a legend of word + count sits under
 *   it, or the caller passes a one-line summary — the prop type refuses both
 *   being left out, because a coloured bar with no words is a chart a
 *   colour-blind reader cannot read and a screen-reader user cannot reach;
 * - **adjacent tiers never share an edge.** A 2px gap between segments, so
 *   green meeting amber reads as two blocks rather than as one gradient;
 * - **a settled contact is never drawn as undialed.** An outcome outside the
 *   nine, or none at all, gets its own segment saying exactly that. Folding it
 *   into the pale remainder would report somebody who was called as somebody
 *   who was not.
 */

export interface OutcomeSegment {
  key: string;
  label: string;
  count: number;
  /** The fill token, for the bar segment and the legend dot. */
  fill: string;
  /** Pale fills need an edge, or the bar looks like it stopped drawing. */
  ring?: boolean;
}

const TIER_FILL: Record<DispositionTier, string> = {
  reached: 'var(--outcome-reached)',
  'no-conversation': 'var(--outcome-none)',
  blocked: 'var(--outcome-blocked)',
};

/**
 * The segments, in the order a campaign moves through them: settled outcomes
 * first, then what is happening now, then what has not been touched.
 *
 * Zero-count segments are dropped rather than drawn at zero width — a
 * zero-width segment still costs a 2px gap, so four of them shift a bar that
 * has one real value.
 */
/** Contacts whose journey is over: every recorded outcome, plus the ones
 *  nothing recorded an outcome for. Both were called, which is what makes this
 *  the denominator for "of dialed". */
export function settledOf(outcomes: CampaignOutcomes): number {
  const dispositions = outcomes.dispositions ?? {};

  return (
    Object.values(dispositions).reduce((sum, count) => sum + (count ?? 0), 0) +
    (outcomes.settledUnknown ?? 0)
  );
}

/**
 * Both surfaces read the aggregate the backend partitions, so the remainder is
 * named once here.
 *
 * The Overview used to rebuild these four from `/stats` and had to call the
 * remainder *waiting to be called*: `/stats` reports statuses only, so a
 * contact cooling down between retries landed in it — and, still carrying the
 * outcome of its failed dial, in a disposition bucket as well. The aggregate's
 * `undialed` is fresh PENDING only, which is exactly *not dialed yet*.
 */
export function outcomeSegments(outcomes: CampaignOutcomes): OutcomeSegment[] {
  const dispositions = outcomes.dispositions ?? {};

  const counted = (tier: DispositionTier) =>
    DISPOSITION_TIERS[tier].reduce((sum, key) => sum + (dispositions[key] ?? 0), 0);

  // Anything the platform reported that this build has no tier for. Counted
  // rather than dropped: a tenth disposition is expected, and losing it would
  // make the bar quietly stop summing to the roster.
  const tiered = new Set(Object.values(DISPOSITION_TIERS).flat());
  const untiered = Object.entries(dispositions)
    .filter(([key]) => !tiered.has(key))
    .reduce((sum, [, value]) => sum + (value ?? 0), 0);

  const notRecorded = (outcomes.settledUnknown ?? 0) + untiered;

  return [
    { key: 'reached', label: TIER_LABEL.reached, count: counted('reached'), fill: TIER_FILL.reached },
    {
      key: 'no-conversation',
      label: TIER_LABEL['no-conversation'],
      count: counted('no-conversation'),
      fill: TIER_FILL['no-conversation'],
    },
    { key: 'blocked', label: TIER_LABEL.blocked, count: counted('blocked'), fill: TIER_FILL.blocked },
    {
      key: 'in-flight',
      label: 'In flight',
      count: outcomes.inFlight ?? 0,
      fill: 'var(--outcome-flight)',
    },
    {
      key: 'not-recorded',
      label: 'Outcome not recorded',
      count: notRecorded,
      fill: 'var(--outcome-undialed-ring)',
    },
    {
      key: 'undialed',
      label: 'Not dialed yet',
      // Clamped: counters move one at a time and a read can land between two
      // of them, and a negative remainder would flip the bar inside out.
      count: Math.max(0, outcomes.undialed ?? 0),
      fill: 'var(--outcome-undialed)',
      ring: true,
    },
  ].filter((segment) => segment.count > 0);
}

/** What the bar says, as a sentence — the accessible name, not a note that a
 *  chart exists. */
export function outcomeSentence(segments: OutcomeSegment[], total: number): string {
  if (segments.length === 0) return 'No contacts on this campaign yet.';

  const parts = segments.map(
    (segment) => `${segment.count} ${segment.label.toLowerCase()}`,
  );

  return `${parts.join(', ')} — of ${total} contact${total === 1 ? '' : 's'}.`;
}

type Labelling =
  // The full treatment: one legend row per non-empty tier, word and count.
  | { legend: true; summary?: never }
  // The compact one, for a table cell where a legend is rendered once for the
  // whole column. Required, so the bar cannot end up with neither.
  | { legend?: false; summary: string };

export type OutcomeBarProps = {
  outcomes: CampaignOutcomes;
  /** The roster, for the sentence. Segment widths come from the counts. */
  total: number;
  height?: 'default' | 'compact';
} & Labelling;

export function OutcomeBar({
  outcomes,
  total,
  height = 'default',
  ...labelling
}: OutcomeBarProps) {
  const segments = outcomeSegments(outcomes);

  return (
    <div>
      <div
        role="img"
        aria-label={outcomeSentence(segments, total)}
        className={`flex w-full gap-[2px] overflow-hidden rounded-full ${
          height === 'compact' ? 'h-1.5' : 'h-2'
        }`}
      >
        {segments.length === 0 ? (
          <span
            className="w-full rounded-full ring-1 ring-inset ring-[var(--outcome-undialed-ring)]"
            style={{ background: 'var(--outcome-undialed)' }}
          />
        ) : (
          segments.map((segment) => (
            <span
              key={segment.key}
              // Grown by count, so the bar is the proportion rather than a
              // rounded percentage that does not add up to the whole.
              style={{ flexGrow: segment.count, background: segment.fill }}
              className={`min-w-[3px] rounded-full ${
                segment.ring ? 'ring-1 ring-inset ring-[var(--outcome-undialed-ring)]' : ''
              }`}
            />
          ))
        )}
      </div>

      {labelling.legend ? (
        <ul className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1.5 text-[12.5px]">
          {segments.map((segment) => (
            <li key={segment.key} className="flex items-center gap-1.5">
              <span
                aria-hidden
                className={`h-2 w-2 shrink-0 rounded-full ${
                  segment.ring ? 'ring-1 ring-inset ring-[var(--outcome-undialed-ring)]' : ''
                }`}
                style={{ background: segment.fill }}
              />
              <span className="text-[var(--text-muted)]">{segment.label}</span>
              <span className="font-medium tabular-nums">{segment.count}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-1.5 text-[12.5px] text-[var(--text-muted)]">{labelling.summary}</p>
      )}
    </div>
  );
}
