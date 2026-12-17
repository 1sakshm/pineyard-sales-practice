'use client';

import dynamic from 'next/dynamic';
import { useEffect, useState } from 'react';
import { PhoneOff } from 'lucide-react';
import { Button } from '@/components/ui/primitives';
import { Sphere } from '@/components/ui/sphere';
import { MicSelector } from '@/components/ui/mic-selector';
import { LiveWaveform } from '@/components/ui/live-waveform';
import type { AgentState } from '@/components/ui/orb';
import { hueOf, orbColors, sphereColors } from '@/components/agents/agent-mark';
import type { AgentDetail } from '@/lib/types';

/**
 * The Test tab during a call.
 *
 * Decision recorded in the "Test Tab Live" artifact
 * (claude.ai/code/artifact/6b6c5c70-d53a-46de-9c72-66e4a17e4b60) and built
 * from the lab (components/labs/surfaces/agent.tsx, `AgentTestLive`): the
 * same sphere as the idle hero with the Orb over it at 40% in multiply blend
 * carrying the live signal, the status line, a row of Mic Selector, Live
 * Waveform and End call, and the running transcript underneath.
 *
 * The lab's row also had a Voice Button reading "Hold to talk · Space". It is
 * not here: the microphone is open for the whole call and the transport does
 * not gate the track on press, so the button promised push-to-talk and did
 * nothing. Review of the Test tab (feat/dashboard-components): a control that
 * promises an action and does not perform it must not ship.
 *
 * Everything here is display. The session — its levels, its events, its
 * microphone — is owned by `useTestSession` in test-panel.tsx and arrives as
 * props, so this file never touches the transport. The one microphone capture
 * is the transport's; its stream comes in as `micStream` and is what the
 * waveform and the selector's preview draw from, so neither opens a second.
 */

/**
 * The Orb, behind a dynamic boundary: it opens a WebGL context on mount, so
 * it must not render on the server. No loading state — the sphere beneath is
 * already the picture, and the Orb only moves its light.
 */
const Orb = dynamic(() => import('@/components/ui/orb').then((m) => m.Orb), { ssr: false });

const NOISE_TEXTURE = '/orb-perlin-noise.png';

let warm: Promise<void> | null = null;

/**
 * The first Orb to request the shared noise texture cold comes back blank
 * (see components/agents/agent-mark.tsx), so it is preloaded before the Orb
 * mounts — once per page.
 */
function warmTexture(): Promise<void> {
  warm ??= import('@react-three/drei').then(({ useTexture }) => {
    useTexture.preload(NOISE_TEXTURE);
  });
  return warm;
}

function WarmOrb(props: React.ComponentProps<typeof Orb>) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let gone = false;
    void warmTexture().then(() => {
      if (!gone) setReady(true);
    });
    return () => {
      gone = true;
    };
  }, []);
  return ready ? <Orb {...props} /> : null;
}

/**
 * Whether the reader asked for less motion.
 *
 * `null` until read, and treated as "yes" until then, so nothing that moves
 * is requested on a first paint that has not yet checked.
 */
function usePrefersReducedMotion(): boolean | null {
  const [reduced, setReduced] = useState<boolean | null>(null);
  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const apply = () => setReduced(mq?.matches ?? false);
    apply();
    mq?.addEventListener?.('change', apply);
    return () => mq?.removeEventListener?.('change', apply);
  }, []);
  return reduced;
}

export type Turn = {
  id: number;
  role: 'user' | 'bot';
  text: string;
  /** Still being transcribed; the text can change under the reader. */
  final: boolean;
};

