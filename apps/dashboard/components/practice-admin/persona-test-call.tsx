'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Loader2, Mic, MicOff, PhoneCall, PhoneOff } from 'lucide-react';
import { Panel, PanelBody, PanelHeader } from '@/components/agents/panel';
import { AnswerChip } from '@/components/evals/score';
import { useLoad } from '@/components/evals/use-load';
import { Button } from '@/components/ui/primitives';
import { API_BASE } from '@/lib/api';
import { practicePath, usePracticeApi } from '@/lib/practice/api';
import { formatDate, formatDuration, formatScore } from '@/lib/practice/format';
import type { CallDetail, CallRow, TestCallSession } from '@/lib/practice/types';
import { ScoreCell } from './marks';
import { practiceMessage } from './states';

/**
 * A lead's test call inside the persona editor (Top-10 #9, PRD A11, S35).
 *
 * The lead talks to the persona as an agent would — on an unpublished draft
 * too — and then sees how the scorecard answered, so a scorecard that cannot
 * be scored is caught before the whole team practises on it. The call is a
 * real practice session flagged `isLeadTest`: billed like any call, left out
 * of every report, leaderboard and daily limit.
 *
 * The connection follows the agent page's Test (and the practice app): the
 * Pipecat client and its Daily transport are loaded on demand, the cap is a
 * wall-clock deadline from the server's `max_duration_secs`, a call that
 * never connects is ended as `CONNECT_FAILED` after `connect_timeout_secs`,
 * and closing the tab ends the call through the same `end-beacon` the
 * practice app uses (`navigator.sendBeacon` carries no auth header, which is
 * why the per-call `end_key` exists). While the microphone is open the page
 * asks before a reload or close, and leaving the page ends the call.
 */

type Phase = 'idle' | 'saving' | 'connecting' | 'live' | 'ending' | 'ended' | 'error';
type EndReason = 'REP' | 'TIME_CAP' | 'ERROR' | 'CONNECT_FAILED';

const HOLDING: ReadonlySet<Phase> = new Set(['saving', 'connecting', 'live', 'ending']);

const OVERRIDES: Record<string, string> = {
  INSUFFICIENT_CREDITS: 'Not enough credits for a test call. Top up the workspace owner’s balance and try again.',
};

interface Turn {
  id: number;
  role: 'you' | 'customer';
  text: string;
  final: boolean;
}

interface VoiceClient {
  disconnect(): Promise<void>;
  enableMic(enabled: boolean): void;
}

let turnSeq = 0;

function addText(turns: Turn[], role: Turn['role'], text: string, final: boolean): Turn[] {
  const last = turns[turns.length - 1];
  if (last && last.role === role && !last.final) {
    const joined = role === 'customer' ? `${last.text}${/\s$/.test(last.text) ? '' : ' '}${text}` : text;
    return [...turns.slice(0, -1), { ...last, text: joined, final }];
  }
  const closed = last && !last.final ? [...turns.slice(0, -1), { ...last, final: true }] : turns;
  return [...closed, { id: ++turnSeq, role, text, final }];
}

/** The tab-close end, which cannot carry a Clerk header. */
export function testCallBeaconUrl(id: string, endKey: string): string {
  return `${API_BASE}/api/practice/sessions/${encodeURIComponent(id)}/end-beacon?key=${encodeURIComponent(endKey)}`;
}

