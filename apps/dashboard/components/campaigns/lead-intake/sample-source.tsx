'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useApi } from '@/lib/api';
import { userMessage } from '@/lib/errors';
import { relativeTime } from '@/lib/format';
import { Button, Textarea } from '@/components/ui/primitives';
import type { LeadSample } from '@/lib/types';

/**
 * Where the mapper's sample comes from: a test lead the campaign actually
 * received, or a payload pasted in.
 *
 * **A pasted sample lives in component state and nowhere else** — not
 * storage, not the URL, not a request other than the preview the reader asks
 * for. It is usually a real person's record copied out of a CRM.
 *
 * **Listening** polls `lead-sample` every two seconds for up to two minutes
 * and takes the first sample newer than the press. The backend keeps only the
 * latest payload either door received, so an older one already sitting there
 * is somebody else's test, not the one the reader is about to send.
 *
 * **Newer is decided by the server's clock alone.** At the press the latest
 * known receipt is read afresh (falling back to the intake read's), and the
 * first polled sample stamped strictly later is taken — or any sample, when
 * none was known. The browser's clock is never compared with a server stamp:
 * a laptop a minute fast would otherwise wait out a test that already landed.
 * It measures only how long to keep listening. The poll is a chain of
 * timeouts rather than an interval, so a slow response can never overlap the
 * next request; it stops on Cancel, on success, on the deadline, on unmount
 * and on a workspace switch.
 */

export const POLL_MS = 2_000;
export const LISTEN_MS = 120_000;

export type LoadedSample =
  | { origin: 'pasted'; body: unknown }
  | { origin: 'received'; body: unknown; receivedAt: string };

type Mode = 'idle' | 'listening' | 'pasting';

