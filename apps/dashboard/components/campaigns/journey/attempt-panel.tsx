'use client';

import { useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { API_BASE, ApiError, useApi } from '@/lib/api';
import { userMessage } from '@/lib/errors';
import { KeyValues } from '@/components/calls/key-values';
import { CallTranscript } from '@/components/calls/transcript';
import type { CallDetail } from '@/lib/types';

/**
 * One journey attempt's call, opened in place under the row that placed it.
 *
 * Split out of `contact-journey.tsx` because the fetch and its only consumer
 * had drifted seven hundred lines apart, and the rule they share — what may be
 * cached, and which call an answer belongs to — was invisible from either end.
 * Two review rounds passed over a cache that served a still-processing call
 * forever, in a hook whose own comment described the rule it was breaking.
 *
 * What deliberately did **not** come with it: `Row`, `Node` and `Expansion`.
 * The rail's `group-first` / `group-last` trims are a contract between `Row`
 * and the `<ol>` that renders it — `Row` must be the direct `li` child, with
 * no gaps between siblings — and that coupling is invisible to both `tsc` and
 * the suite. It stays next to the list it is a contract with.
 */

/**
 * What one attempt's call amounted to, or why it is not on screen.
 *
 * `null` is nothing open, which is not a state worth drawing — it is the whole
 * dialog before anybody asks for a transcript.
 */
export type OpenCall =
  | { status: 'loading' }
  /**
   * Both settled shapes carry the workspace and the handle they are
   * **about**, and the panel refuses one that is not its own.
   *
   * Without it the state is silently mislabelled for one commit: the render
   * that opens attempt 2 still holds attempt 1's `ready`, because the effect
   * that resets it to `loading` is passive and runs after the commit. The
   * reader sees the previous call's transcript under the new row's heading —
   * the one failure this panel exists to prevent — and sees it for a frame,
   * which is long enough to read a name in.
   *
   * The workspace is half of that pair for the same reason the cache is keyed
   * on both: the shell swaps the active workspace under an open dialog rather
   * than remounting the page, and a call id is an upstream handle, not ours.
   * Tagged by handle alone, that one painted commit shows one workspace's
   * conversation under the other's heading.
   */
  | { status: 'ready'; workspaceId: string; callId: string; detail: CallDetail }
  | { status: 'failed'; workspaceId: string; callId: string; message: string };

/**
 * The cache's key, which is the pair the answer actually belongs to.
 *
 * A call handle alone is not ours to key on: it is an upstream id, the route
 * that resolves it is per-workspace, and one dialog outlives a workspace
 * switch — the shell swaps the active workspace under it rather than
 * remounting the page. Keyed on the handle alone, the second workspace's
 * request is answered out of the first workspace's `Map`, which is one
 * workspace's conversation drawn under another's.
 */
function cacheKey(workspaceId: string, callId: string): string {
  return `${workspaceId}:${callId}`;
}

/**
 * How often an open row re-asks about a call that has not finished settling.
 *
 * The journey dialog's own cadence, restated rather than imported: this poll
 * is about one call the reader has opened, the other is about the contact's
 * timeline, and a component that reached across for the number would tie two
 * unrelated rhythms together. They are the same ten seconds on purpose — two
 * rhythms on one screen is how a reader comes to believe one of them is
 * broken.
 */
const PROCESSING_POLL_MS = 10_000;

/**
 * How many catch-up asks in a row may fail before the panel stops asking.
 *
 * Silence is the right answer to one missed tick and the wrong answer to a
 * backend that is down: a dialog left open on a settling call would otherwise
 * ask every ten seconds for as long as the tab lives, against a per-workspace
 * budget, and report none of it. Three tells a blip from a wall. Consecutive,
 * so an answer resets it — a poll that survived one bad minute has no reason
 * to be closer to giving up than one that has just started.
 */
const POLL_FAILURES_ALLOWED = 3;

/** The one route both the first read and every catch-up read ask. */
function detailPath(workspaceId: string, callId: string): string {
  return `/api/workspaces/${workspaceId}/calls/${encodeURIComponent(callId)}`;
}

/**
 * The call behind whichever attempt is open, fetched the first time it is.
 *
 * **Lazy, for the reason the recording token is lazy.** A ladder of twenty
 * attempts fetched on open would be twenty call-detail requests against a
 * per-workspace budget, nineteen of them for rows nobody looked at — which is
 * why the journey route deliberately mints no recording tokens up front
 * either. **Cached by workspace and call handle, but only once the call has
 * finished processing** — which is the condition the cache always claimed and
 * never checked. A resolved call cannot change, so reopening it is free and a
 * reader comparing two attempts flips between them at no cost.
 *
 * **A call still settling is the opposite, and is asked about again** every
 * `PROCESSING_POLL_MS` until it says it has finished. The panel has two
 * sentences that exist purely to say the transcript and the extraction are
 * not here *yet*, and nothing else on this screen will ever replace them:
 * the fetch effect has nothing in its deps that can change while the row
 * stays open, and the journey's own poll stops the moment the call leaves
 * `inFlight`. That is not a corner — sitting on this dialog while a call
 * finishes is the ordinary way to use it — so "still being processed" was
 * permanent for that row, with collapse-and-reopen the only escape and
 * nothing on screen suggesting it.
 *
 * The catch-up writes **in place**: no spinner, no collapse, the row stays
 * open and the reader is not asked to do anything. A tick that fails leaves
 * what is on screen alone, because the reader is looking at a real call and
 * the next tick asks again anyway; the *first* read is a different matter,
 * with nothing on screen to keep, and still fails loudly with a retry.
 *
 * Three things end the loop, and each is a different fact:
 *
 * - **`processingComplete`**, which is the whole point — a settled call
 *   polled forever is a request every ten seconds for a row that cannot
 *   change;
 * - **a 404**, at once. The call is not in this workspace, and asking twice
 *   more cannot make it be;
 * - **`POLL_FAILURES_ALLOWED` misses in a row**, because silence is the right
 *   answer to one missed tick and the wrong answer to a backend that is down.
 *
 * Each ask is armed off the previous **answer**, never on a fixed interval:
 * ten seconds between ticks against a twenty-second request timeout means
 * asks pile up, and they would share this effect's one `AbortController`, so
 * none is cancelled and whichever lands last wins. The reader would watch the
 * panel go backwards.
 *
 * One fetch state serves every row, because only one row is ever open. That
 * makes the abandonment of a request load-bearing rather than tidy, and it is
 * two separate jobs:
 *
 * - **the write is guarded** by a `live` flag, because a rejected promise
 *   still resolves somewhere and a settled answer for the row the reader has
 *   just left would paint one call's conversation under another call's
 *   heading — on the surface somebody uses to decide whether to ring a person
 *   again;
 * - **the request is aborted**, because a guard that only drops the answer
 *   still pays for it. A reader clicking down a ladder of twenty attempts
 *   leaves one live call-detail request per row they pass through.
 *
 * Both hang off the **effect's own cleanup**, so the same lines cover the
 * open row changing and the dialog closing. A guard captured by a
 * `useCallback` instead is the shape this codebase has already got wrong: the
 * callback outlives the cleanup that was supposed to reset its flag, and the
 * write lands anyway.
 *
 * The answer is cached *before* the guard, deliberately. It is a true fact
 * about that call whether or not the reader is still looking at it, and
 * throwing it away would make the row they abandoned cost a second request.
 */
export function useOpenCall(
  workspaceId: string,
  callId: string | null,
): { call: OpenCall | null; retry: () => void } {
  const api = useApi();

  const cache = useRef(new Map<string, CallDetail>());
  const [state, setState] = useState<OpenCall | null>(null);

  /**
   * Bumped to ask again. In the dep array rather than behind a `useCallback`
   * that re-runs the fetch by hand, so a retry is the same code path as a
   * first open — cleanup, guard and cache rule included. A retry that took
   * its own path is where this file's cancellation guard would go missing.
   */
  const [asked, setAsked] = useState(0);

  useEffect(() => {
    if (!callId) {
      setState(null);
      return;
    }

    // Anything in here is final by construction — see the write below.
    const key = cacheKey(workspaceId, callId);
    const cached = cache.current.get(key);
    if (cached) {
      setState({ status: 'ready', workspaceId, callId, detail: cached });
      return;
    }

    let live = true;
    const abort = new AbortController();
    setState({ status: 'loading' });

    void (async () => {
      try {
        const detail = await api<CallDetail>(detailPath(workspaceId, callId), {
          signal: abort.signal,
        });
        // Only a finished call is worth keeping. See the note above: an
        // unfinished one cached is a "still being processed" that never stops
        // being true on screen however long the call has actually been over.
        if (detail.processingComplete) cache.current.set(key, detail);
        if (!live) return;
        setState({ status: 'ready', workspaceId, callId, detail });
      } catch (err) {
        if (!live) return;
        setState({
          status: 'failed',
          workspaceId,
          callId,
          message: userMessage(err, 'This call could not be loaded.', {
            NOT_FOUND: 'This call is no longer in this workspace.',
          }),
        });
      }
    })();

    return () => {
      live = false;
      abort.abort();
    };
  }, [api, workspaceId, callId, asked]);

  /**
   * Whether the call on screen is one that can still change.
   *
   * Read off the state rather than tracked separately, and compared against
   * the open row — both halves of it: a `ready` for the row above, or for the
   * workspace the reader has just left, is not this row's call to poll about.
   * Reduced to a boolean so the effect below re-arms on the *answer* changing
   * kind, not on every refreshed object — a still-processing reply leaves
   * this `true`, the loop it armed keeps going, and only the reply that says
   * `processingComplete` tears it down.
   */
  const settling =
    callId !== null &&
    state !== null &&
    state.status === 'ready' &&
    state.workspaceId === workspaceId &&
    state.callId === callId &&
    !state.detail.processingComplete;

  useEffect(() => {
    if (!settling || !callId) return;

    let live = true;
    let failures = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const abort = new AbortController();

    /**
     * Armed off the previous answer rather than on a fixed interval, which is
     * the only version of this that is safe to write.
     *
     * `setInterval(PROCESSING_POLL_MS)` fires every ten seconds while
     * `useApi` lets a request hang for twenty, so asks pile up — and every
     * one of them shares this effect's single `AbortController`, so none is
     * cancelled and whichever lands last wins. The reader would watch the
     * panel go backwards: a transcript that arrived, replaced by the older
     * body that said it had not. Re-arming after each answer makes a second
     * request in flight unrepresentable rather than unlikely, and needs no
     * in-flight flag to say so.
     */
    const arm = () => {
      timer = setTimeout(() => void tick(), PROCESSING_POLL_MS);
    };

    const tick = async () => {
      try {
        const detail = await api<CallDetail>(detailPath(workspaceId, callId), {
          signal: abort.signal,
        });
        if (detail.processingComplete) cache.current.set(cacheKey(workspaceId, callId), detail);
        if (!live) return;

        failures = 0;
        setState({ status: 'ready', workspaceId, callId, detail });
        // Finished. `settling` goes false on the next render and this
        // effect's cleanup tears the loop down; not arming here only saves a
        // timer that would be cleared moments later.
        if (detail.processingComplete) return;
      } catch (err) {
        if (!live) return;

        /**
         * A 404 is an answer, not a miss. The call is not in this workspace —
         * a switch under the open dialog, a mirror that will not catch up —
         * and asking twice more cannot change that.
         *
         * Every other failure keeps what is on screen. The reader is looking
         * at a real call, and replacing it with an apology because one
         * background tick missed would take away the transcript they were
         * reading; the next tick asks again. A *first* read that fails is a
         * different matter, with nothing on screen to keep, and still becomes
         * `failed` with its retry.
         */
        if (err instanceof ApiError && err.status === 404) return;
        failures += 1;
        if (failures >= POLL_FAILURES_ALLOWED) return;
      }

      if (live) arm();
    };

    arm();

    return () => {
      live = false;
      abort.abort();
      clearTimeout(timer);
    };
  }, [api, workspaceId, callId, settling]);

  return { call: state, retry: () => setAsked((n) => n + 1) };
}

/**
 * What one call came to: the audio, the conversation, and what it collected.
 *
 * The order is the reader's: listen, read, then see what the agent took away
 * from it. The agent's own verdict is **not** repeated here — it is on the row
 * above, where it belongs, because a one-line conclusion is exactly what a
 * collapsed summary is for and a fact stated twice will eventually be stated
 * two different ways.
 *
 * `CallTranscript` is the calls surface's own, unchanged. It distinguishes
 * four absences — still processing, never connected, no transcript, unreadable
 * — which is precisely what a retry ladder full of `no_answer` needs: most of
 * these rows have no conversation, and "none" is the wrong sentence for nearly
 * all of them.
 *
 * A failed fetch is a fact about the **request** and is drawn as one. None of
 * the four absences may stand in for it: each is a claim about the call, and
 * this is a claim about us.
 */
export function AttemptPanel({
  workspaceId,
  subject,
  callId,
  call,
  onRetry,
}: {
  workspaceId: string;
  /** What the player calls this call — `attempt 3`, `the inbound call at 13:11`. */
  subject: string;
  callId: string;
  call: OpenCall | null;
  onRetry: () => void;
}) {
  /**
   * A settled answer for another call, or for another workspace, is treated
   * as no answer at all.
   *
   * This is not defensive tidiness. `openRow` changes in the click and
   * `workspaceId` changes in the switcher, while the effect that clears the
   * previous answer is passive — so in each case there is exactly one commit,
   * painted, in which this panel holds an answer about something else.
   * Compared here rather than only in the hook because this is the one
   * component that knows both halves: which call it is for, and which call
   * the state describes.
   */
  if (
    call === null ||
    call.status === 'loading' ||
    call.workspaceId !== workspaceId ||
    call.callId !== callId
  ) {
    return (
      <div className="flex justify-center py-6 text-[var(--text-faint)]">
        <Loader2 size={16} className="animate-spin motion-reduce:animate-none" />
        <span className="sr-only">Loading this call</span>
      </div>
    );
  }

  /**
   * A failure about the **request**, drawn the way this file draws those
   * everywhere else: the sentence, and a way to ask again. `JourneyBody` gives
   * a failed journey one and `Recording` gives a failed mint one; a panel that
   * gave the same class of failure a bare sentence left collapse-and-reopen as
   * the only recovery, which nothing on screen suggests.
   *
   * A 404 is deliberately **not** special-cased into a retry-less branch here,
   * the way the recording's is. A recording the platform never kept cannot
   * appear on a second ask; a call absent from this workspace is a claim about
   * a fetch that can be wrong — a workspace switch mid-flight, a mirror that
   * had not caught up — and the row above it is proof the call exists.
   */
  if (call.status === 'failed') {
    return (
      <p role="alert" className="text-[12.5px] text-[var(--danger)]">
        {call.message}{' '}
        <button
          type="button"
          onClick={onRetry}
          className="text-[var(--accent)] underline underline-offset-2"
        >
          Try again
        </button>
      </p>
    );
  }

  const detail = call.detail;

  return (
    <div className="flex flex-col gap-3">
      {/* One claim, and it is the call's own.

          `recordingAvailable` is the platform's answer about this recording;
          the journey row's `hasRecording` is a guess made from two columns the
          journey query already had (`upstreamCallId !== null` and a duration
          above zero) before anybody asked for the call. Gating this branch on
          the guess as well made it an invisible suppressor: an attempt whose
          duration had not landed on the journey row rendered nothing at all,
          with the audio sitting there and no sentence on screen saying why.
          The collapsed Play affordance that guess was the guard of is gone,
          deleted on this branch, so nothing cheaper is promising audio now.

          The false branch is a sentence rather than nothing, and
          `processingComplete` picks which one: "not yet" and "never" are
          different facts about a retry ladder, and the row that opened this
          panel is a call the reader has just asked to hear. */}
      {detail.recordingAvailable ? (
        <Recording workspaceId={workspaceId} subject={subject} callId={callId} />
      ) : (
        <p className="text-[12.5px] text-[var(--text-muted)]">
          {detail.processingComplete
            ? 'No recording is available for this call.'
            : 'This call is still being processed. A recording may appear shortly.'}
        </p>
      )}

      <CallTranscript
        transcript={detail.transcript}
        processingComplete={detail.processingComplete}
      />

      <div>
        <h3 className="mb-1.5 text-[12px] font-medium text-[var(--text-muted)]">
          What this call collected
        </h3>
        {detail.extraction ? (
          <KeyValues values={detail.extraction} empty="This call collected nothing." />
        ) : (
          <p className="text-[12.5px] text-[var(--text-muted)]">
            {detail.processingComplete
              ? 'No extraction was configured for this agent.'
              : 'Still being processed, so nothing has been extracted yet.'}
          </p>
        )}
      </div>
    </div>
  );
}

/**
 * One call's recording, fetched only when somebody asks for it.
 *
 * Lazy on purpose, and lazy **again inside an already-open panel**: opening a
 * row is a request to read the call, not necessarily to hear it, and the token
 * lives two minutes — minted on expand it would usually be dead before
 * anybody pressed play. The backend's journey route mints none up front for
 * the same reason.
 *
 * **The busy state is `aria-disabled`, never `disabled`.** A disabled button
 * leaves the tab order, so a keyboard reader who pressed it loses their place
 * inside a dialog that traps focus.
 *
 * The playback route is the calls surface's own — one token endpoint, one
 * player, one set of rules about expiry — keyed on the platform handle this
 * call carries. A handle the platform cannot resolve answers 404, which is
 * rendered as "no longer available" and offers no retry: retrying a lookup
 * that cannot succeed is a button that wastes the reader's attention.
 */
function Recording({
  workspaceId,
  subject,
  callId,
}: {
  workspaceId: string;
  /** What the player calls this call — `attempt 3`, `the inbound call at 13:11`. */
  subject: string;
  callId: string;
}) {
  const api = useApi();

  const [token, setToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<'gone' | 'error' | null>(null);

  const fetchToken = async () => {
    setBusy(true);
    setFailure(null);
    try {
      const minted = await api<{ token: string }>(
        `/api/workspaces/${workspaceId}/calls/${encodeURIComponent(callId)}/recording-token`,
      );
      setToken(minted.token);
    } catch (err) {
      // 404 is a fact about the recording, not about the request: the platform
      // never kept one for this call, or it has aged out.
      setFailure(err instanceof ApiError && err.status === 404 ? 'gone' : 'error');
    } finally {
      setBusy(false);
    }
  };

  if (failure === 'gone') {
    return (
      <p className="text-[12.5px] text-[var(--text-muted)]">
        The recording for this call is no longer available.
      </p>
    );
  }

  if (failure === 'error') {
    return (
      <p role="alert" className="text-[12.5px] text-[var(--danger)]">
        Could not load this recording.{' '}
        <button
          type="button"
          onClick={() => void fetchToken()}
          className="text-[var(--accent)] underline underline-offset-2"
        >
          Try again
        </button>
      </p>
    );
  }

  if (token) {
    return (
      <audio
        // Keyed on the token, so a renewed credential actually replaces the
        // source rather than leaving the element pointed at the dead one.
        key={token}
        controls
        autoPlay
        preload="none"
        className="w-full max-w-[380px]"
        src={`${API_BASE}/api/workspaces/${workspaceId}/calls/${encodeURIComponent(
          callId,
        )}/recording?token=${encodeURIComponent(token)}`}
      >
        Your browser cannot play audio.
      </audio>
    );
  }

  return (
    <button
      type="button"
      aria-disabled={busy || undefined}
      aria-busy={busy || undefined}
      onClick={() => {
        if (busy) return;
        void fetchToken();
      }}
      aria-label={`Play the recording of ${subject}`}
      className="self-start text-[12.5px] text-[var(--accent)] hover:underline aria-disabled:text-[var(--text-faint)] aria-disabled:no-underline"
    >
      {busy ? 'Loading recording…' : 'Play recording'}
    </button>
  );
}
