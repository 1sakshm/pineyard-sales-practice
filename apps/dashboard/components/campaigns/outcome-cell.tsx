import { OutcomeBar, outcomeSegments, settledOf } from '@/components/campaigns/outcome-bar';
import { ConnectRing } from '@/components/campaigns/connect-ring';
import { TIER_LABEL, formatInstant } from '@/lib/campaigns/presentation';
import type { Campaign, CampaignInboundOutcomes, CampaignOutcomes, CampaignType } from '@/lib/types';
import { isInboundOnly } from '@/lib/campaigns/inbound';

/**
 * How a campaign's calls landed, in one row of a table.
 *
 * The compact half of `OutcomeBar`: no legend per row — fifty rows would carry
 * fifty copies of the same five words — but never a bar with nothing beside
 * it. Each row gets a **two-tier summary in words**, and the legend is
 * rendered once beneath the table, which is why `OutcomeLegend` lives here
 * next to the cell it explains rather than in the page.
 *
 * **A missing aggregate reads "Not available", never an all-zero bar.** An
 * older backend, or a list served before the outcome queries landed, would
 * otherwise paint every campaign in the workspace as one that reached nobody —
 * a measurement, made up, on the page an operator scans fastest.
 */

/** The tiers a summary may name: everything except the pale remainder, which
 *  is what is left rather than something that happened. */
const SUMMARY_LABELS: Record<string, string> = {
  reached: TIER_LABEL.reached,
  'no-conversation': TIER_LABEL['no-conversation'],
  blocked: TIER_LABEL.blocked,
  'in-flight': 'In flight',
  'not-recorded': 'Outcome not recorded',
};

/**
 * The two biggest things that happened, as a sentence.
 *
 * Two rather than all five: this sits under a 1.5px bar in a table cell, and a
 * five-clause line is one nobody reads. Ties break on the tier order, which
 * runs from the outcome an operator most wants (a person) to the one they
 * least do.
 */
export function outcomeSummary(outcomes: CampaignOutcomes): string {
  const named = outcomeSegments(outcomes).filter((segment) => SUMMARY_LABELS[segment.key]);

  if (named.length === 0) return 'Nothing dialed yet';

  return [...named]
    .sort((a, b) => b.count - a.count)
    .slice(0, 2)
    .map((segment) => `${segment.count} ${SUMMARY_LABELS[segment.key]!.toLowerCase()}`)
    .join(' · ');
}

/**
 * The column an operator scans to answer one question: is this campaign getting
 * hold of people.
 *
 * It draws `outcomes.connect` — see `connect-ring.tsx` for why that is a
 * different question from the disposition bar's, and why reading one as the
 * other put "450 reached a person" beside a Leads column summing to 1114.
 *
 * **The bar is kept as the deploy-skew fallback and for nothing else.** This
 * app ships on Vercel and the backend on Render, and this one routinely lands
 * first; a build in front of a backend that sends no `connect` cannot invent
 * the split out of the dispositions it does have without reporting exactly the
 * figure this change exists to stop reporting. So it falls back to the older,
 * honestly-captioned reading rather than to a guess — the rule
 * `CampaignStats.waiting` already follows. Delete this branch, and the bar with
 * it, once the backend carrying `connect` is the oldest one in production.
 */
export function OutcomeCell({
  outcomes,
  total,
  type,
}: {
  outcomes?: CampaignOutcomes;
  total: number;
  type?: CampaignType;
}) {
  if (!outcomes) {
    return <span className="text-[var(--text-faint)]">Not available</span>;
  }

  // A campaign that only answers has no dial ring to draw: every contact on it
  // is somebody who called in, and "not dialed yet" would be true of all of
  // them and say nothing. Calls and callers is the question its row answers.
  // A missing `inbound` block is an older backend, and reads as missing.
  if (isInboundOnly({ type })) {
    return outcomes.inbound ? (
      <InboundOutcomeCell inbound={outcomes.inbound} />
    ) : (
      <span className="text-[var(--text-faint)]">Not available</span>
    );
  }

  if (!outcomes.connect) {
    return (
      <OutcomeBar
        outcomes={outcomes}
        total={total}
        height="compact"
        summary={outcomeSummary(outcomes)}
      />
    );
  }

  return <ConnectRing connect={outcomes.connect} total={total} />;
}

/**
 * How far through the roster this campaign is.
 *
 * `settled/total` rather than a percentage: at small n a percentage rounds two
 * very different campaigns to the same number, and the fraction is the thing
 * an operator can check against the contacts column beside it.
 */
