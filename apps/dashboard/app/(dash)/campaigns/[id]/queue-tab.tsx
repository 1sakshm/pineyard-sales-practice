'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Loader2 } from 'lucide-react';
import { useApi } from '@/lib/api';
import { userMessage } from '@/lib/errors';
import { Button } from '@/components/ui/primitives';
import { deriveContactState } from '@/lib/campaigns/contact-state';
import { formatInstant, type Tone } from '@/lib/campaigns/presentation';
import type { Campaign, CampaignContact, CampaignContactPage, ContactQueue } from '@/lib/types';

/**
 * What this campaign has not finished with, grouped by what each contact is
 * waiting for.
 *
 * The tab exists because "Waiting" is one word covering situations an operator
 * acts on differently: nobody has dialed this person yet, an unanswered call is
 * cooling down, a conversation cut out mid-sentence, and somebody promised a
 * call at four o'clock. Everywhere else in the dashboard those read the same;
 * here the reason is the heading.
 *
 * **Overdue callbacks come first**, and not because they are the largest
 * group — usually they are empty. They are the only bucket that is a
 * commitment already being broken, and the order of a read-only page is the
 * order in which its facts need acting on.
 *
 * A resume sits between the callbacks and the retries, which is where the
 * dispatcher puts it. It is urgent — the person was mid-sentence — but it is
 * not a promise, and the two must not be drawn as one group: nobody named the
 * hour on a resume, so anything that reads as "they asked for this time" is a
 * false claim about the only row an operator might ring back to apologise for.
 *
 * One independent fetch per group, each with its own loading, empty and error
 * rendering. One request for all of them would mean one failure blanking the
 * page, and the orderings are different server-side anyway — the queue views
 * sort on instants a single query cannot merge.
 */

/** Ten rows a group. A stack of tables of fifty is a page nobody scrolls. */
const PAGE_SIZE = 10;

/**
 * The campaign-page polling convention: slow, and only while RUNNING.
 *
 * The same interval the Overview uses, deliberately. These rows move on the
 * order of a call's length, and a paused campaign's do not move at all — the
 * whole point of the overdue group is that a paused campaign's promises sit
 * there. A second interval on this page would spend a workspace's request
 * budget redrawing the same rows at a different rhythm.
 */
const POLL_MS = 10_000;

const DOT: Record<Tone, string> = {
  neutral: 'var(--outcome-undialed)',
  accent: 'var(--outcome-flight)',
  success: 'var(--outcome-reached)',
  warning: 'var(--outcome-none)',
  danger: 'var(--outcome-blocked)',
  faint: 'var(--outcome-undialed)',
};

/** What the fourth column counts, per group. A table rather than a ternary
 *  chain, so a queue added without a heading is a type error here rather than
 *  a column labelled "Callback" over rows that are nothing of the kind. */
const COUNT_HEADING: Record<ContactQueue, string> = {
  callback: 'Callback',
  callback_overdue: 'Callback',
  resume: 'Reason',
  retry: 'Retries',
};

