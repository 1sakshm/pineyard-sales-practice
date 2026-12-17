'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useWorkspace } from '@/components/workspace-provider';
import { ApiError, useApi } from '@/lib/api';
import { Button, Input, Label } from '@/components/ui/primitives';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { toast } from '@/components/ui/toast';
import type { Campaign } from '@/lib/types';

/** The server's sentence when it sent one — the workspace API writes them for
 *  the reader — and the page's own otherwise. */
const message = (err: unknown, fallback: string) =>
  err instanceof ApiError ? err.message : fallback;

const plural = (n: number, one: string, many: string) =>
  `${n.toLocaleString()} ${n === 1 ? one : many}`;

/**
 * What the delete is refused for, read off a 409.
 *
 * The two list-shaped codes are the ones worth reading, because the reader has
 * to go somewhere per row to clear them. The two count-shaped codes
 * (`WORKSPACE_HAS_CALLS_IN_FLIGHT`, `WORKSPACE_HAS_ACTIVE_TEST_SESSION`) carry
 * their number inside the server's own sentence and there is nowhere to send
 * the reader but back in a minute, so they render as the sentence alone.
 */
const BLOCKER_CODES = new Set([
  'WORKSPACE_HAS_PHONE_NUMBERS',
  'WORKSPACE_HAS_LIVE_CAMPAIGNS',
  'WORKSPACE_HAS_CALLS_IN_FLIGHT',
  'WORKSPACE_HAS_ACTIVE_TEST_SESSION',
]);

interface Blocker {
  message: string;
  phoneNumbers: Array<{ id: string; did: string }>;
  campaigns: Array<{ id: string; name: string; status: string | null }>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function readRows<T>(value: unknown, read: (row: Record<string, unknown>) => T | null): T[] {
  if (!Array.isArray(value)) return [];
  return value.filter(isRecord).map(read).filter((row): row is T => row !== null);
}

function readBlocker(err: unknown): Blocker | null {
  if (!(err instanceof ApiError) || !BLOCKER_CODES.has(err.code)) return null;

  // `details` is a **sibling** of `error` in the envelope, never a field
  // inside it — `err.details`, not `err.error.details`, which is how this
  // reads as a blocker with nothing under it.
  const details = isRecord(err.details) ? err.details : {};

  return {
    message: err.message,
    phoneNumbers: readRows(details.phoneNumbers, (row) =>
      typeof row.id === 'string' && typeof row.did === 'string'
        ? { id: row.id, did: row.did }
        : null,
    ),
    campaigns: readRows(details.campaigns, (row) =>
      typeof row.id === 'string' && typeof row.name === 'string'
        ? { id: row.id, name: row.name, status: typeof row.status === 'string' ? row.status : null }
        : null,
    ),
  };
}

export default function GeneralPage() {
  const { activeWorkspace, refresh } = useWorkspace();
  const api = useApi();

  const workspaceId = activeWorkspace?.id;
  const serverName = activeWorkspace?.name ?? '';
  const isAdmin = activeWorkspace?.role === 'ADMIN';
  const isOwner = activeWorkspace?.isOwner === true;

  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);

  // The workspace the delete dialog was opened for, held from the click: a
  // dialog that read the live workspace would, after a switch, delete the
  // workspace switched to, and two workspaces can share a name.
  const [target, setTarget] = useState<{ id: string; name: string } | null>(null);
  const open = target !== null;
  const [typed, setTyped] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [blocker, setBlocker] = useState<Blocker | null>(null);

  const [counts, setCounts] = useState<{ campaigns: number; contacts: number } | null>(null);
  const [countsError, setCountsError] = useState<string | null>(null);

  /**
   * Seeded once per workspace, and deliberately not from every `activeWorkspace`
   * change: `refresh()` re-reads `/api/me` from several surfaces, and one
   * landing while somebody is halfway through typing a new name would rewrite
   * the box under them.
   */
  const seeded = useRef<string | null>(null);
  useEffect(() => {
    if (!workspaceId || seeded.current === workspaceId) return;
    seeded.current = workspaceId;
    setName(serverName);
  }, [workspaceId, serverName]);

