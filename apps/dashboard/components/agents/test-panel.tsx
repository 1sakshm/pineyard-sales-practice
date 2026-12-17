'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, PhoneOff, Play, X } from 'lucide-react';
import { useApi } from '@/lib/api';
import { userMessage } from '@/lib/errors';
import { levelFrom } from '@/lib/audio-level';
import { Button, Input } from '@/components/ui/primitives';
import { useModalFocus } from '@/components/ui/use-modal-focus';
import type { AgentState } from '@/components/ui/orb';
import { TestHero } from '@/components/agents/test-hero';
import { TestLive, type Turn } from '@/components/agents/test-live';
import type { AgentDetail, TestSessionStart } from '@/lib/types';

/**
 * Talking to an agent, in the browser.
 *
 * A live WebRTC call to the agent on screen, so the loop that matters — change
 * a sentence in the prompt, press Test, hear the difference — does not need a
 * campaign and somebody's phone.
 *
 * **It spends credits at the same per-minute rate a call does.** Two things
 * follow, and neither is decoration:
 *
 * - **Leaving the tab ends the call.** The session is owned by the tab's
 *   component, so navigating away — another tab, another page — tears down the
 *   microphone and releases the session rather than leaving one billing out of
 *   sight.
 * - **The cap comes from the server**, in the start response, so the browser's
 *   timer and the backend's gate cannot drift apart.
 *
 * Everything heavy — the WebRTC client, the transport, and Three.js behind the
 * orb — loads on demand. Together they are larger than the rest of the agent
 * page, and almost nobody who opens an agent presses Test.
 *
 * The idle and live pictures are `TestHero` and `TestLive`; the session
 * itself is `useTestSession` below. `TestTab` is what the agent page renders;
 * `TestPanel`, the side sheet this used to be, stays only for the labs'
 * "as it ships" frame.
 */

type Phase =
  | 'idle'
  | 'variables'
  | 'saving'
  | 'connecting'
  | 'live'
  | 'ending'
  | 'ended'
  | 'error';

/**
 * The phases in which this surface is holding something the reader would not
 * want dropped: a save in flight, a microphone, or a session being billed for.
 */
const HOLDING: ReadonlySet<Phase> = new Set(['saving', 'connecting', 'live', 'ending']);

/**
 * What a refusal means *here*.
 *
 * `INSUFFICIENT_CREDITS` is curated globally as "not enough credits to rent
 * this number" — right for the phone-numbers page and wrong on this one, which
 * is exactly the case `lib/errors.ts` describes when it says a code whose
 * sentence depends on what the reader was doing belongs beside the surface that
 * knows.
 */
const OVERRIDES: Record<string, string> = {
  INSUFFICIENT_CREDITS:
    'Not enough credits to run a test. Top up the workspace owner’s balance and try again.',
  NOT_FOUND: 'This agent is no longer available in this workspace.',
};

/** The minimal surface of the WebRTC client this surface drives. */
interface VoiceClient {
  disconnect(): Promise<void>;
  enableMic(enabled: boolean): void;
  updateMic?(deviceId: string): void;
  selectedMic?: { deviceId?: string } | Record<string, never>;
}

/** What the transcript events carry. Text only: no word timings. */
type UserTranscript = { text?: unknown; final?: unknown };
type BotTranscript = { text?: unknown };

let turnId = 0;

/**
 * The user's words. An interim result replaces the open user turn; a final
 * one closes it, so the reader sees the sentence settle rather than repeat.
 */
function withUserText(turns: Turn[], text: string, final: boolean): Turn[] {
  const last = turns[turns.length - 1];
  if (last && last.role === 'user' && !last.final) {
    return [...turns.slice(0, -1), { ...last, text, final }];
  }
  return [...turns, { id: ++turnId, role: 'user', text, final }];
}

