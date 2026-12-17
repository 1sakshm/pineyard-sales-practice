'use client';

import { CircleCheck, Headphones, Volume2 } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { LevelBar } from './level-bar';
import { MicHelp } from './mic-help';
import { Button } from './ui';
import { playCue, SPEAKING_LEVEL, startMeter } from '@/lib/audio-level';
import {
  audioConstraints,
  listAudioDevices,
  micProblemOf,
  routeToSpeaker,
  type AudioDevices,
  type DeviceChoice,
  type MicProblem,
} from '@/lib/microphone';

function newAudioContext(): AudioContext | null {
  const w = window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext };
  const Ctor = w.AudioContext ?? w.webkitAudioContext;
  try {
    return Ctor ? new Ctor() : null;
  } catch {
    return null;
  }
}

/**
 * "Check microphone and speaker" before a call: pick the devices, watch the
 * meter move while talking, play a test sound. Opens no call and costs
 * nothing. The choice is handed to the call (Pipecat `updateMic`, `setSinkId`).
 */
export function DeviceCheck({
  choice,
  onChange,
  onClose,
}: {
  choice: DeviceChoice;
  onChange: (choice: DeviceChoice) => void;
  onClose: () => void;
}) {
  const [devices, setDevices] = useState<AudioDevices>({ inputs: [], outputs: [] });
  const [problem, setProblem] = useState<MicProblem | null>(null);
  const [heard, setHeard] = useState(false);
  const [ready, setReady] = useState(false);
  const level = useRef(0);
  const contextRef = useRef<AudioContext | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const stopMeterRef = useRef<(() => void) | null>(null);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const micId = useId();
  const speakerId = useId();
  const headingId = useId();

  const stopStream = useCallback(() => {
    stopMeterRef.current?.();
    stopMeterRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  }, []);

  // Open the chosen microphone and meter it; re-run when the choice changes.
  useEffect(() => {
    let cancelled = false;
    const open = async () => {
      setHeard(false);
      setReady(false);
      stopStream();
      const media = typeof navigator === 'undefined' ? undefined : navigator.mediaDevices;
      if (!media?.getUserMedia) {
        setProblem('unsupported');
        return;
      }
      try {
        let stream: MediaStream;
        try {
          stream = await media.getUserMedia(audioConstraints(choice.micId));
        } catch (err) {
          if (!choice.micId) throw err;
          // The remembered mic is gone: fall back to the default.
          stream = await media.getUserMedia(audioConstraints(null));
        }
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        setProblem(null);
        contextRef.current ??= newAudioContext();
        const context = contextRef.current;
        if (context) {
          if (context.state === 'suspended') void context.resume().catch(() => undefined);
          stopMeterRef.current = startMeter(context, stream, level);
        }
        setDevices(await listAudioDevices());
        if (!cancelled) setReady(true);
      } catch (err) {
        if (!cancelled) setProblem(micProblemOf(err));
      }
    };
    void open();
    return () => {
      cancelled = true;
    };
  }, [choice.micId, stopStream]);

  // "We can hear you" once the meter has moved past room noise.
  useEffect(() => {
    if (!ready || heard) return;
    const timer = setInterval(() => {
      if (level.current > SPEAKING_LEVEL) setHeard(true);
    }, 150);
    return () => clearInterval(timer);
  }, [ready, heard]);

  // Release the microphone and the audio context when the panel closes.
  useEffect(() => {
    headingRef.current?.focus();
    return () => {
      stopStream();
      const context = contextRef.current;
      contextRef.current = null;
      if (context && context.state !== 'closed') void context.close().catch(() => undefined);
    };
  }, [stopStream]);

  const playTestSound = async () => {
    const context = (contextRef.current ??= newAudioContext());
    if (!context) return;
    if (context.state === 'suspended') await context.resume().catch(() => undefined);
    if (choice.speakerId && typeof Audio !== 'undefined') {
      // Route through an element so the chosen speaker is used.
      const destination = context.createMediaStreamDestination();
      const element = new Audio();
      element.srcObject = destination.stream;
      await routeToSpeaker(element, choice.speakerId);
      playCue(context, destination);
      void element.play().catch(() => undefined);
      setTimeout(() => {
        element.pause();
        element.srcObject = null;
      }, 800);
      return;
    }
    playCue(context);
  };

  const selectClass =
    'h-11 w-full rounded-[var(--radius)] border border-[var(--border-control)] bg-[var(--bg)] px-3 text-[13.5px] outline-none focus-visible:border-[var(--accent)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] sm:h-9';

  return (
    <section
      aria-labelledby={headingId}
      className="rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] px-4 py-4 sm:px-5"
    >
      <h3 id={headingId} ref={headingRef} tabIndex={-1} className="flex items-center gap-2 text-[14px] font-semibold outline-none">
        <Headphones aria-hidden className="h-4 w-4" />
        Check your microphone and speaker
      </h3>
      <p className="mt-1 text-[13px] text-[var(--text-muted)]">This doesn&apos;t start a call.</p>

      {problem ? (
        <div className="mt-3">
          <MicHelp problem={problem} />
        </div>
      ) : (
        <div className="mt-3 grid gap-3">
          <div>
            <label htmlFor={micId} className="text-[12.5px] font-medium">
              Microphone
            </label>
            <select
              id={micId}
              className={`mt-1 ${selectClass}`}
              value={choice.micId ?? ''}
              onChange={(e) => onChange({ ...choice, micId: e.target.value || null })}
              disabled={!ready && devices.inputs.length === 0}
            >
              <option value="">Default microphone</option>
              {devices.inputs.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.label}
                </option>
              ))}
            </select>
            <div className="mt-2">
              <LevelBar getLevel={() => level.current} tone="success" />
            </div>
            <p role="status" className="mt-1 flex items-center gap-1.5 text-[12.5px]">
              {heard ? (
                <>
                  <CircleCheck aria-hidden className="h-3.5 w-3.5 text-[var(--success)]" />
                  <span className="text-[var(--success)]">We can hear you.</span>
                </>
              ) : (
                <span className="text-[var(--text-muted)]">Say something — the bar should move.</span>
              )}
            </p>
          </div>

          <div>
            {devices.outputs.length > 0 ? (
              <>
                <label htmlFor={speakerId} className="text-[12.5px] font-medium">
                  Speaker
                </label>
                <select
                  id={speakerId}
                  className={`mt-1 ${selectClass}`}
                  value={choice.speakerId ?? ''}
                  onChange={(e) => onChange({ ...choice, speakerId: e.target.value || null })}
                >
                  <option value="">Default speaker</option>
                  {devices.outputs.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.label}
                    </option>
                  ))}
                </select>
              </>
            ) : null}
            <Button className="mt-2" onClick={() => void playTestSound()}>
              <Volume2 aria-hidden className="h-4 w-4" />
              Play test sound
            </Button>
          </div>
        </div>
      )}

      <div className="mt-4">
        <Button variant="primary" onClick={onClose}>
          Done
        </Button>
      </div>
    </section>
  );
}
