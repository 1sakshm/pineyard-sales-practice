'use client';

import { CircleCheck, PhoneOff, RotateCcw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { RepFlag } from './rep-flag';
import { Button } from './ui';
import type { CallResult } from './use-practice-call';
import { formatDuration } from '@/lib/format';
import { AGENT_SILENT, NOT_CONNECTED, SAVED, TIME_LIMIT_REACHED, TOO_SHORT } from '@/lib/messages';
import type { Persona, RepCallResult, RepFlagInput } from '@/lib/types';

/** The server finishes a call within seconds; poll while it says PROCESSING. */
export const RESULT_POLL_MS = 3_000;
export const RESULT_POLL_MAX_MS = 120_000;

type View = 'saved' | 'too-short' | 'silent' | 'not-connected';

/** What the card says, from what the app saw and (once known) what the server decided. Never a score. */
export function afterCallView(result: CallResult, server: RepCallResult | null): View {
  // While the server is still finishing the call, what the app saw is the better guess.
  const settled = server && server.status !== 'PROCESSING' && server.status !== 'IN_PROGRESS' ? server : null;
  if (settled) {
    if (settled.status === 'NOT_CONNECTED') return 'not-connected';
    if (settled.status === 'TOO_SHORT') return settled.tooShortReason === 'AGENT_SILENT' ? 'silent' : 'too-short';
    return 'saved';
  }
  if (!result.answered) return 'not-connected';
  if (result.elapsedSecs < result.minScoredSecs) return 'too-short';
  return 'saved';
}

const HEADINGS: Record<View, string> = {
  saved: SAVED,
  'too-short': 'Saved, but too short to review',
  silent: "Saved, but we couldn't hear you",
  'not-connected': "The call didn't connect",
};

const BODIES: Record<View, string | null> = {
  saved: null,
  'too-short': TOO_SHORT,
  silent: AGENT_SILENT,
  'not-connected': NOT_CONNECTED,
};

/**
 * After a call: what happened in plain words, how long it was, and the two
 * next steps — the same customer again, or another one. No score, no
 * pass/fail, no criteria, no feedback (CLAUDE.md rule 1).
 */
export function AfterCallCard({
  result,
  persona,
  getSession,
  flagSession,
  onAgain,
  onChooseAnother,
  againDisabled,
}: {
  result: CallResult;
  persona: Persona;
  getSession: (id: string) => Promise<RepCallResult>;
  flagSession: (id: string, input: RepFlagInput) => Promise<void>;
  onAgain: () => void;
  onChooseAnother: () => void;
  /** Today's limit is reached: offer nothing that would be refused. */
  againDisabled?: boolean;
}) {
  const [server, setServer] = useState<RepCallResult | null>(null);
  const headingRef = useRef<HTMLHeadingElement | null>(null);

  // Focus lands on the result, so nobody has to hunt for what happened.
  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  // Ask the server what it made of the call; it may take a few seconds to finish.
  useEffect(() => {
    if (!result.connected) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const began = Date.now();
    const poll = async () => {
      try {
        const next = await getSession(result.sessionId);
        if (cancelled) return;
        setServer(next);
        const pending = next.status === 'PROCESSING' || next.status === 'IN_PROGRESS';
        if (!pending || Date.now() - began >= RESULT_POLL_MAX_MS) return;
      } catch {
        // Keep what the app already knows; try again on the next tick.
        if (cancelled || Date.now() - began >= RESULT_POLL_MAX_MS) return;
      }
      timer = setTimeout(() => void poll(), RESULT_POLL_MS);
    };
    void poll();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [getSession, result.connected, result.sessionId]);

  const view = afterCallView(result, server);
  const duration = server?.durationSecs ?? (result.connected ? result.elapsedSecs : null);
  const canFlag = result.connected && view !== 'not-connected' && (server ? server.flagWindowOpen : true);
  const againLabel =
    view === 'not-connected'
      ? `Try ${persona.name} again`
      : result.dropped
        ? `Call ${persona.name} again`
        : `Practise ${persona.name} again`;

  return (
    <section
      aria-labelledby="after-call-heading"
      className="mb-5 rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] px-4 py-4 sm:px-5"
    >
      <h2
        id="after-call-heading"
        ref={headingRef}
        tabIndex={-1}
        className={`flex items-center gap-2 text-[15px] font-semibold outline-none ${
          view === 'saved' ? 'text-[var(--success)]' : view === 'not-connected' ? 'text-[var(--text)]' : 'text-[var(--warning)]'
        }`}
      >
        {view === 'saved' ? <CircleCheck aria-hidden className="h-4 w-4" /> : null}
        {view === 'not-connected' ? <PhoneOff aria-hidden className="h-4 w-4" /> : null}
        {HEADINGS[view]}
      </h2>

      <div className="mt-1 space-y-1 text-[13.5px] text-[var(--text-muted)]">
        <p>
          {persona.label}
          {duration !== null && view !== 'not-connected' ? <> · {formatDuration(duration)}</> : null}
        </p>
        {BODIES[view] ? <p>{BODIES[view]}</p> : null}
        {result.message && result.message !== BODIES[view] ? <p>{result.message}</p> : null}
        {result.reason === 'TIME_CAP' ? <p>{TIME_LIMIT_REACHED}</p> : null}
      </div>

      <div className="mt-4 flex flex-col gap-2 sm:flex-row">
        <Button variant="primary" onClick={onAgain} disabled={againDisabled}>
          <RotateCcw aria-hidden className="h-4 w-4" />
          {againLabel}
        </Button>
        <Button onClick={onChooseAnother}>Choose another customer</Button>
      </div>

      {canFlag ? (
        <RepFlag
          key={server?.flagged ? 'flagged' : 'open'}
          alreadyFlagged={server?.flagged ?? false}
          onSubmit={(input) => flagSession(result.sessionId, input)}
        />
      ) : null}
    </section>
  );
}