/**
 * The bot's words arrive in pieces. They join the open bot turn; the turn
 * closes when the bot stops speaking or the user next speaks, so one reply is
 * one line however many sentences it came in.
 */
function withBotText(turns: Turn[], text: string): Turn[] {
  const last = turns[turns.length - 1];
  if (last && last.role === 'bot' && !last.final) {
    const glue = last.text && !/\s$/.test(last.text) && !/^\s/.test(text) ? ' ' : '';
    return [...turns.slice(0, -1), { ...last, text: last.text + glue + text }];
  }
  // A user turn still open is closed as it stands: the bot has answered it.
  const closed =
    last && last.role === 'user' && !last.final
      ? [...turns.slice(0, -1), { ...last, final: true }]
      : turns;
  return [...closed, { id: ++turnId, role: 'bot', text, final: false }];
}

function closeBotTurn(turns: Turn[]): Turn[] {
  const last = turns[turns.length - 1];
  return last && last.role === 'bot' && !last.final
    ? [...turns.slice(0, -1), { ...last, final: true }]
    : turns;
}

/** "4:12", from seconds. */
export function formatLeft(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

/* ------------------------------------------------------------------------ */
/* The session                                                                */
/* ------------------------------------------------------------------------ */

function useTestSession({
  agent,
  workspaceId,
  onBeforeTest,
}: {
  agent: AgentDetail;
  workspaceId: string;
  onBeforeTest?: () => Promise<void>;
}) {
  const api = useApi();

  const declared = agent.variables ?? [];
  const [phase, setPhase] = useState<Phase>(declared.length > 0 ? 'variables' : 'idle');
  const [error, setError] = useState<string | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [muted, setMuted] = useState(false);
  const [remaining, setRemaining] = useState<number | null>(null);
  const [agentState, setAgentState] = useState<AgentState>(null);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [micId, setMicId] = useState('');
  const [micReady, setMicReady] = useState(false);
  // The transport's own microphone track, as a stream the live view can draw
  // from. The only capture this surface ever holds is the transport's.
  const [micStream, setMicStream] = useState<MediaStream | null>(null);

  const clientRef = useRef<VoiceClient | null>(null);
  // Mirrors `micId`, read by `changeMic` outside a state updater so the
  // transport switch is a plain side effect and not something StrictMode's
  // double-run of updaters would issue twice.
  const micIdRef = useRef('');
  const sessionRef = useRef<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const contextRef = useRef<AudioContext | null>(null);
  const inputLevel = useRef(0);
  const outputLevel = useRef(0);
  const deadlineRef = useRef<number | null>(null);

  // The latest `api`, for the unmount path, which must not re-subscribe
  // every time the hook's identity changes.
  const apiRef = useRef(api);
  apiRef.current = api;

  const holding = HOLDING.has(phase);

  /**
   * Puts down everything this surface picked up.
   *
   * The `AudioContext` matters as much as the client: one left open holds the
   * browser's microphone indicator on after the tab is gone, which reads to
   * the reader as the page still listening to them.
   */
  const teardown = useCallback(async () => {
    const client = clientRef.current;
    clientRef.current = null;

    try {
      await client?.disconnect();
    } catch {
      // Already gone. Nothing to report — the session ends either way, and the
      // reaper settles it if the platform never heard the disconnect.
    }

    if (audioRef.current) {
      audioRef.current.srcObject = null;
      audioRef.current = null;
    }

    const context = contextRef.current;
    contextRef.current = null;
    try {
      await context?.close();
    } catch {
      // Closing a context that is already closed throws; it is still closed.
    }

    inputLevel.current = 0;
    outputLevel.current = 0;
    deadlineRef.current = null;
  }, []);

  /**
   * Tells the backend the session is over. Best-effort: the session ends
   * either way, and the reaper settles one whose end we never reported. A
   * failure here is not the reader's problem and is not shown to them.
   */
  const release = useCallback(
    async (sessionId: string) => {
      try {
        await apiRef.current(
          `/api/workspaces/${encodeURIComponent(workspaceId)}/test-sessions/${encodeURIComponent(sessionId)}/end`,
          { method: 'POST' },
        );
      } catch (err) {
        console.error('[test] could not release the session:', err);
      }
    },
    [workspaceId],
  );

  // On unmount, whatever the phase: the microphone goes back and the session
  // is released. Leaving the tab is how a call ends when the reader forgets
  // to; a surface that returned its microphone only on the happy path is one
  // that keeps it whenever something goes wrong.
  useEffect(
    () => () => {
      const sessionId = sessionRef.current;
      sessionRef.current = null;
      void teardown();
      if (sessionId) void release(sessionId);
    },
    [teardown, release],
  );

  /** Meters one track, and hands back the reader the orb pulls from. */
  const meter = useCallback((track: MediaStreamTrack, into: { current: number }) => {
    const context = (contextRef.current ??= new AudioContext());
    const analyser = context.createAnalyser();
    analyser.fftSize = 512;
    context.createMediaStreamSource(new MediaStream([track])).connect(analyser);

    // Allocated once and reused. A fresh buffer per frame at sixty frames a
    // second is how a panel starts stuttering a minute into a call.
    const buffer = new Uint8Array(analyser.frequencyBinCount);

    const read = () => {
      if (contextRef.current !== context) return;
      analyser.getByteTimeDomainData(buffer);
      into.current = levelFrom(buffer);
      requestAnimationFrame(read);
    };

    requestAnimationFrame(read);
  }, []);

  const finish = useCallback(
    async (next: Phase, message?: string) => {
      const sessionId = sessionRef.current;
      sessionRef.current = null;

      await teardown();
      if (sessionId) await release(sessionId);

      setRemaining(null);
      setMuted(false);
      setMicReady(false);
      setMicStream(null);
      micIdRef.current = '';
      setMicId('');
      setAgentState(null);
      if (message !== undefined) setError(message);
      setPhase(next);
    },
    [teardown, release],
  );

  const start = useCallback(async () => {
    setError(null);
    setTurns([]);

    try {
      if (onBeforeTest) {
        setPhase('saving');
        await onBeforeTest();
      }

      setPhase('connecting');

      const [{ PipecatClient, RTVIEvent }, { DailyTransport }] = await Promise.all([
        import('@pipecat-ai/client-js'),
        import('@pipecat-ai/daily-transport'),
      ]);

      // Blank values are omitted rather than sent as empty strings: an absent
      // variable and one explicitly set to nothing are different requests, and
      // only the first means "I did not fill this in".
      const variables = Object.fromEntries(
        Object.entries(values).filter(([, value]) => value.trim() !== ''),
      );

      const session = await api<TestSessionStart>(
        `/api/workspaces/${encodeURIComponent(workspaceId)}/agents/${encodeURIComponent(agent.id)}/test-session`,
        {
          method: 'POST',
          body: Object.keys(variables).length > 0 ? { variables } : {},
        },
      );

      sessionRef.current = session.id;

      const client = new PipecatClient({
        transport: new DailyTransport(),
        enableMic: true,
        enableCam: false,
        callbacks: {
          onTrackStarted: (track: MediaStreamTrack, participant?: { local?: boolean }) => {
            if (track.kind !== 'audio') return;

            if (participant?.local) {
              meter(track, inputLevel);
              // A new stream per track: switching microphones brings a new
              // local track, and the waveform must follow it.
              setMicStream(new MediaStream([track]));
              setMicReady(true);
              return;
            }

            const element = new Audio();
            element.srcObject = new MediaStream([track]);
            element.autoplay = true;
            void element.play().catch(() => {
              // Autoplay refused. The connection was started by a click, so
              // this is rare; the orb still moves and the status line still
              // says so, which is more than a silent failure would leave.
            });
            audioRef.current = element;
            meter(track, outputLevel);
          },
        },
      });

      const voice = client as unknown as VoiceClient;
      clientRef.current = voice;

      client.on(RTVIEvent.Connected, () => {
        deadlineRef.current = Date.now() + session.max_duration_secs * 1000;
        // The bot's first turn is pending: it is thinking, not yet listening.
        setAgentState('thinking');
        const selected = voice.selectedMic?.deviceId;
        micIdRef.current = typeof selected === 'string' ? selected : '';
        setMicId(micIdRef.current);
        setPhase('live');
      });
      client.on(RTVIEvent.Disconnected, () => {
        void finish('ended');
      });
      client.on(RTVIEvent.Error, (message) => {
        // The transport types `data` as `unknown`, and it is: the shape depends
        // on which layer failed. Narrowed here rather than asserted, so a
        // payload that is not what we expect falls back to our own sentence
        // instead of rendering `undefined` at the reader.
        const detail = (message?.data as { message?: unknown } | undefined)?.message;

        void finish(
          'error',
          typeof detail === 'string' && detail.trim() ? detail : 'The call dropped. Try again.',
        );
      });

      // What drives the orb: the bot speaking or not, and thinking between.
      client.on(RTVIEvent.BotLlmStarted, () => setAgentState('thinking'));
      client.on(RTVIEvent.BotStartedSpeaking, () => setAgentState('talking'));
      client.on(RTVIEvent.BotStoppedSpeaking, () => {
        setAgentState('listening');
        setTurns(closeBotTurn);
      });

      // What drives the transcript. Text only — the events carry no timings.
      client.on(RTVIEvent.UserTranscript, (data: UserTranscript) => {
        const text = data?.text;
        if (typeof text !== 'string' || !text.trim()) return;
        setTurns((turns) => withUserText(closeBotTurn(turns), text, data.final === true));
      });
      client.on(RTVIEvent.BotTranscript, (data: BotTranscript) => {
        const text = data?.text;
        if (typeof text !== 'string' || !text.trim()) return;
        setTurns((turns) => withBotText(turns, text));
      });

      await client.connect({ url: session.room_url, token: session.token });
    } catch (err) {
      sessionRef.current = null;
      await finish('error', userMessage(err, 'Could not start the test.', OVERRIDES));
    }
  }, [agent.id, api, finish, meter, onBeforeTest, values, workspaceId]);

  /**
   * The cap, counted down from the deadline the server set.
   *
   * A wall-clock deadline rather than a decrementing counter: a backgrounded
   * tab throttles timers, and a counter would drift into billing past the cap
   * the reader was told about.
   */
  useEffect(() => {
    if (phase !== 'live') return;

    const tick = () => {
      const deadline = deadlineRef.current;
      if (deadline === null) return;

      const left = Math.max(0, Math.round((deadline - Date.now()) / 1000));
      setRemaining(left);
      if (left === 0) void finish('ended');
    };

    tick();
    const timer = setInterval(tick, 1000);

    return () => clearInterval(timer);
  }, [phase, finish]);

  const setMutedTo = useCallback((next: boolean) => {
    clientRef.current?.enableMic(!next);
    setMuted(next);
  }, []);

  /**
   * Switching microphones goes through the transport, which owns the track.
   *
   * The selector reports the first device it lists as soon as it has one,
   * before the reader has chosen anything. While no device is known that
   * report is only recorded; a real switch happens on a change.
   */
  const changeMic = useCallback((deviceId: string) => {
    const current = micIdRef.current;
    if (deviceId === current) return;
    // The side effect sits outside the state updater: React runs updaters
    // twice under StrictMode, and the transport must be told once.
    if (current !== '') clientRef.current?.updateMic?.(deviceId);
    micIdRef.current = deviceId;
    setMicId(deviceId);
  }, []);

  const end = useCallback(() => {
    setPhase('ending');
    void finish('ended');
  }, [finish]);

  const getInputVolume = useCallback(() => inputLevel.current, []);
  const getOutputVolume = useCallback(() => outputLevel.current, []);

  return {
    phase,
    holding,
    error,
    declared,
    values,
    setValues,
    muted,
    setMutedTo,
    remaining,
    agentState,
    turns,
    micId,
    changeMic,
    micReady,
    micStream,
    start,
    end,
    getInputVolume,
    getOutputVolume,
  };
}

type Session = ReturnType<typeof useTestSession>;

/* ------------------------------------------------------------------------ */
/* The picture                                                                */
/* ------------------------------------------------------------------------ */

const AGENT_WORD: Record<Exclude<AgentState, null>, string> = {
  thinking: 'Thinking',
  listening: 'Listening',
  talking: 'Speaking',
};

/** The live status line: what the agent is doing, and how long is left. */
function liveStatus(session: Session): string {
  if (session.phase === 'connecting') return 'Connecting…';
  if (session.phase === 'ending') return 'Ending…';
  const word = session.agentState ? AGENT_WORD[session.agentState] : 'Live';
  return session.remaining === null ? word : `${word} · ${formatLeft(session.remaining)} left`;
}

function TestSessionView({
  agent,
  session,
  blocked = null,
}: {
  agent: AgentDetail;
  session: Session;
  blocked?: string | null;
}) {
  const { phase } = session;

  if (phase === 'connecting' || phase === 'live' || phase === 'ending') {
    return (
      <TestLive
        agent={agent}
        agentState={session.agentState}
        status={liveStatus(session)}
        ending={phase === 'ending'}
        getInputVolume={session.getInputVolume}
        getOutputVolume={session.getOutputVolume}
        micId={session.micId}
        onMicChange={session.changeMic}
        muted={session.muted}
        onMutedChange={session.setMutedTo}
        micReady={session.micReady}
        micStream={session.micStream}
        onEnd={session.end}
        turns={session.turns}
      />
    );
  }

  return (
    <TestHero
      agent={agent}
      busy={phase === 'saving'}
      blocked={blocked}
      onStart={() => void session.start()}
      status={
        phase === 'saving' ? (
          <span className="inline-flex items-center gap-1.5">
            <Loader2 size={12} className="animate-spin" aria-hidden /> Saving your changes…
          </span>
        ) : phase === 'ended' ? (
          'The call has ended. Press call to start another.'
        ) : undefined
      }
    >
      {phase === 'variables' ? (
        <VariablesForm names={session.declared} values={session.values} onChange={session.setValues} />
      ) : null}
      {session.error ? (
        <p
          role="alert"
          className="rounded-[var(--radius)] border border-[var(--danger)] px-3 py-2 text-[12.5px] text-[var(--danger)]"
        >
          {session.error}
        </p>
      ) : null}
    </TestHero>
  );
}

/**
 * The Test tab of the agent page.
 *
 * `onBeforeTest` runs before the session opens; a rejection stops it opening.
 * This is the save. Testing the prompt on screen is what the call button
 * appears to promise, and a call placed after a *failed* save would test the
 * stored prompt while showing the new one — the one outcome worse than not
 * testing.
 *
 * `blocked` is the page's own rule for whether the form can be written — a
 * required field the platform refuses empty. While it holds, the call button
 * is disabled with the reason, as the header's Test button was before Test
 * became a tab: a save that cannot happen is better refused up front than
 * reported as "Could not start the test." after the press.
 */
export function TestTab({
  agent,
  workspaceId,
  onBeforeTest,
  blocked = null,
}: {
  agent: AgentDetail;
  workspaceId: string;
  onBeforeTest?: () => Promise<void>;
  blocked?: string | null;
}) {
  const session = useTestSession({ agent, workspaceId, onBeforeTest });
  return <TestSessionView agent={agent} session={session} blocked={blocked} />;
}

/**
 * The side sheet this surface used to be.
 *
 * Nothing on the dashboard renders it any more — the agent page has a Test
 * tab — but the labs' "as it ships" frame (components/labs/surfaces/agent.tsx)
 * still opens it, so it stays as a thin shell around the same session. A live
 * session cannot be dismissed by a stray key: Escape, the backdrop and the ✕
 * all stop working while the microphone is open.
 */
export function TestPanel({
  agent,
  workspaceId,
  onClose,
  onBeforeTest,
}: {
  agent: AgentDetail;
  workspaceId: string;
  onClose: () => void;
  onBeforeTest?: () => Promise<void>;
}) {
  const panel = useRef<HTMLElement>(null);
  const session = useTestSession({ agent, workspaceId, onBeforeTest });
  const { holding, phase } = session;

  // Null while the panel is holding something, which is what makes Escape and
  // the backdrop stop dismissing.
  useModalFocus(panel, holding ? null : onClose);

  const dismiss = useCallback(() => {
    if (!holding) onClose();
  }, [holding, onClose]);

  return (
    <div className="fixed inset-0 z-40 flex justify-end">
      <div className="absolute inset-0 bg-black/20" onClick={dismiss} aria-hidden />
      <aside
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={`Test ${agent.name}`}
        tabIndex={-1}
        className="relative flex h-full w-full max-w-[520px] flex-col border-l border-[var(--border)] bg-[var(--bg)] shadow-xl outline-none"
      >
        <header className="flex items-start justify-between gap-4 border-b border-[var(--border)] px-5 py-4">
          <h2 className="truncate text-[14px] font-semibold tracking-[-0.01em]">Talk to {agent.name}</h2>
          <button
            type="button"
            aria-label="Close"
            onClick={dismiss}
            disabled={holding}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)] disabled:opacity-40"
          >
            <X size={15} />
          </button>
        </header>

        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-5 py-4">
          <TestSessionView agent={agent} session={session} />
        </div>

        <footer className="border-t border-[var(--border)] px-5 py-4">
          {holding ? (
            <Button
              variant="danger"
              className="w-full"
              disabled={phase === 'ending' || phase === 'saving'}
              onClick={session.end}
            >
              <PhoneOff size={14} /> End
            </Button>
          ) : (
            <Button variant="primary" className="w-full" onClick={() => void session.start()}>
              <Play size={14} /> {phase === 'error' || phase === 'ended' ? 'Start again' : 'Start test'}
            </Button>
          )}
        </footer>
      </aside>
    </div>
  );
}