export function ProgressCell({
  outcomes,
  total,
  type,
}: {
  outcomes?: CampaignOutcomes;
  total: number;
  type?: CampaignType;
}) {
  if (!outcomes) {
    return <span className="text-[var(--text-faint)]">Not available</span>;
  }

  // An inbound campaign has no roster to get through; the nearest thing to
  // progress is whether the phone is still ringing.
  if (isInboundOnly({ type })) {
    if (!outcomes.inbound) return <span className="text-[var(--text-faint)]">Not available</span>;
    const last = outcomes.inbound.lastCallAt;
    // `formatInstant`, not an inline `toLocaleString`: it is what the rest of
    // this surface uses, and it guards `Number.isNaN(getTime())` — the inline
    // call renders a literal "Invalid Date" for anything it cannot parse.
    return last ? (
      <span className="whitespace-nowrap text-[var(--text-muted)]">
        Last call {formatInstant(last)}
      </span>
    ) : (
      <span className="text-[var(--text-faint)]">No calls yet</span>
    );
  }

  const settled = settledOf(outcomes);
  const left = Math.max(0, total - settled);

  return (
    <span className="whitespace-nowrap">
      <span className="tabular-nums">
        {settled}/{total}
      </span>{' '}
      <span className="text-[var(--text-faint)]">{left === 0 ? 'complete' : `${left} left`}</span>
    </span>
  );
}

/** "135 calls · 4 callers": what an inbound campaign's row is scanned for. */
export function inboundSummary(inbound: CampaignInboundOutcomes): string {
  const calls = `${inbound.calls} ${inbound.calls === 1 ? 'call' : 'calls'}`;
  /**
   * "numbers", not "callers".
   *
   * `callers` is `COUNT(DISTINCT fromNumber)` and includes people the settle
   * has not enrolled; the roster column three cells along this same row renders
   * `totalContacts`, which does not. Two different populations under one word,
   * on one row, is a row nobody can check against itself — the hazard the
   * comment above the roster column was written to prevent.
   */
  const numbers = `${inbound.callers} ${inbound.callers === 1 ? 'number' : 'numbers'}`;
  return `${calls} · ${numbers}`;
}

function InboundOutcomeCell({ inbound }: { inbound: CampaignInboundOutcomes }) {
  return <span className="whitespace-nowrap tabular-nums">{inboundSummary(inbound)}</span>;
}

/**
 * The three words, and what each of them counts.
 *
 * The gloss is not decoration. Two of the three are ambiguous read alone: "not
 * connected" is heard as *we have not got to them yet*, which is the one thing
 * it does not mean, and "connected" could as easily be a ringing phone as a
 * conversation. The parenthetical is what makes the column self-explanatory to
 * somebody who has never been told the rule.
 */
const LEGEND: { key: string; label: string; gloss: string; fill: string; ring?: boolean }[] = [
  {
    key: 'connected',
    label: 'Connected',
    gloss: 'reached a person at least once',
    fill: 'var(--outcome-reached)',
  },
  {
    key: 'not-connected',
    label: 'Not connected',
    gloss: 'rung, and never picked up',
    fill: 'var(--outcome-none)',
  },
  {
    key: 'not-dialed',
    label: 'Not dialed yet',
    gloss: 'no call has gone out',
    fill: 'var(--outcome-undialed)',
    ring: true,
  },
];

/** One legend for the whole column, under the table. Every colour in the rows
 *  above has its word here — a ring nobody can name is decoration. */
export function OutcomeLegend() {
  return (
    <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 text-[12px] text-[var(--text-muted)]">
      {LEGEND.map((entry) => (
        <li key={entry.key} className="flex items-center gap-1.5">
          <span
            aria-hidden
            className={`h-2 w-2 shrink-0 rounded-full ${
              entry.ring ? 'ring-1 ring-inset ring-[var(--outcome-undialed-ring)]' : ''
            }`}
            style={{ background: entry.fill }}
          />
          <span className="text-[var(--text)]">{entry.label}</span>
          <span>({entry.gloss})</span>
        </li>
      ))}
    </ul>
  );
}

/** The roster a campaign's bar is measured against, from whichever counter the
 *  payload carries. */
export function rosterOf(campaign: Campaign): number {
  return campaign.totalContacts ?? campaign.contactCount ?? 0;
}
