'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Loader2 } from 'lucide-react';
import { useApi } from '@/lib/api';
import { userMessage } from '@/lib/errors';
import { DialerNote } from '@/components/campaigns/dialer-state';
import { AttemptsFeed } from '@/components/campaigns/attempts-feed';
import { Panel, PanelBody, PanelHeader } from '@/components/agents/panel';
import { BucketChips } from '@/components/campaigns/bucket-chips';
import { HowCallsLanded, WhereContactsAre } from '@/components/campaigns/contact-placement';
import { MetricStrip } from '@/components/campaigns/metric-strip';
import { CampaignFunnel } from '@/components/campaigns/campaign-funnel';
import { rosterOf } from '@/components/campaigns/outcome-cell';
import { RetryPolicyDetail } from '@/components/campaigns/retry-policy-detail';
import { campaignStatusDetail } from '@/lib/campaigns/presentation';
import type { Campaign, CampaignGoalStats, CampaignStats } from '@/lib/types';

/**
 * What this campaign has come to, read-only.
 *
 * The Overview used to be the configuration form; it is now the report, and
 * the form became the Settings tab's own draft shape. The Stats tab
 * dissolved into this one — its dialer banner, its account figures and its
 * attempts feed are all here, because "how is it going" and "why is it not
 * calling" are one question an operator asks in one breath.
 *
 * Three rules carried over from the tab it replaces, each of which was a bug
 * before it was a rule:
 *
 * - **polling is slow and only while RUNNING.** These numbers move on the
 *   order of a call's length and a finished campaign's do not move at all;
 * - **every response is discarded unless the workspace *and* the campaign it
 *   was asked for are still current.** Comparing only the campaign id let the
 *   same id under the workspace just left paint its numbers under the new one;
 * - **a failed refresh keeps the last numbers and says they may be stale.** A
 *   stale figure is still a figure; a spinner over numbers that were nearly
 *   right is not an improvement.
 */

/** Slow on purpose. See the note above. */
const POLL_MS = 10_000;

