'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useWorkspace } from '@/components/workspace-provider';
import { useApi } from '@/lib/api';
import { userMessage } from '@/lib/errors';
import { absoluteTime, relativeTime } from '@/lib/format';
import { Button } from '@/components/ui/primitives';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { CreateApiKeyDialog } from '@/components/settings/create-api-key-dialog';
import { PushLeadsHelp, SecretUrlPointer } from '@/components/settings/push-leads-help';
import type { ApiKeyCreated, ApiKeySummary } from '@/lib/types';

/**
 * Settings → API keys: the keys this workspace's own systems use to push leads
 * into campaigns. **ADMIN only** — every route the page reads is ADMIN, so a
 * MEMBER who types the URL is told who can manage keys and nothing is asked
 * of the backend. The nav link is hidden from them for the same reason.
 *
 * The list never holds a secret. The backend keeps only the last four
 * characters; the full key exists in the create dialog's state for as long as
 * that dialog is open, and nowhere else.
 */

/**
 * The two refusals the read, create and revoke share. FORBIDDEN here is an
 * admin demoted while the page was open, who is still a member, so the shared
 * "no access to this workspace" sentence would be false — on the read as much
 * as on a write, since the list is ADMIN-only too.
 */
const REFUSALS: Record<string, string> = {
  FORBIDDEN: 'Only workspace admins can manage API keys.',
  RATE_LIMITED: 'Too many attempts — wait a moment and try again.',
};

const keysPath = (workspaceId: string) =>
  `/api/workspaces/${encodeURIComponent(workspaceId)}/api-keys`;

