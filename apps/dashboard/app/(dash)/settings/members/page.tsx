'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { useWorkspace } from '@/components/workspace-provider';
import { ApiError, useApi } from '@/lib/api';
import { Button, Input, Label } from '@/components/ui/primitives';
import { AvatarBadge } from '@/components/ui/avatar-badge';
import { toast } from '@/components/ui/toast';
import { ConfirmDialog } from '@/components/agents/confirm-dialog';
import type { MemberList, WorkspaceRole } from '@/lib/types';

/** The server's sentence when it sent one — the members API writes them for
 *  the reader — and the page's own otherwise. */
const message = (err: unknown, fallback: string) =>
  err instanceof ApiError ? err.message : fallback;

/**
 * A removal waiting for its confirmation. It carries the workspace it was
 * asked in, so a switch while the dialog is open cannot point it at the
 * workspace switched to.
 */
type Pending =
  | { kind: 'remove'; workspaceId: string; memberId: string; who: string }
  | { kind: 'revoke'; workspaceId: string; inviteId: string; who: string }
  | { kind: 'leave'; workspaceId: string; memberId: string; workspaceName: string };

export default function MembersPage() {
  const { activeWorkspace, me, refresh: refreshMe } = useWorkspace();
  const api = useApi();
  const router = useRouter();

  const [data, setData] = useState<MemberList | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<string | null>(null);

  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<WorkspaceRole>('MEMBER');
  const [inviting, setInviting] = useState(false);
  const [confirming, setConfirming] = useState<Pending | null>(null);

  const workspaceId = activeWorkspace?.id;
  const isAdmin = activeWorkspace?.role === 'ADMIN';

  /**
   * A failed load stays on the page, with a way to try again. A toast would
   * leave nothing under the header once it faded and no control to recover
   * with; toasts are for the actions, whose list is still on screen.
   */
  // The workspace on screen. A reply for any other one is dropped: the page
  // is not unmounted by a switch, and a slow read for workspace A would
  // otherwise paint A's members (names and emails) under B's header.
  const shownRef = useRef(workspaceId);
  shownRef.current = workspaceId;

  const load = useCallback(async () => {
    if (!workspaceId) return;
    const asked = workspaceId;
    setError(null);
    try {
      const list = await api<MemberList>(`/api/workspaces/${asked}/members`);
      if (shownRef.current === asked) setData(list);
    } catch (err) {
      if (shownRef.current === asked) setError(message(err, 'Could not load members.'));
    } finally {
      if (shownRef.current === asked) setLoading(false);
    }
  }, [api, workspaceId]);

  const reload = () => {
    setLoading(true);
    void load();
  };

  useEffect(() => {
    setData(null);
    setConfirming(null);
    setLoading(true);
    void load();
  }, [load]);

  /** Runs the confirmed removal against the workspace it was asked in. Rejects to keep the dialog open. */
  const runConfirmed = async (pending: Pending) => {
    setPendingAction(pending.kind);
    try {
      if (pending.kind === 'revoke') {
        await api(`/api/workspaces/${pending.workspaceId}/invites/${encodeURIComponent(pending.inviteId)}`, {
          method: 'DELETE',
        });
      } else {
        await api(`/api/workspaces/${pending.workspaceId}/members/${encodeURIComponent(pending.memberId)}`, {
          method: 'DELETE',
        });
      }
      if (pending.kind === 'leave') {
        await refreshMe();
        router.replace('/');
        toast.success('You have left the workspace.');
        return;
      }
      await load();
      toast.success(pending.kind === 'revoke' ? 'Invite revoked.' : 'Member removed.');
    } catch (err) {
      throw new Error(message(err, 'That did not work.'));
    } finally {
      setPendingAction(null);
    }
  };

  /**
   * Every row action ends by re-reading the list, so two in flight race each
   * other for it — and a second press used to take over the first's spinner
   * and then clear both. While one runs, every other row action is held.
   */
  const busy = pendingAction !== null;

  const act = async (
    key: string,
    run: () => Promise<void>,
    success: string,
    failure: string,
  ) => {
    if (pendingAction !== null) return;
    setPendingAction(key);
    try {
      await run();
      await load();
      toast.success(success);
    } catch (err) {
      toast.danger(failure, message(err, 'That did not work.'));
    } finally {
      setPendingAction(null);
    }
  };

  const invite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!workspaceId || !inviteEmail.trim()) return;
    setInviting(true);
    try {
      await api(`/api/workspaces/${workspaceId}/invites`, {
        method: 'POST',
        body: { email: inviteEmail.trim(), role: inviteRole },
      });
      setInviteEmail('');
      await load();
      toast.success(`Invited ${inviteEmail.trim()}.`);
    } catch (err) {
      toast.danger('Invite failed', message(err, 'Could not send that invite.'));
    } finally {
      setInviting(false);
    }
  };

  if (!activeWorkspace) return null;

  const selfMember = data?.members.find((m) => m.account.id === me?.account.id);

  return (
    <div className="px-8 py-7">
      <header className="mb-6">
        <h1 className="text-[17px] font-semibold tracking-[-0.01em]">Members</h1>
        <p className="mt-1 text-[13px] text-[var(--text-muted)]">
          {isAdmin
            ? 'Invite people and manage their access to this workspace.'
            : 'People with access to this workspace. Only admins can make changes.'}
        </p>
      </header>

      {isAdmin ? (
        <form
          onSubmit={invite}
          className="mb-7 rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] p-4"
        >
          <h2 className="mb-3 text-[13.5px] font-medium">Invite a person</h2>
          <div className="flex flex-wrap items-end gap-2.5">
            <div className="min-w-[220px] flex-1">
              <Label htmlFor="invite-email">Email address</Label>
              <Input
                id="invite-email"
                type="email"
                value={inviteEmail}
                // Held while the invite is in flight: a landed invite clears
                // the form, which would wipe an address typed meanwhile.
                disabled={inviting}
                onChange={(e) => setInviteEmail(e.target.value)}
                placeholder="teammate@company.com"
              />
            </div>
            <div className="w-[140px]">
              <Label htmlFor="invite-role">Role</Label>
              <select
                id="invite-role"
                value={inviteRole}
                disabled={inviting}
                onChange={(e) => setInviteRole(e.target.value as WorkspaceRole)}
                className="h-9 w-full rounded-[var(--radius)] border border-[var(--border-control)] bg-[var(--bg)] px-2.5 text-[13.5px] focus:border-[var(--accent)] focus:outline-none"
              >
                <option value="MEMBER">Member</option>
                <option value="ADMIN">Admin</option>
              </select>
            </div>
            <Button type="submit" variant="primary" loading={inviting}>
              Send invite
            </Button>
          </div>
          <p className="mt-2.5 text-[12.5px] text-[var(--text-faint)]">
            Invites are accepted in-app — the person sees it after signing in with that email.
          </p>
        </form>
      ) : null}

      {loading ? (
        <p className="flex items-center gap-2 text-[13px] text-[var(--text-muted)]">
          <Loader2 size={14} className="animate-spin" /> Loading members…
        </p>
      ) : null}

      {/* A failed request and an empty list are different facts, so they never
          share a rendering — one is retryable, the other is not. */}
      {!loading && error ? (
        <div className="rounded-[var(--radius-lg)] border border-[var(--border)] px-5 py-8 text-center">
          <p className="text-[13.5px] font-medium">Could not load members</p>
          <p className="mx-auto mt-1 max-w-[52ch] text-[13px] text-[var(--text-muted)]">{error}</p>
          <Button className="mt-4" onClick={reload}>
            Try again
          </Button>
        </div>
      ) : null}

      {!loading && !error && isAdmin && data?.pendingInvites.length ? (
        <section className="mb-7">
          <h2 className="mb-2 text-[12px] font-medium uppercase tracking-[0.07em] text-[var(--text-faint)]">
            Pending invites
          </h2>
          <div className="overflow-hidden rounded-[var(--radius-lg)] border border-[var(--border)]">
            <table className="w-full text-left">
              <tbody>
                {data.pendingInvites.map((invite) => (
                  <tr
                    key={invite.id}
                    className="border-b border-[var(--border)] bg-[var(--surface)] last:border-b-0"
                  >
                    <td className="px-3.5 py-2.5 text-[13.5px]">{invite.email}</td>
                    <td className="px-3.5 py-2.5 text-[13px] text-[var(--text-muted)]">
                      {invite.role === 'ADMIN' ? 'Admin' : 'Member'}
                    </td>
                    <td className="px-3.5 py-2.5 text-right">
                      <Button
                        variant="ghost"
                        loading={pendingAction === `revoke:${invite.id}`}
                        disabled={busy}
                        onClick={() =>
                          workspaceId &&
                          setConfirming({ kind: 'revoke', workspaceId, inviteId: invite.id, who: invite.email })
                        }
                      >
                        Revoke
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {!loading && !error && data ? (
        <section>
          <h2 className="mb-2 text-[12px] font-medium uppercase tracking-[0.07em] text-[var(--text-faint)]">
            {data.members.length} {data.members.length === 1 ? 'member' : 'members'}
          </h2>
          <div className="overflow-hidden rounded-[var(--radius-lg)] border border-[var(--border)]">
            <table className="w-full text-left">
              <tbody>
                {data.members.map((member) => {
                  const isSelf = member.account.id === me?.account.id;
                  return (
                    <tr
                      key={member.id}
                      className="border-b border-[var(--border)] bg-[var(--surface)] last:border-b-0"
                    >
                      <td className="px-3.5 py-2.5">
                        <div className="flex items-center gap-2.5">
                          <AvatarBadge name={member.account.name ?? member.account.email} size={24} />
                          <div className="min-w-0">
                            <p className="truncate text-[13.5px]">
                              {member.account.name ?? member.account.email}
                              {isSelf ? (
                                <span className="ml-1.5 text-[12.5px] text-[var(--text-faint)]">
                                  (you)
                                </span>
                              ) : null}
                            </p>
                            {member.account.name ? (
                              <p className="truncate text-[12.5px] text-[var(--text-muted)]">
                                {member.account.email}
                              </p>
                            ) : null}
                          </div>
                        </div>
                      </td>
                      <td className="px-3.5 py-2.5">
                        {member.isOwner ? (
                          <span className="rounded-full border border-[var(--border-strong)] px-2 py-0.5 text-[12px] text-[var(--text-muted)]">
                            Owner
                          </span>
                        ) : isAdmin ? (
                          <select
                            aria-label={`Role for ${member.account.email}`}
                            value={member.role}
                            disabled={busy}
                            aria-busy={pendingAction === `role:${member.id}` || undefined}
                            onChange={(e) =>
                              act(
                                `role:${member.id}`,
                                async () => {
                                  await api(
                                    `/api/workspaces/${workspaceId}/members/${member.id}`,
                                    { method: 'PATCH', body: { role: e.target.value } },
                                  );
                                },
                                'Role updated.',
                                'Role change failed',
                              )
                            }
                            className="h-8 rounded-[var(--radius)] border border-[var(--border-control)] bg-[var(--bg)] px-2 text-[13px] focus:border-[var(--accent)] focus:outline-none"
                          >
                            <option value="MEMBER">Member</option>
                            <option value="ADMIN">Admin</option>
                          </select>
                        ) : (
                          <span className="text-[13px] text-[var(--text-muted)]">
                            {member.role === 'ADMIN' ? 'Admin' : 'Member'}
                          </span>
                        )}
                      </td>
                      <td className="px-3.5 py-2.5 text-right">
                        {!member.isOwner && isAdmin && !isSelf ? (
                          <Button
                            variant="ghost"
                            loading={pendingAction === `remove:${member.id}`}
                            disabled={busy}
                            onClick={() =>
                              workspaceId &&
                              setConfirming({
                                kind: 'remove',
                                workspaceId,
                                memberId: member.id,
                                who: member.account.name ?? member.account.email,
                              })
                            }
                          >
                            Remove
                          </Button>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {!loading && !error && selfMember && !selfMember.isOwner ? (
        <section className="mt-8 rounded-[var(--radius-lg)] border border-[var(--border)] p-4">
          <h2 className="text-[13.5px] font-medium">Leave workspace</h2>
          <p className="mt-1 max-w-[56ch] text-[13px] text-[var(--text-muted)]">
            You will lose access to {activeWorkspace.name} until somebody invites you back.
          </p>
          <Button
            variant="danger"
            className="mt-3"
            loading={pendingAction === 'leave'}
            disabled={busy}
            onClick={() =>
              workspaceId &&
              setConfirming({
                kind: 'leave',
                workspaceId,
                memberId: selfMember.id,
                workspaceName: activeWorkspace.name,
              })
            }
          >
            Leave {activeWorkspace.name}
          </Button>
        </section>
      ) : null}

      {confirming ? (
        <ConfirmDialog
          title={
            confirming.kind === 'leave'
              ? `Leave ${confirming.workspaceName}`
              : confirming.kind === 'revoke'
                ? 'Revoke invite'
                : 'Remove member'
          }
          confirmLabel={
            confirming.kind === 'leave' ? 'Leave workspace' : confirming.kind === 'revoke' ? 'Revoke invite' : 'Remove member'
          }
          tone="danger"
          onConfirm={() => runConfirmed(confirming)}
          messageFor={(err) => (err instanceof Error ? err.message : 'That did not work.')}
          onClose={() => setConfirming(null)}
        >
          {confirming.kind === 'leave' ? (
            <p>You will lose access to {confirming.workspaceName} until somebody invites you back.</p>
          ) : confirming.kind === 'revoke' ? (
            <p>
              The invite for <strong>{confirming.who}</strong> stops working. You can invite them again later.
            </p>
          ) : (
            <p>
              <strong>{confirming.who}</strong> loses access to this workspace until somebody invites them back.
            </p>
          )}
        </ConfirmDialog>
      ) : null}
    </div>
  );
}