export function OverviewTab({
  campaign,
  workspaceId,
}: {
  campaign: Campaign;
  workspaceId: string;
}) {
  const api = useApi();
  const [stats, setStats] = useState<CampaignStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const campaignId = campaign.id;
  const status = campaign.status;

  /** What this component is currently *for*: a poll started under one campaign
   *  can land after the reader has switched workspace or opened another one. */
  const showing = useRef({ workspaceId, campaignId });
  showing.current = { workspaceId, campaignId };

  const load = useCallback(async () => {
    const asked = { workspaceId, campaignId };
    const current = () =>
      showing.current.workspaceId === asked.workspaceId &&
      showing.current.campaignId === asked.campaignId;

    try {
      const next = await api<CampaignStats>(
        `/api/workspaces/${workspaceId}/campaigns/${campaignId}/stats`,
      );
      if (!current()) return;

      setStats(next);
      setError(null);
    } catch (err) {
      if (!current()) return;
      setError(userMessage(err, 'Could not load this campaign’s progress.'));
    } finally {
      if (current()) setLoading(false);
    }
  }, [api, workspaceId, campaignId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (status !== 'RUNNING') return;

    const timer = setInterval(() => void load(), POLL_MS);

    return () => clearInterval(timer);
  }, [status, load]);

  if (loading && !stats) {
    return (
      <div className="flex justify-center py-16 text-[var(--text-faint)]">
        <Loader2 size={18} className="animate-spin" />
      </div>
    );
  }

  // An error with no figures behind it is a fact about the request, and it
  // offers a retry — it never reads as "this campaign has done nothing".
  if (error && !stats) {
    return (
      <div
        role="status"
        className="rounded-[var(--radius)] border border-[var(--danger)] px-3.5 py-2.5 text-[13px] text-[var(--danger)]"
      >
        {error}{' '}
        <button type="button" onClick={() => void load()} className="underline underline-offset-2">
          Try again
        </button>
      </div>
    );
  }

  if (!stats) return null;

  // The generic sentence for the status, except where the dialer recorded a
  // specific one for an out-of-credits campaign: the two would say "top up"
  // twice, 130px apart, and the specific one already names the event.
  const statusLine =
    campaign.status === 'CREDIT_EXHAUSTED' && campaign.haltReason
      ? null
      : campaignStatusDetail(campaign.status);

  return (
    <div className="max-w-[900px] space-y-5">
      {/* Both, and they answer different questions. `stats` carries what the
          campaign has actually dialed — the attempt rows, and the dialer's own
          reading of what is on the phone this second; the campaign's
          settled-only aggregate is left feeding the projection alone, which is
          the one figure that genuinely wants "how much of the roster is
          finished with". The strip's In flight tile and the Calls in progress
          figure at the foot of this page state the same `dialer.inFlight`
          deliberately — the strip's own docstring records why, and which of
          the two is the fuller reading. */}
      <MetricStrip campaign={campaign} stats={stats} outcomes={campaign.outcomes ?? null} />

      {/* The whole campaign as one funnel, from numbers this page already
          holds: the roster the strip counts, the ring's connect split and the
          bucket readout below. See `lib/campaigns/funnel.ts`. */}
      <CampaignFunnel
        roster={rosterOf(campaign)}
        connect={campaign.outcomes?.connect}
        leadBuckets={stats.leadBuckets ?? campaign.leadBuckets}
        wonBuckets={campaign.wonBuckets ?? []}
      />

      {/* Nothing at all on a healthy campaign: a banner over a campaign that
          is working trains the reader to ignore banners. And nothing at all
          from a payload with no dialer block — an older backend must cost this
          page one section, not all of it. The halt reason rides inside the
          same gate on purpose: a backend without the dialer block has no
          `haltReason` column either, so a second render path for it would
          only ever draw for a payload that cannot exist. */}
      {stats.dialer ? (
        <DialerNote
          status={campaign.status}
          dialer={stats.dialer}
          haltReason={campaign.haltReason ?? null}
        />
      ) : null}

      {/* Two panels, side by side, that deliberately do not sum to each other:
          one partitions the roster, the other counts every contact ever
          dialed. The single bar they replaced had to be a partition, so on a
          goal campaign — which re-arms a contact it spoke to — it could only
          draw the smaller number and reported the rest as never touched. Both
          read `/stats`, which the page was already fetching. */}
      <div className="grid gap-5 md:grid-cols-2">
        <WhereContactsAre stats={stats} campaign={campaign} />
        <HowCallsLanded stats={stats} />
      </div>

      <div className="grid gap-5 md:grid-cols-2">
        {/* Only on a campaign that sorts. A section headed "Lead buckets"
            over an empty box would ask a reader to wonder what went wrong
            with a campaign that is working exactly as configured. */}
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

              {/* Only when the campaign says which buckets it counts as won.
                  With none named, "0 of 6 won" would read as a campaign that
                  lost every lead rather than one nobody scored. */}
              {(campaign.wonBuckets ?? []).length > 0 ? (
                <p className="mt-3 text-[12.5px] text-[var(--text-muted)]">
                  <span className="font-medium tabular-nums text-[var(--text)]">
                    {stats.leadBuckets.won} of {stats.leadBuckets.bucketed}
                  </span>{' '}
                  sorted leads are in a bucket this campaign counts as won.
                </p>
              ) : null}

              <p className="mt-3 text-[12px] text-[var(--text-faint)]">
                One entry per contact, from the most recent call that answered this key. Changing
                the key re-sorts the calls already made.
              </p>
            </PanelBody>
          </Panel>
        ) : null}

        {/* Every campaign follows conversations up, so the block is present
            on every one. Still guarded: an older backend's payload may not
            carry it, and a card built from `undefined` is a crash rather than
            a missing section. */}
        {stats.goal ? (
          <GoalCard
            goal={stats.goal}
            // The genuinely unfinished contacts, from the one place they
            // are counted. The goal aggregate cannot answer this: it groups
            // only rows the queue is done with.
            inPlay={inPlayCount(stats.byStatus)}
          />
        ) : null}

        <Panel>
          <PanelHeader title="Retry policy in effect" />
          <PanelBody>
            <RetryPolicyDetail policy={campaign} />

            {/* Counted over contacts armed for a callback and nothing else.
                It used to include a dropped call being picked back up, because
                an immediate resume armed the same pair of timestamps — so this
                sentence said a lead had chosen a time that Pineyard had chosen. The
                backend gates the count on the arm now, and the sentence can go
                back to meaning what it says. */}
            {stats.callbacksPending > 0 ? (
              <p className="mt-3 text-[12.5px] text-[var(--text-muted)]">
                {stats.callbacksPending} contact{stats.callbacksPending === 1 ? '' : 's'} asked to
                be called back at a time they chose. A booked callback ignores the retry limit and
                does not consume an attempt.
              </p>
            ) : null}

            {/* Named because it is the group this card does NOT count, and its
                absence here would read as "there are none". The number is not
                reported anywhere on this response, so the Queue tab is the
                honest place to send somebody rather than a figure invented
                from the ones that are. */}
            <p className="mt-3 text-[12.5px] text-[var(--text-muted)]">
              A call that cut out mid-conversation was picked back up separately, and is not
              counted above — nobody asked for that time.{' '}
              <Link
                href={`/campaigns/${campaign.id}?tab=queue`}
                className="text-[var(--accent)] hover:underline"
              >
                The Queue tab
              </Link>{' '}
              lists those.
            </p>
          </PanelBody>
        </Panel>

        <Panel>
          <PanelHeader title="Pace" />
          <PanelBody>
            <p className="text-[13px]">
              Up to <span className="font-medium tabular-nums">{campaign.concurrencyLimit}</span>{' '}
              call{campaign.concurrencyLimit === 1 ? '' : 's'} at once.
            </p>
            {campaign.retryConcurrency > 0 ? (
              <p className="mt-1 text-[12.5px] text-[var(--text-muted)]">
                {campaign.retryConcurrency} of those slot
                {campaign.retryConcurrency === 1 ? ' is' : 's are'} reserved for contacts already
                called, so a long queue of first calls cannot crowd them out.
              </p>
            ) : null}
            {/* Its own sentence, because it is true whether or not slots are
                reserved: a campaign that reserves none still divides its pass
                between the two sides. */}
            {campaign.retrySharePercent > 0 ? (
              <p className="mt-1 text-[12.5px] text-[var(--text-muted)]">
                {campaign.retrySharePercent}% of the slots that go to contacts already called are
                held for retries and the rest for callbacks — whichever runs out first, the other
                takes the slack.
              </p>
            ) : null}
          </PanelBody>
        </Panel>
      </div>

      {statusLine ? <p className="text-[13px] text-[var(--text-muted)]">{statusLine}</p> : null}

      {stats.dialer ? (
        <div className="grid grid-cols-1 gap-px overflow-hidden rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--border)] sm:grid-cols-3">
          <AccountFigure
            label="Calls in progress"
            value={`${stats.dialer.inFlight} of ${stats.dialer.campaignConcurrency}`}
            // Without this, a campaign with two hundred waiting contacts and
            // two calls out reads as broken rather than as limited.
            hint="Simultaneous calls this campaign may place"
          />
          <AccountFigure
            label="Account lines"
            value={`${stats.dialer.accountInFlight} of ${stats.dialer.accountConcurrency}`}
            hint="Shared across every campaign on this account"
          />
          <AccountFigure label="Spent" value={`${stats.dialer.spendCredits} credits`} />
        </div>
      ) : null}

      <div>
        {/* A section heading like every other on this page, at the level
            the page's `h1` makes correct — the styling is smaller because
            the feed below it is not a panel, not because it sits lower in
            the outline. */}
        <h2 className="mb-2 text-[13px] font-medium">Call attempts</h2>
        <AttemptsFeed campaignId={campaignId} workspaceId={workspaceId} />
      </div>

      {error && stats ? (
        <p role="status" className="text-[12.5px] text-[var(--danger)]">
          These numbers may be out of date — the last refresh failed.
        </p>
      ) : null}
    </div>
  );
}

