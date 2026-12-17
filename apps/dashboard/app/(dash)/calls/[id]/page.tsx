'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ArrowLeft, Loader2 } from 'lucide-react';
import { useWorkspace } from '@/components/workspace-provider';
import { ApiError, useApi } from '@/lib/api';
import { userMessage } from '@/lib/errors';
import { absoluteTime } from '@/lib/format';
import type { CallDetail as Call } from '@/lib/types';
import { Button } from '@/components/ui/primitives';
import { StatusPill } from '@/components/ui/status-pill';
import { CallTranscript } from '@/components/calls/transcript';
import { RecordingPlayer } from '@/components/calls/recording-player';
import { CallTimeline } from '@/components/calls/timeline';
import { KeyValues } from '@/components/calls/key-values';
import { CopyButton } from '@/components/calls/copy-button';
import { CallActionsPanel } from '@/components/calls/call-actions-panel';
import { duration } from '@/components/calls/format';

/**
 * One call, as a page.
 *
 * The list also opens a call in a slide-over, and both exist on purpose. The
 * panel is the fast path: reaching a filtered result can cost the backend a
 * walk of two thousand upstream rows, and closing a panel spends none of that
 * again. This page is the **addressable** one — a URL to paste into a ticket,
 * a target for a link from elsewhere in the product, and a surface with room
 * for the timeline and the details rail the panel has no space for. A reader
 * who arrives here by link pays one detail fetch and no walk at all.
 *
 * Every panel loads and fails on its own. A recording that cannot be authorised
 * must not take the transcript down with it, which is the rule the panel holds
 * and this page inherits.
 */

function Field({
  label,
  id,
  children,
}: {
  label: string;
  id?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-0.5" data-testid={id}>
      <dt className="text-[11.5px] text-[var(--text-muted)]">{label}</dt>
      <dd className="text-[13px]">{children}</dd>
    </div>
  );
}

/** One of the three headline numbers. */
function Metric({
  label,
  id,
  children,
}: {
  label: string;
  id?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="bg-[var(--bg)] px-4 py-3" data-testid={id}>
      <p className="text-[11px] tracking-wide text-[var(--text-muted)] uppercase">{label}</p>
      <p className="mt-1 text-[13.5px] font-medium">{children}</p>
    </div>
  );
}

/** A value, or an explicit statement that there is not one. Never blank, which
 *  reads as a rendering fault rather than as "we do not know". */
function Value({ children }: { children: string | null | undefined }) {
  if (children === null || children === undefined || children === '') {
    return <span className="text-[var(--text-faint)]">Not reported</span>;
  }
  return <>{children}</>;
}