/**
 * The agent's declared pre-call variables, asked for before connecting.
 *
 * Without this, an agent whose greeting says `{{contact_name_hi}}` is tested
 * with an empty string in the middle of its first sentence — the platform
 * substitutes a missing variable as blank — and the reader concludes the
 * greeting is broken when what is broken is the test.
 *
 * Labels are the declared names **verbatim**, never prettified: the reader is
 * matching them against the placeholders in their own prompt, and a "Contact
 * Name Hi" they have to translate back is worse than a raw name.
 */
function VariablesForm({
  names,
  values,
  onChange,
}: {
  names: string[];
  values: Record<string, string>;
  onChange: (next: Record<string, string>) => void;
}) {
  return (
    <div>
      <p className="text-[13px] leading-relaxed text-[var(--text-muted)]">
        Values for this agent’s pre-call variables. Anything left blank is sent blank,
        exactly as it would be on a real call.
      </p>
      <div className="mt-4 flex flex-col gap-3">
        {names.map((name) => (
          <label key={name} className="flex flex-col gap-1.5">
            <span className="font-mono text-[12px] text-[var(--text-muted)]">{name}</span>
            <Input
              value={values[name] ?? ''}
              onChange={(event) => onChange({ ...values, [name]: event.target.value })}
            />
          </label>
        ))}
      </div>
    </div>
  );
}