/** The contacts the dispatcher has not finished with — the backend's own
 *  definition of unsettled, and the only honest source for "still in play".
 *  The goal aggregate cannot answer it: it groups settled rows alone. */
function inPlayCount(byStatus: CampaignStats['byStatus']): number {
  return byStatus.PENDING + byStatus.QUEUED + byStatus.CALLING;
}

/**
 * How the goal is going: the rate of conversations the agent marked complete.
 *
 * The percentage is over **settled** contacts only, and it is not rendered at
 * all until one has settled — `0%` over nobody would claim a campaign that
 * has not started judging is failing. The card once printed the campaign's own
 * goal underneath, so the rate was a percentage of something nameable; there
 * is no text to print now, and the sentence beside the figure carries what it
 * can — the verdict is the agent's, made against its own prompt, and this
 * campaign holds no words for it to have been judged against.
 *
 * **Three numbers, three different claims**, and the one that reads wrong is
 * the aggregate's own `pending`: the backend groups only contacts the queue
 * is done with, so that bucket is settled *without a verdict* — excluded,
 * swept, or failed without ever connecting. Printed as "still in play" it
 * left an operator waiting on sixty calls that a COMPLETED campaign was never
 * going to place. Still in play is `inPlay`, counted off the status figures,
 * which are the only place a contact the campaign has yet to call is counted.
 *
 * There is no per-field distribution any more, and there is nothing to put in
 * its place: the verdict is one judgement the agent makes about the whole
 * conversation, so bars per key would be charting a thing that no longer
 * exists.
 */