export function formatClock(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function usePersonaTestCall(personaId: string, onBeforeStart?: () => Promise<boolean>) {
  const api = usePracticeApi();
  const [phase, setPhase] = useState<Phase>('idle');
  const [error, setError] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [remaining, setRemaining] = useState<number | null>(null);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [speaking, setSpeaking] = useState(false);
  const [lastCallId, setLastCallId] = useState<string | null>(null);

  const clientRef = useRef<VoiceClient | null>(null);
  const sessionRef = useRef<TestCallSession | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const startedAtRef = useRef<number | null>(null);
  const deadlineRef = useRef<number | null>(null);
  const connectTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const apiRef = useRef(api);
  apiRef.current = api;

  const teardown = useCallback(async () => {
    if (connectTimer.current) clearTimeout(connectTimer.current);
    connectTimer.current = null;
    const client = clientRef.current;
    clientRef.current = null;
    try {
      await client?.disconnect();
    } catch {
      // Already gone.
    }
    if (audioRef.current) {
      audioRef.current.srcObject = null;
      audioRef.current = null;
    }
    deadlineRef.current = null;
    startedAtRef.current = null;
  }, []);

  /** Ends the call on the server (best-effort) and puts everything down. */
  const finish = useCallback(
    async (next: Phase, reason: EndReason, message?: string) => {
      const session = sessionRef.current;
      sessionRef.current = null;
      await teardown();
      if (session) {
        setLastCallId(session.id);
        try {
          await apiRef.current.endTestCall(session.id, reason);
        } catch {
          // The server reconciles a call whose end it never heard (the sweep).
        }
      }
      setMuted(false);
      setSpeaking(false);
      setRemaining(null);
      if (message !== undefined) setError(message);
      setPhase(next);
    },
    [teardown],
  );

  // Leaving the page ends the call; closing the tab ends it by beacon.
  useEffect(() => {
    const onPageHide = () => {
      const session = sessionRef.current;
      if (!session || typeof navigator === 'undefined' || !navigator.sendBeacon) return;
      navigator.sendBeacon(testCallBeaconUrl(session.id, session.end_key));
    };
    window.addEventListener('pagehide', onPageHide);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      const session = sessionRef.current;
      sessionRef.current = null;
      void teardown();
      if (session) void apiRef.current.endTestCall(session.id, 'REP').catch(() => {});
    };
  }, [teardown]);

  const holding = HOLDING.has(phase);

  // A reload or close while the microphone is open asks first (S35).
  useEffect(() => {
    if (!holding) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [holding]);

  const start = useCallback(async () => {
    setError(null);
    setTurns([]);
    setElapsed(0);
    try {
      if (onBeforeStart) {
        setPhase('saving');
        const saved = await onBeforeStart();
        if (!saved) {
          // The save said why; a test of the stored persona while the screen
          // shows another would be the one outcome worse than no test.
          setPhase('idle');
          return;
        }
      }
      setPhase('connecting');
      const [{ PipecatClient, RTVIEvent }, { DailyTransport }] = await Promise.all([
        import('@pipecat-ai/client-js'),
        import('@pipecat-ai/daily-transport'),
      ]);
      const session = await apiRef.current.startTestCall(personaId);
      sessionRef.current = session;

      const client = new PipecatClient({
        transport: new DailyTransport(),
        enableMic: true,
        enableCam: false,
        callbacks: {
          onTrackStarted: (track: MediaStreamTrack, participant?: { local?: boolean }) => {
            if (track.kind !== 'audio' || participant?.local) return;
            const element = new Audio();
            element.srcObject = new MediaStream([track]);
            element.autoplay = true;
            void element.play().catch(() => {});
            audioRef.current = element;
          },
        },
      });
      clientRef.current = client as unknown as VoiceClient;

      connectTimer.current = setTimeout(() => {
        if (sessionRef.current?.id === session.id) {
          void finish('error', 'CONNECT_FAILED', 'The call did not connect. Check your microphone and try again.');
        }
      }, Math.max(5, session.connect_timeout_secs || 20) * 1000);

      client.on(RTVIEvent.Connected, () => {
        if (connectTimer.current) clearTimeout(connectTimer.current);
        connectTimer.current = null;
        startedAtRef.current = Date.now();
        deadlineRef.current = Date.now() + session.max_duration_secs * 1000;
        setPhase('live');
      });
      client.on(RTVIEvent.Disconnected, () => {
        if (sessionRef.current?.id === session.id) void finish('ended', 'REP');
      });
      client.on(RTVIEvent.Error, (message) => {
        const detail = (message?.data as { message?: unknown } | undefined)?.message;
        void finish('error', 'ERROR', typeof detail === 'string' && detail.trim() ? detail : 'The call dropped. Try again.');
      });
      client.on(RTVIEvent.BotStartedSpeaking, () => setSpeaking(true));
      client.on(RTVIEvent.BotStoppedSpeaking, () => setSpeaking(false));
      client.on(RTVIEvent.UserTranscript, (data: { text?: unknown; final?: unknown }) => {
        if (typeof data?.text === 'string' && data.text.trim()) {
          setTurns((t) => addText(t, 'you', data.text as string, data.final === true));
        }
      });
      client.on(RTVIEvent.BotTranscript, (data: { text?: unknown }) => {
        if (typeof data?.text === 'string' && data.text.trim()) {
          setTurns((t) => addText(t, 'customer', data.text as string, false));
        }
      });

      await client.connect({ url: session.room_url, token: session.token });
    } catch (err) {
      await finish('error', 'CONNECT_FAILED', practiceMessage(err, 'Could not start the test call.', OVERRIDES));
    }
  }, [finish, onBeforeStart, personaId]);

  // The clock: a deadline, not a counter, so a backgrounded tab cannot drift past the cap.
  useEffect(() => {
    if (phase !== 'live') return;
    const tick = () => {
      const started = startedAtRef.current;
      const deadline = deadlineRef.current;
      if (started !== null) setElapsed((Date.now() - started) / 1000);
      if (deadline !== null) {
        const left = Math.max(0, (deadline - Date.now()) / 1000);
        setRemaining(left);
        if (left <= 0) void finish('ended', 'TIME_CAP');
      }
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [phase, finish]);

  const mutedRef = useRef(false);
  mutedRef.current = muted;
  const toggleMute = useCallback(() => {
    const next = !mutedRef.current;
    // Outside the updater: StrictMode runs updaters twice, the transport must be told once.
    clientRef.current?.enableMic(!next);
    setMuted(next);
  }, []);

  const end = useCallback(() => {
    setPhase('ending');
    void finish('ended', 'REP');
  }, [finish]);

  return { phase, holding, error, muted, elapsed, remaining, turns, speaking, lastCallId, start, end, toggleMute };
}

/** The answers the scorecard gave on a test call, polled while it is being scored (≤ 2 min). */
function TestCallResult({
  callId,
  workspaceId,
  onSettled,
}: {
  callId: string;
  workspaceId: string;
  /** Once, when this call's result stops moving (the persona's `testedAt` is set by then). */
  onSettled?: () => void;
}) {
  const api = usePracticeApi();
  const call = useLoad<CallDetail>(api.workspaceId ? `practice-test-call|${api.workspaceId}|${callId}` : null, () =>
    api.call(callId),
  );
  const polls = useRef(0);
  const refreshRef = useRef(call.refresh);
  refreshRef.current = call.refresh;
  const pending = call.data?.scoreStatus === 'PENDING' || call.data?.status === 'LIVE';
  const settledRef = useRef(false);
  const onSettledRef = useRef(onSettled);
  onSettledRef.current = onSettled;

  useEffect(() => {
    if (!call.data || pending || settledRef.current) return;
    settledRef.current = true;
    onSettledRef.current?.();
  }, [call.data, pending]);

  useEffect(() => {
    if (!pending || polls.current >= 40) return;
    const timer = setTimeout(() => {
      polls.current += 1;
      void refreshRef.current();
    }, 3000);
    return () => clearTimeout(timer);
  }, [pending, call.data]);

  if (call.error) {
    return (
      <p className="text-[12.5px] text-[var(--text-muted)]">
        {practiceMessage(call.error, 'The result could not be loaded.')}{' '}
        <button type="button" onClick={call.reload} className="font-medium text-[var(--accent)] hover:underline">
          Try again
        </button>
      </p>
    );
  }
  if (!call.data) {
    return (
      <p role="status" className="flex items-center gap-1.5 text-[12.5px] text-[var(--text-muted)]">
        <Loader2 size={13} className="animate-spin" aria-hidden /> Fetching the result…
      </p>
    );
  }
  const data = call.data;
  return (
    <div className="flex flex-col gap-2" aria-live="polite">
      <p className="flex flex-wrap items-center gap-2 text-[13px]">
        <span className="font-medium">Last test call</span>
        <span className="text-[var(--text-muted)]">
          {formatDate(data.startedAt)} · {formatDuration(data.durationSecs)}
        </span>
        <ScoreCell score={data.score} status={data.scoreStatus} />
        {pending && polls.current >= 40 ? (
          <span className="text-[12px] text-[var(--text-muted)]">Still scoring — open the call later.</span>
        ) : null}
        <Link
          href={practicePath(workspaceId, `calls/${encodeURIComponent(data.id)}`)}
          className="ml-auto text-[12.5px] font-medium text-[var(--accent)] hover:underline"
        >
          Open call and transcript
        </Link>
      </p>
      {data.scoreStatus === 'TOO_SHORT' ? (
        <p className="text-[12.5px] text-[var(--text-muted)]">
          Too short to score. Talk for at least a minute to see how the scorecard answers.
        </p>
      ) : null}
      {data.scoreStatus === 'SCORED' && data.answers.length > 0 ? (
        <ol className="divide-y divide-[var(--border)] rounded-[var(--radius)] border border-[var(--border)]">
          {data.answers.map((a) => (
            <li key={a.key} className="flex items-start gap-3 px-3 py-2 text-[13px]">
              <AnswerChip answer={a.answer} type={a.type} />
              <span className="min-w-0 flex-1">
                <span className="block">{a.question}</span>
                {a.evidence?.reason ? (
                  <span className="block text-[12px] text-[var(--text-muted)]">{a.evidence.reason}</span>
                ) : null}
                {a.evidence?.quote ? (
                  <span className="block text-[12px] text-[var(--text-faint)] italic">“{a.evidence.quote}”</span>
                ) : null}
              </span>
            </li>
          ))}
        </ol>
      ) : null}
      {data.scoreStatus === 'SCORED' ? (
        <p className="text-[12px] text-[var(--text-faint)]">
          Score {formatScore(data.score)}. A point that came back wrong usually needs clearer wording or “What counts as
          yes”.
        </p>
      ) : null}
    </div>
  );
}

/**
 * The editor's test-call panel. `onBeforeStart` saves unsaved edits first and
 * refuses to call when the save failed. `dirty` turns the button into "Save &
 * test call".
 */
export function PersonaTestCall({
  personaId,
  workspaceId,
  testedAt,
  dirty,
  onBeforeStart,
  disabledReason,
  onTested,
}: {
  personaId: string;
  workspaceId: string;
  testedAt: string | null;
  dirty: boolean;
  onBeforeStart?: () => Promise<boolean>;
  disabledReason?: string | null;
  /** Called once a call made here has a settled result, so the page can re-read `testedAt`. */
  onTested?: () => void;
}) {
  const api = usePracticeApi();
  const call = usePersonaTestCall(personaId, dirty ? onBeforeStart : undefined);
  const recent = useLoad<CallRow[]>(
    api.workspaceId ? `practice-persona-test-calls|${api.workspaceId}|${personaId}|${call.lastCallId ?? ''}` : null,
    () => api.personaTestCalls(personaId),
  );
  const shownCall = call.lastCallId ?? recent.data?.[0]?.id ?? null;
  const live = call.phase === 'connecting' || call.phase === 'live' || call.phase === 'ending';

  return (
    <Panel>
      {/* "Not tested yet" is said once, beside Publish in the page header. */}
      <PanelHeader title="Test call" meta={testedAt ? `Last tested ${formatDate(testedAt)}` : undefined} />
      <PanelBody className="flex flex-col gap-3">
        <p className="max-w-[72ch] text-[12.5px] text-[var(--text-muted)]">
          Talk to this persona yourself before your team does. Test calls are billed like any call, but never appear in
          reports, leaderboards or daily limits.
        </p>

        {live ? (
          <div className="flex flex-col gap-3 rounded-[var(--radius)] border border-[var(--border)] p-3">
            <p role="status" className="flex flex-wrap items-center gap-2 text-[13px] font-medium">
              {call.phase === 'connecting' ? (
                <>
                  <Loader2 size={14} className="animate-spin" aria-hidden /> Connecting…
                </>
              ) : call.phase === 'ending' ? (
                'Ending…'
              ) : (
                <>
                  <span className="inline-block h-2 w-2 rounded-full bg-[var(--success)]" aria-hidden />
                  {call.speaking ? 'Customer speaking' : 'Your turn'}
                  <span className="font-normal tabular-nums text-[var(--text-muted)]">
                    {formatClock(call.elapsed)}
                    {call.remaining !== null ? ` · ${formatClock(call.remaining)} left` : ''}
                  </span>
                </>
              )}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button type="button" onClick={call.toggleMute} disabled={call.phase !== 'live'} aria-pressed={call.muted}>
                {call.muted ? <MicOff size={14} aria-hidden /> : <Mic size={14} aria-hidden />}
                {call.muted ? 'Unmute' : 'Mute'}
              </Button>
              <Button type="button" variant="danger" onClick={call.end} disabled={call.phase === 'ending'}>
                <PhoneOff size={14} aria-hidden />
                End call
              </Button>
            </div>
            {call.turns.length > 0 ? (
              <ol
                tabIndex={0}
                aria-label="Live transcript"
                className="flex max-h-[220px] flex-col gap-1.5 overflow-y-auto text-[13px]"
              >
                {call.turns.map((t) => (
                  <li key={t.id} className={t.role === 'you' ? 'text-right' : ''}>
                    <span className="mr-1 text-[11.5px] font-medium text-[var(--text-faint)] uppercase">
                      {t.role === 'you' ? 'You' : 'Customer'}
                    </span>
                    {t.text}
                  </li>
                ))}
              </ol>
            ) : null}
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="primary"
              loading={call.phase === 'saving'}
              disabled={Boolean(disabledReason)}
              aria-describedby={disabledReason ? `${personaId}-test-why` : undefined}
              onClick={() => void call.start()}
            >
              {call.phase === 'saving' ? null : <PhoneCall size={14} aria-hidden />}
              {call.phase === 'saving' ? 'Saving…' : dirty ? 'Save & test call' : call.phase === 'ended' ? 'Call again' : 'Start test call'}
            </Button>
            {disabledReason ? (
              <span id={`${personaId}-test-why`} className="text-[12.5px] text-[var(--text-muted)]">
                {disabledReason}
              </span>
            ) : (
              <span className="text-[12px] text-[var(--text-faint)]">Uses your microphone.</span>
            )}
          </div>
        )}

        {call.error ? (
          <p role="alert" className="rounded-[var(--radius)] border border-[var(--danger)] px-3 py-2 text-[12.5px] text-[var(--danger)]">
            {call.error}
          </p>
        ) : null}

        {!live && shownCall ? (
          <TestCallResult
            key={shownCall}
            callId={shownCall}
            workspaceId={workspaceId}
            onSettled={shownCall === call.lastCallId ? onTested : undefined}
          />
        ) : null}

        {!live && recent.data && recent.data.length > 1 ? (
          <details>
            <summary className="cursor-pointer text-[12.5px] text-[var(--text-muted)]">Earlier test calls</summary>
            <ul className="mt-1 flex flex-col gap-1 text-[12.5px]">
              {recent.data.slice(1).map((row) => (
                <li key={row.id} className="flex items-center gap-2">
                  <Link
                    href={practicePath(workspaceId, `calls/${encodeURIComponent(row.id)}`)}
                    className="text-[var(--accent)] hover:underline"
                  >
                    {formatDate(row.startedAt)}
                  </Link>
                  <span className="text-[var(--text-muted)]">{formatDuration(row.durationSecs)}</span>
                  <ScoreCell score={row.score} status={row.scoreStatus} />
                </li>
              ))}
            </ul>
          </details>
        ) : null}
      </PanelBody>
    </Panel>
  );
}
