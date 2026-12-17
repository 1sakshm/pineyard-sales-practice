'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Clock, Loader2, PhoneIncoming } from 'lucide-react';
import { useApi } from '@/lib/api';
import { userMessage } from '@/lib/errors';
import { FormModal } from '@/components/agents/form-modal';
import { duration } from '@/components/calls/format';
import {
  AttemptPanel,
  useOpenCall,
  type OpenCall,
} from '@/components/campaigns/journey/attempt-panel';
import {
  deriveContactState,
  formatRelativeToNow,
  isSettledContactState,
} from '@/lib/campaigns/contact-state';
import {
  answeredByPhrase,
  dispositionLabel,
  dispositionTier,
  formatInstant,
  type Tone,
} from '@/lib/campaigns/presentation';
import { formatMinutesCompact } from '@/lib/campaigns/retry-policy';
import type {
  AttemptKind,
  CampaignContact,
  CampaignContactJourney,
  JourneyAttempt,
  JourneyEvent,
  JourneyInboundCall,
  JourneyGoal,
  NextAction,
} from '@/lib/types';

/**
 * Everything that has happened to one contact on one campaign.
 *
 * The contact row carries only the *last* of everything — one disposition, one
 * next-eligible instant — so "why is this person still waiting after four
 * days" is a question it cannot answer. The attempt rows carry the rest, and
 * the gaps between them carry the cooldowns.
 *
 * **There is no "Call now".** No endpoint places a single dial on demand; the
 * dispatcher owns the queue. A button that did something else instead — moved
 * the eligibility forward, say — would be worse than no button, because the
 * reader would believe a call had gone out.
 *
 * Three honesty rules hold this dialog up:
 *
 * - **An empty timeline is not "nothing happened".** `attemptsRecorded: false`
 *   means specifically "dialled, and the per-attempt rows are gone", and it
 *   gets a notice plus a card of what *is* still knowable. Only a contact that
 *   was genuinely never dialled reads "Not dialed yet".
 * - **A cooldown with no schedule prints no schedule.** Once a callback exists
 *   the attempt ordinal and the retry index have diverged, so any gap printed
 *   would name the wrong rung of the ladder. The backend sends `null` for
 *   exactly that reason, and the dialog says why rather than falling back to
 *   the flat gap.
 * - **A served gap longer than the configured one is normal**, because the
 *   sweep runs on an interval. Said on the row, or it reads as a fault.
 */

/** The surface's own poll interval, not a second rhythm for one dialog. */
const POLL_MS = 10_000;

const DOT: Record<Tone, string> = {
  neutral: 'var(--outcome-undialed)',
  accent: 'var(--outcome-flight)',
  success: 'var(--outcome-reached)',
  warning: 'var(--outcome-none)',
  danger: 'var(--outcome-blocked)',
  faint: 'var(--outcome-undialed)',
};

/** At most three, and scalars only: metadata is arbitrary customer data, and a
 *  nested object rendered as `[object Object]` is worse than not shown. */
function provenanceEntries(metadata: Record<string, unknown>): [string, string][] {
  return Object.entries(metadata)
    .filter(
      ([, value]) =>
        typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean',
    )
    .slice(0, 3)
    .map(([key, value]) => [key, String(value)]);
}

/**
 * Whether the timestamps need their date.
 *
 * A journey inside one day reads better as clock times; one that spans days
 * and prints only clock times reads as a contact dialled six times in an
 * afternoon. Computed over every instant the dialog will print, so the rows
 * cannot disagree about which format they are in.
 */
function spansDays(instants: string[]): boolean {
  const days = new Set(
    instants
      .map((at) => new Date(at))
      .filter((at) => !Number.isNaN(at.getTime()))
      .map((at) => at.toDateString()),
  );

  return days.size > 1;
}

