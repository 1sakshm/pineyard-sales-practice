'use client';

import { useClerk } from '@clerk/nextjs';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Button, FullPageMessage } from './ui';
import { SignedInAs, WorkspacePicker } from './workspace-picker';
import {
  DECLINE_FAILED,
  JOIN_FAILED,
  LOAD_FAILED,
  LOAD_FAILED_HINT,
  NO_ACCESS_HINT,
  RATE_LIMITED_HINT,
  pausedCopy,
} from '@/lib/access-messages';
import { isApiError } from '@/lib/api-error';
import { NO_ACCESS } from '@/lib/messages';
import { usePracticeApi } from '@/lib/practice-api';
import type { PausedReason, PracticeHome, PracticeMe } from '@/lib/types';

/**
 * Everything before the practice home (S2, S34/B13, Top#5):
 *
 * - `GET /me` with the remembered workspace. The server never auto-joins and
 *   never picks a workspace; `home` is filled only for a joined one.
 * - No home → the picker: join or decline an invite, or open a joined team.
 * - A home whose practice is OFF/SETUP, or the platform switch → "paused",
 *   never "no access". Only an email nobody added sees NO_ACCESS, with
 *   "Signed in as … · Use a different email".
 *
 * The chosen workspace is remembered in this browser only, as a convenience;
 * the server re-checks the membership on every request.
 */

const STORAGE_KEY = 'pineyard-practice:workspace';