  /**
   * What the dialog counts, from the endpoint the campaigns list already
   * calls — `totalContacts` rides on every campaign, so one request answers
   * both figures and no new route is needed.
   *
   * There is deliberately **no call count**: `/calls` is a page with
   * `hasMore` and a `scanned` budget rather than a total, so any figure this
   * page put beside the other two would be the size of one page of history
   * presented as the size of the workspace.
   *
   * Owner-only, because the owner is the only reader who can open the dialog
   * these numbers are for.
   */
  const shownRef = useRef(workspaceId);
  shownRef.current = workspaceId;

  const loadCounts = useCallback(async () => {
    if (!workspaceId || !isOwner) return;
    const asked = workspaceId;
    setCountsError(null);
    try {
      const data = await api<{ campaigns: Campaign[] }>(
        `/api/workspaces/${asked}/campaigns?include=none`,
      );
      // A reply for a workspace no longer on screen would state its counts
      // in the dialog of the one that is.
      if (shownRef.current !== asked) return;
      setCounts({
        campaigns: data.campaigns.length,
        contacts: data.campaigns.reduce((total, c) => total + (c.totalContacts ?? 0), 0),
      });
    } catch (err) {
      if (shownRef.current !== asked) return;
      setCounts(null);
      setCountsError(message(err, 'We could not count what this workspace holds.'));
    }
  }, [api, workspaceId, isOwner]);

  useEffect(() => {
    setCounts(null);
    void loadCounts();
  }, [loadCounts]);

  // A switch closes the dialog rather than retargeting it.
  useEffect(() => {
    setTarget((current) => (current && current.id !== workspaceId ? null : current));
  }, [workspaceId]);

  const rename = async (e: React.FormEvent) => {
    e.preventDefault();
    const next = name.trim();
    if (!workspaceId || !next || next === serverName) return;
    setSaving(true);
    try {
      await api(`/api/workspaces/${workspaceId}`, { method: 'PATCH', body: { name: next } });
      setName(next);
      await refresh();
      toast.success('Workspace renamed.');
    } catch (err) {
      toast.danger('Rename failed', message(err, 'Could not rename this workspace.'));
    } finally {
      setSaving(false);
    }
  };

  const openDialog = () => {
    if (!workspaceId) return;
    setTyped('');
    setDeleteError(null);
    setBlocker(null);
    setTarget({ id: workspaceId, name: serverName });
  };

  const confirmDelete = async () => {
    if (!target || target.id !== workspaceId) return;
    setDeleting(true);
    setDeleteError(null);
    setBlocker(null);
    try {
      await api(`/api/workspaces/${target.id}`, { method: 'DELETE' });
      setTarget(null);
      toast.success(`${target.name} has been deleted.`);
      // No redirect of our own. `/api/me` already omits a deleted workspace,
      // so the provider picks the next one on this refresh — or, when that was
      // the last, sends the reader to /onboarding. A `router.replace` here
      // would be a second opinion racing that one.
      await refresh();
    } catch (err) {
      // Refused, not failed: the reader has something to go and clear, and the
      // dialog is where the sentence saying so is. Closing it would make them
      // repeat the whole thing to read it again.
      const refused = readBlocker(err);
      if (refused) setBlocker(refused);
      else setDeleteError(message(err, 'Could not delete this workspace.'));
    } finally {
      setDeleting(false);
    }
  };

  if (!activeWorkspace) return null;

  const renameDisabled = !name.trim() || name.trim() === serverName;

