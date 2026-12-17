'use client';

import { useMemo } from 'react';
import { useApi } from './api';
import { API_BASE } from './config';
import type {
  EndReason,
  Membership,
  PracticeMe,
  PracticeSession,
  RepCallList,
  RepCallResult,
  RepFlagInput,
  StartSessionInput,
} from './types';

export interface PracticeApi {
  /** Without a workspaceId, `home` is filled only when exactly one membership is joined. */
  getMe: (workspaceId?: string) => Promise<PracticeMe>;
  joinMembership: (practiceAgentId: string) => Promise<Membership>;
  declineMembership: (practiceAgentId: string) => Promise<void>;
  startSession: (input: StartSessionInput) => Promise<PracticeSession>;
  endSession: (id: string, reason: EndReason) => Promise<void>;
  getSession: (id: string) => Promise<RepCallResult>;
  mySessions: (workspaceId: string, cursor?: string | null, limit?: number) => Promise<RepCallList>;
  flagSession: (id: string, input: RepFlagInput) => Promise<void>;
}

const seg = (value: string) => encodeURIComponent(value);

/** The agent API (`/api/practice`), with the Clerk token attached. */
export function usePracticeApi(): PracticeApi {
  const api = useApi();
  return useMemo(
    () => ({
      getMe: (workspaceId?: string) =>
        api<PracticeMe>(`/api/practice/me${workspaceId ? `?workspaceId=${seg(workspaceId)}` : ''}`),
      joinMembership: (practiceAgentId: string) =>
        api<Membership>(`/api/practice/memberships/${seg(practiceAgentId)}/join`, { method: 'POST' }),
      declineMembership: (practiceAgentId: string) =>
        api<void>(`/api/practice/memberships/${seg(practiceAgentId)}/decline`, { method: 'POST' }),
      startSession: (input: StartSessionInput) =>
        api<PracticeSession>('/api/practice/sessions', { method: 'POST', body: input }),
      endSession: (id: string, reason: EndReason) =>
        api<void>(`/api/practice/sessions/${seg(id)}/end`, { method: 'POST', body: { reason } }),
      getSession: (id: string) => api<RepCallResult>(`/api/practice/sessions/${seg(id)}`),
      mySessions: (workspaceId: string, cursor?: string | null, limit = 20) => {
        const params = new URLSearchParams({ workspaceId, limit: String(limit) });
        if (cursor) params.set('cursor', cursor);
        return api<RepCallList>(`/api/practice/me/sessions?${params.toString()}`);
      },
      flagSession: (id: string, input: RepFlagInput) =>
        api<void>(`/api/practice/sessions/${seg(id)}/flag`, { method: 'POST', body: input }),
    }),
    [api],
  );
}

/** For `navigator.sendBeacon` on tab close: no auth header, the one-time key instead. */
export function endBeaconUrl(id: string, endKey: string): string {
  return `${API_BASE}/api/practice/sessions/${seg(id)}/end-beacon?key=${encodeURIComponent(endKey)}`;
}
