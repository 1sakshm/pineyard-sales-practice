'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Select } from '@/components/ui/primitives';
import { setAgentWorkspace } from './actions';

/**
 * Assignment, in place.
 *
 * A select rather than a dialog per row: this is the pool view, and moving
 * several agents in a sitting is the normal case. But **moving an agent that a
 * workspace already has is not the same act as assigning an idle one** — it
 * ends that workspace's access mid-use and detaches the documents,
 * dictionaries and functions hanging off the agent, which do not travel with
 * it. That sentence does not fit in a select, so an assigned agent's change
 * goes through the dialog and an unassigned one does not.
 *
 * The select snaps back if the dialog is dismissed: a control left showing a
 * value that was never saved is how a reader comes to believe a change landed.
 */
export function AssignmentCell({
  agentId,
  agentName,
  workspaceId,
  workspaceName,
  workspaces,
}: {
  agentId: string;
  agentName: string;
  workspaceId: string | null;
  workspaceName: string | null;
  workspaces: Array<{ id: string; name: string }>;
}) {
  const router = useRouter();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);

  const nameOf = (id: string | null) =>
    id === null ? null : (workspaces.find((w) => w.id === id)?.name ?? 'another workspace');

  async function apply(next: string | null) {
    setSaving(true);
    setError(null);

    const result = await setAgentWorkspace(agentId, next);

    setSaving(false);

    if (!result.ok) {
      setError(result.message);
      setPending(null);
      return;
    }

    setPending(null);
    router.refresh();
  }

  function onChange(value: string) {
    const next = value === '' ? null : value;

    // Nothing is taken away from anybody when an idle agent is handed out, so
    // that case is the plain one-step action it looks like.
    if (workspaceId === null) {
      void apply(next);
      return;
    }

    setPending(value);
  }

  const target = pending === null ? null : pending === '' ? null : pending;

  return (
    <div className="min-w-[190px]">
      <Select
        aria-label={`Assigned workspace for ${agentName}`}
        value={pending ?? workspaceId ?? ''}
        disabled={saving}
        onChange={(event) => onChange(event.target.value)}
      >
        <option value="">— Unassigned (pool) —</option>
        {workspaces.map((workspace) => (
          <option key={workspace.id} value={workspace.id}>
            {workspace.name}
          </option>
        ))}
      </Select>
      {error ? (
        <p role="alert" className="mt-1 text-[12px] text-[var(--danger)]">
          {error}
        </p>
      ) : null}

      <ConfirmDialog
        open={pending !== null}
        title={target === null ? 'Return this agent to the pool?' : 'Move this agent?'}
        destructive
        busy={saving}
        confirmLabel={target === null ? 'Return to the pool' : 'Move the agent'}
        consequence={
          <>
            <strong className="text-[var(--text)]">{agentName}</strong> leaves{' '}
            <strong className="text-[var(--text)]">{workspaceName ?? 'its workspace'}</strong>
            {target === null ? (
              <> and is visible to no workspace. It can take no calls until it is assigned again.</>
            ) : (
              <>
                {' '}
                and becomes <strong className="text-[var(--text)]">{nameOf(target)}</strong>&rsquo;s.
              </>
            )}
          </>
        }
        detail={
          <p className="rounded-[var(--radius)] border border-[var(--warning)]/30 bg-[var(--warning-soft)] px-3 py-2 text-[12.5px] text-[var(--warning)]">
            The documents, dictionaries and functions attached to this agent do not travel with
            it. They are detached first, so the agent arrives with an empty knowledge base.
          </p>
        }
        onCancel={() => {
          if (saving) return;
          setPending(null);
          setError(null);
        }}
        onConfirm={() => void apply(target)}
      />
    </div>
  );
}
