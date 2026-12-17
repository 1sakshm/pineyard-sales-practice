'use client';

import { useEffect, useState } from 'react';
import { ApiError, useApi } from '@/lib/api';
import { userMessage } from '@/lib/errors';
import type { Voice } from '@/lib/types';

/**
 * The voice catalogue for a persona, from Sales Practice's own
 * `GET .../practice/voices` (the agent page's `GET .../voices` sits behind
 * workspace membership, which a sales lead usually does not have). A refusal
 * is said in words, never as an empty catalogue.
 */
export function usePracticeVoices(workspaceId: string | null) {
  const api = useApi();
  const [voices, setVoices] = useState<Voice[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!workspaceId) return;
    let active = true;
    setVoices(null);
    setError(null);
    api<Voice[]>(`/api/workspaces/${encodeURIComponent(workspaceId)}/practice/voices`)
      .then((data) => {
        if (active) setVoices(Array.isArray(data) ? data : []);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(
          err instanceof ApiError && err.status === 403
            ? 'Only sales leads and Pineyard admins can see the voice list here.'
            : userMessage(err, 'Could not load the voice list.'),
        );
      });
    return () => {
      active = false;
    };
  }, [api, workspaceId]);

  return { voices, error };
}