export function SampleSource({
  samplePath,
  workspaceId,
  sampleReceivedAt,
  current,
  onSample,
  onReceived,
}: {
  /** `.../campaigns/:cid/lead-sample` in the workspace on screen. */
  samplePath: string;
  workspaceId: string;
  sampleReceivedAt: string | null;
  /** The sample the mapper holds, to say where it came from. */
  current: LoadedSample | null;
  onSample: (sample: LoadedSample) => void;
  /**
   * A listen landed: the test that arrived is a delivery the campaign's log
   * does not show yet. Not called for a stored sample loaded on request.
   */
  onReceived?: () => void;
}) {
  const api = useApi();
  const [mode, setMode] = useState<Mode>('idle');
  const [pasted, setPasted] = useState('');
  const [parseError, setParseError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [loadingLast, setLoadingLast] = useState(false);
  /** The newest receipt this component knows of, so "listen" can ignore it. */
  const [knownReceivedAt, setKnownReceivedAt] = useState(sampleReceivedAt);

  const shownRef = useRef(workspaceId);
  shownRef.current = workspaceId;
  const modeRef = useRef(mode);
  modeRef.current = mode;
  /** Bumped to end a listen: a tick that sees a different number stops. */
  const listenSeq = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const stopListening = useCallback(() => {
    listenSeq.current += 1;
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  }, []);

  // Unmount, and a switch: the sample belongs to the workspace it came from.
  useEffect(() => {
    setMode('idle');
    setPasted('');
    setParseError(null);
    setNote(null);
    setKnownReceivedAt(sampleReceivedAt);
    return stopListening;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- resets on a switch only
  }, [workspaceId, stopListening]);

  // A newer receipt from the intake read moves the line to beat — but not
  // mid-listen, where the line was already drawn at the press.
  useEffect(() => {
    if (modeRef.current !== 'listening') setKnownReceivedAt(sampleReceivedAt);
  }, [sampleReceivedAt]);

  /** Whether `candidate` was received after `baseline`, both server stamps. */
  const isNewer = (candidate: string, baseline: string | null) => {
    const at = Date.parse(candidate);
    if (!Number.isFinite(at)) return false;
    if (baseline === null) return true;
    const base = Date.parse(baseline);
    return !Number.isFinite(base) || at > base;
  };

  const listen = () => {
    stopListening();
    const mine = listenSeq.current;
    const deadline = Date.now() + LISTEN_MS;
    const openedIn = workspaceId;
    const live = () => mine === listenSeq.current && shownRef.current === openedIn;
    let baseline = knownReceivedAt;

    setMode('listening');
    setNote(null);

    const tick = async () => {
      if (!live()) return;
      try {
        const sample = await api<LeadSample | null>(samplePath);
        if (!live()) return;
        if (sample?.receivedAt && isNewer(sample.receivedAt, baseline)) {
          stopListening();
          setMode('idle');
          setKnownReceivedAt(sample.receivedAt);
          onSample({ origin: 'received', body: sample.body, receivedAt: sample.receivedAt });
          onReceived?.();
          return;
        }
      } catch {
        // A failed poll is one missed look, not the end of the wait: the
        // deadline below still decides when to give up.
        if (!live()) return;
      }
      if (Date.now() + POLL_MS > deadline) {
        stopListening();
        setMode('idle');
        setNote(
          'No test lead arrived in two minutes. Check that your tool posts to this campaign’s URL, then listen again.',
        );
        return;
      }
      timer.current = setTimeout(() => void tick(), POLL_MS);
    };

    // What is already there at the press is the line to beat. A failed read
    // keeps the intake's stamp, which is the best this page knows.
    // Accepted race: a test landing before this read returns becomes the line, not the sample.
    void (async () => {
      try {
        const sample = await api<LeadSample | null>(samplePath);
        if (!live()) return;
        if (sample?.receivedAt && isNewer(sample.receivedAt, baseline)) baseline = sample.receivedAt;
      } catch {
        if (!live()) return;
      }
      timer.current = setTimeout(() => void tick(), POLL_MS);
    })();
  };

  const cancel = () => {
    stopListening();
    setMode('idle');
  };

  const takePasted = () => {
    try {
      const body: unknown = JSON.parse(pasted);
      if (body === null || typeof body !== 'object') {
        setParseError('Paste a JSON object or list — the body your tool sends.');
        return;
      }
      setParseError(null);
      setMode('idle');
      setPasted('');
      onSample({ origin: 'pasted', body });
    } catch (err) {
      setParseError(`That is not valid JSON: ${err instanceof Error ? err.message : 'it could not be read'}.`);
    }
  };

  const loadLast = async () => {
    const openedIn = workspaceId;
    setLoadingLast(true);
    setNote(null);
    try {
      const sample = await api<LeadSample | null>(samplePath);
      if (shownRef.current !== openedIn) return;
      if (!sample) {
        setNote('That sample is no longer kept — samples last a day. Listen for a new test instead.');
        setKnownReceivedAt(null);
        return;
      }
      setKnownReceivedAt(sample.receivedAt);
      onSample({ origin: 'received', body: sample.body, receivedAt: sample.receivedAt });
    } catch (err) {
      if (shownRef.current !== openedIn) return;
      setNote(userMessage(err, 'Could not load the last sample.'));
    } finally {
      if (shownRef.current === openedIn) setLoadingLast(false);
    }
  };

  return (
    <div>
      <h4 className="text-[13px] font-medium">Sample</h4>
      <p className="mt-1 max-w-[68ch] text-[13px] text-[var(--text-muted)]">
        {current
          ? current.origin === 'pasted'
            ? 'Mapping from the sample you pasted. It stays in this page and is not kept.'
            : `Mapping from the test lead received ${relativeTime(current.receivedAt)}.`
          : 'Map from a real payload: send a test lead from your tool, or paste one in.'}
      </p>

      {mode === 'listening' ? (
        <div
          role="status"
          className="mt-2 flex flex-wrap items-center gap-3 rounded-[var(--radius)] border border-[var(--border)] px-3 py-2 text-[13px]"
        >
          <span className="h-2 w-2 animate-pulse rounded-full bg-[var(--accent)]" aria-hidden />
          <span>Waiting for a test lead… send one from your tool now</span>
          <Button variant="ghost" onClick={cancel}>
            Cancel
          </Button>
        </div>
      ) : (
        <div className="mt-2 flex flex-wrap gap-2">
          <Button onClick={listen}>Listen for a test</Button>
          <Button
            onClick={() => {
              setMode(mode === 'pasting' ? 'idle' : 'pasting');
              setParseError(null);
            }}
            aria-expanded={mode === 'pasting'}
          >
            Paste a sample
          </Button>
          {knownReceivedAt ? (
            <Button variant="ghost" onClick={() => void loadLast()} loading={loadingLast}>
              Use the last received sample
            </Button>
          ) : null}
        </div>
      )}

      {note ? <p className="mt-2 text-[13px] text-[var(--text-muted)]">{note}</p> : null}

      {mode === 'pasting' ? (
        <div className="mt-3">
          <label htmlFor="lead-sample-paste" className="mb-1.5 block text-[12px] font-medium text-[var(--text-muted)]">
            Sample payload
          </label>
          <Textarea
            id="lead-sample-paste"
            rows={8}
            value={pasted}
            onChange={(e) => setPasted(e.target.value)}
            spellCheck={false}
            className="font-mono text-[12.5px]"
            placeholder='{ "Current": { "Phone": "…" } }'
            aria-invalid={parseError ? true : undefined}
            aria-describedby={parseError ? 'lead-sample-paste-error' : undefined}
          />
          {parseError ? (
            <p id="lead-sample-paste-error" role="alert" className="mt-1.5 text-[12.5px] text-[var(--danger)]">
              {parseError}
            </p>
          ) : null}
          <div className="mt-2">
            <Button variant="primary" onClick={takePasted} disabled={!pasted.trim()}>
              Use this sample
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
