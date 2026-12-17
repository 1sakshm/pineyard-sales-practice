'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useAuth } from '@clerk/nextjs';
import { useApi } from '@/lib/api';
import { toast } from '@/components/ui/toast';
import { hasProductWithoutWorkspace } from '@/lib/practice/access';
import type { Me, Workspace } from '@/lib/types';

interface WorkspaceContextValue {
  loading: boolean;
  error: string | null;
  me: Me | null;
  workspaces: Workspace[];
  activeWorkspace: Workspace | null;
  /** The active workspace is one this account is not a member of (super admin only). */
  isVisiting: boolean;
  /**
   * The workspace a switch is currently out fetching, or null.
   *
   * Only a foreign one is ever here: an own workspace is already in hand and
   * switches within the render. The surface that started the switch is the one
   * that has to wait for it, and it cannot wait on something it cannot see.
   */
  switching: string | null;
  switchWorkspace: (id: string) => void;
  refresh: () => Promise<void>;
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

const lastWorkspaceKey = (accountId: string) => `pineyard:lastWorkspace:${accountId}`;

function readLastWorkspace(accountId: string): string | null {
  try {
    return window.localStorage.getItem(lastWorkspaceKey(accountId));
  } catch {
    return null;
  }
}

function writeLastWorkspace(accountId: string, workspaceId: string): void {
  try {
    window.localStorage.setItem(lastWorkspaceKey(accountId), workspaceId);
  } catch {
    // Private browsing or blocked storage — the switcher still works in-session.
  }
}

export function WorkspaceProvider({ children }: { children: React.ReactNode }) {
  const { isLoaded, isSignedIn } = useAuth();
  const api = useApi();
  const router = useRouter();
  const pathname = usePathname();

  const [me, setMe] = useState<Me | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [visiting, setVisiting] = useState<Workspace | null>(null);
  const [switching, setSwitching] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Guards against a redirect loop while the router settles on /onboarding.
  const redirected = useRef(false);

  // Every switch, own or foreign, takes the next number. A foreign workspace
  // arrives asynchronously and the switcher is never unmounted between picks,
  // so a slow answer for a workspace the reader has since left would otherwise
  // paint over the one they chose after it. A result is applied only while
  // the pick it answers is still the latest.
  const switchSeq = useRef(0);

  const enterVisit = useCallback((accountId: string, workspace: Workspace) => {
    setVisiting(workspace);
    setActiveId(workspace.id);
    writeLastWorkspace(accountId, workspace.id);
  }, []);

  const load = useCallback(async () => {
    try {
      setError(null);
      // Read before the await, not after: a pick made while `/api/me` is out
      // there must win. Taking the number afterwards spends one the pick is
      // already waiting on, and its answer is dropped on arrival as stale —
      // silently, because the guard cannot tell that apart from a real
      // overtake. The operator's click does nothing and says nothing.
      const seqBefore = switchSeq.current;
      const data = await api<Me>('/api/me');
      setMe(data);

      const remembered = readLastWorkspace(data.account.id);
      if (
        remembered &&
        data.account.isSuperAdmin &&
        !data.workspaces.some((w) => w.id === remembered)
      ) {
        // A pick overtook this restore. It is a reader's choice against a
        // background reload: the reader wins, and the restore stops here
        // rather than resolving an active workspace over the top of it.
        if (switchSeq.current !== seqBefore) return;
        const seq = ++switchSeq.current;
        try {
          const workspace = await api<Workspace>(`/api/workspaces/${remembered}`);
          if (seq !== switchSeq.current) return;
          enterVisit(data.account.id, workspace);
          return;
        } catch {
          // Gone since it was remembered. Silent: the reader asked for
          // nothing, so there is nothing to refuse — fall through to the
          // ordinary resolution below.
          if (seq !== switchSeq.current) return;
          // The visit ends with the workspace. Left standing it outlives what
          // it points at: an account with no memberships of its own has
          // nothing to fall through to, so the active workspace goes null
          // while `visiting` is still set — which renders nothing and also
          // suppresses the redirect that would have sent them to onboarding.
          setVisiting(null);
        }
      }

      setActiveId((current) => {
        if (current && data.workspaces.some((w) => w.id === current)) return current;
        if (remembered && data.workspaces.some((w) => w.id === remembered)) return remembered;
        return data.workspaces[0]?.id ?? null;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load your account.');
    } finally {
      setLoading(false);
    }
  }, [api, enterVisit]);

  useEffect(() => {
    if (!isLoaded) return;
    if (!isSignedIn) {
      setLoading(false);
      return;
    }
    void load();
  }, [isLoaded, isSignedIn, load]);

  // Somebody with nothing to open belongs in onboarding — unless they are a
  // super admin already inside a customer's workspace, which is somewhere, or
  // hold a product that needs no workspace role: a sales lead (Sales
  // Practice) or a sales agent (the practice-only page). Neither is a new
  // customer, and onboarding would create an empty workspace for them.
  useEffect(() => {
    if (loading || !me || pathname === '/onboarding') return;
    if (hasProductWithoutWorkspace(me)) return;
    if (me.workspaces.length === 0 && !visiting && !redirected.current) {
      redirected.current = true;
      router.replace('/onboarding');
    }
  }, [loading, me, pathname, router, visiting]);

  const switchWorkspace = useCallback(
    (id: string) => {
      if (!me) return;
      const seq = ++switchSeq.current;
      if (me.workspaces.some((w) => w.id === id)) {
        // Here already — and this also stands down a foreign switch still out
        // there, whose answer the sequence guard will now discard without
        // reaching the line that would have cleared this.
        setSwitching(null);
        setVisiting(null);
        setActiveId(id);
        writeLastWorkspace(me.account.id, id);
        return;
      }
      // A super admin may open a workspace `/api/me` never listed. Fetched on
      // demand: the bootstrap stays the size of the account's own memberships.
      if (!me.account.isSuperAdmin) return;
      setSwitching(id);
      void api<Workspace>(`/api/workspaces/${id}`)
        .then((workspace) => {
          if (seq !== switchSeq.current) return;
          setSwitching(null);
          enterVisit(me.account.id, workspace);
        })
        .catch(() => {
          // Gone, or never existed: stay where we are, and say so — the
          // reader clicked a row and nothing else on screen would change.
          if (seq !== switchSeq.current) return;
          setSwitching(null);
          toast.danger('Could not open that workspace', 'It may have been deleted.');
        });
    },
    [me, api, enterVisit],
  );

  const value = useMemo<WorkspaceContextValue>(() => {
    const workspaces = me?.workspaces ?? [];
    const active =
      workspaces.find((w) => w.id === activeId) ??
      (visiting && visiting.id === activeId ? visiting : null);
    return {
      loading,
      error,
      me,
      workspaces,
      activeWorkspace: active,
      isVisiting: active !== null && !workspaces.some((w) => w.id === active.id),
      switching,
      switchWorkspace,
      refresh: load,
    };
  }, [loading, error, me, activeId, visiting, switching, switchWorkspace, load]);

  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

export function useWorkspace(): WorkspaceContextValue {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) throw new Error('useWorkspace must be used inside WorkspaceProvider');
  return ctx;
}
