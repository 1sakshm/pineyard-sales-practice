'use client';

import { Mic, MicOff, PhoneOff, Volume2, WifiOff } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { BriefPanel } from './brief-card';
import { LevelBar } from './level-bar';
import { Button, DifficultyBadge } from './ui';
import type { CallPhase } from './use-practice-call';
import { formatClock, formatDuration, spokenDuration } from '@/lib/format';
import { CANT_HEAR_YOU, ONE_MINUTE_LEFT, UNDER_MIN_NOTICE } from '@/lib/messages';
import type { Persona } from '@/lib/types';

export { formatClock };

/** Below this many seconds left the remaining clock turns amber. */
const AMBER_AT_SECS = 120;

/** What the screen reader hears: phase changes only, never every turn of the conversation. */
function phaseAnnouncement(phase: CallPhase, answered: boolean, personaName: string): string {
  if (phase === 'connecting') return 'Connecting…';
  if (phase === 'reconnecting') return 'Reconnecting…';
  if (phase === 'ending') return 'Ending the call…';
  if (phase === 'live' && !answered) return 'Customer is picking up…';
  if (phase === 'live') return `Connected to ${personaName}.`;
  return '';
}

/** The live call: who, how long, who is talking, mute, end. Nothing about how it is going. */
export function CallScreen({
  persona,
  phase,
  answered,
  customerSpeaking,
  youSpeaking,
  elapsed,
  remaining,
  muted,
  needsAudioTap,
  cantHearYou,
  minScoredSecs,
  onToggleMute,
  onEnd,
  onTapAudio,
  getInputLevel,
  getOutputLevel,
}: {
  persona: Persona;
  phase: CallPhase;
  answered: boolean;
  customerSpeaking: boolean;
  youSpeaking: boolean;
  elapsed: number;
  remaining: number | null;
  muted: boolean;
  needsAudioTap: boolean;
  cantHearYou: boolean;
  minScoredSecs: number;
  onToggleMute: () => void;
  onEnd: () => void;
  onTapAudio: () => void;
  getInputLevel: () => number;
  getOutputLevel: () => number;
}) {
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const keepTalkingRef = useRef<HTMLButtonElement | null>(null);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const remainingId = useId();
  const confirmId = useId();

  const inProgress = phase === 'live' || phase === 'reconnecting';
  const connecting = phase === 'connecting' || (phase === 'live' && !answered);
  const underMinimum = answered && inProgress && elapsed < minScoredSecs;

  // Focus follows the call: the heading when it opens, so a keyboard or
  // screen-reader user lands on the call rather than on a vanished Start button.
  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  useEffect(() => {
    if (confirmEnd) keepTalkingRef.current?.focus();
  }, [confirmEnd]);

  // The guard only exists while a short call would be thrown away.
  useEffect(() => {
    if (!underMinimum) setConfirmEnd(false);
  }, [underMinimum]);

  const pressEnd = () => {
    if (underMinimum && !confirmEnd) {
      setConfirmEnd(true);
      return;
    }
    setConfirmEnd(false);
    onEnd();
  };

  const status =
    phase === 'connecting'
      ? 'Connecting…'
      : phase === 'reconnecting'
        ? 'Reconnecting…'
        : phase === 'ending'
          ? 'Ending…'
          : !answered
            ? 'Customer is picking up…'
            : customerSpeaking
              ? 'Customer speaking'
              : youSpeaking
                ? "You're speaking"
                : 'Your turn';

  const lowTime = inProgress && remaining !== null && remaining <= AMBER_AT_SECS;

  return (
    <section
      aria-labelledby={`${remainingId}-heading`}
      className="rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] px-4 pt-5 sm:px-8 sm:py-6"
    >
      <p className="sr-only" role="status" aria-live="polite">
        {phaseAnnouncement(phase, answered, persona.name)}
      </p>

      <p className="text-[12px] uppercase tracking-[0.08em] text-[var(--text-faint)]">Talking to</p>
      <div className="mt-1 flex flex-wrap items-center gap-2">
        <h2
          id={`${remainingId}-heading`}
          ref={headingRef}
          tabIndex={-1}
          className="text-[20px] font-semibold tracking-[-0.01em] outline-none"
        >
          {persona.label}
        </h2>
        <DifficultyBadge difficulty={persona.difficulty} />
      </div>

      <p className="mt-4 flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="font-mono text-[28px] tabular-nums" aria-label={`Elapsed ${spokenDuration(elapsed)}`}>
          {formatClock(elapsed)}
        </span>
        {inProgress && remaining !== null ? (
          <span
            className={`text-[14px] font-medium tabular-nums ${lowTime ? 'text-[var(--warning)]' : 'text-[var(--text-muted)]'}`}
          >
            · {formatDuration(remaining)} left
          </span>
        ) : null}
      </p>
      <span id={remainingId} className="sr-only">
        {remaining !== null ? `${spokenDuration(remaining)} left` : ''}
      </span>

      <p className="mt-3 flex items-center gap-2 text-[14px] font-medium">
        {phase === 'reconnecting' ? (
          <WifiOff aria-hidden className="h-4 w-4 text-[var(--warning)]" />
        ) : (
          <span
            aria-hidden
            className={`inline-block h-2.5 w-2.5 rounded-full ${
              connecting ? 'animate-pulse bg-[var(--border-strong)]' : customerSpeaking ? 'bg-[var(--accent)]' : youSpeaking ? 'bg-[var(--success)]' : 'bg-[var(--border-strong)]'
            }`}
          />
        )}
        {status}
      </p>
      {phase === 'reconnecting' ? (
        <p className="mt-1 text-[13px] text-[var(--text-muted)]">Your connection dropped. Trying to get it back…</p>
      ) : null}

      <div className="mt-3 grid gap-2.5">
        <div className="grid grid-cols-[72px_1fr] items-center gap-3">
          <span className="text-[12.5px] text-[var(--text-muted)]">Customer</span>
          <LevelBar getLevel={getOutputLevel} />
        </div>
        <div className="grid grid-cols-[72px_1fr] items-center gap-3">
          <span className="text-[12.5px] text-[var(--text-muted)]">You</span>
          <LevelBar getLevel={getInputLevel} tone="success" />
        </div>
      </div>

      {needsAudioTap ? (
        <Button variant="primary" className="mt-4 w-full h-11 sm:h-11" onClick={onTapAudio}>
          <Volume2 aria-hidden className="h-4 w-4" />
          Tap to hear the customer
        </Button>
      ) : null}

      {cantHearYou && !muted ? (
        <p
          role="alert"
          className="mt-4 rounded-[var(--radius)] border border-[var(--warning)] px-3 py-2 text-[13.5px] font-medium text-[var(--warning)]"
        >
          {CANT_HEAR_YOU}
        </p>
      ) : null}

      {underMinimum ? <p className="mt-4 text-[13px] text-[var(--text-muted)]">{UNDER_MIN_NOTICE}</p> : null}

      {inProgress && remaining !== null && remaining <= 60 ? (
        <p
          role="alert"
          className="mt-4 rounded-[var(--radius)] border border-[var(--warning)] px-3 py-2 text-[13.5px] font-medium text-[var(--warning)]"
        >
          {ONE_MINUTE_LEFT}
        </p>
      ) : null}

      <div className="mt-4">
        <BriefPanel persona={persona} />
      </div>

      {confirmEnd ? (
        <div
          id={confirmId}
          role="alertdialog"
          aria-labelledby={`${confirmId}-text`}
          className="mt-4 rounded-[var(--radius)] border border-[var(--border-strong)] bg-[var(--bg)] px-3 py-3"
        >
          <p id={`${confirmId}-text`} className="text-[13.5px]">
            End now? Calls under 1 minute aren&apos;t reviewed and don&apos;t count toward your progress.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button ref={keepTalkingRef} variant="primary" onClick={() => setConfirmEnd(false)}>
              Keep talking
            </Button>
            <Button variant="danger" onClick={pressEnd}>
              End call
            </Button>
          </div>
        </div>
      ) : null}

      {/* Sticky on phones so End is always under the thumb; inline from `sm` up. */}
      <div className="sticky bottom-0 -mx-4 mt-5 flex items-center justify-between gap-3 border-t border-[var(--border)] bg-[var(--surface)] px-4 py-3 sm:static sm:mx-0 sm:border-0 sm:bg-transparent sm:px-0 sm:py-0">
        <Button
          className="h-11 min-w-[112px] sm:h-11"
          onClick={onToggleMute}
          disabled={!inProgress || !answered}
          aria-pressed={muted}
        >
          {muted ? <MicOff aria-hidden className="h-4 w-4" /> : <Mic aria-hidden className="h-4 w-4" />}
          {muted ? 'Unmute' : 'Mute'}
        </Button>
        <Button
          variant="danger"
          className="h-11 min-w-[112px] sm:h-11"
          onClick={connecting ? onEnd : pressEnd}
          disabled={phase === 'ending' || confirmEnd}
          aria-describedby={remaining !== null ? remainingId : undefined}
        >
          <PhoneOff aria-hidden className="h-4 w-4" />
          {connecting ? 'Cancel' : 'End'}
        </Button>
      </div>
      {muted ? (
        <p className="pb-3 text-[12.5px] text-[var(--text-muted)] sm:mt-2 sm:pb-0">You are muted. The customer can&apos;t hear you.</p>
      ) : null}
    </section>
  );
}