export function QueueTab({
  campaign,
  workspaceId,
  settingsHref,
  onOpenJourney,
}: {
  campaign: Campaign;
  workspaceId: string;
  /** Where "turn retries on" points. Passed in, because the address of a tab
   *  belongs to the page that owns `?tab=`. */
  settingsHref: string;
  /** The journey dialog's seam. Absent rather than disabled while nothing is
   *  passed: a button that opens nothing is worse than no button. */
  onOpenJourney?: (contact: CampaignContact) => void;
}) {
  const retriesOff = campaign.retryCount <= 0;

  return (
    <div className="max-w-[900px]">
      <p className="mb-5 max-w-[80ch] text-[13px] text-[var(--text-muted)]">
        Contacts this campaign has not finished with, grouped by what they are waiting for.{' '}
        A promised callback, a dropped call picked back up and an automatic retry all sit in
        the queue as &ldquo;Waiting&rdquo; elsewhere in the dashboard; only the reason differs.
      </p>

      <div className="flex flex-col gap-6">
        <QueueGroup
          campaign={campaign}
          workspaceId={workspaceId}
          onOpenJourney={onOpenJourney}
          queue="callback_overdue"
          title="Overdue callbacks"
          blurb="The promised time has passed and the call has not been placed. Usually a paused campaign or a dispatcher pass that has not reached it yet."
          timeLabel="Promised for"
          emptyTitle="No overdue callbacks"
          emptyBody="Every promised callback is still ahead of its time. A callback lands here if the campaign is paused past the moment it was due."
        />

        <QueueGroup
          campaign={campaign}
          workspaceId={workspaceId}
          onOpenJourney={onOpenJourney}
          queue="callback"
          title="Upcoming callbacks"
          blurb="A lead asked to be called back at this time. Callbacks do not consume the retry budget."
          timeLabel="Promised for"
          emptyTitle="No callbacks scheduled"
          emptyBody="When a lead asks to be called back, they’ll appear here with the time they were promised."
        />

        {/*
            HIDDEN WHEN EMPTY, unlike every other group here.

            The engine's resume lane has been switched off since 2026-09-08 —
            a reported drop takes the ordinary follow-up wait now — so nothing
            new ever lands in this queue, and an empty group is a heading
            describing a behaviour no campaign has. Rows armed before that
            switch are still claimed by the dispatcher and are still real, so
            the group appears the moment there is one to show and says in the
            past tense what happened to it.
        */}
        <QueueGroup
          campaign={campaign}
          workspaceId={workspaceId}
          onOpenJourney={onOpenJourney}
          queue="resume"
          title="Dropped calls picked back up"
          blurb="A conversation cut out part-way through, so the campaign queued it to be picked back up. Nobody asked for this time — Pineyard chose it — but it goes ahead of the retry queue, because the person was mid-sentence."
          timeLabel="Eligible"
          hideWhenEmpty
          emptyTitle="No dropped calls waiting"
          emptyBody="Nothing has cut out mid-conversation."
        />

        <QueueGroup
          campaign={campaign}
          workspaceId={workspaceId}
          onOpenJourney={onOpenJourney}
          queue="retry"
          title="Retry cooldowns"
          /* The group is the server's `attempts > 0`, and a follow-up re-arm
             moves no attempt — so a contact going back for the rest of an
             unfinished conversation lands here whenever a retry has already
             been spent on it. The rows say which they are; the blurb has to
             allow for it, or the group describes one of its own rows falsely. */
          blurb="An earlier attempt reached no one, so the contact is held until the cooldown lifts. A contact going back for the rest of an unfinished conversation waits the same cooldown and sits here too — the row says which it is."

          timeLabel="Eligible"
          emptyTitle="No retries waiting"
          /* Config-aware, because the two empties call for different actions.
             "Nothing is cooling down" on a campaign with retries off invites
             the reader to wait for something that will never happen. */
          emptyBody={
            retriesOff
              ? 'Retries are turned off for this campaign, so no contact will ever wait here. Turn them on in Settings while the campaign is a draft.'
              : 'Nothing is cooling down. A call that goes unanswered is re-queued here until its cooldown lifts.'
          }
          emptyLink={retriesOff ? { href: settingsHref, label: 'Open Settings' } : undefined}
        />
      </div>
    </div>
  );
}

