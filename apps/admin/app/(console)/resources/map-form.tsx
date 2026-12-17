'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button, FieldError, Input, Label, Select } from '@/components/ui/primitives';
import { setResourceWorkspace, type ResourceKind } from './actions';

const KINDS: ResourceKind[] = ['CONNECTION', 'DOCUMENT', 'DICTIONARY', 'FUNCTION'];

/**
 * Maps a resource that has no mapping row yet.
 *
 * **This form is the point of the page.** The listing below shows mappings,
 * not candidates — so a resource nobody has mapped cannot appear in it, and
 * for tool `CONNECTION`s that is every one of them: connecting an integration
 * is an OAuth flow that happens outside this platform, so a connection is born
 * unmapped and stays invisible to every workspace until staff name it here.
 * That is why customers see "No integrations available yet".
 *
 * The id is typed rather than picked, because there is no endpoint that lists
 * the platform's unmapped resources — the id comes from wherever the
 * integration was connected. A typo maps nothing and is corrected by mapping
 * the right id; it cannot take a resource away from anybody, because a
 * resource belongs to at most one workspace and the id names which.
 */
export function MapForm({ workspaces }: { workspaces: Array<{ id: string; name: string }> }) {
  const router = useRouter();
  const [kind, setKind] = useState<ResourceKind>('CONNECTION');
  const [externalId, setExternalId] = useState('');
  const [workspaceId, setWorkspaceId] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setNote(null);

    const id = externalId.trim();
    if (!id) {
      setError('Enter the resource id from the voice platform.');
      return;
    }
    if (!workspaceId) {
      setError('Pick the workspace this resource belongs to.');
      return;
    }

    setSaving(true);
    const result = await setResourceWorkspace(kind, id, workspaceId);
    setSaving(false);

    if (!result.ok) {
      setError(result.message);
      return;
    }

    setNote(result.message);
    setExternalId('');
    router.refresh();
  }

  return (
    <form
      onSubmit={onSubmit}
      className="mb-4 rounded-[var(--radius-lg)] border border-[var(--border)] p-4"
    >
      <h2 className="text-[13.5px] font-medium">Map a resource</h2>
      <p className="mt-1 max-w-[78ch] text-[12.5px] text-[var(--text-muted)]">
        A tool connection is the one kind a workspace cannot map for itself — connecting an
        integration happens outside this platform, so a connection stays invisible to everyone
        until it is mapped here. A resource maps to at most one workspace; mapping it again
        moves it.
      </p>

      <div className="mt-3 flex flex-wrap items-end gap-3">
        <div className="min-w-[160px]">
          <Label htmlFor="resource-kind">Kind</Label>
          <Select
            id="resource-kind"
            value={kind}
            onChange={(event) => setKind(event.target.value as ResourceKind)}
          >
            {KINDS.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </Select>
        </div>

        <div className="min-w-[260px] flex-1">
          <Label htmlFor="resource-id">Resource id on the voice platform</Label>
          <Input
            id="resource-id"
            value={externalId}
            placeholder="e.g. conn_01H…"
            onChange={(event) => setExternalId(event.target.value)}
          />
        </div>

        <div className="min-w-[220px]">
          <Label htmlFor="resource-workspace">Workspace</Label>
          <Select
            id="resource-workspace"
            value={workspaceId}
            onChange={(event) => setWorkspaceId(event.target.value)}
          >
            <option value="">Choose…</option>
            {workspaces.map((workspace) => (
              <option key={workspace.id} value={workspace.id}>
                {workspace.name}
              </option>
            ))}
          </Select>
        </div>

        <Button type="submit" variant="primary" loading={saving}>
          Map
        </Button>
      </div>

      <FieldError>{error}</FieldError>
      {note ? (
        <p role="status" className="mt-1.5 text-[12.5px] text-[var(--text-muted)]">
          {note}
        </p>
      ) : null}
    </form>
  );
}
