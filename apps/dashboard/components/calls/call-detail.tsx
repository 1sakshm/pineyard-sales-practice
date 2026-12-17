'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ExternalLink, Loader2, X } from 'lucide-react';
import { useApi } from '@/lib/api';
import { userMessage } from '@/lib/errors';
import { absoluteTime } from '@/lib/format';
import type { CallDetail as Call } from '@/lib/types';
import { StatusPill } from '@/components/ui/status-pill';
import { Button } from '@/components/ui/primitives';
import { useModalFocus } from '@/components/ui/use-modal-focus';
import { CallTranscript } from './transcript';
import { RecordingPlayer } from './recording-player';
import { CallTimeline } from './timeline';
import { duration, party } from './format';

/**
 * One call, in a panel over the list.
 *
 * A slide-over as well as a page, and both on purpose. This is the cheap path:
 * reaching a call can be expensive — a filtered listing may have walked two
 * thousand rows to find it — and closing a panel spends none of that again,
 * where a navigation there and back spends it twice. `/calls/[id]` is the
 * addressable path, linked from the header here so a reader who opened a call
 * for a quick look can promote it without going back to the list first.
 *
 * Every absent value is stated. A field with no value reads `Not set`; hiding
 * it would make "unset" indistinguishable from "does not exist", which is the
 * rule the agents surface already holds.
 */

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-[11.5px] text-[var(--text-muted)]">{label}</dt>
      <dd className="text-[13px]">{children}</dd>
    </div>
  );
}

/**
 * A value, or an explicit statement that there is not one.
 *
 * Still said out loud — hiding the row would make "unset" indistinguishable
 * from "does not exist" — but in the faint tone, so a panel with several
 * unreported fields does not read as mostly absence.
 */
function Value({ children }: { children: string | null | undefined }) {
  if (children === null || children === undefined || children === '') {
    return <span className="text-[var(--text-faint)]">Not reported</span>;
  }
  return <>{children}</>;
}

/** One of the three headline numbers, in the strip under the header. */
function Metric({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="px-5 py-3.5">
      <p className="text-[11px] tracking-wide text-[var(--text-muted)] uppercase">{label}</p>
      <p className="mt-1 text-[13.5px] font-medium">{children}</p>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="border-t border-[var(--border)] px-5 py-4">
      <h3 className="mb-3 text-[12px] font-medium text-[var(--text-muted)]">{title}</h3>
      {children}
    </section>
  );
}