export function TestLive({
  agent,
  agentState,
  status,
  ending = false,
  getInputVolume,
  getOutputVolume,
  micId,
  onMicChange,
  muted,
  onMutedChange,
  micReady,
  micStream,
  onEnd,
  turns,
}: {
  agent: AgentDetail;
  agentState: AgentState;
  /** The status line, already worded: "Listening · 4:12 left". */
  status: string;
  ending?: boolean;
  getInputVolume: () => number;
  getOutputVolume: () => number;
  micId: string;
  onMicChange: (deviceId: string) => void;
  muted: boolean;
  onMutedChange: (muted: boolean) => void;
  /** The local microphone track has started: the waveform has something to draw. */
  micReady: boolean;
  /**
   * The transport's own microphone stream. Handed to the waveform and the
   * selector so nothing here calls `getUserMedia`: a second capture beside the
   * transport's can mute or fail its track on Safari and on Windows
   * exclusive-mode audio.
   */
  micStream: MediaStream | null;
  onEnd: () => void;
  turns: Turn[];
}) {
  const reduced = usePrefersReducedMotion();
  // Reduced motion: the sphere stays, the Orb is never mounted, and the
  // waveform holds still. `null` (not yet read) counts as reduced.
  const still = reduced !== false;

  return (
    <div
      data-testid="test-live"
      className="mx-auto flex w-full max-w-[900px] flex-col items-center gap-6 rounded-[24px] border border-[var(--border)] bg-[var(--surface)] px-6 py-8"
    >
      <div className="relative size-[200px] overflow-hidden rounded-full ring-1 ring-inset ring-[var(--border)]">
        <Sphere colors={sphereColors(agent.id)} size={200} className="absolute inset-0" />
        {/* The Orb over the sphere: at 40% in multiply it only moves the light. */}
        {still ? null : (
          <div className="absolute inset-0 opacity-40 mix-blend-multiply" data-testid="live-orb">
            <WarmOrb
              colors={orbColors(agent.id)}
              seed={hueOf(agent.id)}
              agentState={agentState}
              volumeMode="manual"
              getInputVolume={getInputVolume}
              getOutputVolume={getOutputVolume}
            />
          </div>
        )}
      </div>

      {/* The Orb is decorative to a screen reader; the state is said here. */}
      <p role="status" className="flex items-center gap-1.5 text-[13px] text-[var(--text-muted)]">
        <span className="h-1.5 w-1.5 rounded-full bg-[var(--danger)]" aria-hidden />
        {status}
      </p>

      <div className="flex flex-wrap items-center justify-center gap-3">
        <MicSelector
          value={micId}
          onValueChange={onMicChange}
          muted={muted}
          onMutedChange={onMutedChange}
          stream={micStream}
        />
        {/* No Voice Button here — see the note at the top of this file. */}
        <div
          data-testid="live-waveform"
          className="w-40 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg)] px-2"
        >
          {/* Draws from the transport's stream; never opens a microphone of
              its own. Without a stream it stays still rather than asking. */}
          <LiveWaveform
            active={micReady && micStream !== null && !muted && !still}
            stream={micStream}
            height={36}
            barColor="var(--accent)"
          />
        </div>
        <Button variant="danger" disabled={ending} onClick={onEnd}>
          <PhoneOff size={14} /> End call
        </Button>
      </div>

      <Transcript turns={turns} />
    </div>
  );
}

/**
 * The running transcript, one line per turn.
 *
 * A plain list rather than the Transcript Viewer: the viewer wants an audio
 * file with per-character alignment, and the session's transcript events
 * carry text only — so there is nothing to feed it until a recording exists.
 */
function Transcript({ turns }: { turns: Turn[] }) {
  return (
    <div
      data-testid="transcript"
      className="w-full max-w-[640px] rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg)] px-4 py-3"
    >
      <p className="mb-2 text-[11.5px] font-medium tracking-[0.06em] text-[var(--text-faint)] uppercase">
        Transcript
      </p>
      {turns.length === 0 ? (
        <p className="text-[13px] text-[var(--text-faint)]">Nothing said yet.</p>
      ) : (
        <ol aria-live="polite" className="flex flex-col gap-1.5 text-[14px] leading-relaxed">
          {turns.map((turn) => (
            <li key={turn.id} className={turn.final ? '' : 'text-[var(--text-muted)]'}>
              <span className="mr-2 text-[11.5px] font-medium tracking-[0.06em] text-[var(--text-faint)] uppercase">
                {turn.role === 'user' ? 'You' : 'Agent'}
              </span>
              {turn.text}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
