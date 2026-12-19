'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { cantHearYou, playCue, SPEAKING_LEVEL, startMeter } from '@/lib/audio-level';
import { CONNECT_TIMEOUT, CUSTOMER_LEFT, DROPPED, NOT_PICKED_UP } from '@/lib/messages';
import { routeToSpeaker } from '@/lib/microphone';
import { endBeaconUrl } from '@/lib/practice-api';
import type { EndReason, PracticeSession } from '@/lib/types';

/**
 * One browser voice call with a practice customer, over Pipecat + Daily
 * (loaded on demand: large, and nobody needs it until they press Start).
 *
 * The server cannot end a call, so this hook does:
 * - the cap is a wall-clock deadline (connected time + `max_duration_secs`),
 *   not a decrementing counter — a backgrounded tab throttles timers;
 * - a call that never connects, or whose customer never picks up, ends with
 *   `CONNECT_FAILED` so it does not count toward the daily limit;
 * - a network blip shows "Reconnecting…" for up to 10 s before giving up;
 * - on tab close it sends the one-time end key with `navigator.sendBeacon`
 *   from `pagehide` (and asks the browser to confirm leaving while a call is up);
 * - on unmount it puts everything down (client, AudioContext, audio element,
 *   wake lock) and ends the session best-effort.
 */

export type CallPhase = 'idle' | 'connecting' | 'live' | 'reconnecting' | 'ending';

export interface CallResult {
  sessionId: string;
  /** The room connected, so the platform may have recorded something. */
  connected: boolean;
  /** The customer picked up. False means the call never really happened. */
  answered: boolean;
  reason: EndReason;
  /** A short sentence when the call ended on its own (error, drop, timeout). */
  message?: string;
  /** Seconds from connecting to the end. */
  elapsedSecs: number;
  /** Calls shorter than this are saved but not reviewed. */
  minScoredSecs: number;
  /** The network or the platform cut an answered call: offer a one-tap redial. */
  dropped: boolean;
}

export interface ConnectOptions {
  micId?: string | null;
  speakerId?: string | null;
}

interface ClientLike {
  connect: (opts: { url: string; token: string }) => Promise<unknown>;
  disconnect: () => Promise<unknown>;
  enableMic: (on: boolean) => void;
  on: (event: unknown, handler: (data?: unknown) => void) => void;
  initDevices?: () => Promise<void>;
  updateMic?: (id: string) => void;
}

interface DailyLike {
  on?: (event: string, handler: (ev?: { type?: string }) => void) => void;
}

/** How often the clock is read while live. Sub-second so the cap is never late by a whole tick. */
const TICK_MS = 250;
/** From connected to "picked up" (the customer's pipeline is ready or it speaks). */
export const PICKUP_TIMEOUT_MS = 15_000;
/** How long "Reconnecting…" may last before the call is given up as dropped. */
export const RECONNECT_GRACE_MS = 10_000;
const DEFAULT_CONNECT_TIMEOUT_SECS = 20;
const DEFAULT_MIN_SCORED_SECS = 60;

type AudioContextCtor = typeof AudioContext;

function audioContextCtor(): AudioContextCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { AudioContext?: AudioContextCtor; webkitAudioContext?: AudioContextCtor };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

interface WakeLockLike {
  release: () => Promise<void>;
}

