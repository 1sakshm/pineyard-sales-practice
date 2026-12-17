'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Download, Pause, Play } from 'lucide-react';
import { API_BASE } from '@/lib/api';
import { saveBlob } from '@/lib/download-csv';
import { Button } from '@/components/ui/primitives';

/**
 * The call recording.
 *
 * The `src` points at **this platform's** backend, never at the voice
 * platform's storage. The browser is never given an upstream URL: it names the
 * supplier, outlives the listener's membership by a week, and cannot be
 * revoked. The backend streams the bytes instead, behind the same workspace
 * guard as everything else on this page.
 *
 * `credentials: 'include'` is not available to `<audio>`, and the session token
 * cannot ride a media element's request — so the recording route is reached
 * with a short-lived token in the query string, minted by the caller.
 *
 * That token lives two minutes, which is shorter than the time it takes to read
 * a transcript. **Expiry is therefore the ordinary case here, not the
 * exceptional one**: the reader opens a call, reads, and presses play against a
 * credential that died while they were reading. Seeking has the same shape,
 * since the backend advertises ranges. None of that is a fact about the voice
 * platform and none of it may be reported as one — so the first failure against
 * any given token renews silently, and only a failure that survives a renewal
 * is shown. Retrying forever would be the other failure: a genuinely missing
 * recording would sit there minting tokens.
 *
 * A native `<audio>` does the decoding, buffering and range requests; this file
 * owns the controls, because the browser's default chrome carries no speed
 * control and looks like nothing else on the page.
 */

const SPEEDS = [1, 1.25, 1.5, 2] as const;

/** `m:ss`, or an explicit unknown. Never "Infinity:NaN", which a
 *  live-transcoded recording produces until it becomes seekable. */
