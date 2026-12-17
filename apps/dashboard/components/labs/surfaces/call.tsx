'use client';

import Link from 'next/link';
import { ArrowLeft, Download, Play } from 'lucide-react';
import type { CallDetail } from '@/lib/types';
import { absoluteTime } from '@/lib/format';
import { StatusPill } from '@/components/ui/status-pill';
import { CallTranscript } from '@/components/calls/transcript';
import { RecordingPlayer } from '@/components/calls/recording-player';
import { CallTimeline } from '@/components/calls/timeline';
import { KeyValues } from '@/components/calls/key-values';
import { CopyButton } from '@/components/calls/copy-button';
import { duration } from '@/components/calls/format';
import {
  AudioPlayerButton,
  AudioPlayerDuration,
  AudioPlayerProgress,
  AudioPlayerProvider,
  AudioPlayerSpeed,
  AudioPlayerTime,
  useAudioPlayer,
  useAudioPlayerTime,
} from '@/components/ui/audio-player';
import { AudioScrubber } from '@/components/ui/waveform';
import {
  TranscriptViewerAudio,
  TranscriptViewerContainer,
  TranscriptViewerPlayPauseButton,
  TranscriptViewerScrubBar,
  TranscriptViewerWords,
} from '@/components/ui/transcript-viewer';
import { Conversation, ConversationContent } from '@/components/ui/conversation';
import { Message, MessageContent } from '@/components/ui/message';
import { Response } from '@/components/ui/response';
import { ShimmeringText } from '@/components/ui/shimmering-text';
import { SAMPLE_DURATION, SAMPLE_SRC, SAMPLE_WAVEFORM } from '@/components/labs/voice-fixtures';
import { LAB_CALL_ALIGNMENT, LAB_CALL_DETAIL, LAB_CALL_PENDING } from './calls-fixtures';
import { SurfaceDecisions, SurfaceFrame, SurfacePage, SurfaceShell } from './calls';

/**
 * Surface lab: one call, as app/(dash)/calls/[id]/page.tsx lays it out.
 * Today the recording is a hand-built player (native <audio>, play button,
 * m:ss, a range input, 1x–2x speed buttons, Download) and the transcript is
 * an inline list of labelled turns — neither is a modal. The proposal keeps
 * every fact and the two pills, and replaces those two panels with the
 * vendored ElevenLabs pieces over /labs/sample.wav.
 */

// ---- the page's own helpers, mirrored ---------------------------------------

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-[11.5px] text-[var(--text-muted)]">{label}</dt>
      <dd className="text-[13px]">{children}</dd>
    </div>
  );
}

function Metric({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="bg-[var(--bg)] px-4 py-3">
      <p className="text-[11px] tracking-wide text-[var(--text-muted)] uppercase">{label}</p>
      <p className="mt-1 text-[13.5px] font-medium">{children}</p>
    </div>
  );
}

function Value({ children }: { children: string | null | undefined }) {
  if (children === null || children === undefined || children === '') {
    return <span className="text-[var(--text-faint)]">Not reported</span>;
  }
  return <>{children}</>;
}