function readStored(): string | null {
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeStored(id: string | null) {
  try {
    if (id) window.localStorage.setItem(STORAGE_KEY, id);
    else window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Private mode or blocked storage: the picker simply shows again next time.
  }
}

export type GateState =
  | { kind: 'loading' }
  | { kind: 'error'; rateLimited: boolean }
  | { kind: 'no-access' }
  | { kind: 'paused'; reason: PausedReason | null; workspaceName: string | null }
  | { kind: 'pick' }
  | { kind: 'ready'; home: PracticeHome };

const PAUSED_REASONS: PausedReason[] = ['PLATFORM_PAUSED', 'WORKSPACE_OFF', 'WORKSPACE_SETUP'];

function pausedReasonOf(details: unknown): PausedReason {
  const reason = (details as { reason?: unknown } | undefined)?.reason;
  return PAUSED_REASONS.includes(reason as PausedReason) ? (reason as PausedReason) : 'PLATFORM_PAUSED';
}

export interface PracticeGate {
  state: GateState;
  me: PracticeMe | null;
  /** Set only while `state.kind === 'ready'`. */
  home: PracticeHome | null;
  /** The pre-home screen to render instead of the app, or null when ready. */
  screen: ReactNode | null;
  /** Re-read `/me` for the current workspace, keeping the screen on failure. */
  reload: () => Promise<void>;
  /** Back to the picker (only meaningful with more than one membership). */
  switchWorkspace: () => void;
  canSwitch: boolean;
  signOut: () => void;
}

export function usePracticeGate(): PracticeGate {
  const api = usePracticeApi();
  const clerk = useClerk();

  const [state, setState] = useState<GateState>({ kind: 'loading' });
  const [me, setMe] = useState<PracticeMe | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const mountedRef = useRef(false);
  const requestRef = useRef(0);
  const workspaceRef = useRef<string | null>(null);
  const readyRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const load = useCallback(
    async (workspaceId: string | null, opts: { silent?: boolean } = {}): Promise<void> => {
      const request = ++requestRef.current;
      const current = () => mountedRef.current && request === requestRef.current;
      try {
        const next = await api.getMe(workspaceId ?? undefined);
        if (!current()) return;
        setMe(next);
        setActionError(null);
        const home = next.home;
        if (!home) {
          workspaceRef.current = null;
          readyRef.current = false;
          if (workspaceId) writeStored(null);
          setState(next.memberships.length === 0 ? { kind: 'no-access' } : { kind: 'pick' });
          return;
        }
        workspaceRef.current = home.workspace.id;
        writeStored(home.workspace.id);
        if (home.practicePaused) {
          readyRef.current = false;
          setState({ kind: 'paused', reason: home.pausedReason, workspaceName: home.workspace.name });
          return;
        }
        readyRef.current = true;
        setState({ kind: 'ready', home });
      } catch (err) {
        if (!current()) return;
        // A remembered workspace that is no longer ours (removed, declined, or
        // never joined on this account): forget it and ask again without one.
        if (
          workspaceId &&
          (isApiError(err, 'PRACTICE_MEMBERSHIP_REQUIRED') ||
            isApiError(err, 'NOT_FOUND') ||
            isApiError(err, 'PRACTICE_WORKSPACE_REQUIRED'))
        ) {
          writeStored(null);
          workspaceRef.current = null;
          return load(null, opts);
        }
        if (isApiError(err, 'PRACTICE_NO_ACCESS')) {
          readyRef.current = false;
          setMe(null);
          setState({ kind: 'no-access' });
          return;
        }
        if (isApiError(err, 'PRACTICE_NOT_ENABLED')) {
          readyRef.current = false;
          setState({ kind: 'paused', reason: pausedReasonOf(err.details), workspaceName: null });
          return;
        }
        // A failed refresh keeps the screen it has; only a failed first load is a page.
        if (opts.silent && readyRef.current) return;
        const rateLimited = isApiError(err) && (err.status === 429 || err.code === 'RATE_LIMITED');
        setState({ kind: 'error', rateLimited });
      }
    },
    [api],
  );

  useEffect(() => {
    void load(readStored());
  }, [load]);

  const reload = useCallback(() => load(workspaceRef.current, { silent: true }), [load]);

  const signOut = useCallback(() => {
    writeStored(null);
    void clerk.signOut({ redirectUrl: '/sign-in' });
  }, [clerk]);

  const switchWorkspace = useCallback(() => {
    writeStored(null);
    workspaceRef.current = null;
    readyRef.current = false;
    setActionError(null);
    setState({ kind: 'pick' });
  }, []);

  const open = useCallback(
    async (workspaceId: string, practiceAgentId: string) => {
      setBusyId(practiceAgentId);
      setActionError(null);
      try {
        await load(workspaceId);
      } finally {
        if (mountedRef.current) setBusyId(null);
      }
    },
    [load],
  );

  const join = useCallback(
    async (practiceAgentId: string) => {
      setBusyId(practiceAgentId);
      setActionError(null);
      try {
        const membership = await api.joinMembership(practiceAgentId);
        if (!mountedRef.current) return;
        await load(membership.workspaceId);
      } catch {
        if (mountedRef.current) setActionError(JOIN_FAILED);
      } finally {
        if (mountedRef.current) setBusyId(null);
      }
    },
    [api, load],
  );

  const decline = useCallback(
    async (practiceAgentId: string) => {
      setBusyId(practiceAgentId);
      setActionError(null);
      try {
        await api.declineMembership(practiceAgentId);
        if (!mountedRef.current) return;
        await load(null);
      } catch {
        if (mountedRef.current) setActionError(DECLINE_FAILED);
      } finally {
        if (mountedRef.current) setBusyId(null);
      }
    },
    [api, load],
  );

  const email = me?.account.email ?? clerk.user?.primaryEmailAddress?.emailAddress ?? null;
  const memberships = me?.memberships ?? [];
  const canSwitch = memberships.length > 1;

  let screen: ReactNode | null = null;
  switch (state.kind) {
    case 'loading':
      screen = (
        <main className="flex min-h-screen items-center justify-center">
          <p role="status" className="text-[13.5px] text-[var(--text-muted)]">
            Loading…
          </p>
        </main>
      );
      break;
    case 'no-access':
      screen = (
        <FullPageMessage title={NO_ACCESS}>
          <p>{NO_ACCESS_HINT}</p>
          <SignedInAs email={email} onSignOut={signOut} className="mt-6" />
        </FullPageMessage>
      );
      break;
    case 'paused': {
      const copy = pausedCopy(state.reason, state.workspaceName);
      screen = (
        <FullPageMessage
          title={copy.title}
          actions={
            <>
              <Button
                variant="primary"
                onClick={() => {
                  setState({ kind: 'loading' });
                  void load(workspaceRef.current ?? readStored());
                }}
              >
                Check again
              </Button>
              {canSwitch ? <Button onClick={switchWorkspace}>Switch team</Button> : null}
            </>
          }
        >
          <p>{copy.body}</p>
          <SignedInAs email={email} onSignOut={signOut} className="mt-6" />
        </FullPageMessage>
      );
      break;
    }
    case 'pick':
      screen = (
        <WorkspacePicker
          email={email}
          memberships={memberships}
          busyId={busyId}
          error={actionError}
          onOpen={(workspaceId) => {
            const m = memberships.find((x) => x.workspaceId === workspaceId);
            void open(workspaceId, m?.practiceAgentId ?? workspaceId);
          }}
          onJoin={(id) => void join(id)}
          onDecline={(id) => void decline(id)}
          onSignOut={signOut}
        />
      );
      break;
    case 'error':
      screen = (
        <FullPageMessage
          title={LOAD_FAILED}
          actions={
            <>
              <Button
                variant="primary"
                onClick={() => {
                  setState({ kind: 'loading' });
                  void load(workspaceRef.current ?? readStored());
                }}
              >
                Try again
              </Button>
              <Button onClick={signOut}>Sign out</Button>
            </>
          }
        >
          {state.rateLimited ? RATE_LIMITED_HINT : LOAD_FAILED_HINT}
        </FullPageMessage>
      );
      break;
    case 'ready':
      screen = null;
      break;
  }

  return {
    state,
    me,
    home: state.kind === 'ready' ? state.home : null,
    screen,
    reload,
    switchWorkspace,
    canSwitch,
    signOut,
  };
}