function clock(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds < 0) return '—:—';

  const whole = Math.floor(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

export function RecordingPlayer({
  workspaceId,
  callId,
  available,
  processingComplete,
  token,
  unauthorized,
  onRenew,
  srcFor,
  filename = 'recording.wav',
}: {
  workspaceId: string;
  callId: string;
  available: boolean;
  processingComplete: boolean;
  token: string | null;
  /** The mint itself failed, as opposed to not having happened yet. */
  unauthorized: boolean;
  onRenew: () => void;
  /**
   * The audio URL for a credential, for a surface whose recording route is
   * not the call-history one (Sales Practice mints a whole API-relative path).
   * Still this platform's backend, never the supplier's storage.
   */
  srcFor?: (token: string) => string;
  /** What Download saves the file as. */
  filename?: string;
}) {
  const element = useRef<HTMLAudioElement>(null);

  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<number>(1);
  const [elapsed, setElapsed] = useState(0);
  const [total, setTotal] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);

  /**
   * Whether a silent renewal has already been spent on this recording.
   *
   * Deliberately **not** reset when the token changes. The renewal is what
   * changes the token, so resetting it there makes every failure renewable
   * again and a recording that is genuinely gone sits in a loop minting
   * credentials for audio that will never arrive. One silent renewal, then the
   * failure is the reader's to see. Only an explicit "Try again" spends
   * another.
   *
   * A ref rather than state: it must not be read from a stale closure, and
   * changing it must not re-render mid-playback.
   */
  const renewed = useRef(false);

  /**
   * The position to restore after a renewal.
   *
   * A new `src` starts at zero. Without this, a token expiring forty minutes
   * into an hour-long call sends the reader back to the beginning — which is
   * worse than the error the silent renewal was introduced to avoid.
   */
  const resumeAt = useRef(0);

  // A new credential is a new chance to render the player. Clearing here rather
  // than in the handler keeps "this token failed" from outliving the token it
  // was about. `renewed` is not cleared — see the ref's own note.
  useEffect(() => {
    setFailed(false);
  }, [token]);

  /**
   * Re-apply what the reader chose, because the element forgets.
   *
   * A media element resets `playbackRate` when it loads new media, so a renewed
   * token would silently return a reader from 2x to 1x. Restoring the position
   * belongs here too: it is the first moment the new media can be seeked.
   */
  const onLoaded = useCallback(() => {
    const audio = element.current;
    if (!audio) return;

    audio.playbackRate = speed;
    setTotal(Number.isFinite(audio.duration) ? audio.duration : null);

    if (resumeAt.current > 0) {
      audio.currentTime = resumeAt.current;
      resumeAt.current = 0;
      void audio.play().catch(() => {
        // Autoplay refused after a renewal. Not an error worth showing — the
        // controls are right there and the reader pressed play a moment ago.
      });
    }
  }, [speed]);

  /**
   * A failure, handled by renewing once before it is ever reported.
   *
   * The overwhelmingly likely cause is the two-minute token, and a message
   * naming the voice platform for that would be false. The second failure
   * against a *fresh* token is a different matter and is shown.
   */
  const onError = useCallback(() => {
    if (renewed.current) {
      setFailed(true);
      return;
    }

    renewed.current = true;
    resumeAt.current = element.current?.currentTime ?? 0;
    onRenew();
  }, [onRenew]);

  if (!available) {
    return (
      <p className="text-[13px] text-[var(--text-muted)]">
        {processingComplete
          ? 'No recording is available for this call.'
          : 'This call is still being processed. A recording may appear shortly.'}
      </p>
    );
  }

  if (unauthorized) {
    return (
      <div>
        <p role="alert" className="text-[13px] text-[var(--danger)]">
          This recording could not be authorised.
        </p>
        <Button className="mt-2" onClick={onRenew}>
          Try again
        </Button>
      </div>
    );
  }

  if (!token) {
    return <p className="text-[13px] text-[var(--text-muted)]">Preparing the recording…</p>;
  }

  const src = srcFor
    ? srcFor(token)
    : `${API_BASE}/api/workspaces/${workspaceId}/calls/${encodeURIComponent(callId)}/recording?token=${encodeURIComponent(token)}`;

  return (
    <div className="rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] px-4 py-3.5">
      <audio
        ref={element}
        data-testid="recording-audio"
        // Keyed on the token: without this a renewed credential leaves the
        // element pointed at the dead one and nothing changes.
        key={token}
        preload="metadata"
        src={src}
        onLoadedMetadata={onLoaded}
        onTimeUpdate={(event) => setElapsed(event.currentTarget.currentTime)}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
        onError={onError}
        className="hidden"
      />

      <div className="flex items-center gap-3">
        <button
          type="button"
          aria-label={playing ? 'Pause' : 'Play'}
          onClick={() => {
            const audio = element.current;
            if (!audio) return;
            if (playing) audio.pause();
            else void audio.play().catch(onError);
          }}
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--text)] text-[var(--bg)] hover:opacity-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
        >
          {playing ? <Pause size={14} /> : <Play size={14} className="ml-0.5" />}
        </button>

        <span className="text-[11.5px] tabular-nums text-[var(--text-muted)]">{clock(elapsed)}</span>

        <input
          type="range"
          aria-label="Seek"
          min={0}
          // A media element that has not reported a duration cannot be seeked
          // against one, so the control is disabled rather than pretending.
          max={total ?? 0}
          step={0.1}
          disabled={total === null}
          value={Math.min(elapsed, total ?? 0)}
          onChange={(event) => {
            const audio = element.current;
            if (!audio) return;
            const at = Number(event.target.value);
            audio.currentTime = at;
            setElapsed(at);
          }}
          className="h-1 flex-1 cursor-pointer accent-[var(--text)] disabled:cursor-not-allowed disabled:opacity-40"
        />

        <span data-testid="total" className="text-[11.5px] tabular-nums text-[var(--text-muted)]">
          {clock(total)}
        </span>
      </div>

      <div className="mt-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-1" role="group" aria-label="Playback speed">
          {SPEEDS.map((rate) => (
            <button
              key={rate}
              type="button"
              aria-pressed={speed === rate}
              onClick={() => {
                setSpeed(rate);
                if (element.current) element.current.playbackRate = rate;
              }}
              className={`rounded-[var(--radius)] px-1.5 py-0.5 text-[11.5px] tabular-nums focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)] ${
                speed === rate
                  ? 'bg-[var(--text)] text-[var(--bg)]'
                  : 'text-[var(--text-muted)] hover:bg-[var(--surface-hover)]'
              }`}
            >
              {rate}x
            </button>
          ))}
        </div>

        {/* The same request the player already makes, so the signed scheme
            permits it. Fetched and saved as a blob rather than linked: the
            API is cross-origin, where browsers ignore `download` and navigate
            the tab to the URL instead, which leaves the token in history. */}
        <button
          type="button"
          disabled={downloading}
          onClick={() => {
            setDownloading(true);
            setDownloadError(null);
            void fetch(src, { referrerPolicy: 'no-referrer' })
              .then(async (response) => {
                if (!response.ok) throw new Error(String(response.status));
                saveBlob(await response.blob(), filename);
              })
              .catch(() => setDownloadError('The download did not start. Try again.'))
              .finally(() => setDownloading(false));
          }}
          className="inline-flex items-center gap-1.5 rounded-[var(--radius)] px-1.5 py-1 text-[11.5px] text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)] disabled:opacity-60"
        >
          <Download size={13} />
          {downloading ? 'Downloading…' : 'Download'}
        </button>
      </div>
      {downloadError ? (
        <p role="alert" className="mt-1 text-right text-[12px] text-[var(--danger)]">
          {downloadError}
        </p>
      ) : null}

      {failed ? (
        // Only after a renewal has already been tried. The copy does not name a
        // cause: from here a dead link and an unreachable platform are
        // indistinguishable.
        <div className="mt-3">
          <p role="alert" className="text-[13px] text-[var(--danger)]">
            The recording could not be played.
          </p>
          <Button
            className="mt-2"
            onClick={() => {
              renewed.current = false;
              setFailed(false);
              onRenew();
            }}
          >
            Try again
          </Button>
        </div>
      ) : null}
    </div>
  );
}