function QueueGroup({
  campaign,
  workspaceId,
  queue,
  title,
  blurb,
  timeLabel,
  emptyTitle,
  emptyBody,
  emptyLink,
  /**
   * Render nothing at all rather than an empty state.
   *
   * For a queue nothing new can enter: an empty group is a heading and a
   * sentence describing something that will not happen, which is worse than
   * silence. Every other group here shows its empty state deliberately —
   * "no callbacks scheduled" is a fact about the campaign worth stating.
   */
  hideWhenEmpty = false,
  onOpenJourney,
}: {
  campaign: Campaign;
  workspaceId: string;
  queue: ContactQueue;
  title: string;
  blurb: string;
  /** The field this group is ordered by, named as the column heading. */
  timeLabel: 'Promised for' | 'Eligible';
  emptyTitle: string;
  emptyBody: string;
  emptyLink?: { href: string; label: string };
  hideWhenEmpty?: boolean;
  onOpenJourney?: (contact: CampaignContact) => void;
}) {
  const api = useApi();

  const [rows, setRows] = useState<CampaignContact[] | null>(null);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  /**
   * The page is component state and deliberately **not** on the URL.
   *
   * Three pagers on one screen would need three query keys, and a link
   * carrying `?q1=2&q2=1&q3=4` describes a scroll position rather than a view
   * worth sending. The contacts tab's own page stays addressable because it
   * is the page somebody shares.
   */
  const [page, setPage] = useState(1);

  const campaignId = campaign.id;
  const status = campaign.status;

  /** What this group is currently *for*: a poll started under one campaign can
   *  land after the reader has switched workspace or opened another one. */
  const showing = useRef({ workspaceId, campaignId });
  showing.current = { workspaceId, campaignId };

  const load = useCallback(async () => {
    const asked = { workspaceId, campaignId };
    const current = () =>
      showing.current.workspaceId === asked.workspaceId &&
      showing.current.campaignId === asked.campaignId;

    try {
      const offset = (page - 1) * PAGE_SIZE;
      const data = await api<CampaignContactPage>(
        `/api/workspaces/${workspaceId}/campaigns/${campaignId}/contacts?queue=${queue}&limit=${PAGE_SIZE}&offset=${offset}`,
      );
      if (!current()) return;

      setRows(data.contacts);
      setTotal(data.total);
      setError(null);
    } catch (err) {
      if (!current()) return;
      // The rows are kept: a stale row is still a row, and blanking the table
      // would answer a question about the network with a claim about the queue.
      setError(userMessage(err, `Could not load ${title.toLowerCase()}.`));
    } finally {
      if (current()) setLoading(false);
    }
  }, [api, workspaceId, campaignId, queue, page, title]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (status !== 'RUNNING') return;

    const timer = setInterval(() => void load(), POLL_MS);

    return () => clearInterval(timer);
  }, [status, load]);

  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const now = new Date();

  // Only once the read has actually come back empty. Hidden while loading or
  // on an error, this would answer "nothing here" on exactly the request that
  // failed — the rule the tab states about empty and failed being different
  // claims.
  // `Array.isArray`, not `!== null`: a response without `contacts` would
  // otherwise `.length` an undefined and trip the (dash) error boundary.
  if (hideWhenEmpty && !loading && error === null && Array.isArray(rows) && rows.length === 0) {
    return null;
  }

  return (
    <section className="overflow-hidden rounded-[var(--radius-lg)] border border-[var(--border)]">
      <header className="border-b border-[var(--border)] bg-[var(--surface)] px-4 py-2.5">
        <h3 className="flex items-baseline gap-2 text-[13.5px] font-semibold">
          {title}
          {/* The count is the server's total, not the page's length: a group
              showing ten of forty must not read "10". */}
          {!loading && !error ? (
            <span className="text-[12.5px] font-normal tabular-nums text-[var(--text-muted)]">
              {total.toLocaleString()}
            </span>
          ) : null}
        </h3>
        <p className="mt-0.5 max-w-[80ch] text-[12.5px] text-[var(--text-muted)]">{blurb}</p>
      </header>

      {error ? (
        <div role="status" className="px-4 py-3 text-[13px] text-[var(--danger)]">
          {error}{' '}
          <button
            type="button"
            onClick={() => void load()}
            className="underline underline-offset-2 hover:no-underline"
          >
            Try again
          </button>
        </div>
      ) : null}

      {loading && rows === null ? (
        <div className="flex justify-center py-10 text-[var(--text-faint)]">
          <Loader2 size={18} className="animate-spin" />
        </div>
      ) : rows && rows.length > 0 ? (
        <>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[48rem] text-[13px]">
              <thead>
                <tr className="border-b border-[var(--border)] text-left text-[11.5px] font-medium tracking-[0.06em] text-[var(--text-faint)] uppercase">
                  <th className="px-4 py-2">Contact</th>
                  <th className="px-4 py-2">Phone</th>
                  <th className="px-4 py-2">{timeLabel}</th>
                  <th className="px-4 py-2">{COUNT_HEADING[queue]}</th>
                  <th className="px-4 py-2">Waiting on</th>
                  {onOpenJourney ? (
                    <th className="px-4 py-2">
                      <span className="sr-only">Details</span>
                    </th>
                  ) : null}
                </tr>
              </thead>
              <tbody>
                {rows.map((contact) => {
                  const state = deriveContactState(contact, now);
                  /* The instant this group is ORDERED by, which is the one its
                     heading names. Only the two callback views run on
                     `callbackAt`: a resume deliberately leaves that timestamp
                     alone — it is written by a real promise and nothing else —
                     so reading it here would print a dash on every row, or an
                     old promise's hour on a contact called back once. */
                  const at = formatInstant(
                    queue === 'callback' || queue === 'callback_overdue'
                      ? contact.callbackAt
                      : contact.nextEligibleAt,
                  );

                  return (
                    <tr
                      key={contact.id}
                      className="border-b border-[var(--border)] last:border-0 hover:bg-[var(--surface)]"
                    >
                      <td className="px-4 py-2.5">
                        {contact.name || (
                          <span className="text-[var(--text-faint)]">Unnamed contact</span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[12.5px] text-[var(--text-muted)]">
                        {contact.phone}
                      </td>
                      <td className="px-4 py-2.5 tabular-nums">
                        {/* A dash, never "Invalid Date" and never today's date:
                            a row whose instant the API did not send is a row we
                            know nothing about the timing of. */}
                        {at ?? <span className="text-[var(--text-faint)]">—</span>}
                      </td>
                      <td className="px-4 py-2.5 tabular-nums">
                        {queue === 'retry' ? (
                          campaign.retryCount > 0 ? (
                            `Retries used ${contact.attempts}/${campaign.retryCount}`
                          ) : (
                            // The contact is holding a retry the policy no
                            // longer allows. "Off" is the honest reading of the
                            // budget, and the row explains itself in the state.
                            <span className="text-[var(--text-faint)]">Off</span>
                          )
                        ) : queue === 'resume' ? (
                          // No counter: `callbackCount` counts promises and
                          // `followUpCount` counts every follow-up, and neither
                          // is "times this call has dropped". The cell says why
                          // the row is here instead of inventing an ordinal.
                          'Dropped mid-conversation'
                        ) : contact.callbackCount > 0 ? (
                          `Callback #${contact.callbackCount}`
                        ) : (
                          'Callback'
                        )}
                      </td>
                      <td className="px-4 py-2.5">
                        <span className="flex items-center gap-1.5">
                          <span
                            aria-hidden
                            className="h-2 w-2 shrink-0 rounded-full"
                            style={{ background: DOT[state.tone] }}
                          />
                          {state.label}
                        </span>
                        {/* The relative phrasing sits beside the absolute time
                            in the column above, never instead of it — one fact
                            twice is how two renderings of it come to disagree. */}
                        {state.detail ? (
                          <p className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                            {state.detail}
                          </p>
                        ) : null}
                      </td>
                      {onOpenJourney ? (
                        <td className="px-4 py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => onOpenJourney(contact)}
                            className="text-[12.5px] text-[var(--accent)] hover:underline"
                          >
                            Journey
                          </button>
                        </td>
                      ) : null}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {pageCount > 1 ? (
            <div className="flex items-center gap-2 border-t border-[var(--border)] px-4 py-2.5">
              <Button disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
                Previous
              </Button>
              <Button
                disabled={page >= pageCount}
                onClick={() => setPage((p) => Math.min(pageCount, p + 1))}
              >
                Next
              </Button>
              <span className="text-[12.5px] text-[var(--text-muted)]">
                Page {page} of {pageCount}
              </span>
            </div>
          ) : null}
        </>
      ) : error ? (
        // The banner above has already said what happened. An empty state
        // beneath it would answer a question about the network with a claim
        // about the reader's own queue.
        null
      ) : (
        <div className="px-4 py-8 text-center">
          <p className="text-[13px] font-medium">{emptyTitle}</p>
          <p className="mx-auto mt-1 max-w-[60ch] text-[13px] text-[var(--text-muted)]">
            {emptyBody}
          </p>
          {emptyLink ? (
            <Link
              href={emptyLink.href}
              className="mt-3 inline-block text-[13px] text-[var(--accent)] hover:underline"
            >
              {emptyLink.label}
            </Link>
          ) : null}
        </div>
      )}
    </section>
  );
}
