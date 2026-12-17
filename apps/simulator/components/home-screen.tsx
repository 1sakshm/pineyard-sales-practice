'use client';

import { Headphones, PhoneCall } from 'lucide-react';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { AfterCallCard } from './after-call-card';
import { BriefCard } from './brief-card';
import { CallScreen } from './call-screen';
import { DeviceCheck } from './device-check';
import { MicHelp } from './mic-help';
import { Motivation } from './motivation';
import { MyCalls } from './my-calls';
import { PersonaPicker } from './persona-picker';
import { Button, Wordmark } from './ui';
import { usePracticeCall, type CallResult } from './use-practice-call';
import { isApiError } from '@/lib/api-error';
import { agoLabel, firstName, formatDuration, initials } from '@/lib/format';
import { CONSENT, dailyLimitMessage, LAST_CALL_TODAY, startErrorMessage } from '@/lib/messages';
import { checkMicrophone, loadDeviceChoice, saveDeviceChoice, type DeviceChoice, type MicProblem } from '@/lib/microphone';
import type { PracticeApi } from '@/lib/practice-api';
import { START_CANCELLED, startWithRetry } from '@/lib/start-with-retry';
import type { Persona, PracticeHome } from '@/lib/types';

const LAST_PERSONA_KEY = 'pineyard-practice:last-persona:';

function readLastPersona(workspaceId: string): string | null {
  try {
    return localStorage.getItem(LAST_PERSONA_KEY + workspaceId);
  } catch {
    return null;
  }
}

function writeLastPersona(workspaceId: string, personaId: string) {
  try {
    localStorage.setItem(LAST_PERSONA_KEY + workspaceId, personaId);
  } catch {
    // Private mode: the choice lasts for this page only.
  }
}

type Tab = 'practice' | 'calls';

/** After React has painted the next screen (focus moves need the element to exist). */
function afterPaint(fn: () => void) {
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => fn());
  else setTimeout(fn, 0);
}

interface OpenCallPrompt {
  persona: Persona;
  personaName: string;
  startedAt: string | null;
}

/**
 * The practice home after sign-in, and the call itself: pick a customer, read
 * the brief, start, talk, end, see what happened (never a score), go again.
 * The access screens before this (no access, paused, the team picker) are
 * the gate's (`practice-gate.tsx`).
 */
