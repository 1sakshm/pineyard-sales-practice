'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Loader2, Plus, RefreshCw } from 'lucide-react';
import { useWorkspace } from '@/components/workspace-provider';
import { useApi } from '@/lib/api';
import { userMessage } from '@/lib/errors';
import { Button, buttonClass } from '@/components/ui/primitives';
import { AgentsList, NoAgents } from '@/components/agents/agents-list';
import { PendingNotice } from '@/components/agents/tab-state';
import type { Agent, AgentSyncResult } from '@/lib/types';

/**
 * The agents assigned to this workspace.
 *
 * Any member may create one and edit every part of it — see the permission
 * note in CLAUDE.md, where the deviation from the ADMIN gate used elsewhere is
 * recorded deliberately.
 */
export default function AgentsPage() {
  const { activeWorkspace } = useWorkspace();
  const api = useApi();

  const [agents, setAgents] = useState<Agent[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'error' | 'info'; text: string } | null>(null);

  const workspaceId = activeWorkspace?.id;

  // Read at await boundaries so a request spanning a workspace switch can tell
  // it has been superseded. Switching workspaces does not navigate, so this
  // component is never unmounted by it and an effect cleanup flag alone would
  // not cover the handlers.
  const activeWorkspaceRef = useRef(workspaceId);
  activeWorkspaceRef.current = workspaceId;

  /**
   * True while the response being awaited still belongs to the workspace on
   * screen. Every path that writes agent data checks it: without one, a slow
   * request for the previous workspace can resolve last and paint its agents
   * under the new one — the isolation the backend enforces, undone in the
   * browser.
   */
  const isCurrent = useCallback(() => activeWorkspaceRef.current === workspaceId, [workspaceId]);

  /**
   * `guard` is required rather than defaulted. It used to default to
   * `() => true`, which meant the retry button — the one path a reader takes
   * when a request is already slow enough to have failed — opted out of the
   * check entirely. A parameter whose safe value is the one you forget to pass
   * is the wrong shape for this.
   */
  const load = useCallback(
    async (guard: () => boolean) => {
      if (!workspaceId) return;
      // A retry is a load. Without this the failed attempt's `agents === null`
      // and the freshly cleared `error` satisfy none of the three render
      // branches below, and pressing "Try again" blanks the page.
      setLoading(true);
      setError(null);
      try {
        const data = await api<Agent[]>(`/api/workspaces/${workspaceId}/agents`);
        if (guard()) setAgents(data);
      } catch (err) {
        if (guard()) setError(userMessage(err, 'Could not load agents.'));
      } finally {
        if (guard()) setLoading(false);
      }
    },
    [api, workspaceId],
  );

  useEffect(() => {
    let active = true;
    setLoading(true);
    setAgents(null);
    // A stale notice from the previous workspace must not follow the reader.
    setNotice(null);
    void load(() => active && isCurrent());
    return () => {
      active = false;
    };
  }, [load, isCurrent]);

  const sync = async () => {
    if (!workspaceId || syncing) return;

    setSyncing(true);
    setNotice(null);
    try {
      const result = await api<AgentSyncResult>(
        `/api/workspaces/${workspaceId}/agents/sync`,
        { method: 'POST' },
      );
      if (!isCurrent()) return;

      // A refresh that reached nothing must not look like one that worked.
      if (result.failed && result.synced === 0) {
        setNotice({
          tone: 'error',
          text: 'The voice platform could not be reached, so nothing was refreshed.',
        });
      } else if (result.failed) {
        setNotice({
          tone: 'error',
          text: `Refreshed ${result.synced}, but ${result.failed} could not be reached.`,
        });
      } else if (result.skipped) {
        setNotice({ tone: 'info', text: 'Already up to date — refreshed moments ago.' });
      }

      await load(isCurrent);
    } catch (err) {
      if (!isCurrent()) return;
      setNotice({
        tone: 'error',
        text: userMessage(err, 'Could not refresh from the voice platform.'),
      });
    } finally {
      // Always cleared, guard or no guard. `syncing` is this component's own
      // spinner, not data belonging to a workspace: skipping the reset when
      // the workspace had changed left the button disabled and reading
      // "Syncing…" in the new workspace until a full page reload.
      setSyncing(false);
    }
  };

  if (!activeWorkspace) return null;

  return (
    <div className="px-8 py-7">
      <header className="mb-6 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[17px] font-semibold tracking-[-0.01em]">Agents</h1>
          <p className="mt-1 max-w-[60ch] text-[13px] text-[var(--text-muted)]">
            Voice agents in this workspace. Open one to edit its instructions,
            settings, tools and knowledge base.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button onClick={sync} loading={syncing} aria-label="Refresh agent configuration">
            {!syncing ? <RefreshCw size={14} /> : null}
            {syncing ? 'Syncing…' : 'Sync'}
          </Button>
          {/* A real link, styled as the primary button — not a button that
              navigates. Creating an agent is a page now, and a page deserves
              an address the browser can open in a new tab. */}
          <Link href="/agents/new" className={buttonClass('primary')}>
            <Plus size={14} /> New agent
          </Link>
        </div>
      </header>

      {/* A refresh reads every agent back from the voice platform, which takes
          seconds; without this the list simply sits unchanged under a spinner. */}
      {syncing ? (
        <PendingNotice className="mb-5">
          Refreshing every agent from the voice platform. This can take a few seconds.
        </PendingNotice>
      ) : null}

      {notice ? (
        <div
          // An error is not an aside: a polite live region can be announced
          // late or not at all, and this one explains why the page is stale.
          role={notice.tone === 'error' ? 'alert' : 'status'}
          className={`mb-5 rounded-[var(--radius)] border px-3.5 py-2.5 text-[13px] ${
            notice.tone === 'error'
              ? 'border-[var(--danger)] text-[var(--danger)]'
              : 'border-[var(--border-strong)] text-[var(--text-muted)]'
          }`}
        >
          {notice.text}
        </div>
      ) : null}

      {loading ? (
        <p className="flex items-center gap-2 text-[13px] text-[var(--text-muted)]">
          <Loader2 size={14} className="animate-spin" /> Loading agents…
        </p>
      ) : null}

      {/* A failed request and an empty workspace are different facts, so they
          never share a message — one is retryable, the other is not. */}
      {!loading && error ? (
        <div className="rounded-[var(--radius-lg)] border border-[var(--border)] px-5 py-8 text-center">
          <p className="text-[13.5px] font-medium">Could not load agents</p>
          <p className="mx-auto mt-1 max-w-[52ch] text-[13px] text-[var(--text-muted)]">{error}</p>
          <Button className="mt-4" onClick={() => void load(isCurrent)}>
            Try again
          </Button>
        </div>
      ) : null}

      {!loading && !error && agents ? (
        agents.length > 0 ? (
          <>
            <AgentsList agents={agents} />
            <p className="mt-3 text-[12.5px] text-[var(--text-faint)]">
              {agents.length} {agents.length === 1 ? 'agent' : 'agents'}. Sync
              refreshes what is shown here; it does not change how an agent behaves.
            </p>
          </>
        ) : (
          <NoAgents />
        )
      ) : null}

    </div>
  );
}