export function usePracticeCall({
  endSession,
  onEnded,
}: {
  endSession: (id: string, reason: EndReason) => Promise<void>;
  onEnded: (result: CallResult) => void;
}) {
  const [phase, setPhaseState] = useState<CallPhase>('idle');
  const [answered, setAnswered] = useState(false);
  const [customerSpeaking, setCustomerSpeaking] = useState(false);
  const [youSpeaking, setYouSpeaking] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [remaining, setRemaining] = useState<number | null>(null);
  const [muted, setMuted] = useState(false);
  const [needsAudioTap, setNeedsAudioTap] = useState(false);
  const [cantHear, setCantHear] = useState(false);
  const [minScoredSecs, setMinScoredSecs] = useState(DEFAULT_MIN_SCORED_SECS);

  const clientRef = useRef<ClientLike | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const contextRef = useRef<AudioContext | null>(null);
  const meterStops = useRef<Array<() => void>>([]);
  const sessionRef = useRef<PracticeSession | null>(null);
  const phaseRef = useRef<CallPhase>('idle');
  const connectedAtRef = useRef<number | null>(null);
  const deadlineRef = useRef<number | null>(null);
  const finishingRef = useRef(false);
  const liveRef = useRef(false);
  const answeredRef = useRef(false);
  const mountedRef = useRef(false);
  const beaconSentRef = useRef<string | null>(null);
  const mutedRef = useRef(false);
  const cuedRef = useRef(false);
  const meterReadyRef = useRef(false);
  const vadSpeakingRef = useRef(false);
  const lastHeardAtRef = useRef<number | null>(null);
  const inputLevel = useRef(0);
  const outputLevel = useRef(0);
  const timers = useRef<{ connect?: ReturnType<typeof setTimeout>; pickup?: ReturnType<typeof setTimeout>; reconnect?: ReturnType<typeof setTimeout> }>({});
  const wakeLockRef = useRef<WakeLockLike | null>(null);

  // Latest callbacks without re-creating everything that closes over them.
  const endRef = useRef(endSession);
  const onEndedRef = useRef(onEnded);
  useEffect(() => {
    endRef.current = endSession;
    onEndedRef.current = onEnded;
  }, [endSession, onEnded]);

  const setPhase = useCallback((next: CallPhase) => {
    phaseRef.current = next;
    setPhaseState(next);
  }, []);

  const clearTimers = useCallback(() => {
    const t = timers.current;
    if (t.connect) clearTimeout(t.connect);
    if (t.pickup) clearTimeout(t.pickup);
    if (t.reconnect) clearTimeout(t.reconnect);
    timers.current = {};
  }, []);

  const ensureContext = useCallback((): AudioContext | null => {
    if (contextRef.current && contextRef.current.state !== 'closed') return contextRef.current;
    const Ctor = audioContextCtor();
    if (!Ctor) return null;
    try {
      contextRef.current = new Ctor();
    } catch {
      contextRef.current = null;
    }
    return contextRef.current;
  }, []);

  /**
   * Call synchronously inside the Start click. Safari only lets an
   * AudioContext run when it was created or resumed in a user gesture.
   */
  const prepareAudio = useCallback(() => {
    const context = ensureContext();
    if (context?.state === 'suspended') void context.resume().catch(() => undefined);
  }, [ensureContext]);

  /** "Tap to hear the customer": the browser refused to autoplay. */
  const resumeAudio = useCallback(() => {
    const context = contextRef.current;
    if (context?.state === 'suspended') void context.resume().catch(() => undefined);
    const element = audioRef.current;
    if (!element) return setNeedsAudioTap(false);
    void element
      .play()
      .then(() => mountedRef.current && setNeedsAudioTap(false))
      .catch(() => undefined);
  }, []);

  const meter = useCallback(
    (track: MediaStreamTrack, into: { current: number }) => {
      const context = ensureContext();
      if (!context || typeof MediaStream === 'undefined') return false;
      try {
        meterStops.current.push(startMeter(context, new MediaStream([track]), into));
        return true;
      } catch {
        return false;
      }
    },
    [ensureContext],
  );

  const releaseWakeLock = useCallback(() => {
    const lock = wakeLockRef.current;
    wakeLockRef.current = null;
    if (lock) void lock.release().catch(() => undefined);
  }, []);

  const teardown = useCallback(async () => {
    const client = clientRef.current;
    clientRef.current = null;
    try {
      await client?.disconnect();
    } catch {
      // Already gone.
    }
    meterStops.current.forEach((stop) => stop());
    meterStops.current = [];
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.srcObject = null;
      audioRef.current = null;
    }
    const context = contextRef.current;
    contextRef.current = null;
    if (context && context.state !== 'closed') void context.close().catch(() => undefined);
    inputLevel.current = 0;
    outputLevel.current = 0;
    meterReadyRef.current = false;
    releaseWakeLock();
  }, [releaseWakeLock]);

  const finish = useCallback(
    async (reason: EndReason, message?: string, opts: { dropped?: boolean } = {}) => {
      if (finishingRef.current) return;
      finishingRef.current = true;
      clearTimers();
      const wasConnected = liveRef.current;
      const wasAnswered = answeredRef.current;
      const connectedAt = connectedAtRef.current;
      const elapsedSecs = connectedAt === null ? 0 : Math.max(0, Math.floor((Date.now() - connectedAt) / 1000));
      // A customer who never picked up means no conversation: tell the server so
      // the call leaves today's count (it checks the transcript, so this is not a loophole).
      const finalReason: EndReason = wasAnswered || reason === 'TIME_CAP' ? reason : 'CONNECT_FAILED';
      setPhase('ending');
      await teardown();

      const session = sessionRef.current;
      sessionRef.current = null;
      // Best effort: the backend reconciles a call whose end it never heard.
      if (session) void endRef.current(session.id, finalReason).catch(() => undefined);

      liveRef.current = false;
      answeredRef.current = false;
      connectedAtRef.current = null;
      deadlineRef.current = null;
      if (!mountedRef.current || !session) return;
      setCustomerSpeaking(false);
      setYouSpeaking(false);
      setAnswered(false);
      setRemaining(null);
      setElapsed(0);
      setNeedsAudioTap(false);
      setCantHear(false);
      mutedRef.current = false;
      setMuted(false);
      setPhase('idle');
      onEndedRef.current({
        sessionId: session.id,
        connected: wasConnected,
        answered: wasAnswered,
        reason: finalReason,
        message,
        elapsedSecs,
        minScoredSecs: session.min_scored_secs ?? DEFAULT_MIN_SCORED_SECS,
        dropped: wasAnswered && opts.dropped === true,
      });
    },
    [clearTimers, setPhase, teardown],
  );

  const markAnswered = useCallback(() => {
    if (answeredRef.current || !liveRef.current || finishingRef.current) return;
    answeredRef.current = true;
    lastHeardAtRef.current = Date.now();
    if (timers.current.pickup) clearTimeout(timers.current.pickup);
    timers.current.pickup = undefined;
    setAnswered(true);
  }, []);

  const goReconnecting = useCallback(() => {
    if (phaseRef.current !== 'live' || finishingRef.current) return;
    setPhase('reconnecting');
    if (timers.current.reconnect) clearTimeout(timers.current.reconnect);
    timers.current.reconnect = setTimeout(() => void finish('ERROR', DROPPED, { dropped: true }), RECONNECT_GRACE_MS);
  }, [finish, setPhase]);

  const backLive = useCallback(() => {
    if (phaseRef.current !== 'reconnecting' || finishingRef.current) return;
    if (timers.current.reconnect) clearTimeout(timers.current.reconnect);
    timers.current.reconnect = undefined;
    setPhase('live');
  }, [setPhase]);

  const connect = useCallback(
    async (session: PracticeSession, opts: ConnectOptions = {}) => {
      finishingRef.current = false;
      liveRef.current = false;
      answeredRef.current = false;
      cuedRef.current = false;
      vadSpeakingRef.current = false;
      lastHeardAtRef.current = null;
      sessionRef.current = session;
      mutedRef.current = false;
      setMuted(false);
      setAnswered(false);
      setCustomerSpeaking(false);
      setYouSpeaking(false);
      setNeedsAudioTap(false);
      setCantHear(false);
      setElapsed(0);
      setRemaining(null);
      setMinScoredSecs(session.min_scored_secs > 0 ? session.min_scored_secs : DEFAULT_MIN_SCORED_SECS);
      setPhase('connecting');

      clearTimers();
      const connectSecs = session.connect_timeout_secs > 0 ? session.connect_timeout_secs : DEFAULT_CONNECT_TIMEOUT_SECS;
      timers.current.connect = setTimeout(() => {
        if (!liveRef.current) void finish('CONNECT_FAILED', CONNECT_TIMEOUT);
      }, connectSecs * 1000);

      try {
        const [{ PipecatClient, RTVIEvent }, { DailyTransport }] = await Promise.all([
          import('@pipecat-ai/client-js'),
          import('@pipecat-ai/daily-transport'),
        ]);
        // Left the page (or gave up) while the client loaded: that path already ended it.
        if (!mountedRef.current || sessionRef.current !== session || finishingRef.current) return;

        // avoidEval: daily-js otherwise evaluates its call-machine bundle as a
        // string, which the production CSP (no 'unsafe-eval') refuses with a
        // fatal EvalError, so no call ever connects. With it, the bundle loads
        // as a <script> from c.daily.co / c.dailywebrtc.*, which script-src allows.
        const transport = new DailyTransport({ dailyConfig: { avoidEval: true } });
        const client = new PipecatClient({
          transport,
          enableMic: true,
          enableCam: false,
          callbacks: {
            onTrackStarted: (track: MediaStreamTrack, participant?: { local?: boolean }) => {
              if (track.kind !== 'audio') return;
              if (participant?.local) {
                meterReadyRef.current = meter(track, inputLevel) || meterReadyRef.current;
                return;
              }
              const element = audioRef.current ?? new Audio();
              element.srcObject = new MediaStream([track]);
              element.autoplay = true;
              audioRef.current = element;
              void routeToSpeaker(element, opts.speakerId).then(() =>
                element.play().catch(() => {
                  // Safari / iOS refuse to play outside a gesture: ask for one tap.
                  if (mountedRef.current && audioRef.current === element) setNeedsAudioTap(true);
                }),
              );
              meter(track, outputLevel);
            },
          },
        }) as unknown as ClientLike;
        clientRef.current = client;

        client.on(RTVIEvent.Connected, () => {
          if (finishingRef.current) return;
          const now = Date.now();
          connectedAtRef.current = now;
          deadlineRef.current = now + session.max_duration_secs * 1000;
          liveRef.current = true;
          if (timers.current.connect) clearTimeout(timers.current.connect);
          timers.current.connect = undefined;
          // Both clocks show from the first frame, not from the first tick.
          setElapsed(0);
          setRemaining(session.max_duration_secs);
          timers.current.pickup = setTimeout(() => {
            if (!answeredRef.current) void finish('CONNECT_FAILED', NOT_PICKED_UP);
          }, PICKUP_TIMEOUT_MS);
          setPhase('live');
        });
        client.on(RTVIEvent.BotReady, markAnswered);
        client.on(RTVIEvent.Disconnected, () =>
          void finish('ERROR', liveRef.current ? DROPPED : CONNECT_TIMEOUT, { dropped: true }),
        );
        client.on(RTVIEvent.BotDisconnected, () => void finish('ERROR', CUSTOMER_LEFT));
        client.on(RTVIEvent.Error, () =>
          void finish('ERROR', liveRef.current ? DROPPED : CONNECT_TIMEOUT, { dropped: true }),
        );
        client.on(RTVIEvent.BotStartedSpeaking, () => {
          markAnswered();
          setCustomerSpeaking(true);
        });
        client.on(RTVIEvent.BotStoppedSpeaking, () => setCustomerSpeaking(false));
        client.on(RTVIEvent.UserStartedSpeaking, () => {
          vadSpeakingRef.current = true;
          lastHeardAtRef.current = Date.now();
          setYouSpeaking(true);
        });
        client.on(RTVIEvent.UserStoppedSpeaking, () => {
          vadSpeakingRef.current = false;
          lastHeardAtRef.current = Date.now();
        });

        // Network interruptions: Daily retries on its own; we say so and give it 10 s.
        try {
          const daily = (transport as unknown as { dailyCallClient?: DailyLike }).dailyCallClient;
          daily?.on?.('network-connection', (ev) => {
            if (ev?.type === 'interrupted') goReconnecting();
            else if (ev?.type === 'connected') backLive();
          });
        } catch {
          // Transport without a call object yet: the window events below still cover it.
        }

        if (opts.micId) {
          try {
            await client.initDevices?.();
            client.updateMic?.(opts.micId);
          } catch {
            // The default microphone still works.
          }
        }

        await client.connect({ url: session.room_url, token: session.token });
        // `connect` resolves once the customer's side is ready.
        markAnswered();
      } catch {
        await finish(liveRef.current ? 'ERROR' : 'CONNECT_FAILED', liveRef.current ? DROPPED : CONNECT_TIMEOUT, {
          dropped: true,
        });
      }
    },
    [backLive, clearTimers, finish, goReconnecting, markAnswered, meter, setPhase],
  );

  /** End (or cancel while connecting). Before the customer picks up this is CONNECT_FAILED. */
  const hangUp = useCallback(() => void finish('REP'), [finish]);

  const toggleMute = useCallback(() => {
    const next = !mutedRef.current;
    mutedRef.current = next;
    clientRef.current?.enableMic(!next);
    // The silence that follows a deliberate mute is not "we can't hear you".
    lastHeardAtRef.current = Date.now();
    setCantHear(false);
    setMuted(next);
  }, []);

  // The cap, the clock, the one-minute cue and the no-input watchdog.
  useEffect(() => {
    if (phase !== 'live' && phase !== 'reconnecting') return;
    const tick = () => {
      const deadline = deadlineRef.current;
      const connectedAt = connectedAtRef.current;
      if (deadline === null || connectedAt === null) return;
      const now = Date.now();
      setElapsed(Math.max(0, Math.floor((now - connectedAt) / 1000)));
      const left = Math.max(0, Math.ceil((deadline - now) / 1000));
      setRemaining(left);
      if (deadline - now <= 0) {
        void finish('TIME_CAP');
        return;
      }
      if (left <= 60 && !cuedRef.current) {
        cuedRef.current = true;
        try {
          navigator.vibrate?.(150);
        } catch {
          // No vibration motor.
        }
        if (contextRef.current) playCue(contextRef.current);
      }
      const levelSpeaking = !mutedRef.current && inputLevel.current > SPEAKING_LEVEL;
      if (levelSpeaking) lastHeardAtRef.current = now;
      setYouSpeaking(levelSpeaking || vadSpeakingRef.current);
      setCantHear(
        answeredRef.current &&
          cantHearYou({
            now,
            lastHeardAt: lastHeardAtRef.current,
            muted: mutedRef.current,
            meterReady: meterReadyRef.current,
          }),
      );
    };
    tick();
    const timer = setInterval(tick, TICK_MS);
    return () => clearInterval(timer);
  }, [phase, finish]);

  // The browser's own connectivity, as a second signal beside Daily's.
  useEffect(() => {
    if (phase !== 'live' && phase !== 'reconnecting') return;
    const offline = () => goReconnecting();
    const online = () => backLive();
    window.addEventListener('offline', offline);
    window.addEventListener('online', online);
    return () => {
      window.removeEventListener('offline', offline);
      window.removeEventListener('online', online);
    };
  }, [phase, goReconnecting, backLive]);

  // Keep the screen awake on phones while a call is up.
  useEffect(() => {
    const inCall = phase === 'connecting' || phase === 'live' || phase === 'reconnecting';
    if (!inCall) {
      releaseWakeLock();
      return;
    }
    const request = () => {
      const nav = navigator as Navigator & { wakeLock?: { request: (type: 'screen') => Promise<WakeLockLike> } };
      if (!nav.wakeLock || wakeLockRef.current || document.visibilityState !== 'visible') return;
      void nav.wakeLock
        .request('screen')
        .then((lock) => {
          if (finishingRef.current || !sessionRef.current) void lock.release().catch(() => undefined);
          else wakeLockRef.current = lock;
        })
        .catch(() => undefined);
    };
    request();
    // The lock is dropped whenever the tab is hidden; take it again on return.
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        wakeLockRef.current = null;
        request();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [phase, releaseWakeLock]);

  // Leaving mid-call: ask first, and if they leave anyway, a beacon ends the call
  // (no fetch survives a closing tab). The beacon goes from `pagehide` only —
  // `beforeunload` fires before the agent has answered "Stay on page".
  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      const current = phaseRef.current;
      if (current !== 'connecting' && current !== 'live' && current !== 'reconnecting') return;
      event.preventDefault();
      // Older Chrome and Safari still want a returnValue.
      event.returnValue = '';
    };
    const onPageHide = () => {
      const session = sessionRef.current;
      if (!session || finishingRef.current || beaconSentRef.current === session.id) return;
      beaconSentRef.current = session.id;
      try {
        navigator.sendBeacon?.(endBeaconUrl(session.id, session.end_key));
      } catch {
        // Nothing more can be done from a closing tab; the backend's reaper settles it.
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, []);

  // Put everything down on unmount, whatever the phase.
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      // Claim the end BEFORE tearing down: disconnecting fires the client's
      // own Disconnected event, which would otherwise claim it first.
      const session = finishingRef.current ? null : sessionRef.current;
      const reason: EndReason = answeredRef.current ? 'REP' : 'CONNECT_FAILED';
      finishingRef.current = true;
      sessionRef.current = null;
      const t = timers.current;
      if (t.connect) clearTimeout(t.connect);
      if (t.pickup) clearTimeout(t.pickup);
      if (t.reconnect) clearTimeout(t.reconnect);
      if (session) void endRef.current(session.id, reason).catch(() => undefined);
      void teardown();
    };
  }, [teardown]);

  const getInputLevel = useCallback(() => inputLevel.current, []);
  const getOutputLevel = useCallback(() => outputLevel.current, []);

  return {
    phase,
    answered,
    customerSpeaking,
    youSpeaking,
    elapsed,
    remaining,
    muted,
    needsAudioTap,
    cantHearYou: cantHear,
    minScoredSecs,
    connect,
    hangUp,
    toggleMute,
    prepareAudio,
    resumeAudio,
    getInputLevel,
    getOutputLevel,
  };
}