export function CallDetail({
  workspaceId,
  callId,
  onClose,
  notFound,
}: {
  workspaceId: string;
  callId: string;
  onClose: () => void;
  /**
   * What a 404 means on THIS surface.
   *
   * On the calls list a missing call is almost always a shared link opened by
   * somebody whose workspace does not hold it, which is what the default says.
   * On a campaign's received calls it is likelier that the platform never
   * learned an id for the call at all — imported history, and everything
   * settled before the column existed — and telling that reader the call is in
   * another workspace sends them looking for a workspace that does not exist.
   */
  notFound?: string;
}) {
  const api = useApi();

  const [call, setCall] = useState<Call | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [tokenFailed, setTokenFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  /**
   * What a response must still be for to be painted — **both** ids.
   *
   * The panel is not unmounted between rows, and it is not unmounted on a
   * workspace switch either. Comparing only the call id let a slow response
   * for the same id under the workspace just left pass the check and paint its
   * numbers, transcript and extraction under the new one, which is the panel
   * carrying the most sensitive content on the surface.
   */
  const wanted = useRef({ workspaceId, callId });
  wanted.current = { workspaceId, callId };

  const isCurrent = (requested: { workspaceId: string; callId: string }) =>
    wanted.current.workspaceId === requested.workspaceId &&
    wanted.current.callId === requested.callId;

  /**
   * A fresh playback credential.
   *
   * Separate from the detail fetch and separately recoverable. The token lives
   * two minutes, which is shorter than the time it takes to read a transcript,
   * so the ordinary path is that it is stale by the moment somebody presses
   * play — the player asks for another rather than reporting a platform that
   * is working fine.
   */
  const mint = useCallback(
    async (requested: { workspaceId: string; callId: string }) => {
      setTokenFailed(false);
      try {
        const minted = await api<{ token: string; expiresIn: number }>(
          `/api/workspaces/${requested.workspaceId}/calls/${encodeURIComponent(requested.callId)}/recording-token`,
        );
        if (!isCurrent(requested)) return;
        setToken(minted.token);
      } catch {
        if (!isCurrent(requested)) return;
        // Stated, not swallowed. Left as "Preparing the recording…" this read
        // as progress that never arrived.
        setToken(null);
        setTokenFailed(true);
      }
    },
    // `isCurrent` reads a ref, so it is stable.
    [api],
  );

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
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
        // Minted separately and best-effort: a recording that cannot be
        // authorised must not take the transcript down with it. `setLoading`
        // is already false above, or a slow mint would hold the transcript
        // behind the spinner — which is the same failure wearing a nicer name.
        void mint(requested);
      }
    } catch (err) {
      if (!isCurrent(requested)) return;
      setError(
        userMessage(err, 'This call could not be loaded.', {
          // The most likely failure on a linkable panel: a shared ?call= link
          // opened by somebody whose own workspace does not hold that call.
          // A surface where that is NOT the likely cause says its own.
          NOT_FOUND: notFound ?? 'That call is not in this workspace.',
        }),
      );
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, workspaceId, callId, notFound]);

  useEffect(() => {
    void load();
  }, [load]);

  // Escape, the Tab trap, initial focus and handing focus back on close. This
  // panel claims aria-modal, and only Escape was implemented.
  const panel = useRef<HTMLElement>(null);
  useModalFocus(panel, onClose);

  return (
    <div className="fixed inset-0 z-40 flex justify-end">
      <div
        className="absolute inset-0 bg-black/20"
        onClick={onClose}
        aria-hidden
      />
      <aside
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label="Call detail"
        tabIndex={-1}
        className="relative flex h-full w-full max-w-[620px] flex-col overflow-y-auto border-l border-[var(--border)] bg-[var(--bg)] shadow-xl outline-none"
      >
        {/* Identity leads, and the two outcome words sit with it rather than
            partway down a grid. "Call" told the reader nothing they had not
            just clicked; the numbers and the result are what they came for. */}
        <header className="flex items-start justify-between gap-4 border-b border-[var(--border)] px-5 py-4">
          <div className="min-w-0">
            <h2 className="truncate font-mono text-[14px] font-semibold tracking-[-0.01em]">
              {call ? party(call) : 'Call'}
            </h2>
            {call ? (
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <StatusPill status={call.status} />
                {/* Voicemail is a disposition and never a status, so both are
                    shown — one alone would misreport half the calls here. */}
                <StatusPill status={call.disposition} />
              </div>
            ) : null}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <Link
              href={`/calls/${encodeURIComponent(callId)}`}
              aria-label="Open this call as a page"
              className="inline-flex items-center gap-1.5 rounded-[var(--radius)] px-1.5 py-1 text-[11.5px] text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
            >
              <ExternalLink size={13} />
              Open as page
            </Link>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="rounded-[var(--radius)] p-1 text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
            >
              <X size={16} />
            </button>
          </div>
        </header>

        {loading ? (
          <div className="flex justify-center py-16 text-[var(--text-faint)]">
            <Loader2 size={18} className="animate-spin" />
            <span className="sr-only">Loading call</span>
          </div>
        ) : error ? (
          <div className="px-5 py-6">
            <p role="alert" className="text-[13px] text-[var(--danger)]">
              {error}
            </p>
            <Button className="mt-3" onClick={() => void load()}>
              Try again
            </Button>
          </div>
        ) : call ? (
          <>
            {/* The three numbers somebody opens a call to read, given their own
                strip. In a twelve-row grid they were four rows from the top and
                indistinguishable from the carrier diagnostics beside them. */}
            <div className="grid grid-cols-3 divide-x divide-[var(--border)] border-b border-[var(--border)]">
              <Metric label="Started">
                <Value>{call.startedAt ? absoluteTime(call.startedAt) : null}</Value>
              </Metric>
              <Metric label="Duration">
                <span className="tabular-nums">
                  <Value>{duration(call.durationSeconds)}</Value>
                </span>
              </Metric>
              <Metric label="Credits">
                {/* Never a zero for an uncharged call: an inbound or
                    hand-placed one is not billed to the workspace at all. */}
                {call.billing?.creditsCharged ? (
                  <span className="tabular-nums">{call.billing.creditsCharged}</span>
                ) : (
                  <span className="text-[13px] text-[var(--text-faint)]">Not charged</span>
                )}
              </Metric>
            </div>

            <Section title="Where it came from">
              <dl className="grid grid-cols-2 gap-x-6 gap-y-3.5">
                <Row label="Agent">
                  {call.agent ? (
                    <Link
                      href={`/agents/${call.agent.id}`}
                      className="hover:text-[var(--accent)]"
                    >
                      {call.agent.name}
                    </Link>
                  ) : (
                    <Value>{null}</Value>
                  )}
                </Row>
                <Row label="Campaign">
                  {call.campaign ? (
                    <Link
                      href={`/campaigns/${call.campaign.id}`}
                      className="hover:text-[var(--accent)]"
                    >
                      {call.campaign.name}
                    </Link>
                  ) : (
                    <Value>{null}</Value>
                  )}
                </Row>
                <Row label="Direction">
                  <Value>{call.direction}</Value>
                </Row>
                <Row label="Answered by">
                  <Value>{call.answeredBy}</Value>
                </Row>
              </dl>
            </Section>

            <Section title="Recording">
              <RecordingPlayer
                workspaceId={workspaceId}
                callId={callId}
                available={call.recordingAvailable}
                processingComplete={call.processingComplete}
                token={token}
                unauthorized={tokenFailed}
                onRenew={() => void mint({ workspaceId, callId })}
              />
            </Section>

            <Section title="Transcript">
              <CallTranscript
                transcript={call.transcript}
                processingComplete={call.processingComplete}
              />
            </Section>

            <Section title="Pre-call variables">
              {Object.keys(call.variables).length > 0 ? (
                <dl className="grid grid-cols-2 gap-x-6 gap-y-3">
                  {Object.entries(call.variables).map(([key, value]) => (
                    <Row key={key} label={key}>
                      <span className="font-mono text-[12.5px] break-all">
                        {typeof value === 'object' && value !== null
                          ? JSON.stringify(value)
                          : String(value)}
                      </span>
                    </Row>
                  ))}
                </dl>
              ) : (
                <p className="text-[13px] text-[var(--text-muted)]">
                  No variables were supplied for this call.
                </p>
              )}
            </Section>

            <Section title="Timeline">
              <CallTimeline events={call.timeline} source={call.timelineSource} />
            </Section>

            {/* How the call ended. The end reason is the everyday line — a
                sentence the backend authors from the platform's
                end_call_reason, never the raw token — and leads when the
                backend sends it. Hangup cause and source are the deprecated
                raw pair; the rows stay for good as the fallback on calls
                settled before the platform sent an end reason, and read "—"
                on the calls after that. Diagnostic
                rather than everyday, so the section sits last — but it is
                never hidden: on a failed call this is the most useful part of
                the panel. */}
            <Section title="Carrier detail">
              <dl className="grid grid-cols-2 gap-x-6 gap-y-3.5">
                {call.endReason ? (
                  <Row label="How it ended">
                    <Value>{call.endReason}</Value>
                  </Row>
                ) : null}
                <Row label="Hangup cause">
                  <Value>{call.hangupCause}</Value>
                </Row>
                <Row label="Hangup source">
                  <Value>{call.hangupSource}</Value>
                </Row>
                <Row label="Billed duration">
                  <Value>
                    {call.billing?.billedSeconds !== null &&
                    call.billing?.billedSeconds !== undefined
                      ? duration(call.billing.billedSeconds)
                      : duration(call.billDurationSeconds)}
                  </Value>
                </Row>
              </dl>
            </Section>

            <Section title="Extraction">
              {call.extraction ? (
                <pre className="overflow-x-auto rounded-[var(--radius)] bg-[var(--surface)] p-3 text-[12.5px]">
                  {JSON.stringify(call.extraction, null, 2)}
                </pre>
              ) : (
                <p className="text-[13px] text-[var(--text-muted)]">
                  {call.processingComplete
                    ? 'No extraction was configured for this agent.'
                    : 'This call is still being processed.'}
                </p>
              )}
            </Section>
          </>
        ) : null}
      </aside>
    </div>
  );
}