  return (
    <div className="px-8 py-7">
      <header className="mb-6">
        <h1 className="text-[17px] font-semibold tracking-[-0.01em]">General</h1>
        <p className="mt-1 text-[13px] text-[var(--text-muted)]">
          {isAdmin
            ? 'The name everybody in this workspace sees, and what it takes to delete it.'
            : 'The name everybody in this workspace sees. Only admins can change it.'}
        </p>
      </header>

      <section className="mb-8 rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] p-4">
        <h2 className="mb-3 text-[13.5px] font-medium">Workspace name</h2>

        {isAdmin ? (
          <form onSubmit={rename} className="flex flex-wrap items-end gap-2.5">
            <div className="min-w-[220px] max-w-[360px] flex-1">
              <Label htmlFor="workspace-name">Name</Label>
              <Input
                id="workspace-name"
                value={name}
                // Held while the rename is in flight: a landed rename sets
                // the field to the name it sent, which would wipe anything
                // typed meanwhile with nothing said.
                disabled={saving}
                onChange={(e) => setName(e.target.value)}
                placeholder="Acme Sales"
              />
            </div>
            <Button type="submit" variant="primary" loading={saving} disabled={renameDisabled}>
              Save
            </Button>
          </form>
        ) : (
          <>
            <p className="text-[13.5px]">{serverName}</p>
            <p className="mt-2 text-[12.5px] text-[var(--text-faint)]">
              Only admins can rename this workspace.
            </p>
          </>
        )}
      </section>

      {/* Set apart from the rename above it deliberately: the two are not two
          settings of the same kind, and a delete button sharing a card with a
          text field is one a reader can reach on their way to something else. */}
      <section className="mt-10 border-t border-[var(--border)] pt-7">
        <h2 className="text-[13.5px] font-medium text-[var(--danger)]">Danger zone</h2>
        <p className="mt-1 max-w-[62ch] text-[13px] text-[var(--text-muted)]">
          Deleting {serverName} removes it from everybody who has access, and its campaigns,
          contacts and call history stop being reachable. This cannot be undone.
        </p>

        <Button
          variant="danger"
          className="mt-3"
          disabled={!isOwner}
          onClick={openDialog}
        >
          Delete workspace
        </Button>

        {/* Disabled and stated, never hidden: an admin who cannot find the
            control concludes it does not exist and goes looking for it. The
            payload carries `isOwner` but not the owner's name, so this names
            the role rather than inventing a person. */}
        {!isOwner ? (
          <p className="mt-2 text-[12.5px] text-[var(--text-faint)]">
            Only the workspace owner can delete this workspace.
          </p>
        ) : null}
      </section>

      {target ? (
        <ConfirmDialog
          title={`Delete ${target.name}?`}
          confirmLabel="Delete workspace"
          tone="danger"
          busy={deleting}
          busyNotice="Deleting the workspace."
          error={deleteError}
          disabled={typed.trim() !== target.name}
          onConfirm={() => void confirmDelete()}
          onCancel={() => setTarget(null)}
        >
          {blocker ? (
            <div role="alert">
              <p className="font-medium text-[var(--text)]">{blocker.message}</p>

              {blocker.phoneNumbers.length ? (
                <ul className="mt-2 space-y-1">
                  {blocker.phoneNumbers.map((number) => (
                    <li key={number.id} className="tabular-nums">
                      {number.did}
                    </li>
                  ))}
                  <li>
                    <Link
                      href="/settings/phone-numbers"
                      className="text-[var(--accent)] underline underline-offset-2"
                    >
                      Release them in Phone numbers
                    </Link>
                  </li>
                </ul>
              ) : null}

              {blocker.campaigns.length ? (
                <ul className="mt-2 space-y-1">
                  {blocker.campaigns.map((campaign) => (
                    <li key={campaign.id}>
                      <Link
                        href={`/campaigns/${campaign.id}`}
                        className="text-[var(--accent)] underline underline-offset-2"
                      >
                        {campaign.name}
                      </Link>
                      {campaign.status ? (
                        <span className="ml-1.5 text-[var(--text-faint)]">{campaign.status}</span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}

          <p>Everything below stops being reachable, for everybody in the workspace:</p>

          {countsError ? (
            // Said out loud rather than drawn as zeroes: a dialog claiming the
            // workspace holds nothing is the one sentence that would make this
            // click feel safe when it is not.
            <p>{countsError}</p>
          ) : counts ? (
            <ul className="space-y-1">
              <li>{plural(counts.campaigns, 'campaign', 'campaigns')}</li>
              <li>{plural(counts.contacts, 'contact', 'contacts')}</li>
            </ul>
          ) : (
            <p>Counting what this workspace holds…</p>
          )}

          <p className="font-medium text-[var(--text)]">This is permanent.</p>

          <div>
            <Label htmlFor="confirm-workspace-name">
              Type {target.name} to confirm
            </Label>
            <Input
              id="confirm-workspace-name"
              value={typed}
              autoComplete="off"
              onChange={(e) => setTyped(e.target.value)}
            />
          </div>
        </ConfirmDialog>
      ) : null}
    </div>
  );
}
