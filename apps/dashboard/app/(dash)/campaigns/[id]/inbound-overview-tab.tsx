'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useApi } from '@/lib/api';
import { userMessage } from '@/lib/errors';
import { buttonClass } from '@/components/ui/primitives';
import { Panel, PanelBody, PanelHeader } from '@/components/agents/panel';
import { BucketChips } from '@/components/campaigns/bucket-chips';
import { FigureStrip, type FigureProps } from '@/components/campaigns/figure-strip';
import { InboundArrivals } from '@/components/campaigns/inbound-arrivals';
import { InboundLatestCalls } from '@/components/campaigns/inbound-latest-calls';
import { InboundLineBanner } from '@/components/campaigns/inbound-line-banner';
import { callOutcomeLabel, formatTalkTime } from '@/lib/campaigns/inbound';
import { arrivalDays, isActivityGrid, resolveZone } from '@/lib/campaigns/inbound-activity';
import { formatInstant } from '@/lib/campaigns/presentation';
import { formatCredits } from '@/lib/credits';
import type {
  Campaign,
  CampaignInboundActivity,
  CampaignInboundCallPage,
  CampaignStats,
  InboundOutcomeCount,
} from '@/lib/types';

/**
 * The Overview of a campaign that only answers.
 *
 * It was five figures and then a blank page, and the blank was the problem:
 * every one of those five is a LIFETIME total of calls that already came in,
 * so all five read exactly the same whether the line is answering or has been
 * ringing out since Tuesday. The page an operator opens to check the line is
 * working could not tell them whether it was.
 *
 * So the tab answers **is it working, and what just happened** — and the
 * Analytics tab beside it keeps **how has it been going**. That split is why
 * nothing here takes a date range: the moment this page grows a picker it is a
 * second Analytics tab, and an operator has two places to read one number.
 *
 * Three reads, and they are deliberately three:
 *
 * - `/stats` — the five figures, the lead buckets and the goal. The last two
 *   were already in this response and were being thrown away.
 * - `/inbound-calls?limit=7` — the latest calls, and the only honest source for
 *   "on the line now": a row that has arrived and not ended.
 * - `/inbound-activity` — the quarter-hour grid behind the chart, on its OWN
 *   cadence. A fortnight of bars does not move on a ten-second tick, and
 *   re-reading it at one would spend six grouped queries a minute redrawing the
 *   same shape; it is not loaded once either, or a page left open overnight
 *   goes on calling yesterday "today".
 *
 * Every rule the tab it replaces kept, it still keeps: polling is slow and only
 * while the campaign is RUNNING, every response is discarded unless the
 * workspace AND the campaign it was asked for are still current, and a failed
 * refresh keeps the last figures and says they may be stale.
 */

/** Slow on purpose: these numbers move on the order of a call's length. */
const POLL_MS = 10_000;

/** Enough to see the shape of the morning; the Calls tab has the rest. */
const LATEST = 7;

/** The window the chart offers as its second view. */
const ACTIVITY_DAYS = 14;

/** How often the grid behind the chart is re-read. Two orders of magnitude
 *  slower than the figures, because that is how much slower it moves. */
const ACTIVITY_REFRESH_MS = 5 * 60_000;

