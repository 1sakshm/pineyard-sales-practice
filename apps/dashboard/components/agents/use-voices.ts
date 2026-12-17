'use client';

import { useEffect, useState } from 'react';
import { useApi } from '@/lib/api';
import { userMessage } from '@/lib/errors';
import type { Voice } from '@/lib/types';

/**
 * The workspace's voice catalogue, for a picker.
 *
 * Fetched by whichever tab needs it rather than by the page, so opening an
 * agent on Instructions costs nothing — the catalogue is entitlement-filtered
 * upstream and is a real request. Both the Settings tab and the Inbound tab
 * call it, and neither is mounted until it is shown.
 *
 * **An unreachable catalogue is not an empty one.** `null` rows mean "not read
 * yet or not readable", which the picker renders as its own failure with the
 * reason beside it — never as a list with no voices in it, which would read as
 * a workspace entitled to none.
 */
export function useVoices(workspaceId: string): {
  voices: Voice[] | null;
  voicesError: string | null;
} {
  const api = useApi();
  const [voices, setVoices] = useState<Voice[] | null>(null);
  const [voicesError, setVoicesError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const data = await api<Voice[]>(
          `/api/workspaces/${encodeURIComponent(workspaceId)}/voices`,
        );
        if (active) setVoices(data);
      } catch (err) {
        if (active) setVoicesError(userMessage(err, 'Could not load the voice list.'));
      }
    })();
    return () => {
      active = false;
    };
  }, [api, workspaceId]);

  return { voices, voicesError };
}
