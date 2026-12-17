import { foldTierName } from '@/lib/campaigns/tiers';
import type { CampaignConnect, CampaignLeadBuckets } from '@/lib/types';

/**
 * A campaign as one funnel: added → dialed → connected → qualified → won →
 * the top won bucket.
 *
 * **Built only from numbers the pages already load** — the roster,
 * `outcomes.connect` and the lead-bucket readout — so the funnel can never
 * state a figure the ring or the chips beside it do not. It adds no
 * definition of its own; each stage is one of those numbers, named.
 *
 * Two of its edges are not strict subsets, and the funnel says so rather than
 * hiding it:
 *
 * - `connect` leaves removed contacts out, while the bucket readout counts
 *   them, and on a BOTH campaign a lead reached only by calling in is
 *   bucketed without being "connected" by a dial. So Qualified can exceed
 *   Connected. That stage is marked `exceedsPrevious`, prints no percentage
 *   and no drop-off — a negative drop-off is a number nobody can act on — and
 *   draws no wider than the stage above it.
 * - Every stage is optional through the deploy skew: no `connect` means no
 *   funnel at all, and no bucket readout ends it at Connected. Absence is
 *   never drawn as a zero.
 */

export type FunnelStageKey = 'added' | 'dialed' | 'connected' | 'qualified' | 'won' | 'top';

export interface FunnelStage {
  key: FunnelStageKey;
  label: string;
  count: number;
  /** Share of the stage above, 0..1. Null on the first stage, over an empty
   *  stage, and when this stage exceeds the one above. */
  ofPrevious: number | null;
  /** How many the stage above lost on the way here. Null where `ofPrevious`
   *  is. */
  dropped: number | null;
  /** The word for `dropped`. Between Added and Dialed the remainder is the
   *  contacts the dialer has not reached YET — on a RUNNING campaign a third
   *  of the way down its list, "834 dropped" names as lost the 834 waiting
   *  their turn. Every later stage counts a step that was taken and not
   *  passed, which is a drop. */
  remainderWord: 'not yet dialed' | 'dropped';
  /** This stage counts more than the one above — see the module note. */
  exceedsPrevious: boolean;
  /** The width to draw, against the first stage: never wider than the stage
   *  above, so the shape stays a funnel even where the counts are not. */
  drawn: number;
}

export interface CampaignFunnel {
  stages: FunnelStage[];
  /** Why the funnel stops early, when the reason is a setting an admin can
   *  change. Null when it runs to the end, or stops for a reason nobody can
   *  act on (an older backend). */
  stopsBecause: 'no-bucket-key' | 'no-won-buckets' | null;
}

export interface FunnelInput {
  /** `rosterOf(campaign)` — the same roster the strip and the ring use. */
  roster: number;
  connect?: CampaignConnect;
  leadBuckets?: CampaignLeadBuckets;
  wonBuckets: readonly string[];
}

/** The won buckets as the chips spell them, in the order the setting lists
 *  them. Matched through `foldTierName`, the one fold this app keeps of the
 *  backend's, so a won setting names the chip it looks like it names — and
 *  keeps naming it when that fold learns a new rule. */
function wonNames(leadBuckets: CampaignLeadBuckets, wonBuckets: readonly string[]): string[] {
  return wonBuckets.map(
    (won) => leadBuckets.buckets.find((b) => foldTierName(b.name) === foldTierName(won))?.name ?? won,
  );
}

export function campaignFunnel({ roster, connect, leadBuckets, wonBuckets }: FunnelInput): CampaignFunnel | null {
  if (!connect) return null;

  const raw: { key: FunnelStageKey; label: string; count: number }[] = [
    { key: 'added', label: 'Contacts added', count: roster },
    { key: 'dialed', label: 'Dialed', count: connect.connected + connect.notConnected },
    { key: 'connected', label: 'Connected', count: connect.connected },
  ];
  let stopsBecause: CampaignFunnel['stopsBecause'] = null;

  if (leadBuckets && leadBuckets.key === null) {
    stopsBecause = 'no-bucket-key';
  } else if (leadBuckets) {
    raw.push({ key: 'qualified', label: 'Qualified', count: leadBuckets.bucketed });

    if (wonBuckets.length === 0) {
      stopsBecause = 'no-won-buckets';
    } else {
      const names = wonNames(leadBuckets, wonBuckets);
      raw.push({ key: 'won', label: `Won · ${names.join(' + ')}`, count: leadBuckets.won });

      // The first won bucket the setting lists is the one the campaign ranks
      // highest. With a single won bucket it IS the Won stage, so it is not
      // drawn twice; a chip lost to the readout's cap is not guessed at.
      const top = wonBuckets.length > 1
        ? leadBuckets.buckets.find((b) => foldTierName(b.name) === foldTierName(wonBuckets[0]!))
        : undefined;
      if (top) raw.push({ key: 'top', label: top.name, count: top.count });
    }
  }

  const stages: FunnelStage[] = [];
  for (const [i, stage] of raw.entries()) {
    const prev = i > 0 ? stages[i - 1]! : null;
    const exceeds = prev !== null && stage.count > prev.count;
    const comparable = prev !== null && !exceeds && prev.count > 0;
    stages.push({
      ...stage,
      ofPrevious: comparable ? stage.count / prev.count : null,
      dropped: comparable ? prev.count - stage.count : null,
      remainderWord: stage.key === 'dialed' ? 'not yet dialed' : 'dropped',
      exceedsPrevious: exceeds,
      drawn: prev === null ? stage.count : Math.min(stage.count, prev.drawn),
    });
  }

  return { stages, stopsBecause };
}

/** A share as a whole percentage, and never "0%" for something that happened. */
export function formatShare(share: number): string {
  if (share > 0 && share < 0.01) return '<1%';
  return `${Math.round(share * 100)}%`;
}

export const formatCount = (n: number): string => n.toLocaleString('en-IN');

/** Short stage names for the one-line version on the campaigns list. */
const LINE_WORD: Record<FunnelStageKey, string> = {
  added: 'added',
  dialed: 'dialed',
  connected: 'connected',
  qualified: 'qualified',
  won: 'won',
  top: '',
};

/**
 * The funnel as one line for a table row: added → dialed → connected → and
 * then won if the campaign scores leads, else qualified if it sorts them.
 * The top bucket is left to the chips column beside it.
 */
export function funnelLine(funnel: CampaignFunnel): string {
  const keep = funnel.stages.filter((s) => s.key !== 'top');
  const hasWon = keep.some((s) => s.key === 'won');
  return keep
    .filter((s) => !(hasWon && s.key === 'qualified'))
    .map((s) => `${formatCount(s.count)} ${LINE_WORD[s.key]}`)
    .join(' → ');
}