export function InboundOverviewTab({
  campaign,
  workspaceId,
  /** Whether this reader may configure lead buckets. Decides the panel's CTA. */
  canEdit = false,
  /** Opens one received call beside the page, the way the Calls tab does. */
  onOpenCall,
  /** Moves to the Calls tab. */
  onSeeAllCalls,
}: {
  campaign: Campaign;
  workspaceId: string;
  canEdit?: boolean;
  onOpenCall?: (callId: string) => void;
  onSeeAllCalls?: () => void;
}) {
  const api = useApi();
  const [stats, setStats] = useState<CampaignStats | null>(null);
  const [calls, setCalls] = useState<CampaignInboundCallPage | null>(null);
  const [activity, setActivity] = useState<CampaignInboundActivity | null>(null);
  /**
   * One instant per load, held rather than taken at render.
   *
   * The fold, the "now" marker and the day's count all read it, and taking
   * `new Date()` in each render would let a paint that straddles midnight fold
   * the grid against one day and mark the hour on another. Stamped by `load`
   * so the poll keeps it current — a page left open overnight must not go on
   * calling yesterday "today".
   */
  const [now, setNow] = useState(() => new Date());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const campaignId = campaign.id;
  const status = campaign.status;

  // The currency guard every fetch on this page carries: a response landing
  // after a switch is discarded rather than painted under the new campaign.
  const showing = useRef({ workspaceId, campaignId });
  showing.current = { workspaceId, campaignId };

  /** When the grid was last read, so the fast poll can skip it. Reset by the
   *  mount effect below, since a new campaign's grid is never current. */
  const gridReadAt = useRef(0);

  const load = useCallback(async () => {
    const asked = { workspaceId, campaignId };
    const current = () =>
      showing.current.workspaceId === asked.workspaceId &&
      showing.current.campaignId === asked.campaignId;

    const base = `/api/workspaces/${workspaceId}/campaigns/${campaignId}`;

    /**
     * `allSettled`, never `all`.
     *
     * The three reads answer three different questions and two of them are
     * newer than the backend this build may be talking to. Under `all` a
     * 404 from `/inbound-activity` — which is exactly what an older backend
     * answers — would take the five figures down with it and leave the page
     * reporting a failure about a campaign that is answering calls perfectly
     * well.
     */
    const wantGrid = Date.now() - gridReadAt.current >= ACTIVITY_REFRESH_MS;
    if (wantGrid) gridReadAt.current = Date.now();

    const [statsRes, callsRes, activityRes] = await Promise.allSettled([
      // Each call is wrapped, not just awaited. `allSettled` catches a REJECTED
      // promise; a client that throws on its way to returning one throws before
      // the array is built, and `void load()` would then leave an unhandled
      // rejection and a tab stuck on its spinner.
      (async () => api<CampaignStats>(`${base}/stats`))(),
      (async () => api<CampaignInboundCallPage>(`${base}/inbound-calls?limit=${LATEST}&page=1`))(),
      (async () =>
        wantGrid
          ? api<CampaignInboundActivity>(`${base}/inbound-activity?days=${ACTIVITY_DAYS}`)
          : null)(),
    ]);

    if (!current()) return;

    if (statsRes.status === 'fulfilled') {
      setStats(statsRes.value);
      setError(null);
    } else {
      setError(userMessage(statsRes.reason, 'Could not load this campaign’s calls.'));
    }

    // The two newer reads fail QUIETLY. Neither carries a figure the page
    // claims elsewhere, so an absent chart is a missing section rather than an
    // error message over a working line — the deploy-skew rule this app keeps
    // everywhere the backend is behind it.
    if (callsRes.status === 'fulfilled') setCalls(callsRes.value);
    // `null` is the skipped pass, not an empty grid: the poll asked for
    // nothing, so what is on screen stays on screen.
    // Checked for SHAPE, not merely for presence — see `isActivityGrid`. A
    // body that is not a grid is treated exactly as the 404 is: no chart, and
    // no figure on the page claiming a measurement nobody made.
    if (activityRes.status === 'fulfilled' && isActivityGrid(activityRes.value)) {
      setActivity(activityRes.value);
    }

    setNow(new Date());
    setLoading(false);
  }, [api, workspaceId, campaignId]);

  useEffect(() => {
    gridReadAt.current = 0;
    setStats(null);
    setCalls(null);
    setActivity(null);
    setLoading(true);
    setError(null);
    void load();
  }, [load]);

  // Slowly, and only while the campaign is answering.
  useEffect(() => {
    if (status !== 'RUNNING') return;
    const timer = setInterval(() => void load(), POLL_MS);
    return () => clearInterval(timer);
  }, [status, load]);

  const zone = useMemo(() => resolveZone(campaign.timezone), [campaign.timezone]);

  const today = useMemo(() => {
    if (!activity) return null;
    const days = arrivalDays(activity, zone, now);

    return days.length > 0 ? days[days.length - 1].calls : null;
  }, [activity, zone, now]);

  if (loading && !stats) {
    return (
      <p className="flex items-center gap-2 text-[13px] text-[var(--text-muted)]">
        <Loader2 size={14} className="animate-spin" aria-hidden />
        Loading calls…
      </p>
    );
  }

  if (error && !stats) {
    return (
      <div
        role="status"
        className="rounded-[var(--radius-lg)] border border-[var(--danger)] px-4 py-3 text-[13px]"
      >
        <p className="text-[var(--danger)]">{error}</p>
        <button
          type="button"
          className={`${buttonClass('secondary')} mt-2`}
          onClick={() => {
            setLoading(true);
            void load();
          }}
        >
          Try again
        </button>
      </div>
    );
  }

  const inbound = stats?.inbound;

  if (!inbound) {
    return (
      <p className="text-[13px] text-[var(--text-muted)]">
        Inbound figures are not available yet for this campaign.
      </p>
    );
  }

  const figures: FigureProps[] = [
    { label: 'Calls received', value: inbound.calls.toLocaleString(), hint: 'so far' },
    {
      label: 'Callers',
      // `callers` is COUNT(DISTINCT fromNumber); `unknownCalls` is a count of
      // CALLS with no contact attached. The hint has to say which, or one
      // stranger ringing five times renders "1" over "5 not yet a contact" —
      // a hint larger than the value it sits under, and a number an operator
      // would reasonably read as five people.
      value: inbound.callers.toLocaleString(),
      hint:
        inbound.unknownCalls > 0
          ? `${inbound.unknownCalls.toLocaleString()} ${inbound.unknownCalls === 1 ? 'call' : 'calls'} not yet matched to a contact`
          : 'distinct numbers',
    },
    { label: 'Talk time', value: formatTalkTime(inbound.talkSecs), hint: 'across every call' },
    {
      label: 'Credits',
      value: formatCredits(inbound.credits),
      /**
       * `charged by Pineyard`, not `charged so far`, and the difference is the
       * whole tile.
       *
       * Beside `137 calls` and `5h 8m talk time`, `25.9 credits charged so
       * far` reads as arithmetic that does not work — 5h 8m at any plausible
       * rate is not 25.9 credits — and every one of the three figures is
       * right. 135 of those calls were billed on the Vocobase platform before
       * Pineyard existed and were imported as history: `137` is simply not the
       * denominator of `25.9`. The figure does not change here; the claim
       * does, and the sub-line names the denominator that IS.
       */
      hint: 'charged by Pineyard',
      /**
       * Only for the mixed case, and only when the backend sent a count.
       *
       * Equal counts print nothing — `12 of 12 calls billed here` is noise
       * that invites a reader to hunt for the discrepancy it is denying. And
       * an ABSENT count prints nothing rather than zero: the dashboard deploys
       * ahead of the backend, so absent is a fact about the deploy where
       * `0 of 137` would be a claim about the customer's bill.
       */
      note:
        inbound.billedCalls !== undefined && inbound.billedCalls < inbound.calls
          ? `${inbound.billedCalls.toLocaleString()} of ${inbound.calls.toLocaleString()} calls billed here`
          : undefined,
    },
    {
      label: 'Last call',
      value: formatInstant(inbound.lastCallAt),
      hint: inbound.lastCallAt ? undefined : 'no calls yet',
    },
  ];

  const latest = calls?.items ?? [];
  // A row that has arrived and not ended. Never a guess from the duration —
  // a settle writes zero seconds on a call nobody answered, and reading that
  // as "still talking" would put a live badge on a call that never connected.
  const live = latest.filter((call) => call.endedAt === null).length;

  return (
    <div className="max-w-[900px] space-y-5">
      {/* A stale-figures warning styled as body copy is one a reader scans
          past — and without `role="status"` a screen reader is told nothing at
          all when a refresh starts failing under numbers that stop moving. */}
      {error ? (
        <p role="status" className="text-[12.5px] text-[var(--danger)]">
          Could not refresh: {error} Showing the last figures loaded.
        </p>
      ) : null}

      <FigureStrip figures={figures} />

      <InboundLineBanner campaign={campaign} today={today} live={live} />

      {/* Absent rather than zeroed, the deploy-skew rule: a backend that does
          not serve the grid yet gets no chart, not a fortnight of empty bars
          claiming nobody rang. */}
      {activity ? <InboundArrivals activity={activity} zone={zone} now={now} /> : null}

      <div className="grid items-start gap-5 md:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]">
        {calls ? (
          <InboundLatestCalls
            calls={latest}
            total={calls.total}
            onOpenCall={onOpenCall ?? (() => {})}
            onSeeAll={onSeeAllCalls ?? (() => {})}
          />
        ) : (
          <div />
        )}

        <div className="space-y-5">
          {/* The same four groups the Analytics tab draws as a ring, over this
              window rather than a picked range — and each says which, so the
              two tabs reading different numbers is a difference a reader can
              account for rather than one they have to discover. */}
          {activity ? (
            <OutcomeSplit
              outcomes={activity.outcomes}
              days={activity.days}
              neverRung={activity.firstCallAt == null}
            />
          ) : null}

          {/* Kept for an inbound campaign, deliberately: received calls count
              toward the buckets, so this is a reading the backend already
              computes for this campaign and the tab was discarding. */}
          {stats.leadBuckets && stats.leadBuckets.key !== null ? (
            <Panel>
              <PanelHeader title="Lead buckets" />
              <PanelBody>
                <p className="mb-2.5 text-[13px]">
                  Sorted by{' '}
                  <span className="font-mono text-[12.5px] text-[var(--text-muted)]">
                    {stats.leadBuckets.key}
                  </span>
                  .
                </p>

                <BucketChips
                  leadBuckets={stats.leadBuckets}
                  wonBuckets={campaign.wonBuckets ?? []}
                />

                {/* Only when the campaign names a won bucket. With none named,
                    "0 of 6 won" reads as a campaign that lost every lead
                    rather than one nobody scored. */}
                {(campaign.wonBuckets ?? []).length > 0 ? (
                  <p className="mt-3 text-[12.5px] text-[var(--text-muted)]">
                    <span className="font-medium tabular-nums text-[var(--text)]">
                      {stats.leadBuckets.won} of {stats.leadBuckets.bucketed}
                    </span>{' '}
                    sorted callers are in a bucket this campaign counts as won.
                  </p>
                ) : null}

                <p className="mt-3 text-[12px] text-[var(--text-faint)]">
                  One entry per caller, from the most recent call that answered this key.
                  {canEdit ? ' Changing the key re-sorts the calls already taken.' : ''}
                </p>
              </PanelBody>
            </Panel>
          ) : null}

          {/* Guarded: an older backend's payload may not carry it, and a card
              built from `undefined` is a crash rather than a missing section. */}
          {stats.goal ? <GoalPanel goal={stats.goal} /> : null}
        </div>
      </div>
    </div>
  );
}