function clockOf(at: string, withDate: boolean): string {
  const when = new Date(at);
  if (Number.isNaN(when.getTime())) return 'an unreadable time';
  if (withDate) return formatInstant(at) ?? 'an unreadable time';

  return when.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

/**
 * Whether the retry ladder will re-arm after this outcome.
 *
 * `null` for an outcome outside the nine, and the row then says nothing:
 * guessing would tell an operator a contact will be redialled when it will
 * not, or the reverse. `dispositionTier` already refuses to guess, and this is
 * the one place that refusal is visible to a reader.
 */
function retryability(disposition: string | null): string | null {
  if (!disposition) return null;

  const tier = dispositionTier(disposition);
  if (tier === null) return null;

  return tier === 'no-conversation'
    ? 'This outcome is retryable, subject to the retry budget.'
    : 'This outcome is permanent — the retry ladder does not re-arm it.';
}

export function ContactJourney({
  campaignId,
  workspaceId,
  contact,
  onClose,
}: {
  campaignId: string;
  workspaceId: string;
  /**
   * The contact this dialog is about. Its `id` is the **assignment**, which is
   * what the journey route is keyed on — `contactId` is the person, who may be
   * on three other campaigns.
   *
   * Narrowed to what this dialog actually reads rather than taking the whole
   * row, because it is no longer only opened from one. The leads export's first
   * column is a `Lead Link` naming one campaign contact, so the dialog has to
   * be reachable from an id alone — and it already was in substance: everything
   * rendered here is fetched, and `name` is only a label to show until that
   * lands. Requiring the full row would have meant either a fabricated stub at
   * the call site or a second fetch to build one.
   */
  contact: Pick<CampaignContact, 'id'> & { name?: string | null };
  onClose: () => void;
}) {
  const api = useApi();

  const [journey, setJourney] = useState<CampaignContactJourney | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const campaignContactId = contact.id;

  /** What this dialog is currently *for*. A poll started on one contact can
   *  land after the reader has closed it and opened another. */
  const showing = useRef({ workspaceId, campaignContactId });
  showing.current = { workspaceId, campaignContactId };

  const load = useCallback(async () => {
    const asked = { workspaceId, campaignContactId };
    const current = () =>
      showing.current.workspaceId === asked.workspaceId &&
      showing.current.campaignContactId === asked.campaignContactId;

    try {
      const data = await api<CampaignContactJourney>(
        // Encoded: the id can arrive off `?contact=` in an address somebody
        // hand-edited, and a raw slash in it would name a different route.
        `/api/workspaces/${workspaceId}/campaigns/${campaignId}/contacts/${encodeURIComponent(campaignContactId)}/journey`,
      );
      if (!current()) return;

      setJourney(data);
      setError(null);
    } catch (err) {
      if (!current()) return;
      setError(userMessage(err, 'Could not load this contact’s history.'));
    } finally {
      if (current()) setLoading(false);
    }
  }, [api, workspaceId, campaignId, campaignContactId]);

  useEffect(() => {
    void load();
  }, [load]);

  /**
   * Polled only while a dial is actually running.
   *
   * Everything else on this dialog is history and does not move: a settled
   * journey re-fetched every ten seconds is a request per ten seconds spent
   * redrawing the same rows. The interval is the campaign page's own, rather
   * than a faster one for this dialog alone — two rhythms on one screen is how
   * a reader comes to believe one of them is broken.
   */
  const live = journey?.inFlight ?? null;

  useEffect(() => {
    if (!live) return;

    const timer = setInterval(() => void load(), POLL_MS);

    return () => clearInterval(timer);
  }, [live, load]);

  const name = journey?.contact.name || contact.name || 'Unnamed contact';

  return (
    <FormModal title={`Journey for ${name}`} onClose={onClose}>
      <JourneyBody
        journey={journey}
        loading={loading}
        error={error}
        onRetry={() => void load()}
        workspaceId={workspaceId}
      />
    </FormModal>
  );
}

/** Which row is open. Attempts are keyed on their ordinal, inbound calls on
 *  their call id — an inbound call has no ordinal, and one key space for both
 *  keeps "one open row at a time" true across the two kinds. */
type OpenRowKey = `attempt:${number}` | `inbound:${string}`;

function rowKeyOf(event: JourneyEvent): OpenRowKey | null {
  if (event.kind === 'attempt') return `attempt:${event.attemptNo}`;
  if (event.kind === 'inbound_call' && event.callId) return `inbound:${event.callId}`;
  return null;
}

function JourneyBody({
  journey,
  loading,
  error,
  onRetry,
  workspaceId,
}: {
  journey: CampaignContactJourney | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  workspaceId: string;
}) {
  /** One open row at a time, by construction: the state holds a single row
   *  key, so opening a second closes the first rather than leaving two
   *  transcripts and two players on screen. */
  const [openRow, setOpenRow] = useState<OpenRowKey | null>(null);

  /**
   * The call handle behind the open row, resolved from its key. Read before
   * the early returns below, because the fetch that consumes it is a hook and
   * a hook cannot be reached conditionally — `journey` is null on exactly the
   * renders that return early, and `null` here is "nothing to fetch", which is
   * also the truth.
   */
  const openEvent = openRow
    ? journey?.events.find((event) => rowKeyOf(event) === openRow)
    : undefined;
  const openCallId =
    openEvent && (openEvent.kind === 'attempt' || openEvent.kind === 'inbound_call')
      ? openEvent.callId
      : null;

  const { call: openCall, retry: retryOpenCall } = useOpenCall(workspaceId, openCallId);

  if (loading && !journey) {
    return (
      <div className="flex justify-center py-10 text-[var(--text-faint)]">
        <Loader2 size={18} className="animate-spin" />
      </div>
    );
  }

  if (error && !journey) {
    return (
      <p role="status" className="text-[13px] text-[var(--danger)]">
        {error}{' '}
        <button type="button" onClick={onRetry} className="underline underline-offset-2">
          Try again
        </button>
      </p>
    );
  }

  if (!journey) return null;

  const now = new Date();
  const person = journey.contact;
  /**
   * The journey's own contact block carries no `followUpCount` — the counter
   * travels beside it, on the goal record. Passed in rather than left absent,
   * or the header reads "Retry scheduled" directly above a goal block saying
   * one field of two has been collected.
   */
  const state = deriveContactState(
    { ...person, followUpCount: journey.goal?.followUpCount ?? 0 },
    now,
  );
  const provenance = provenanceEntries(person.metadata ?? {});
  const added = formatRelativeToNow(person.addedAt, now, { past: 'ago' });

  const instants = [
    ...journey.events.map((event) =>
      event.kind === 'attempt' ? event.startedAt : event.kind === 'cooldown' ? event.from : event.at,
    ),
    ...(journey.inFlight ? [journey.inFlight.startedAt] : []),
  ];
  const withDate = spansDays(instants);

  const emptyHistory = journey.events.length === 0 && !journey.inFlight;

  return (
    <div>
      <header className="border-b border-[var(--border)] pb-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-[var(--radius)] bg-[var(--surface)] px-1.5 py-0.5 font-mono text-[12px] text-[var(--text-muted)]">
            {person.phone}
          </span>
          {person.email ? (
            <span className="break-all text-[12.5px] text-[var(--text-muted)]">{person.email}</span>
          ) : null}
          <span className="inline-flex items-center gap-1.5 text-[12.5px]">
            <span
              aria-hidden
              className="h-2 w-2 shrink-0 rounded-full"
              style={{ background: DOT[state.tone] }}
            />
            {state.label}
          </span>
        </div>

        {/* Only the fields the response actually carries. A provenance line
            padded out with "no tags" and "no source" says nothing about this
            contact and pushes the history below the fold. */}
        {provenance.length > 0 || person.tags.length > 0 || added ? (
          <p className="mt-1.5 text-[12px] text-[var(--text-faint)]">
            {[
              ...provenance.map(([key, value]) => `${key}: ${value}`),
              ...(person.tags.length > 0 ? [person.tags.join(', ')] : []),
              ...(added ? [`Added ${added}`] : []),
            ].join(' · ')}
          </p>
        ) : null}
      </header>

      {journey.optOut ? <OptOutBanner optOut={journey.optOut} /> : null}

      {/* Only on a campaign with a goal — `null` is the feature off, and a
          goal block over an ordinary campaign would claim one was set. */}
      {journey.goal ? (
        <GoalStanding goal={journey.goal} settled={isSettledContactState(state)} />
      ) : null}

      {journey.attemptsRecorded === false ? (
        <HistoryGap journey={journey} />
      ) : emptyHistory ? (
        <div className="py-8 text-center">
          <p className="text-[13px] font-medium">Not dialed yet</p>
          <p className="mx-auto mt-1 max-w-[46ch] text-[13px] text-[var(--text-muted)]">
            This contact is on the campaign but no call has been placed.
          </p>
        </div>
      ) : null}

      {journey.events.length > 0 || journey.inFlight ? (
        <ol role="list" className="mt-3 flex flex-col">
          {journey.events.map((event, index) => (
            <TimelineRow
              key={`${event.kind}-${index}`}
              event={event}
              withDate={withDate}
              workspaceId={workspaceId}
              openRow={openRow}
              onOpenRow={setOpenRow}
              openCall={openCall}
              onRetryCall={retryOpenCall}
            />
          ))}

          {journey.inFlight ? (
            <Row
              tone="accent"
              title="On a call now"
              at={clockOf(journey.inFlight.startedAt, withDate)}
            >
              <p className="text-[12.5px] text-[var(--text-muted)]">
                This dial is still running, so it has no outcome yet and no attempt row of its own.
                It will join the history above once it resolves.
              </p>
            </Row>
          ) : null}
        </ol>
      ) : null}

      {/* A refresh that failed keeps what is on screen and says it may be
          stale. A spinner over a history that was nearly right is not an
          improvement. */}
      {error ? (
        <p role="status" className="mt-3 text-[12px] text-[var(--danger)]">
          This history may be out of date — the last refresh failed.
        </p>
      ) : null}

      {/* The row's own contact carries no way to place a call, and neither
          does this dialog. See the note at the top of the file. */}
      <p className="mt-4 text-[12px] text-[var(--text-faint)]">
        Calls are placed by the dispatcher on the campaign’s own schedule.
      </p>
    </div>
  );
}

/**
 * This campaign's do-not-call verdict, above everything else in the dialog.
 *
 * Drawn as loudly as a warning because it changes what every control on the
 * campaign means for this person: this campaign will not dial the number
 * again, whatever the rows below appear to promise. The words carry it — the
 * tint is decoration.
 *
 * **Scoped to the campaign, and the banner has to say so.** Somebody who
 * asked this campaign to stop calling has not asked every campaign in the
 * workspace to, and another campaign may legitimately still dial them. A
 * banner promising a workspace-wide block would tell an operator that their
 * other campaigns are safe when they are not, which is the expensive
 * direction to be wrong in.
 */
function OptOutBanner({ optOut }: { optOut: { reason: string | null; listedAt: string } }) {
  const listed = formatInstant(optOut.listedAt);

  return (
    <p
      role="status"
      className="mt-3 rounded-[var(--radius)] border border-[var(--warning)] bg-[var(--surface)] px-3.5 py-2.5 text-[13px]"
    >
      <span className="font-medium">On this campaign&rsquo;s do-not-call list.</span> This person
      asked not to be called again{optOut.reason ? <> — &ldquo;{optOut.reason}&rdquo;</> : null}.
      This campaign will not dial this number again; another campaign still can.
      {listed ? <> Listed {listed}.</> : null}
    </p>
  );
}

/**
 * The goal as it stands for this contact, above the timeline that produced it.
 *
 * The verdict leads, then what the agent has learned, what the last call did,
 * and what is still needed. The campaign's own goal used to lead instead, back
 * when it was prose an operator had written; the campaign holds no words now,
 * and the verdict is the agent's own against its own prompt — so the reader is
 * told where that judgement is made rather than shown a line the campaign
 * never had.
 *
 * `achieved === false` is worded as settled-without, not failed: they did
 * talk to us, which is the whole reason it settles COMPLETED underneath. And
 * it is cause-neutral on purpose — a partial settles when the budget runs out
 * AND when the person opts out, and the opt-out banner above must not be
 * contradicted by a headline that guessed the reason.
 *
 * `achieved === null` is two states, and the contact's status is what tells
 * them apart. A contact still in play has a verdict coming; a FAILED,
 * SKIPPED or REMOVED one was never judged — nobody answered, or nobody
 * dialled — and "in progress" above a row marked Failed promises a call
 * that is not coming.
 */
function GoalStanding({ goal, settled }: { goal: JourneyGoal; settled: boolean }) {
  const headline =
    goal.achieved === true
      ? 'Goal achieved.'
      : goal.achieved === false
        ? 'Settled without the goal.'
        : settled
          ? 'Settled with no verdict.'
          : 'Goal in progress.';

  /**
   * Blank is absent.
   *
   * `lastCallNote` is typed non-nullable because the platform derives it on
   * every recorded attempt — so `''` is not a note anybody wrote, it is "no
   * attempt has resolved yet", which is exactly the state of every contact on
   * a goal campaign between import and its first dial.
   *
   * **`memory` and `goalMissing` are deliberately not read here.** They are
   * the agent's extracted values played back verbatim, and this dialog is a
   * customer-facing report on a contact rather than a window onto what the
   * extraction returned. The verdict, the last-call note and the follow-up
   * count say where the contact got to without quoting the machinery that
   * decided it. Both fields are still on `JourneyGoal` and still on the wire;
   * nothing here renders them, and nothing added here should.
   */
  const note = goal.lastCallNote?.trim() ?? '';

  return (
    <div className="mt-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5">
      <p className="text-[13px] font-medium">{headline}</p>

      {/* Said once, under the headline it qualifies: the verdict above is the
          agent's, and what it was measured against is in the agent's prompt
          rather than anywhere on this campaign. Without it a reader goes
          looking for a goal on the settings tab and finds a switch. */}
      <p className="mt-1.5 text-[12px] text-[var(--text-faint)]">
        The agent&rsquo;s own verdict, against what its prompt asks for.
      </p>

      {/* The platform writes this on every attempt, silences included — so it is the
          one line that is always true about where this contact got to, right
          up until there has been no attempt. Then it is empty, and a label
          with nothing after it is worse than the line not being there: it
          reads as a sentence that failed to arrive, on every row of a
          campaign the day it is imported. */}
      {note ? (
        <p className="mt-1.5 text-[12px] text-[var(--text-muted)]">Last call: {note}</p>
      ) : null}

      {goal.followUpCount > 0 ? (
        <p className="mt-1.5 text-[12px] text-[var(--text-muted)]">
          {goal.followUpCount} follow-up {goal.followUpCount === 1 ? 'call' : 'calls'} made so far.
        </p>
      ) : null}
    </div>
  );
}

/**
 * What is still knowable about a contact whose attempt rows are gone.
 *
 * The notice and the card are two different jobs: the first says why the
 * timeline is empty, and the second stops the dialog from being empty. A
 * notice alone would leave a reader looking at a blank panel deciding that
 * their contact was never called.
 */
function HistoryGap({ journey }: { journey: CampaignContactJourney }) {
  const person = journey.contact;

  return (
    <div className="mt-3">
      <p
        role="status"
        className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-[12.5px] text-[var(--text-muted)]"
      >
        Per-attempt history for this contact predates attempt recording, so the individual calls
        were not kept. Only the last outcome survived.
      </p>

      <dl className="mt-3 text-[13px]">
        <Fact label="Last outcome">
          {person.disposition ? dispositionLabel(person.disposition) : 'Not recorded'}
        </Fact>
        <Fact label="Answered by">{answeredByPhrase(person.answeredBy)}</Fact>
        <Fact label="Retries consumed">
          {person.attempts} of {journey.campaign.retryCount}
        </Fact>
        {person.callbackCount > 0 ? (
          <Fact label="Callbacks booked">{person.callbackCount}</Fact>
        ) : null}
      </dl>
    </div>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-[var(--border)] py-1 last:border-0">
      <dt className="text-[var(--text-muted)]">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function TimelineRow({
  event,
  withDate,
  workspaceId,
  openRow,
  onOpenRow,
  openCall,
  onRetryCall,
}: {
  event: JourneyEvent;
  withDate: boolean;
  workspaceId: string;
  openRow: OpenRowKey | null;
  onOpenRow: (key: OpenRowKey | null) => void;
  openCall: OpenCall | null;
  onRetryCall: () => void;
}) {
  if (event.kind === 'cooldown') {
    const served = formatMinutesCompact(Math.max(0, Math.round(event.servedMinutes)));
    // A little longer than configured is the ordinary case, not a fault: the
    // sweep runs on an interval rather than to the second.
    const drifted =
      event.scheduledMinutes !== null && event.servedMinutes > event.scheduledMinutes + 1;

    return (
      <Row
        tone="faint"
        node="cooldown"
        title={`Waited ${served}`}
        at={clockOf(event.from, withDate)}
      >
        {event.scheduledMinutes !== null ? (
          <p className="text-[12.5px] text-[var(--text-muted)]">
            The policy asked for {formatMinutesCompact(event.scheduledMinutes)}.
            {drifted
              ? ' A slightly longer wait is normal — the dispatcher sweeps on an interval rather than to the second.'
              : ''}
          </p>
        ) : (
          // No schedule printed. Naming a gap here would name the wrong rung of
          // the ladder, because a callback took an attempt number without
          // consuming a retry.
          <p className="text-[12.5px] text-[var(--text-muted)]">
            This contact has booked a callback, so an attempt number is no longer a retry number and
            the configured gap for this one cannot be identified.
          </p>
        )}
      </Row>
    );
  }

  if (event.kind === 'callback_due') {
    return (
      <Row
        tone="accent"
        node="due"
        title="Callback due — not yet placed"
        at={clockOf(event.at, withDate)}
      >
        <p className="text-[12.5px] text-[var(--text-muted)]">
          The lead asked to be called at this time. This is a promise, not a retry: it ignores the
          retry policy and consumes no attempt.
        </p>
      </Row>
    );
  }

  /**
   * A dropped conversation, and deliberately not the row above it.
   *
   * Nobody named this time. The agent is told to write `null` for a requested
   * time on an immediate callback, so there is no hour to have been promised —
   * Pineyard chose one a few minutes out because the person was mid-sentence. Read
   * as "the lead asked to be called at this time", it sends an operator into
   * the next call apologising for a promise that was never made.
   */
  if (event.kind === 'resume_due') {
    return (
      <Row
        tone="accent"
        node="due"
        title="Resuming a dropped call"
        at={clockOf(event.at, withDate)}
      >
        <p className="text-[12.5px] text-[var(--text-muted)]">
          The call cut out during a real conversation, so Pineyard queued it to be picked back up. Not a
          promise: nobody asked for this time, and the campaign chose it. It goes ahead of the
          retry queue because the person was mid-sentence.
        </p>
      </Row>
    );
  }

  /**
   * A call the campaign ANSWERED, and the branch has to sit above the
   * fall-through rather than inside `AttemptRow`.
   *
   * Everything below this line describes a dial the dispatcher placed: an
   * ordinal, a `startedAt`, a number we dialed FROM, and a sentence about what
   * the retry ladder will do next. An inbound call has none of those, and for
   * the whole of #77's life it was drawn with all four — `Attempt undefined`
   * at `an unreadable time`, `Dialed from` the number that had rung US, and a
   * ladder that has no dial to re-arm.
   */
  if (event.kind === 'inbound_call') {
    return (
      <InboundCallRow
        call={event}
        withDate={withDate}
        workspaceId={workspaceId}
        openRow={openRow}
        onOpenRow={onOpenRow}
        openCall={openCall}
        onRetryCall={onRetryCall}
      />
    );
  }

  return (
    <AttemptRow
      attempt={event}
      withDate={withDate}
      workspaceId={workspaceId}
      openRow={openRow}
      onOpenRow={onOpenRow}
      openCall={openCall}
      onRetryCall={onRetryCall}
    />
  );
}

/**
 * The kind as a title word. `fresh` is silent on purpose — every journey
 * starts with a first call, and labelling the ordinary case would make the
 * four that matter harder to spot.
 *
 * `resume` is its own word rather than a second spelling of `callback`: the
 * dial went out because the line dropped, not because anybody named an hour,
 * and those are the two rows an operator most needs to tell apart.
 */
function kindWord(kind: AttemptKind | null): string | null {
  switch (kind) {
    case 'retry':
      return 'retry';
    case 'callback':
      return 'callback';
    case 'follow_up':
      return 'follow-up';
    case 'resume':
      return 'resumed';
    default:
      return null;
  }
}

/**
 * The agent's verdict as a phrase an operator reads, not as the token it
 * arrived as.
 *
 * `null` for a null verdict AND for a word outside the vocabulary, which the
 * row then says nothing about rather than printing raw — a future action this
 * build has never heard of is exactly the thing not to guess the meaning of
 * on a surface somebody uses to decide whether to call a person again.
 */
function nextActionWord(action: NextAction | null): string | null {
  switch (action) {
    case 'done':
      return 'goal met';
    case 'call_again':
      return 'call again';
    case 'call_back_at':
      return 'call back at the promised time';
    case 'stop':
      return 'stop calling';
    default:
      return null;
  }
}

/**
 * One call the campaign received.
 *
 * Its own row rather than an `AttemptRow` with fields blanked out, because
 * three of the four sentences an attempt row prints are false about it and the
 * fourth is backwards. What it says, and why each line is the line it is:
 *
 * - **`Inbound call`, never `Attempt N`.** Inbound calls are not `CallAttempt`
 *   rows — `attemptNo` is the dial mutual-exclusion token, and the schema
 *   comment on `CampaignInboundCall` says so at length. There is no ordinal to
 *   print and a synthetic one would be a lie that spreads.
 * - **`Rang from`, not `Dialed from`.** The direction is the whole point of
 *   the row; `fromNumber` here is the number that called us.
 * - **No retry-ladder sentence.** Nothing re-arms an inbound call. Whether the
 *   caller rings back is the caller's business, and a line claiming Pineyard will
 *   or will not try again is a promise about a dial that does not exist.
 * - **The time is `at`**, the arrival. There is no `startedAt` to fall back
 *   to, and the fall-back through `AttemptRow` is exactly what rendered
 *   `an unreadable time` on every one of these rows in production.
 *
 * **A row carrying `callId` opens the same panel an attempt does.** That id is
 * `upstreamPhoneCallId` — the platform's call handle, which is what the call
 * and recording routes resolve — and NOT the carrier's `provider_call_id`,
 * which neither route knows. The row is keyed `inbound:<callId>` in the
 * dialog's one open-row state, so opening it closes an open attempt and the
 * other way round: one transcript and one player on screen, whichever kind
 * they belong to. **A null `callId` still opens nothing** — an imported row,
 * or one settled before the column existed. A panel that can only spin is
 * worse than no control at all: the affordance is the promise.
 */
function InboundCallRow({
  call,
  withDate,
  workspaceId,
  openRow,
  onOpenRow,
  openCall,
  onRetryCall,
}: {
  call: JourneyInboundCall;
  withDate: boolean;
  workspaceId: string;
  openRow: OpenRowKey | null;
  onOpenRow: (key: OpenRowKey | null) => void;
  openCall: OpenCall | null;
  onRetryCall: () => void;
}) {
  const tier = call.disposition ? dispositionTier(call.disposition) : null;
  const tone: Tone =
    tier === 'reached'
      ? 'success'
      : tier === 'blocked'
        ? 'danger'
        : tier === 'no-conversation'
          ? 'warning'
          : 'neutral';

  const length = duration(call.durationSecs);

  const at = clockOf(call.at, withDate);
  const callId = call.callId;
  const key = callId ? (`inbound:${callId}` as const) : null;
  const open = key !== null && openRow === key;
  /* An upstream id is not ours to trust as an IDREF. Escaped rather than
     flattened: `_` is escaped too, so `a.b` and `a:b` stay two ids. */
  const domId = callId
    ? `journey-inbound-${callId.replace(/[^A-Za-z0-9-]/g, (c) => `_${c.charCodeAt(0).toString(16)}_`)}`
    : '';

  return (
    <Row
      tone={tone}
      node="inbound"
      expansion={
        /* `key` is non-null exactly when `callId` is; naming both is only so
           TypeScript narrows each for the closure and the panel below. */
        callId && key
          ? {
              id: `${domId}-panel`,
              titleId: `${domId}-title`,
              open,
              onToggle: () => onOpenRow(open ? null : key),
              body: (
                <AttemptPanel
                  workspaceId={workspaceId}
                  subject={`the inbound call at ${at}`}
                  callId={callId}
                  call={openCall}
                  onRetry={onRetryCall}
                />
              ),
            }
          : undefined
      }
      title={`Inbound call — ${
        call.disposition ? dispositionLabel(call.disposition) : 'outcome not recorded'
      }`}
      at={at}
      /* A call still open has no length, and `0:00` would say it ended the
         instant it arrived. `endedAt` is the settle's own stamp, so its
         absence is the honest test for "still on the phone". */
      meta={call.endedAt === null ? 'In progress' : length ? `Lasted ${length}` : 'Length not recorded'}
    >
      <div className="text-[12.5px] text-[var(--text-muted)]">
        <p>Rang from {call.fromNumber}.</p>
      </div>
    </Row>
  );
}

/**
 * One attempt, and — for an attempt there is a call behind — what that call
 * came to, opened in place.
 *
 * **Only a row with a `callId` is interactive.** A cooldown, a callback due
 * and an attempt whose handle the platform never gave us have nothing to open,
 * and a row must not offer what it cannot deliver: the affordance is the
 * promise, and pressing it to reach an apology is worse than no control at
 * all. Those rows stay exactly as they were — text, no button, no hover, no
 * cursor change.
 */
function AttemptRow({
  attempt,
  withDate,
  workspaceId,
  openRow,
  onOpenRow,
  openCall,
  onRetryCall,
}: {
  attempt: JourneyAttempt;
  withDate: boolean;
  workspaceId: string;
  openRow: OpenRowKey | null;
  onOpenRow: (key: OpenRowKey | null) => void;
  openCall: OpenCall | null;
  onRetryCall: () => void;
}) {
  const tier = attempt.disposition ? dispositionTier(attempt.disposition) : null;
  const tone: Tone =
    tier === 'reached'
      ? 'success'
      : tier === 'blocked'
        ? 'danger'
        : tier === 'no-conversation'
          ? 'warning'
          : 'neutral';

  const length = duration(attempt.durationSecs);
  const retry = retryability(attempt.disposition);

  /**
   * How this dial came to be placed, in the title so a follow-up chain reads
   * as one at a glance. `attemptKind` was stamped at claim time; the goal
   * log's own `kind` stands in for rows recorded before the stamp existed.
   * When neither speaks, the title claims nothing — a guessed "(retry)" on a
   * callback somebody booked is the wrong fact about the row an operator is
   * most careful with.
   */
  const kind = kindWord(attempt.attemptKind ?? attempt.goal?.kind ?? null);
  const step = attempt.goal ? nextActionWord(attempt.goal.nextAction) : null;

  const callId = attempt.callId;
  const key = `attempt:${attempt.attemptNo}` as const;
  const open = openRow === key;

  return (
    <Row
      tone={tone}
      expansion={
        callId
          ? {
              id: `journey-attempt-${attempt.attemptNo}-panel`,
              titleId: `journey-attempt-${attempt.attemptNo}-title`,
              open,
              onToggle: () => onOpenRow(open ? null : key),
              body: (
                <AttemptPanel
                  workspaceId={workspaceId}
                  subject={`attempt ${attempt.attemptNo}`}
                  callId={callId}
                  call={openCall}
                  onRetry={onRetryCall}
                />
              ),
            }
          : undefined
      }
      title={`Attempt ${attempt.attemptNo}${kind ? ` (${kind})` : ''} — ${
        attempt.disposition ? dispositionLabel(attempt.disposition) : 'outcome not recorded'
      }`}
      at={clockOf(attempt.startedAt, withDate)}
      meta={length ? `Lasted ${length}` : 'Length not recorded'}
    >
      <div className="text-[12.5px] text-[var(--text-muted)]">
        {/* Each sentence appears only when the field behind it does. A row
            padded with "from an unknown number" states our own record-keeping
            as a fact about the call. */}
        {attempt.fromNumber ? <p>Dialed from {attempt.fromNumber}.</p> : null}
        {attempt.answeredBy ? <p>{answeredByPhrase(attempt.answeredBy)}.</p> : null}
        {/* The backend's own sentence for a dial that produced nothing — a
            platform fault, a refused launch, a dead number. It already says
            what the ladder does with it ("not counted", "will not be called
            again"), so the generic retryability line yields to it: the two
            would contradict each other on exactly these rows. */}
        {attempt.failureReason ? (
          <p className="text-[var(--danger)]">{attempt.failureReason}</p>
        ) : retry ? (
          <p>{retry}</p>
        ) : null}
        {/* Only with a goal record behind it. The agent decides the next step
            and Pineyard's caps, window and do-not-call list are applied on top and
            always win — so a row saying "call again" on a contact that
            settled is not a contradiction, it is how an operator tells a
            budget that ran out from a person who said no.

            A null verdict is said as one — but only on a conversation.
            Extraction that was absent, failed or unreadable is not a
            decision, and Pineyard treating it as a follow-up must not be drawn as
            though the agent had chosen that. A goal entry is recorded on
            every terminal outcome, the silences included, and a voicemail's
            null verdict is not a failure to judge: there was nothing to
            judge. Said there, it reads as the agent falling short at a call
            it never had. */}
        {attempt.goal ? (
          step ? (
            <p>
              Next step: {step}
              {attempt.goal.reason ? ` — ${attempt.goal.reason}` : ''}
            </p>
          ) : tier === 'reached' ? (
            <p>No verdict from this call.</p>
          ) : null
        ) : null}
        {attempt.goal?.callbackNote ? (
          <p>Callback note: &ldquo;{attempt.goal.callbackNote}&rdquo;</p>
        ) : null}
      </div>
    </Row>
  );
}

/**
 * What kind of event a node stands for.
 *
 * The shape carries the meaning and the tint only reinforces it: a call
 * placed, a wait served and a call still owed are three different things, and
 * a reader who cannot separate four hues still reads three shapes. Every row
 * carries its own words as well, so the node is never the only account.
 */
type NodeKind = 'attempt' | 'cooldown' | 'due' | 'inbound';

/** 12px square, centred on the rail, whatever the glyph inside it. Every node
 *  occupies the same box so the rail passes through each of their centres. */
const NODE_BOX = 'relative mt-1 flex h-3 w-3 shrink-0 items-center justify-center';

function Node({ tone, kind }: { tone: Tone; kind: NodeKind }) {
  if (kind === 'cooldown') {
    return (
      // Hollow: nothing was placed. The opaque disc behind the ring knocks the
      // rail out of its middle, so the ring reads as a gap in the thread
      // rather than as a bead threaded onto it.
      <span data-node="cooldown" aria-hidden className={`${NODE_BOX} rounded-full bg-[var(--bg)]`}>
        <span className="h-2 w-2 rounded-full border border-[var(--outcome-undialed-ring)]" />
      </span>
    );
  }

  if (kind === 'due') {
    return (
      <span data-node="due" aria-hidden className={`${NODE_BOX} rounded-full bg-[var(--bg)]`}>
        <Clock size={12} style={{ color: DOT[tone] }} />
      </span>
    );
  }

  // A call that came to us, which is not the same event as a call we placed.
  // The words carry it too, but this file's rule is that the shape carries the
  // meaning first — a reader who cannot separate the hues still reads four
  // shapes.
  if (kind === 'inbound') {
    return (
      <span data-node="inbound" aria-hidden className={`${NODE_BOX} rounded-full bg-[var(--bg)]`}>
        <PhoneIncoming size={12} style={{ color: DOT[tone] }} />
      </span>
    );
  }

  return (
    <span data-node="attempt" aria-hidden className={NODE_BOX}>
      <span className="h-2 w-2 rounded-full" style={{ background: DOT[tone] }} />
    </span>
  );
}

/**
 * What a row opens to, when it has anything to open.
 *
 * Absent is the ordinary case and the safe one: a cooldown, a callback due and
 * an attempt with no call handle all render a plain header with no button, no
 * hover affordance and no cursor change.
 */
interface Expansion {
  /** The panel's id, which the header names through `aria-controls`. */
  id: string;
  /** The title's id, which the panel is labelled by. */
  titleId: string;
  open: boolean;
  onToggle: () => void;
  body: React.ReactNode;
}

/**
 * One entry on the timeline.
 *
 * The dot never speaks alone: every row carries its own words, so a reader who
 * cannot separate the hues reads exactly the same history.
 *
 * A row that can be opened is a **disclosure**, not a dialog: `aria-expanded`
 * and `aria-controls` on the header, `role="region"` labelled by the title on
 * the panel, and no focus trap. The content is inline — trapping focus in it
 * would make Tab stop working inside a page the reader is still reading, and
 * the dialog around this one already traps.
 *
 * The panel element is mounted whether or not it is open, so `aria-controls`
 * always names something real and the height transition has something to
 * animate; only its contents, and its **role**, come and go. That last part
 * matters: a `region` with an accessible name is a landmark, so a permanently
 * roled panel made a journey of six attempts contribute six empty landmarks
 * to the list a screen-reader user navigates by. `aria-controls` asks only
 * that its target resolve to an element, never that the element carry a role,
 * so the role can wait until there is something to be a region of — which
 * costs nothing and beats both of the alternatives it looked like a choice
 * between.
 *
 * **The rail runs the full height of the row, the open panel included.** A
 * journey is one thread with pauses, and a vertical rule that stopped above a
 * transcript would say the call and the row that placed it were separate
 * events. Each row draws its own segment, and because the rows stack with no
 * gaps the segments read as one line; the first starts at its own node and the
 * last ends at its own, so the thread neither begins nor ends in mid-air. A
 * journey of exactly one row draws none at all — a single node is not a
 * thread.
 */
function Row({
  tone,
  title,
  at,
  meta,
  node = 'attempt',
  expansion,
  children,
}: {
  tone: Tone;
  title: string;
  at: string;
  meta?: string;
  node?: NodeKind;
  expansion?: Expansion;
  children?: React.ReactNode;
}) {
  /* Spans, not paragraphs: on an openable row this is the content of a
     `<button>`, which takes phrasing content only — the same reason the
     agents surface's own disclosure headers are spans. */
  const header = (
    <>
      <span className="flex flex-wrap items-baseline justify-between gap-x-3 text-[13px] font-medium">
        <span id={expansion?.titleId}>{title}</span>
        <span className="text-[12px] font-normal tabular-nums text-[var(--text-faint)]">{at}</span>
      </span>
      {meta ? (
        <span className="block text-[12px] text-[var(--text-faint)]">{meta}</span>
      ) : null}
    </>
  );

  return (
    <li className="group relative border-b border-[var(--border)] py-2.5 last:border-0">
      {/* Starts at the first row's node and stops at the last row's, and on a
          journey of one row — where both apply — the two trims cross and it
          collapses to nothing, which is the right drawing for a single node. */}
      <span
        data-rail
        aria-hidden
        className="pointer-events-none absolute top-0 bottom-0 left-[5.5px] w-px bg-[var(--border)] group-first:top-5 group-last:bottom-[calc(100%_-_20px)]"
      />

      <div className="relative flex gap-2.5">
        <Node tone={tone} kind={node} />
        <div className="min-w-0 flex-1">
          {expansion ? (
            <button
              type="button"
              aria-expanded={expansion.open}
              aria-controls={expansion.id}
              onClick={expansion.onToggle}
              className="block w-full cursor-pointer text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
            >
              {header}
            </button>
          ) : (
            header
          )}
          {children}
        </div>
      </div>

      {/* One `grid-template-rows` transition and nothing else: no measured
          height, no `max-height` guess that is either too small for a long
          transcript or slow for a short one. The reduce opt-out sits on the
          same element as the motion it turns off. */}
      {expansion ? (
        <div
          data-motion
          data-open={expansion.open || undefined}
          className={`relative grid transition-[grid-template-rows] duration-[160ms] ease-out motion-reduce:transition-none ${
            expansion.open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'
          }`}
        >
          <div className="min-h-0 overflow-hidden">
            {/* The role is worn only while there is something to be a region
                *of*. `aria-controls` needs its target to exist, not to carry a
                role, so the element stays mounted and roleless when shut —
                where a permanent named region would make every closed row an
                empty landmark in the list a screen-reader user navigates by.
                The label stays unconditional because naming is prohibited on a
                generic element: with no role it does nothing, and a second
                condition that cannot be observed is one no test can defend. */}
            <div
              id={expansion.id}
              role={expansion.open ? 'region' : undefined}
              aria-labelledby={expansion.titleId}
            >
              {expansion.open ? <div className="pt-3 pl-[22px]">{expansion.body}</div> : null}
            </div>
          </div>
        </div>
      ) : null}
    </li>
  );
}