function Panel({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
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

/** Header, the three metrics and the three facts — identical in every frame. */
function CallHeader({ call }: { call: CallDetail }) {
  return (
    <>
      <Link
        href="/calls"
        onClick={(e) => e.preventDefault()}
        className="inline-flex items-center gap-1.5 text-[12.5px] text-[var(--text-muted)] hover:text-[var(--text)]"
      >
        <ArrowLeft size={14} />
        Back to calls
      </Link>

      <header className="mt-4">
        <h1 className="flex flex-wrap items-baseline gap-2 font-mono text-[17px] font-semibold tracking-[-0.01em]">
          <span>{call.fromNumber ?? 'Unknown'}</span>
          <span className="text-[var(--text-faint)]">→</span>
          <span>{call.toNumber ?? 'Unknown'}</span>
        </h1>

        {/* The two pills, exactly as shipped: status and outcome side by side. */}
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5" data-testid="call-pills">
          <StatusPill status={call.status} />
          <StatusPill status={call.disposition} />
        </div>

        <div className="mt-5 grid grid-cols-2 gap-px overflow-hidden rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--border)] sm:grid-cols-3">
          <Metric label="Started">
            <Value>{call.startedAt ? absoluteTime(call.startedAt) : null}</Value>
          </Metric>
          <Metric label="Duration">
            <span className="tabular-nums">
              <Value>{duration(call.durationSeconds)}</Value>
            </span>
          </Metric>
          <Metric label="Credits">
            {call.billing?.creditsCharged ? (
              <span className="tabular-nums">
                {call.billing.creditsCharged}
                {call.billing.shortfall ? <span className="ml-1.5 text-[11.5px] text-[var(--danger)]">owed</span> : null}
              </span>
            ) : (
              <span className="text-[13px] text-[var(--text-faint)]">Not charged to this workspace</span>
            )}
          </Metric>
        </div>

        <dl className="mt-5 grid grid-cols-2 gap-x-6 gap-y-3.5 sm:grid-cols-3">
          <Field label="Agent">
            {call.agent ? (
              <Link href={`/agents/${call.agent.id}`} onClick={(e) => e.preventDefault()} className="hover:text-[var(--accent)]">
                {call.agent.name}
              </Link>
            ) : (
              <Value>{null}</Value>
            )}
          </Field>
          <Field label="Campaign">
            {call.campaign ? (
              <Link href={`/campaigns/${call.campaign.id}`} onClick={(e) => e.preventDefault()} className="hover:text-[var(--accent)]">
                {call.campaign.name}
              </Link>
            ) : (
              <Value>{null}</Value>
            )}
          </Field>
          <Field label="Direction">
            <Value>{call.direction}</Value>
          </Field>
        </dl>
      </header>
    </>
  );
}

/** The details rail, unchanged in every frame. */
function DetailsRail({ call }: { call: CallDetail }) {
  return (
    <aside className="flex flex-col gap-4">
      <Panel title="Variables sent">
        <KeyValues values={call.variables} empty="No variables were supplied for this call." />
      </Panel>
      <Panel title="Extraction results">
        {call.extraction ? (
          <KeyValues values={call.extraction} />
        ) : (
          <p className="text-[12.5px] text-[var(--text-muted)]">
            {call.processingComplete ? 'No extraction was configured for this agent.' : 'This call is still being processed.'}
          </p>
        )}
      </Panel>
      <Panel title="Timeline">
        <CallTimeline events={call.timeline} source={call.timelineSource} />
      </Panel>
      <Panel title="Call">
        <dl className="space-y-2.5">
          <Field label="Answered by">
            <Value>{call.answeredBy}</Value>
          </Field>
          <Field label="Hangup cause">
            <Value>{call.hangupCause}</Value>
          </Field>
          <Field label="Hangup source">
            <Value>{call.hangupSource}</Value>
          </Field>
          <Field label="Billed duration">
            <Value>
              {call.billing?.billedSeconds !== null && call.billing?.billedSeconds !== undefined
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
  );
}

function Layout({ call, children }: { call: CallDetail; children: React.ReactNode }) {
  return (
    <div className="px-8 py-7">
      <CallHeader call={call} />
      <div className="mt-6 grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="flex flex-col gap-4">{children}</div>
        <DetailsRail call={call} />
      </div>
    </div>
  );
}

// ---- current -----------------------------------------------------------------

/**
 * The shipped player's chrome with fixed values. RecordingPlayer streams from
 * the backend's recording route and the lab never calls the backend, so the
 * real component is mounted in its pre-token state below and its playing
 * state is shown as this static copy of its own markup.
 */
function ShippedPlayerReplica() {
  return (
    <div className="rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] px-4 py-3.5" data-testid="shipped-player-replica">
      <div className="flex items-center gap-3">
        <button
          type="button"
          aria-label="Play"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--text)] text-[var(--bg)] hover:opacity-90"
        >
          <Play size={14} className="ml-0.5" />
        </button>
        <span className="text-[11.5px] tabular-nums text-[var(--text-muted)]">0:00</span>
        <input type="range" aria-label="Seek" min={0} max={254} step={0.1} defaultValue={0} className="h-1 flex-1 cursor-pointer accent-[var(--text)]" />
        <span className="text-[11.5px] tabular-nums text-[var(--text-muted)]">4:14</span>
      </div>
      <div className="mt-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-1" role="group" aria-label="Playback speed">
          {[1, 1.25, 1.5, 2].map((rate) => (
            <button
              key={rate}
              type="button"
              aria-pressed={rate === 1}
              className={`rounded-[var(--radius)] px-1.5 py-0.5 text-[11.5px] tabular-nums ${
                rate === 1 ? 'bg-[var(--text)] text-[var(--bg)]' : 'text-[var(--text-muted)] hover:bg-[var(--surface-hover)]'
              }`}
            >
              {rate}x
            </button>
          ))}
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-[var(--radius)] px-1.5 py-1 text-[11.5px] text-[var(--text-muted)]">
          <Download size={13} />
          Download
        </span>
      </div>
    </div>
  );
}

function CurrentCall() {
  const call = LAB_CALL_DETAIL;
  return (
    <Layout call={call}>
      <Panel title="Recording">
        <div className="flex flex-col gap-3">
          <ShippedPlayerReplica />
          <p className="text-[11.5px] text-[var(--text-faint)]">
            Above: the shipped player&rsquo;s markup with fixed values. Below: the real RecordingPlayer before its token
            arrives — its playing state needs the backend&rsquo;s recording route, which the lab never calls.
          </p>
          <RecordingPlayer
            workspaceId="ws_lab"
            callId={call.id!}
            available={call.recordingAvailable}
            processingComplete={call.processingComplete}
            token={null}
            unauthorized={false}
            onRenew={() => {}}
          />
        </div>
      </Panel>
      <Panel title="Transcript">
        <CallTranscript transcript={call.transcript} processingComplete={call.processingComplete} />
      </Panel>
    </Layout>
  );
}

// ---- proposed ----------------------------------------------------------------

const SAMPLE_ITEM = { id: 'recording', src: SAMPLE_SRC };

/** Canvas waveform driven by the surrounding AudioPlayerProvider. */
function RecordingScrubber() {
  const player = useAudioPlayer();
  const time = useAudioPlayerTime();
  return (
    <AudioScrubber
      data={SAMPLE_WAVEFORM}
      currentTime={time}
      duration={player.duration ?? SAMPLE_DURATION}
      onSeek={(t) => player.seek(t)}
      height={64}
      barColor="var(--accent)"
      className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3"
    />
  );
}

function ProposedRecording() {
  return (
    <AudioPlayerProvider>
      <div className="rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] px-4 py-3.5">
        <div className="flex items-center gap-3">
          <AudioPlayerButton item={SAMPLE_ITEM} variant="outline" size="icon" />
          <AudioPlayerTime className="text-[11.5px] tabular-nums text-[var(--text-muted)]" />
          <AudioPlayerProgress className="flex-1" />
          <AudioPlayerDuration className="text-[11.5px] tabular-nums text-[var(--text-muted)]" />
          <AudioPlayerSpeed />
          <a
            href={SAMPLE_SRC}
            download="recording.wav"
            className="inline-flex items-center gap-1.5 rounded-[var(--radius)] px-1.5 py-1 text-[11.5px] text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
          >
            <Download size={13} />
            Download
          </a>
        </div>
        <div className="mt-3">
          <RecordingScrubber />
        </div>
      </div>
    </AudioPlayerProvider>
  );
}

function VariantLabel({ children }: { children: React.ReactNode }) {
  return <p className="mb-2 text-[11.5px] font-medium uppercase tracking-wide text-[var(--text-faint)]">{children}</p>;
}

const SPEAKERS: Record<string, string> = { bot: 'Agent', assistant: 'Agent', user: 'Caller', customer: 'Caller' };

function ProposedTranscript({ call }: { call: CallDetail }) {
  const turns = call.transcript.kind === 'turns' ? call.transcript.turns : [];
  return (
    <div className="flex flex-col gap-6">
      <div data-testid="transcript-variant-timed">
        <VariantLabel>A — when per-word timings exist: Transcript Viewer</VariantLabel>
        <TranscriptViewerContainer
          audioSrc={SAMPLE_SRC}
          audioType="audio/wav"
          alignment={LAB_CALL_ALIGNMENT}
          className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4"
        >
          <TranscriptViewerAudio preload="metadata" />
          <p className="mb-2 text-[12px] font-medium text-[var(--text-muted)]">Agent</p>
          <TranscriptViewerWords className="text-[14px] leading-relaxed" />
          <div className="mt-4 flex items-center gap-3">
            <TranscriptViewerPlayPauseButton variant="outline" size="icon" />
            <TranscriptViewerScrubBar className="flex-1" />
          </div>
        </TranscriptViewerContainer>
        <p className="mt-2 text-[11.5px] text-[var(--text-faint)]">
          Applies once the transcript carries character or word timings. The viewer owns its own audio element, so this
          plays the clip a second time; sharing the Audio Player&rsquo;s element needs a hook change or a timings-only
          mode.
        </p>
      </div>

      <div data-testid="transcript-variant-turns">
        <VariantLabel>B — when only turns exist (today&rsquo;s shape): Conversation + Message / Response</VariantLabel>
        <Conversation className="h-[320px] rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)]">
          <ConversationContent className="px-4">
            {turns.map((turn, i) => {
              const from = SPEAKERS[turn.role.toLowerCase()] === 'Caller' ? 'user' : 'assistant';
              return (
                <Message key={i} from={from}>
                  <MessageContent>
                    <span className="mb-1 block text-[11.5px] text-[var(--text-muted)]">
                      {SPEAKERS[turn.role.toLowerCase()] ?? turn.role}
                      {turn.timestamp ? ` · ${absoluteTime(turn.timestamp)}` : ''}
                    </span>
                    {from === 'assistant' ? <Response>{turn.content}</Response> : turn.content}
                  </MessageContent>
                </Message>
              );
            })}
          </ConversationContent>
        </Conversation>
        <p className="mt-2 text-[11.5px] text-[var(--text-faint)]">
          Applies to every call today: the transcript field is turns with a timestamp per turn and no word timings.
        </p>
      </div>
    </div>
  );
}

function ProposedCall() {
  const call = LAB_CALL_DETAIL;
  return (
    <Layout call={call}>
      <Panel title="Recording">
        <ProposedRecording />
      </Panel>
      <Panel
        title="Transcript"
        action={<CopyButton value={LAB_CALL_DETAIL.transcript.kind === 'turns' ? LAB_CALL_DETAIL.transcript.turns.map((t) => `${SPEAKERS[t.role] ?? t.role}: ${t.content}`).join('\n') : ''} label="Copy transcript" />}
      >
        <ProposedTranscript call={call} />
      </Panel>
    </Layout>
  );
}

function ProposedPendingCall() {
  const call = LAB_CALL_PENDING;
  return (
    <Layout call={call}>
      <Panel title="Recording">
        <RecordingPlayer
          workspaceId="ws_lab"
          callId={call.id!}
          available={call.recordingAvailable}
          processingComplete={call.processingComplete}
          token={null}
          unauthorized={false}
          onRenew={() => {}}
        />
      </Panel>
      <Panel title="Transcript">
        <div className="rounded-[var(--radius)] border border-dashed border-[var(--border-strong)] px-4 py-6 text-center">
          <ShimmeringText text="Transcript still being written…" className="text-[13px]" />
        </div>
      </Panel>
    </Layout>
  );
}

// ---- page --------------------------------------------------------------------

export function CallSurface() {
  return (
    <SurfacePage
      title="Surface: call"
      note="One call as app/(dash)/calls/[id]/page.tsx lays it out, then the same page with the recording as Audio Player + waveform and the transcript as Transcript Viewer or Conversation. Facts, pills and the details rail do not move. The clip is /labs/sample.wav."
    >
      <SurfaceFrame label="Current">
        <SurfaceShell pathname="/calls">
          <CurrentCall />
        </SurfaceShell>
      </SurfaceFrame>
      <SurfaceDecisions
        components="StatusPill ×2, RecordingPlayer (native <audio>, range input, 1x–2x buttons, Download), CallTranscript (inline labelled turns, Copy transcript), CallTimeline, KeyValues, CopyButton — all as shipped. Recording and transcript are inline panels, not a modal."
        changes="Nothing; this is the reference."
        stays="Everything."
      />

      <SurfaceFrame label="Proposed">
        <SurfaceShell pathname="/calls">
          <ProposedCall />
        </SurfaceShell>
      </SurfaceFrame>
      <SurfaceDecisions
        components="Audio Player (button, time, progress, duration, speed) with AudioScrubber waveform beneath; Transcript Viewer (variant A) or Conversation + Message / Response (variant B); StatusPill, KeyValues, CallTimeline, CopyButton unchanged."
        changes={
          <>
            The Recording panel becomes the Audio Player with the clip&rsquo;s RMS bars as a seekable waveform; the
            token-renewal and download behaviour of RecordingPlayer would move into the provider&rsquo;s item source.
            The Transcript panel becomes variant B for every call today (turns only) and variant A once the backend
            returns per-word timings; both are shown so the reviewer sees each. Assistant turns go through Response
            (markdown) only if transcripts ever carry markup — plain text otherwise, and streamdown can go.
          </>
        }
        stays="The header numbers, the status and outcome pills exactly as shipped, the three metrics, Agent / Campaign / Direction, the whole details rail (variables, extraction, timeline, carrier detail, call id), and every absence sentence."
      />

      <SurfaceFrame label="Proposed — transcript still pending">
        <SurfaceShell pathname="/calls">
          <ProposedPendingCall />
        </SurfaceShell>
      </SurfaceFrame>
      <SurfaceDecisions
        components="Shimmering Text for the one line that is pending; RecordingPlayer's own 'still being processed' sentence."
        changes="The dashed absence box keeps its shape but its sentence shimmers while processingComplete is false, so the reader sees text that is arriving rather than text that is absent."
        stays="Every other absence — did not connect, no transcript, no recording — stays static: nothing is pending there."
      />
    </SurfacePage>
  );
}
