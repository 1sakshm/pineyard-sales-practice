'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Select } from '@/components/ui/primitives';
import { setResourceWorkspace, type ResourceKind } from './actions';

const KIND_NOUN: Record<ResourceKind, string> = {
  DOCUMENT: 'document',
  DICTIONARY: 'dictionary',
  FUNCTION: 'function',
  CONNECTION: 'tool connection',
};

/**
 * Remapping, in place — the same shape the agents pool uses, and for the same
 * reason: moving several resources in a sitting is the normal case.
 *
 * Every row in this table is already mapped, so every change here takes
 * something away from a workspace that is using it. Unmapping is the harsher
 * half: a **tool connection** cannot map itself, because connecting an
 * integration is an OAuth flow outside this platform — unmap one and nobody can
 * put it back except staff, here.
 */
export function AssignmentCell({
  kind,
  externalId,
  name,
  workspaceId,
  workspaceName,
  workspaces,
}: {
  kind: ResourceKind;
  externalId: string;
  name: string | null;
  workspaceId: string | null;
  workspaceName: string | null;
  workspaces: Array<{ id: string; name: string }>;
}) {
  const router = useRouter();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);

  const label = name ?? externalId;
  const noun = KIND_NOUN[kind];
  const target = pending === null ? null : pending === '' ? null : pending;
  const targetName =
    target === null ? null : (workspaces.find((w) => w.id === target)?.name ?? 'another workspace');

  async function apply(next: string | null) {
    setSaving(true);
    setError(null);

    const result = await setResourceWorkspace(kind, externalId, next);

    setSaving(false);

    if (!result.ok) {
      setError(result.message);
      setPending(null);
      return;
    }

    setPending(null);
    router.refresh();
  }

  return (
    <div className="min-w-[190px]">
      <Select
        aria-label={`Mapped workspace for ${label}`}
        value={pending ?? workspaceId ?? ''}
        disabled={saving}
        onChange={(event) => {
          // Mapping something that is mapped to nobody takes nothing from
          // anybody, so that case stays one step. Every row in this listing is
          // mapped, but the component does not assume it.
          if (workspaceId === null) {
            void apply(event.target.value === '' ? null : event.target.value);
            return;
          }
          setPending(event.target.value);
        }}
      >
        <option value="">— Unmapped (invisible to every workspace) —</option>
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
        title={target === null ? `Unmap this ${noun}?` : `Move this ${noun}?`}
        destructive={target === null}
        busy={saving}
        confirmLabel={target === null ? 'Unmap it' : 'Move it'}
        consequence={
          <>
            <strong className="text-[var(--text)]">{label}</strong> leaves{' '}
            <strong className="text-[var(--text)]">{workspaceName ?? 'its workspace'}</strong>
            {target === null ? (
              <> and becomes invisible to every workspace on the platform.</>
            ) : (
              <>
                {' '}
                and becomes <strong className="text-[var(--text)]">{targetName}</strong>&rsquo;s.
              </>
            )}
          </>
        }
        detail={
          kind === 'CONNECTION' && target === null ? (
            <p className="rounded-[var(--radius)] border border-[var(--warning)]/30 bg-[var(--warning-soft)] px-3 py-2 text-[12.5px] text-[var(--warning)]">
              A tool connection cannot map itself — connecting an integration happens outside
              this platform. Nobody but staff, here, can put this one back.
            </p>
          ) : null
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