export default function ApiKeysPage() {
  const { activeWorkspace } = useWorkspace();
  const api = useApi();

  const [keys, setKeys] = useState<ApiKeySummary[] | null>(null);
  /** The backend's public address, for the example. Null until read, when
   *  none is configured, and from a backend too old to say. */
  const [publicApiUrl, setPublicApiUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  /** The workspace the open create dialog was opened in, or null when closed. */
  const [creatingIn, setCreatingIn] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<ApiKeySummary | null>(null);
  const [revokeBusy, setRevokeBusy] = useState(false);
  const [revokeError, setRevokeError] = useState<string | null>(null);

  const workspaceId = activeWorkspace?.id;
  const isAdmin = activeWorkspace?.role === 'ADMIN';
  const base = keysPath(workspaceId ?? '');

  // Switching workspaces does not navigate, so a slow read for the workspace
  // the reader has left would otherwise paint its keys under this one.
  const shownRef = useRef(workspaceId);
  shownRef.current = workspaceId;

  /**
   * `fresh` distinguishes the two reasons this runs — the phone-numbers
   * page's rule. A first load or a retry has nothing on screen, so it shows
   * the spinner. The re-read after a revoke has the whole table on screen,
   * and replacing it with a spinner for the length of a round trip reads as
   * the page resetting itself rather than as the row updating.
   */
  const load = useCallback(
    async (guard: () => boolean, { fresh = false }: { fresh?: boolean } = {}) => {
      if (!workspaceId || !isAdmin) return;
      // A revoke that lands after a switch re-reads under the guard of the
      // workspace it was started in. Consulted only after the first state
      // write, the guard would leave a loading flag nothing clears.
      if (!guard()) return;
      setError(null);
      if (fresh) setLoading(true);
      try {
        const data = await api<{ keys: ApiKeySummary[]; publicApiUrl?: string | null }>(base);
        if (!guard()) return;
        setKeys(data.keys ?? []);
        setPublicApiUrl(data.publicApiUrl ?? null);
      } catch (err) {
        if (!guard()) return;
        setError(userMessage(err, 'The request did not come back with an answer.', REFUSALS));
        setKeys(null);
      } finally {
        if (guard()) setLoading(false);
      }
    },
    [api, base, isAdmin, workspaceId],
  );

  useEffect(() => {
    let active = true;
    setKeys(null);
    // The address is the deployment's, not the workspace's, but it came with
    // the list that has just been cleared: shown on under new keys, it would
    // be the old read's for the length of a round trip.
    setPublicApiUrl(null);
    void load(() => active && shownRef.current === workspaceId, { fresh: true });
    return () => {
      active = false;
    };
  }, [load, workspaceId]);

  // A revoke confirmation names a key from the list that was on screen; after
  // a switch that key is not in this workspace, so the question is withdrawn.
  // The create dialog closes itself on a switch unless it is holding a key
  // (see `workspaceLeft`).
  useEffect(() => {
    setRevoking(null);
    setRevokeError(null);
  }, [workspaceId]);

  // Stable: the dialog's switch effect depends on it, and a fresh function
  // every render would run that effect on every render of this page.
  const closeCreate = useCallback(() => setCreatingIn(null), []);

  if (!activeWorkspace) return null;

  const retry = () => void load(() => shownRef.current === workspaceId, { fresh: true });

  // Posts to the workspace the dialog was opened in, never whichever is
  // active when the request is sent.
  const create = (openedIn: string) => async (name: string) => {
    try {
      return await api<ApiKeyCreated>(keysPath(openedIn), { method: 'POST', body: { name } });
    } catch (err) {
      throw new Error(userMessage(err, 'Could not create that key.', REFUSALS));
    }
  };

  // A create that lands after a switch was made in the workspace the dialog
  // was opened in, which is no longer the list on screen.
  const created = (summary: ApiKeySummary) => {
    if (shownRef.current !== creatingIn) return;
    setKeys((prev) => [summary, ...(prev ?? []).filter((k) => k.id !== summary.id)]);
  };

  const revoke = async () => {
    if (!revoking) return;
    setRevokeBusy(true);
    setRevokeError(null);
    try {
      await api(`${base}/${encodeURIComponent(revoking.id)}`, { method: 'DELETE' });
      setRevoking(null);
      await load(() => shownRef.current === workspaceId);
    } catch (err) {
      // Rendered in the dialog. A revoke the reader believes went through is
      // the costly outcome: the key would go on working wherever it leaked.
      setRevokeError(userMessage(err, 'Could not revoke that key.', REFUSALS));
    } finally {
      setRevokeBusy(false);
    }
  };

  return (
    <div className="px-8 py-7">
      <header className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-[17px] font-semibold tracking-[-0.01em]">API keys</h1>
          <p className="mt-1 max-w-[62ch] text-[13px] text-[var(--text-muted)]">
            Keys let your own systems — your CRM or your website’s server — push leads
            into this workspace’s campaigns. Anyone holding a key can add leads, so
            revoke one as soon as it is no longer needed.
          </p>
          <p className="mt-2 max-w-[62ch] text-[13px] font-medium">
            A key acts for the whole workspace, so use it only from a server — never in a
            browser, a web page’s code, or a mobile app.
          </p>
        </div>
        {isAdmin ? (
          <Button variant="primary" onClick={() => setCreatingIn(activeWorkspace.id)}>
            Create key
          </Button>
        ) : null}
      </header>

      {!isAdmin ? (
        <div className="rounded-[var(--radius-lg)] border border-[var(--border)] px-5 py-10 text-center">
          <p className="text-[13.5px] font-medium">Only workspace admins can manage API keys.</p>
          <p className="mx-auto mt-1 max-w-[52ch] text-[13px] text-[var(--text-muted)]">
            Ask an admin of {activeWorkspace.name} if you need one.
          </p>
        </div>
      ) : (
        <>
          {loading ? (
            <p className="flex items-center gap-2 text-[13px] text-[var(--text-muted)]">
              <Loader2 size={14} className="animate-spin" /> Loading API keys…
            </p>
          ) : null}

          {/* A failed read never renders as an empty list: "no keys" over a
              request that failed would send the reader to create one they
              already have. */}
          {!loading && error ? (
            <div
              role="alert"
              className="rounded-[var(--radius-lg)] border border-[var(--border)] px-5 py-8 text-center"
            >
              <p className="text-[13.5px] font-medium">Could not load API keys</p>
              <p className="mx-auto mt-1 max-w-[52ch] text-[13px] text-[var(--text-muted)]">
                {error}
              </p>
              <Button className="mt-4" onClick={retry}>
                Try again
              </Button>
            </div>
          ) : null}

          {!loading && !error && keys?.length === 0 ? (
            <div className="rounded-[var(--radius-lg)] border border-[var(--border)] px-5 py-10 text-center">
              <p className="text-[13.5px] font-medium">No API keys yet</p>
              <p className="mx-auto mt-1 max-w-[52ch] text-[13px] text-[var(--text-muted)]">
                Create one to start pushing leads from your own systems.
              </p>
            </div>
          ) : null}

          {!loading && !error && keys && keys.length > 0 ? (
            <div className="overflow-hidden rounded-[var(--radius-lg)] border border-[var(--border)]">
              <table className="w-full text-left">
                <thead>
                  <tr className="border-b border-[var(--border)] text-[11.5px] font-medium uppercase tracking-[0.07em] text-[var(--text-faint)]">
                    <th className="px-3.5 py-2 font-medium">Name</th>
                    <th className="px-3.5 py-2 font-medium">Created by</th>
                    <th className="px-3.5 py-2 font-medium">Last used</th>
                    <th className="px-3.5 py-2">
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {keys.map((key) => (
                    <KeyRow
                      key={key.id}
                      apiKey={key}
                      onRevoke={() => {
                        setRevokeError(null);
                        setRevoking(key);
                      }}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}

          <div className="mt-8 space-y-4">
            <SecretUrlPointer />
            <PushLeadsHelp apiUrl={publicApiUrl} />
          </div>
        </>
      )}

      {creatingIn ? (
        <CreateApiKeyDialog
          onCreate={create(creatingIn)}
          onCreated={created}
          workspaceLeft={creatingIn !== workspaceId}
          onClose={closeCreate}
        />
      ) : null}

      {revoking ? (
        <ConfirmDialog
          title={`Revoke ${revoking.name}?`}
          confirmLabel="Revoke key"
          tone="danger"
          busy={revokeBusy}
          error={revokeError}
          onConfirm={() => void revoke()}
          onCancel={() => {
            setRevoking(null);
            setRevokeError(null);
          }}
        >
          <p>
            Anything still using the key ending in {revoking.lastFour} stops being able to
            push leads straight away. This cannot be undone.
          </p>
        </ConfirmDialog>
      ) : null}
    </div>
  );
}

function KeyRow({ apiKey, onRevoke }: { apiKey: ApiKeySummary; onRevoke: () => void }) {
  const revoked = apiKey.revokedAt !== null;
  return (
    <tr className="border-b border-[var(--border)] bg-[var(--surface)] last:border-b-0">
      <td className="px-3.5 py-2.5">
        <p className={`text-[13.5px] ${revoked ? 'text-[var(--text-muted)]' : ''}`}>
          {apiKey.name}
        </p>
        <p className="font-mono text-[12px] text-[var(--text-faint)]">…{apiKey.lastFour}</p>
      </td>
      <td className="px-3.5 py-2.5 text-[13px] text-[var(--text-muted)]">
        <p className="truncate">{apiKey.createdBy}</p>
        <p className="text-[12.5px] text-[var(--text-faint)]" title={absoluteTime(apiKey.createdAt)}>
          {relativeTime(apiKey.createdAt)}
        </p>
      </td>
      <td className="px-3.5 py-2.5 text-[13px] text-[var(--text-muted)]">
        {apiKey.lastUsedAt ? (
          <span title={absoluteTime(apiKey.lastUsedAt)}>{relativeTime(apiKey.lastUsedAt)}</span>
        ) : (
          'Never used'
        )}
      </td>
      <td className="px-3.5 py-2.5 text-right">
        {revoked ? (
          <span
            className="rounded-full border border-[var(--border-strong)] px-2 py-0.5 text-[12px] text-[var(--text-muted)]"
            title={apiKey.revokedAt ? `Revoked ${absoluteTime(apiKey.revokedAt)}` : undefined}
          >
            Revoked
          </span>
        ) : (
          <Button variant="ghost" onClick={onRevoke} aria-label={`Revoke ${apiKey.name}`}>
            Revoke
          </Button>
        )}
      </td>
    </tr>
  );
}
