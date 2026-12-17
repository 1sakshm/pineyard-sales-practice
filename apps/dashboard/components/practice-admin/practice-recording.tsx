'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { RecordingPlayer } from '@/components/calls/recording-player';
import { API_BASE } from '@/lib/api';
import { usePracticeApi } from '@/lib/practice/api';
import { downloadStamp } from '@/lib/download-csv';

/**
 * A practice call's recording (Top-10 #8), through the call-history player so
 * the controls, the speed buttons, Download and the silent token renewal are
 * the same everywhere.
 *
 * `GET …/practice/calls/:id/recording-token` answers an API-relative URL that
 * already carries a two-minute token; the player is handed that path as its
 * credential and told how to turn it into the audio's address. The audio is
 * streamed by this platform's backend — never a supplier URL — and the mint
 * re-checks the lead's scope every time.
 */
export function PracticeRecording({
  workspaceId,
  callId,
  available,
  settled,
}: {
  workspaceId: string;
  callId: string;
  available: boolean;
  /** The call has ended and been processed; before that "may appear shortly". */
  settled: boolean;
}) {
  const api = usePracticeApi();
  const [path, setPath] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const seq = useRef(0);

  const mint = useCallback(async () => {
    const mine = ++seq.current;
    setFailed(false);
    try {
      const minted = await api.recordingToken(callId);
      if (mine !== seq.current) return;
      // Only a path on this backend is accepted: anything absolute is refused
      // rather than fed to an <audio> element.
      if (typeof minted.url !== 'string' || !minted.url.startsWith('/api/')) throw new Error('unexpected recording url');
      setPath(minted.url);
    } catch {
      if (mine !== seq.current) return;
      setPath(null);
      setFailed(true);
    }
  }, [api, callId]);

  useEffect(() => {
    setPath(null);
    setFailed(false);
    if (available) void mint();
    return () => {
      seq.current += 1;
    };
  }, [available, mint]);

  return (
    <RecordingPlayer
      workspaceId={workspaceId}
      callId={callId}
      available={available}
      processingComplete={settled}
      token={path}
      unauthorized={failed}
      onRenew={() => void mint()}
      srcFor={(relative) => `${API_BASE}${relative}`}
      filename={`practice_call_${downloadStamp()}.wav`}
    />
  );
}