function Panel({
  title,
  action,
  children,
}: {
  title: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-[var(--radius-lg)] border border-[var(--border)] p-4">
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <h2 className="text-[12px] font-medium text-[var(--text-muted)]">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

function BackToCalls() {
  return (
    <Link
      href="/calls"
      className="inline-flex items-center gap-1.5 text-[12.5px] text-[var(--text-muted)] hover:text-[var(--text)]"
    >
      <ArrowLeft size={14} />
      Back to calls
    </Link>
  );
}

export default function CallDetailPage() {
  const { activeWorkspace } = useWorkspace();
  const api = useApi();
  const params = useParams<{ id: string }>();

  const workspaceId = activeWorkspace?.id;
  const callId = Array.isArray(params.id) ? params.id[0] : params.id;

  const [call, setCall] = useState<Call | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [tokenFailed, setTokenFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notFound, setNotFound] = useState(false);

  /**
   * What a response must still be for to be painted — **both** ids.
   *
   * Comparing only the call id would let a slow response for the same id under
   * the workspace just left paint its transcript and extraction under the new
   * one. This page carries the most sensitive content on the surface.
   */
  const wanted = useRef({ workspaceId, callId });
  wanted.current = { workspaceId, callId };

  const isCurrent = (requested: { workspaceId?: string; callId: string }) =>
    wanted.current.workspaceId === requested.workspaceId &&
    wanted.current.callId === requested.callId;

  /**
   * A fresh playback credential, minted separately from the detail.
   *
   * The token lives two minutes — shorter than the time it takes to read a
   * transcript — so the player asks for another rather than reporting a
   * platform that is working fine.
   */
  const mint = useCallback(
    async (requested: { workspaceId?: string; callId: string }) => {
      if (!requested.workspaceId) return;
      setTokenFailed(false);
      try {
        const minted = await api<{ token: string; expiresIn: number }>(
          `/api/workspaces/${requested.workspaceId}/calls/${encodeURIComponent(requested.callId)}/recording-token`,
        );
        if (!isCurrent(requested)) return;
        setToken(minted.token);
      } catch {
        if (!isCurrent(requested)) return;
        // Stated, not swallowed. Left as "Preparing the recording…" this reads
        // as progress that never arrives.
        setToken(null);
        setTokenFailed(true);
      }
    },
    // `isCurrent` reads a ref, so it is stable.
    [api],
  );

  const load = useCallback(async () => {
    if (!workspaceId || !callId) return;

    setLoading(true);
    setError(null);
    setNotFound(false);
    setCall(null);
    setToken(null);
    setTokenFailed(false);

    const requested = { workspaceId, callId };
    try {
      const data = await api<Call>(
        `/api/workspaces/${workspaceId}/calls/${encodeURIComponent(callId)}`,
      );
      if (!isCurrent(requested)) return;
      setCall(data);
      setLoading(false);

      if (data.recordingAvailable) {
        // Best-effort and separate: `setLoading` is already false, or a slow
        // mint would hold the transcript behind the spinner — the same failure
        // wearing a nicer name.
        void mint(requested);
      }
    } catch (err) {
      if (!isCurrent(requested)) return;
      // A 404 is its own rendering. It is not an error the reader can retry
      // their way out of, and a "Try again" button on it is a lie.
      if (err instanceof ApiError && err.status === 404) setNotFound(true);
      else
        setError(
          userMessage(err, 'This call could not be loaded.', {
            NOT_FOUND: 'That call is not in this workspace.',
          }),
        );
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, workspaceId, callId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (notFound) {
    return (
      <div className="px-8 py-7">
        <BackToCalls />
        <div className="mt-6 rounded-[var(--radius-lg)] border border-dashed border-[var(--border-strong)] px-5 py-12 text-center">
          <p className="text-[13.5px] font-medium">That call is not in this workspace</p>
          <p className="mx-auto mt-1 max-w-[52ch] text-[13px] text-[var(--text-muted)]">
            It may belong to another workspace, or the link may be wrong. Calls are only
            visible to the workspace whose agent or campaign placed them.
          </p>
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="px-8 py-7">
        <BackToCalls />
        <div className="flex justify-center py-24 text-[var(--text-faint)]">
          <Loader2 size={18} className="animate-spin" />
          <span className="sr-only">Loading call</span>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="px-8 py-7">
        <BackToCalls />
        <div className="mt-6">
          <p role="alert" className="text-[13px] text-[var(--danger)]">
            {error}
          </p>
          <Button className="mt-3" onClick={() => void load()}>
            Try again
          </Button>
        </div>
      </div>
    );
  }

  if (!call || !workspaceId) return null;

  return (
    <div className="px-8 py-7">
      <BackToCalls />

      <header className="mt-4">
        <h1 className="flex flex-wrap items-baseline gap-2 font-mono text-[17px] font-semibold tracking-[-0.01em]">
          <span>{call.fromNumber ?? 'Unknown'}</span>
          <span className="text-[var(--text-faint)]">→</span>
          <span>{call.toNumber ?? 'Unknown'}</span>
        </h1>

        {/* The two vocabularies sit with the identity, not eight fields into a
            grid. Voicemail is a disposition and never a status, so both show:
            a header carrying only status reports every voicemail as
            "completed". */}
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
          <span data-testid="field-status">
            <StatusPill status={call.status} />
          </span>
          <span data-testid="field-outcome">
            <StatusPill status={call.disposition} />
          </span>
        </div>

        {/* The three numbers somebody opens a call to read, given their own
            strip so they are not indistinguishable from carrier diagnostics. */}
        <div className="mt-5 grid grid-cols-2 gap-px overflow-hidden rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--border)] sm:grid-cols-3">
          <Metric label="Started" id="field-started">
            {/* The viewer's own timezone — absoluteTime formats locally. */}
            <Value>{call.startedAt ? absoluteTime(call.startedAt) : null}</Value>
          </Metric>
          <Metric label="Duration" id="field-duration">
            <span className="tabular-nums">
              <Value>{duration(call.durationSeconds)}</Value>
            </span>
          </Metric>
          <Metric label="Credits" id="field-credits">
            {call.billing?.creditsCharged ? (
              <span className="tabular-nums">
                {call.billing.creditsCharged}
                {call.billing.shortfall ? (
                  <span className="ml-1.5 text-[11.5px] text-[var(--danger)]">owed</span>
                ) : null}
              </span>
            ) : (
              // Never a zero. A zero asserts a charge that came to nothing; an
              // inbound or hand-placed call is not billed to the workspace at
              // all, which is a different fact.
              <span className="text-[13px] text-[var(--text-faint)]">
                Not charged to this workspace
              </span>
            )}
          </Metric>
        </div>

        <dl className="mt-5 grid grid-cols-2 gap-x-6 gap-y-3.5 sm:grid-cols-3">
          <Field label="Agent" id="field-agent">
            {call.agent ? (
              <Link href={`/agents/${call.agent.id}`} className="hover:text-[var(--accent)]">
                {call.agent.name}
              </Link>
            ) : (
              <Value>{null}</Value>
            )}
          </Field>
          <Field label="Campaign" id="field-campaign">
            {call.campaign ? (
              <Link href={`/campaigns/${call.campaign.id}`} className="hover:text-[var(--accent)]">
                {call.campaign.name}
              </Link>
            ) : (
              <Value>{null}</Value>
            )}
          </Field>
          <Field label="Direction" id="field-direction">
            <Value>{call.direction}</Value>
          </Field>
        </dl>
      </header>

      <div className="mt-6 grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="flex flex-col gap-4">
          <Panel title="Recording">
            <RecordingPlayer
              workspaceId={workspaceId}
              callId={callId}
              available={call.recordingAvailable}
              processingComplete={call.processingComplete}
              token={token}
              unauthorized={tokenFailed}
              onRenew={() => void mint({ workspaceId, callId })}
            />
          </Panel>

          <Panel title="Transcript">
            <CallTranscript
              transcript={call.transcript}
              processingComplete={call.processingComplete}
            />
          </Panel>

          {/* Under the transcript, because it is read after it: the question
              this answers — did the sheet get written, did the email go — is
              the one somebody has once they know how the call went.

              It brings its own header and its own failure, rather than sitting
              inside `Panel` above: a second hop into the platform's log store
              fails on its own schedule, and the rule this page keeps is that
              no panel takes another down with it. */}
          <CallActionsPanel
            workspaceId={workspaceId}
            callId={callId}
            agentId={call.agent?.id ?? null}
          />
        </div>

        <aside className="flex flex-col gap-4">
          <Panel title="Variables sent">
            <KeyValues
              values={call.variables}
              empty="No variables were supplied for this call."
            />
          </Panel>

          <Panel title="Extraction results">
            {call.extraction ? (
              <KeyValues values={call.extraction} />
            ) : (
              <p className="text-[12.5px] text-[var(--text-muted)]">
                {call.processingComplete
                  ? 'No extraction was configured for this agent.'
                  : 'This call is still being processed.'}
              </p>
            )}
          </Panel>

          <Panel title="Timeline">
            <CallTimeline events={call.timeline} source={call.timelineSource} />
          </Panel>

          <Panel title="Call">
            <dl className="space-y-2.5">
              <Field label="Answered by" id="field-answered-by">
                <Value>{call.answeredBy}</Value>
              </Field>
              {/* The end reason is the everyday line — a sentence the backend
                  authors from the platform's end_call_reason, never the raw
                  token. Hangup cause and source are the deprecated raw pair;
                  the rows stay for good as the fallback on calls settled
                  before the platform sent an end reason, and read "—" on the
                  calls after that. */}
              {call.endReason ? (
                <Field label="How it ended" id="field-end-reason">
                  <Value>{call.endReason}</Value>
                </Field>
              ) : null}
              <Field label="Hangup cause" id="field-hangup-cause">
                <Value>{call.hangupCause}</Value>
              </Field>
              <Field label="Hangup source" id="field-hangup-source">
                <Value>{call.hangupSource}</Value>
              </Field>
              <Field label="Billed duration" id="field-billed">
                <Value>
                  {call.billing?.billedSeconds !== null &&
                  call.billing?.billedSeconds !== undefined
                    ? duration(call.billing.billedSeconds)
                    : duration(call.billDurationSeconds)}
                </Value>
              </Field>
            </dl>
            <div className="mt-3 border-t border-[var(--border)] pt-3">
              <p className="text-[11.5px] text-[var(--text-muted)]">Call id</p>
              <p className="mt-0.5 font-mono text-[11.5px] break-all">{call.id}</p>
              <CopyButton className="mt-1" value={call.id ?? ''} label="Copy call id" />
            </div>
          </Panel>
        </aside>
      </div>
    </div>
  );
}