export function HomeScreen({
  api,
  home,
  account,
  reload,
  signOut,
  canSwitch,
  switchWorkspace,
}: {
  api: PracticeApi;
  home: PracticeHome;
  account: { email: string; name: string | null } | null;
  reload: () => Promise<void>;
  signOut: () => void;
  canSwitch: boolean;
  switchWorkspace: () => void;
}) {
  const workspaceId = home.workspace.id;
  const [tab, setTab] = useState<Tab>('practice');
  const [selectedId, setSelectedId] = useState<string | null>(() => readLastPersona(workspaceId));
  const [starting, setStarting] = useState(false);
  const [throttledSince, setThrottledSince] = useState<number | null>(null);
  const [throttleSecs, setThrottleSecs] = useState(0);
  const [startError, setStartError] = useState<string | null>(null);
  const [micProblem, setMicProblem] = useState<MicProblem | null>(null);
  const [result, setResult] = useState<{ call: CallResult; persona: Persona } | null>(null);
  const [activePersona, setActivePersona] = useState<Persona | null>(null);
  const [openCallPrompt, setOpenCallPrompt] = useState<OpenCallPrompt | null>(null);
  const [endingOpenCall, setEndingOpenCall] = useState(false);
  const [deviceCheckOpen, setDeviceCheckOpen] = useState(false);
  const [devices, setDevices] = useState<DeviceChoice>({ micId: null, speakerId: null });

  const startingRef = useRef(false);
  const mountedRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const activePersonaRef = useRef<Persona | null>(null);
  const pickerRef = useRef<HTMLDivElement | null>(null);
  const deviceButtonRef = useRef<HTMLButtonElement | null>(null);
  const startHintId = useId();
  const tabsId = useId();

  useEffect(() => {
    mountedRef.current = true;
    setDevices(loadDeviceChoice());
    return () => {
      mountedRef.current = false;
      abortRef.current?.abort();
    };
  }, []);

  // A persona that left the list (unpublished, moved to another team) is unselected.
  const personas = home.personas;
  useEffect(() => {
    setSelectedId((id) => (id && personas.some((p) => p.id === id) ? id : null));
  }, [personas]);

  const onEnded = useCallback(
    (call: CallResult) => {
      const persona = activePersonaRef.current;
      activePersonaRef.current = null;
      setActivePersona(null);
      if (persona) setResult({ call, persona });
      void reload();
    },
    [reload],
  );

  const call = usePracticeCall({ endSession: api.endSession, onEnded });
  const inCall = call.phase !== 'idle';

  const { count, limit, resetsAt } = home.today;
  const limitReached = count >= limit;
  const lastCallToday = !limitReached && count === limit - 1;
  const selected = personas.find((p) => p.id === selectedId) ?? null;
  const suggested = useMemo(
    () => personas.find((p) => p.id === home.stats.suggestedPersonaId) ?? null,
    [personas, home.stats.suggestedPersonaId],
  );
  // The open call we just ended may still read as open for a moment: not a stray.
  const openCall = home.openCall && home.openCall.id !== result?.call.sessionId ? home.openCall : null;

  // "Connecting… 0:12" while a throttled start waits its turn.
  useEffect(() => {
    if (throttledSince === null) return;
    const tick = () => setThrottleSecs(Math.floor((Date.now() - throttledSince) / 1000));
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [throttledSince]);

  const selectPersona = useCallback(
    (id: string) => {
      setSelectedId(id);
      writeLastPersona(workspaceId, id);
    },
    [workspaceId],
  );

  const start = async (persona: Persona | null, opts: { replaceOpenCall?: boolean } = {}) => {
    // A double click, or a click while retrying, never opens a second call.
    if (startingRef.current || inCall || !persona || limitReached) return;
    // Safari: the AudioContext must be made inside the click, before any await.
    call.prepareAudio();
    startingRef.current = true;
    const controller = new AbortController();
    abortRef.current = controller;
    setStarting(true);
    setStartError(null);
    setMicProblem(null);
    setResult(null);
    setOpenCallPrompt(null);
    setDeviceCheckOpen(false);
    setThrottledSince(null);
    try {
      const mic = await checkMicrophone(devices.micId);
      if (!mic.ok) {
        setMicProblem(mic.problem);
        return;
      }
      if (controller.signal.aborted) return;
      // S2: every start names the workspace the rep chose and joined.
      const session = await startWithRetry(
        () => api.startSession({ workspaceId, personaId: persona.id, ...(opts.replaceOpenCall ? { replaceOpenCall: true } : {}) }),
        {
          onThrottled: () => setThrottledSince((since) => since ?? Date.now()),
          isCancelled: () => !mountedRef.current,
          signal: controller.signal,
        },
      );
      if (controller.signal.aborted || !mountedRef.current) {
        // Cancelled while the last attempt was in flight: that call is not wanted.
        void api.endSession(session.id, 'CONNECT_FAILED').catch(() => undefined);
        return;
      }
      writeLastPersona(workspaceId, persona.id);
      activePersonaRef.current = persona;
      setActivePersona(persona);
      void call.connect(session, devices);
    } catch (err) {
      const code = isApiError(err) ? err.code : 'UNKNOWN';
      if (code === START_CANCELLED || !mountedRef.current) return;
      // The gate re-reads /me and shows no-access, paused or the picker.
      if (
        code === 'PRACTICE_NO_ACCESS' ||
        code === 'PRACTICE_NOT_ENABLED' ||
        code === 'PRACTICE_MEMBERSHIP_REQUIRED' ||
        code === 'PRACTICE_WORKSPACE_REQUIRED'
      ) {
        void reload();
        return;
      }
      if (code === 'PRACTICE_CALL_OPEN' && isApiError(err)) {
        const details = (err.details ?? {}) as { personaName?: unknown; startedAt?: unknown };
        setOpenCallPrompt({
          persona,
          personaName: typeof details.personaName === 'string' ? details.personaName : 'a customer',
          startedAt: typeof details.startedAt === 'string' ? details.startedAt : null,
        });
        return;
      }
      setStartError(startErrorMessage(code, isApiError(err) ? err.details : undefined));
      if (
        code === 'PRACTICE_DAILY_LIMIT' ||
        code === 'PRACTICE_PERSONA_UNAVAILABLE' ||
        code === 'PRACTICE_PERSONA_NOT_READY' ||
        code === 'PRACTICE_AGENT_IN_USE' ||
        code === 'NOT_FOUND'
      ) {
        void reload();
      }
    } finally {
      startingRef.current = false;
      if (abortRef.current === controller) abortRef.current = null;
      if (mountedRef.current) {
        setStarting(false);
        setThrottledSince(null);
      }
    }
  };

  const cancelStart = () => abortRef.current?.abort();

  const endOpenCall = async () => {
    if (!home.openCall || endingOpenCall) return;
    setEndingOpenCall(true);
    try {
      await api.endSession(home.openCall.id, 'REP');
    } catch {
      // The server's sweep ends it anyway; re-read either way.
    } finally {
      if (mountedRef.current) setEndingOpenCall(false);
      void reload();
    }
  };

  const chooseAnother = () => {
    setResult(null);
    setTab('practice');
    afterPaint(() => {
      const radio =
        pickerRef.current?.querySelector<HTMLInputElement>('input[type="radio"]:checked') ??
        pickerRef.current?.querySelector<HTMLInputElement>('input[type="radio"]');
      radio?.focus();
      pickerRef.current?.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
    });
  };

  const closeDeviceCheck = () => {
    setDeviceCheckOpen(false);
    afterPaint(() => deviceButtonRef.current?.focus());
  };

  const changeDevices = (next: DeviceChoice) => {
    setDevices(next);
    saveDeviceChoice(next);
  };

  const startHint = limitReached
    ? dailyLimitMessage(resetsAt)
    : !selected
      ? 'Choose a customer to start.'
      : lastCallToday
        ? LAST_CALL_TODAY
        : null;

  const email = account?.email ?? home.agent.email;
  const name = home.agent.name ?? account?.name ?? null;
  const tabButton = (value: Tab, label: string) => (
    <button
      type="button"
      role="tab"
      id={`${tabsId}-${value}`}
      aria-selected={tab === value}
      aria-controls={`${tabsId}-${value}-panel`}
      tabIndex={tab === value ? 0 : -1}
      onClick={() => setTab(value)}
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
          const next = tab === 'practice' ? 'calls' : 'practice';
          setTab(next);
          document.getElementById(`${tabsId}-${next}`)?.focus();
        }
      }}
      className={`-mb-px inline-flex h-11 items-center border-b-2 px-3 text-[13.5px] font-medium focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--accent)] sm:h-9 ${
        tab === value
          ? 'border-[var(--accent)] text-[var(--text)]'
          : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text)]'
      }`}
    >
      {label}
    </button>
  );

  return (
    <div className="min-h-screen">
      <header className="border-b border-[var(--border)]">
        <div className="mx-auto flex max-w-[720px] flex-wrap items-center justify-between gap-3 px-4 py-3">
          <Wordmark />
          <div className="flex min-w-0 items-center gap-2 sm:gap-3">
            <span
              aria-hidden
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--surface-hover)] text-[12px] font-semibold text-[var(--text-muted)]"
            >
              {initials(name, email)}
            </span>
            <span className="hidden max-w-[200px] truncate text-[13px] text-[var(--text-muted)] sm:inline" title={email}>
              {email}
            </span>
            {canSwitch ? (
              <Button variant="ghost" onClick={switchWorkspace} disabled={inCall || starting} title={`Practising with ${home.workspace.name}`}>
                Switch team
              </Button>
            ) : null}
            <Button variant="secondary" onClick={signOut} disabled={inCall || starting}>
              Sign out
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[720px] px-4 py-6">
        <p className="text-[15px] font-semibold">
          Hi {firstName(name, email)}
          <span className="font-normal text-[var(--text-muted)]"> · {home.workspace.name}</span>
        </p>

        <div className="mt-5">
          {inCall && activePersona ? (
            <CallScreen
              persona={activePersona}
              phase={call.phase}
              answered={call.answered}
              customerSpeaking={call.customerSpeaking}
              youSpeaking={call.youSpeaking}
              elapsed={call.elapsed}
              remaining={call.remaining}
              muted={call.muted}
              needsAudioTap={call.needsAudioTap}
              cantHearYou={call.cantHearYou}
              minScoredSecs={call.minScoredSecs}
              onToggleMute={call.toggleMute}
              onEnd={call.hangUp}
              onTapAudio={call.resumeAudio}
              getInputLevel={call.getInputLevel}
              getOutputLevel={call.getOutputLevel}
            />
          ) : (
            <>
              {result ? (
                <AfterCallCard
                  key={result.call.sessionId}
                  result={result.call}
                  persona={result.persona}
                  getSession={api.getSession}
                  flagSession={api.flagSession}
                  onAgain={() => {
                    selectPersona(result.persona.id);
                    void start(result.persona);
                  }}
                  onChooseAnother={chooseAnother}
                  againDisabled={limitReached || starting}
                />
              ) : null}

              {openCall ? (
                <div
                  role="status"
                  className="mb-5 rounded-[var(--radius)] border border-[var(--warning)] bg-[var(--surface)] px-4 py-3 text-[13.5px]"
                >
                  <p className="flex items-center gap-2 font-medium">
                    <PhoneCall aria-hidden className="h-4 w-4 text-[var(--warning)]" />
                    You have a call with {openCall.personaName} open, started {agoLabel(openCall.startedAt)}.
                  </p>
                  <p className="mt-1 text-[var(--text-muted)]">
                    If it&apos;s open in another tab or device, finish it there. Starting a new call ends it.
                  </p>
                  <Button className="mt-3" onClick={() => void endOpenCall()} disabled={endingOpenCall}>
                    {endingOpenCall ? 'Ending…' : 'End that call'}
                  </Button>
                </div>
              ) : null}

              <Motivation
                today={{ count, limit }}
                stats={home.stats}
                suggested={suggested && suggested.id !== selectedId ? suggested : null}
                onPickSuggested={selectPersona}
              />

              <div role="tablist" aria-label="Practice" className="mt-6 flex gap-1 border-b border-[var(--border)]">
                {tabButton('practice', 'Practice')}
                {tabButton('calls', 'My calls')}
              </div>

              {tab === 'calls' ? (
                <div
                  role="tabpanel"
                  id={`${tabsId}-calls-panel`}
                  aria-labelledby={`${tabsId}-calls`}
                  className="mt-5"
                >
                  <MyCalls workspaceId={workspaceId} load={api.mySessions} />
                </div>
              ) : (
                <div
                  role="tabpanel"
                  id={`${tabsId}-practice-panel`}
                  aria-labelledby={`${tabsId}-practice`}
                  className="mt-5"
                >
                  <div ref={pickerRef} className="scroll-mt-4">
                    <PersonaPicker
                      personas={personas}
                      assignments={home.assignments}
                      suggestedPersonaId={home.stats.suggestedPersonaId}
                      selectedId={selectedId}
                      onSelect={selectPersona}
                      disabled={starting}
                    />
                  </div>

                  {selected ? (
                    <div className="mt-5">
                      <BriefCard persona={selected} />
                    </div>
                  ) : null}

                  {deviceCheckOpen ? (
                    <div className="mt-5">
                      <DeviceCheck choice={devices} onChange={changeDevices} onClose={closeDeviceCheck} />
                    </div>
                  ) : null}

                  <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
                    <Button
                      variant="primary"
                      className="h-11 px-5 text-[14px] sm:h-10"
                      onClick={() => void start(selected)}
                      disabled={starting || !selected || limitReached}
                      aria-describedby={startHint ? startHintId : undefined}
                    >
                      {starting ? 'Starting…' : 'Start Conversation'}
                    </Button>
                    {selected && !limitReached ? (
                      <p className="text-[13px] text-[var(--text-muted)]">
                        Selected: <span className="font-medium text-[var(--text)]">{selected.label}</span>
                      </p>
                    ) : null}
                    {startHint ? (
                      <p
                        id={startHintId}
                        className={`text-[13px] ${limitReached || lastCallToday ? 'font-medium text-[var(--text)]' : 'text-[var(--text-muted)]'}`}
                      >
                        {startHint}
                      </p>
                    ) : null}
                  </div>

                  {!deviceCheckOpen ? (
                    <button
                      ref={deviceButtonRef}
                      type="button"
                      onClick={() => setDeviceCheckOpen(true)}
                      disabled={starting}
                      className="mt-3 inline-flex min-h-11 items-center gap-1.5 text-[13px] text-[var(--text-muted)] underline-offset-2 hover:text-[var(--text)] hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] disabled:opacity-55 sm:min-h-0"
                    >
                      <Headphones aria-hidden className="h-3.5 w-3.5" />
                      Check microphone and speaker
                    </button>
                  ) : null}

                  {throttledSince !== null ? (
                    <div className="mt-3 flex flex-wrap items-center gap-3">
                      <p role="status" className="text-[13.5px] text-[var(--text-muted)]">
                        Connecting… <span className="tabular-nums">{formatDuration(throttleSecs)}</span>
                      </p>
                      <Button variant="ghost" onClick={cancelStart}>
                        Cancel
                      </Button>
                    </div>
                  ) : null}

                  {openCallPrompt ? (
                    <div
                      role="alertdialog"
                      aria-labelledby={`${startHintId}-open`}
                      className="mt-4 rounded-[var(--radius)] border border-[var(--border-strong)] bg-[var(--surface)] px-4 py-3 text-[13.5px]"
                    >
                      <p id={`${startHintId}-open`}>
                        You already have a call with {openCallPrompt.personaName} open
                        {openCallPrompt.startedAt ? `, started ${agoLabel(openCallPrompt.startedAt)}` : ''}. End it and start
                        this one?
                      </p>
                      <div className="mt-3 flex flex-wrap gap-2">
                        <Button
                          variant="primary"
                          onClick={() => void start(openCallPrompt.persona, { replaceOpenCall: true })}
                        >
                          End it and start
                        </Button>
                        <Button onClick={() => setOpenCallPrompt(null)}>Keep it</Button>
                      </div>
                    </div>
                  ) : null}

                  {startError ? (
                    <p role="alert" className="mt-3 text-[13.5px] font-medium text-[var(--danger)]">
                      {startError}
                    </p>
                  ) : null}
                  {micProblem ? (
                    <div className="mt-4">
                      <MicHelp problem={micProblem} />
                    </div>
                  ) : null}
                </div>
              )}
            </>
          )}
        </div>

        {!selected || inCall || tab === 'calls' ? (
          <p className="mt-8 border-t border-[var(--border)] pt-4 text-[12.5px] text-[var(--text-faint)]">{CONSENT}</p>
        ) : null}
      </main>
    </div>
  );
}