/** The verdict's colour, fixed by the verdict and never by its size — the same
 *  assignment the Analytics tab's ring uses, so a reader learns it once. */
const OUTCOME_COLOR: Record<string, string> = {
  completed: 'var(--chart-1)',
  incomplete: 'var(--chart-2)',
  stop: 'var(--chart-3)',
};

function OutcomeSplit({
  outcomes,
  days,
  neverRung,
}: {
  outcomes: InboundOutcomeCount[];
  days: number;
  /** Lifetime, from `firstCallAt` — see the caption below. */
  neverRung: boolean;
}) {
  const total = outcomes.reduce((sum, row) => sum + row.count, 0);

  return (
    <Panel>
      <PanelHeader title="How conversations went" />
      <PanelBody>
        {total === 0 ? (
          <p className="text-[13px] text-[var(--text-muted)]">
            {/*
              "Nobody rang this fortnight" and "nobody has ever rung this
              number" are different facts, and only `firstCallAt` can tell them
              apart — every other figure on this tab is windowed. A newly
              configured line otherwise reports a quiet fortnight, which sends
              the reader to look at a window when the thing to look at is the
              routing.
            */}
            {neverRung
              ? 'This line has never received a call.'
              : `No calls in the last ${days} days.`}
          </p>
        ) : (
          <>
            <div className="flex h-2 gap-[2px] overflow-hidden rounded-full">
              {outcomes
                .filter((row) => row.count > 0)
                .map((row) => (
                  <span
                    key={row.outcome ?? 'none'}
                    style={{
                      width: `${(row.count / total) * 100}%`,
                      background: OUTCOME_COLOR[row.outcome ?? ''] ?? 'var(--chart-4)',
                    }}
                  />
                ))}
            </div>
            <ul className="mt-3 flex flex-col gap-2">
              {outcomes.map((row) => (
                <li
                  key={row.outcome ?? 'none'}
                  className="flex items-center gap-2.5 text-[12.5px]"
                >
                  <span
                    className="block h-2 w-2 shrink-0 rounded-[2px]"
                    style={{ background: OUTCOME_COLOR[row.outcome ?? ''] ?? 'var(--chart-4)' }}
                  />
                  {/* `null` is a real bucket and is always drawn: no note at
                      all, or a verdict this build cannot read. Both mean the
                      same thing to a reader — we do not know how it went. */}
                  <span className="flex-1">
                    {row.outcome === null
                      ? 'No note'
                      : (callOutcomeLabel(row.outcome) ?? row.outcome)}
                  </span>
                  <span className="tabular-nums">{row.count.toLocaleString()}</span>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-[12px] text-[var(--text-faint)]">
              The agent&rsquo;s own verdict, over the last {days} days. The Analytics tab reads
              the same figures inside a date range you choose.
            </p>
          </>
        )}
      </PanelBody>
    </Panel>
  );
}

/**
 * The goal, for a campaign that answers.
 *
 * Its own panel rather than the outbound tab's `GoalCard`, which is local to
 * that file and carries an `inPlay` count of contacts the DIALER still has
 * work for — a figure an inbound campaign has no way to produce and no meaning
 * for. The verdict and its sentence are the same; the queue clause is not.
 */
function GoalPanel({ goal }: { goal: NonNullable<CampaignStats['goal']> }) {
  const { achieved, notAchieved, pending } = goal.achieved;
  const settled = achieved + notAchieved;

  return (
    <Panel>
      <PanelHeader title="Goal" />
      <PanelBody>
        {settled > 0 ? (
          <>
            <p className="text-[20px] font-semibold tabular-nums tracking-[-0.01em]">
              {Math.round((achieved / settled) * 100)}%
            </p>
            <p className="mt-0.5 text-[12.5px] text-[var(--text-muted)]">
              <span className="tabular-nums">{achieved}</span> of{' '}
              <span className="tabular-nums">{settled}</span> caller
              {settled === 1 ? '' : 's'} finished the conversation.
            </p>
          </>
        ) : (
          <p className="text-[13px] text-[var(--text-muted)]">
            Nothing has settled with a goal verdict yet.
          </p>
        )}

        {pending > 0 ? (
          <p className="mt-1 text-[12px] text-[var(--text-faint)]">
            <span className="tabular-nums">{pending}</span> settled without a verdict.
          </p>
        ) : null}

        <p className="mt-3 text-[12px] text-[var(--text-faint)]">
          Whether a conversation was complete is the agent&rsquo;s own verdict, against what its
          prompt asks for.
        </p>
      </PanelBody>
    </Panel>
  );
}
