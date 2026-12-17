'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useApi } from '@/lib/api';
import type { CallLogDetail } from '@/lib/types';
import { RecordingPlayer } from '@/components/calls/recording-player';
import { CallTranscript } from '@/components/calls/transcript';

/**
 * The heavy half of one call, shared by the Calls log and the Leads page: the
 * summary, the themes the customer raised, the recording and the transcript.
 *
 * It is handed an already-fetched `CallLogDetail` — the rows fetch it lazily,
 * on first expand, and never in the list payload. What this component fetches
 * itself is only the two-minute recording credential, and only when there is
 * a recording to play.
 */
export function CallLogDetailPanel({
  workspaceId,
  detail,
  summaryLabel = 'Summary',
}: {
  workspaceId: string;
  detail: CallLogDetail;
  /** "Summary", or e.g. "From the best call" on a lead. */
  summaryLabel?: string;
}) {
  const api = useApi();
  const callId = detail.upstreamCallId ?? null;
  const available = !!detail.recordingAvailable && !!callId;

  const [token, setToken] = useState<string | null>(null);
  const [tokenFailed, setTokenFailed] = useState(false);

  // The credential belongs to one call. A panel re-used for another call must
  // not play the first one's audio under the second one's transcript.
  const wanted = useRef(callId);
  wanted.current = callId;

  const mint = useCallback(async () => {
    if (!callId) return;
    const requested = callId;
    setTokenFailed(false);
    try {
      const minted = await api<{ token: string }>(
        `/api/workspaces/${workspaceId}/calls/${encodeURIComponent(requested)}/recording-token`,
      );
      if (wanted.current !== requested) return;
      setToken(minted.token);
    } catch {
      if (wanted.current !== requested) return;
      setToken(null);
      setTokenFailed(true);
    }
  }, [api, callId, workspaceId]);

  useEffect(() => {
    setToken(null);
    setTokenFailed(false);
    if (available) void mint();
  }, [available, mint]);

  const themes = detail.themes ?? [];

  return (
    <div className="flex min-w-0 flex-col gap-3">
      {detail.summary?.text ? (
        <div className="rounded-r-[var(--radius)] border-l-[3px] border-[var(--accent)] bg-[color-mix(in_srgb,var(--accent)_6%,var(--bg))] px-3 py-2.5">
          <p className="mb-0.5 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[var(--accent)]">
            {summaryLabel}
          </p>
          <p className="text-[13px] leading-relaxed text-[var(--text)]">{detail.summary.text}</p>
        </div>
      ) : null}

      {themes.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[12px] text-[var(--text-faint)]">Themes</span>
          {themes.map((theme) => (
            <span
              key={theme}
              className="rounded-full border border-[var(--border-strong)] bg-[var(--bg)] px-2 text-[11.5px]"
            >
              {theme}
            </span>
          ))}
        </div>
      ) : null}

      {callId ? (
        <RecordingPlayer
          workspaceId={workspaceId}
          callId={callId}
          available={available}
          processingComplete
          token={token}
          unauthorized={tokenFailed}
          onRenew={() => void mint()}
        />
      ) : null}

      {detail.transcript ? (
        <CallTranscript transcript={detail.transcript} processingComplete />
      ) : (
        <p className="text-[13px] text-[var(--text-muted)]">No transcript was recorded for this call.</p>
      )}

      {callId ? (
        <Link
          href={`/calls/${encodeURIComponent(callId)}`}
          className="self-start text-[12px] text-[var(--accent)] hover:underline"
        >
          Open full call →
        </Link>
      ) : null}
    </div>
  );
}
