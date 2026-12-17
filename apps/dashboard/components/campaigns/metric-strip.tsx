import { settledOf } from '@/components/campaigns/outcome-bar';
import { formatClock, formatFinishDate, projectFinish } from '@/lib/campaigns/pace';
import type { Campaign, CampaignOutcomes, CampaignStats } from '@/lib/types';

/**
 * Where a campaign has got to, on one strip: the size of the job, the dialing
 * it took, what is happening this second, and when it ends.
 *
 * - **Total contacts** is the roster, from the campaign's own column;
 * - **Total calls** is attempt ROWS over the campaign's life;
 * - **In flight** is `dialer.inFlight` — the calls actually connected or
 *   ringing at this moment, not contacts part-way through a journey;
 * - **Projected finish** is rendered only when it is honest (see
 *   `lib/campaigns/pace.ts`), and its absence is the rendering for everything
 *   else. Never "unknown", never a dash: a strip where one figure reads
 *   unknown invites the reader to wonder what broke.
 *
 * **Every tile carries a caption naming the span its number covers** —
 * *uploaded so far*, *placed so far*, *as of now*, *on <date>*. Three
 * lifetime totals and one instantaneous reading sit in one row of identical
 * 20px numerals, and nothing in a numeral says that 57 accumulated over four
 * days while 3 will be a different number a minute from now. A reader who
 * takes the third tile for a lifetime figure concludes the campaign has barely
 * dialed anybody.
 *
 * **Total calls counts attempt ROWS**, not `CampaignContact.attempts`, which
 * counts retries CONSUMED — the first dial does not increment it and neither
 * does a callback, so that column undercounts every contact by at least one.
 *
 * **Two of the four can be genuinely absent, and absence is said in words.**
 * `totalAttempts` and the whole `dialer` block both postdate the tiles that
 * draw them, so a dashboard deployed ahead of its backend receives a `/stats`
 * without them and those tiles read **Not available** rather than a zero. A
 * zero is a measurement, and claiming a campaign has placed no calls — or has
 * nothing on the phone right now — because a field has not shipped yet is a
 * claim about the reader's own data. The other two express absence differently
 * and neither needs the branch: the roster count is on the campaign itself, so
 * there is no payload that can lack it, and the projection disappears rather
 * than rendering a tile.
 *
 * **`outcomes` stays a prop, for the projection alone.** Pace asks how much of
 * the *roster* the campaign is finished with, and settled-only is the honest
 * input for exactly that question — a goal campaign's projection being
 * conservative is a property of goal campaigns, not a defect. It is the one
 * thing on this strip the aggregate still answers, and nothing derived from it
 * is printed as a count. Every dials figure once computed off it (`N dialed`,
 * `% of dialed`) is gone: two numbers about dialing that disagree on one
 * screen is strictly worse than one number.
 *
 * **In flight is back by explicit request, and the duplication it creates is
 * known and intended.** The tile was removed once, and the removal was right
 * about the defect it found: the figure came from `outcomes.inFlight` —
 * contacts mid-JOURNEY, so every retry cooling down and every booked callback
 * was counted — and on a 500-contact campaign it read 343 while three
 * telephones were ringing, directly above a banner counting the phone lines
 * the campaign actually holds. Reading `dialer.inFlight` instead settles WHICH
 * number this is. What it does not settle is that the number is now stated
 * twice on one screen: the account-figures block further down already draws
 * **Calls in progress** as `dialer.inFlight` against the campaign's own
 * concurrency cap. That block keeps the denominator and so remains the fuller
 * reading — "3 of 10" is a pace somebody can act on where a bare 3 is not —
 * and the tile is the same figure put where a reader who scans the strip and
 * nothing else will meet it. If the two ever have to say different things,
 * this one is the copy to change.
 */


import { FigureStrip, type FigureProps } from '@/components/campaigns/figure-strip';

export function MetricStrip({
  campaign,
  stats,
  outcomes,
  now,
}: {
  campaign: Campaign;
  /** The honest outcome counts: grouped over every contact that reached a
   *  call, not only the settled ones. */
  stats: CampaignStats;
  /** Null when the aggregate could not be read — an older backend, or a stats
   *  request that failed before the first success. Feeds the projection and
   *  nothing else. */
  outcomes: CampaignOutcomes | null;
  now?: Date;
}) {
  const total = campaign.totalContacts ?? campaign.contactCount ?? 0;

  /*
    Read `?? null`, and never `=== undefined`.

    Both of these postdate the tiles that draw them, so a dashboard deployed
    ahead of its backend is handed a `/stats` without them — and JSON also
    carries an explicit `null`, which `=== undefined` waves through into the
    `toLocaleString` after it, taking the whole strip and with it the tab down.

    `dialer` is the sharper of the two, because it is a whole block rather than
    a field on one: read straight through as `stats.dialer.inFlight`, an older
    payload does not draw a wrong number, it throws — and this strip renders
    above everything else on the tab, so the TypeError takes the tab with it.
  */
  const attempts = stats.totalAttempts ?? null;
  const inFlight = stats.dialer?.inFlight ?? null;

  // Not printed anywhere. It is the pace model's own input — how much of the
  // roster the campaign is finished with — and the one figure on this file
  // that `outcomes` still answers.
  const settled = outcomes ? settledOf(outcomes) : 0;

  const projection = outcomes
    ? projectFinish({
        status: campaign.status,
        startedAt: campaign.startedAt,
        settled,
        total,
        now,
      })
    : null;

  const figures: FigureProps[] = [
    { label: 'Total contacts', value: total.toLocaleString(), hint: 'uploaded so far' },
    {
      label: 'Total calls',
      /* Dials placed, not contacts dialled — a contact called five times is
         five here and one in the roster tile beside it. */
      value: attempts === null ? null : attempts.toLocaleString(),
      hint: attempts === null ? undefined : 'placed so far',
    },
    {
      label: 'In flight',
      /* Calls this second, from the dialer's own reading. Never the aggregate's
         `inFlight`, which counts contacts part-way through a journey — cooling
         down, or owed a callback — and is routinely a hundred times this. */
      value: inFlight === null ? null : inFlight.toLocaleString(),
      /* No caption under an absence: "as of now" over "Not available" dates a
         reading the reader was never given. Same for the tile above. */
      hint: inFlight === null ? undefined : 'as of now',
    },
  ];

  // Absent rather than empty when there is nothing honest to say — and absent
  // from the TRACK COUNT as well, or its absence is a grey rectangle.
  if (projection) {
    figures.push({
      label: 'Projected finish',
      value: formatClock(projection.finishesAt),
      hint: `on ${formatFinishDate(projection.finishesAt)}`,
    });
  }

  return <FigureStrip figures={figures} />;
}