function GoalCard({ goal, inPlay }: { goal: CampaignGoalStats; inPlay: number }) {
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
              <span className="tabular-nums">{settled}</span> settled contact
              {settled === 1 ? '' : 's'} finished the conversation
              {inPlay > 0 ? (
                <>
                  {' '}
                  · <span className="tabular-nums">{inPlay}</span> still in play
                </>
              ) : null}
              .
            </p>
          </>
        ) : (
          <p className="text-[13px] text-[var(--text-muted)]">
            Nothing has settled with a goal verdict yet
            {inPlay > 0 ? (
              <>
                {' '}
                — <span className="tabular-nums">{inPlay}</span> contact
                {inPlay === 1 ? ' is' : 's are'} still in play
              </>
            ) : null}
            .
          </p>
        )}

        {/* Its own sentence, because it is its own fact: these contacts are
            finished with, and no further call is coming for them. */}
        {pending > 0 ? (
          <p className="mt-1 text-[12px] text-[var(--text-faint)]">
            <span className="tabular-nums">{pending}</span> settled without a verdict — never
            connected, skipped or removed.
          </p>
        ) : null}

        {/* Where the judgement is actually made, because nothing on this card
            says it otherwise and the figure above is meaningless without it. The
            card used to print the campaign's goal here, which was the wrong
            answer to the same question: those words were never shown to a call
            either. */}
        <p className="mt-3 text-[12px] text-[var(--text-faint)]">
          Whether a conversation was complete is the agent&rsquo;s own verdict, against what its
          prompt asks for.
        </p>
      </PanelBody>
    </Panel>
  );
}

function AccountFigure({
  label,
  value,
  hint,
}: {
  label: string;
  value: string;
  hint?: string;
}) {
  return (
    <div className="bg-[var(--bg)] px-4 py-3.5">
      <p className="text-[12px] text-[var(--text-muted)]">{label}</p>
      <p className="mt-0.5 text-[20px] font-semibold tabular-nums tracking-[-0.01em]">{value}</p>
      {hint ? <p className="mt-0.5 text-[11.5px] text-[var(--text-faint)]">{hint}</p> : null}
    </div>
  );
}
