'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useWorkspace } from '@/components/workspace-provider';
import { useApi, ApiError } from '@/lib/api';
import { Button, FieldError, Input, Label } from '@/components/ui/primitives';
import { AvatarBadge } from '@/components/ui/avatar-badge';
import { SkyHero } from '@/components/ui/sky-hero';
import type { Workspace } from '@/lib/types';

function slugPreview(name: string): string {
  return (
    name
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'workspace'
  );
}

function Sky({ children }: { children: React.ReactNode }) {
  return (
    <SkyHero palette="A0" count={4} speed={0.8} className="min-h-screen">
      {children}
    </SkyHero>
  );
}

export default function OnboardingPage() {
  const { me, loading, refresh, switchWorkspace } = useWorkspace();
  const api = useApi();
  const router = useRouter();

  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** The invite being answered, and which answer — so the spinner lands on
   *  the button that was pressed, not on Accept whatever was pressed. */
  const [actingOn, setActingOn] = useState<{ id: string; action: 'accept' | 'decline' } | null>(
    null,
  );
  /**
   * Every answer and the create end by refreshing the same list and, mostly,
   * navigating. While one is in flight the rest are held: a second press would
   * race it to the same refresh and the reader could land anywhere.
   */
  const held = busy || actingOn !== null;

  const invites = me?.pendingInvites ?? [];

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return setError('Give your workspace a name.');
    setBusy(true);
    setError(null);
    try {
      const workspace = await api<Workspace>('/api/workspaces', {
        method: 'POST',
        body: { name: name.trim() },
      });
      await refresh();
      switchWorkspace(workspace.id);
      router.replace('/');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not create the workspace.');
      setBusy(false);
    }
  };

  const respond = async (inviteId: string, action: 'accept' | 'decline') => {
    setActingOn({ id: inviteId, action });
    setError(null);
    try {
      await api(`/api/invites/${inviteId}/${action}`, { method: 'POST' });
      await refresh();
      if (action === 'accept') router.replace('/');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not respond to the invite.');
    } finally {
      setActingOn(null);
    }
  };

  // The sky (design decision: Cloud Shader, palette A0, count 4, speed 0.8)
  // fills the viewport behind the card on every branch — loading, first run
  // and pending invites — so the backdrop never flashes between them.
  if (loading) {
    return (
      <Sky>
        <main className="flex min-h-screen items-center justify-center">
          <p className="text-[13px] text-[var(--text-muted)]">Loading…</p>
        </main>
      </Sky>
    );
  }

  return (
    <Sky>
      <main className="flex min-h-screen flex-col items-center justify-center px-5 py-12">
        <div className="w-full max-w-[420px]">
          <div className="mb-7 text-center">
            <div className="mb-5 text-[19px] font-semibold tracking-[-0.02em]">Pineyard</div>
            <h1 className="text-[16px] font-semibold tracking-[-0.01em]">
              {invites.length ? 'Join a workspace' : 'Create your workspace'}
            </h1>
            <p className="mt-1 text-[13px] text-[var(--text-muted)]">
              {invites.length
                ? 'You have been invited. Accept an invite, or start your own workspace.'
                : 'A workspace holds your agents, campaigns and call history.'}
            </p>
          </div>

          {invites.length > 0 ? (
            <section className="mb-6">
              <h2 className="mb-2 text-[12px] font-medium uppercase tracking-[0.07em] text-[var(--text-faint)]">
                Pending invites
              </h2>
              <ul className="overflow-hidden rounded-[var(--radius-lg)] border border-[var(--border)]">
                {invites.map((invite) => (
                  <li
                    key={invite.id}
                    className="flex items-center gap-3 border-b border-[var(--border)] bg-[var(--surface)] px-3.5 py-3 last:border-b-0"
                  >
                    <AvatarBadge
                      name={invite.workspace?.name ?? '?'}
                      color={invite.workspace?.color}
                      size={26}
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13.5px] font-medium">
                        {invite.workspace?.name ?? 'Workspace'}
                      </p>
                      <p className="text-[12.5px] text-[var(--text-muted)]">
                        Invited as {invite.role === 'ADMIN' ? 'Admin' : 'Member'}
                      </p>
                    </div>
                    <Button
                      variant="primary"
                      loading={actingOn?.id === invite.id && actingOn.action === 'accept'}
                      disabled={held}
                      onClick={() => respond(invite.id, 'accept')}
                    >
                      Accept
                    </Button>
                    <Button
                      variant="ghost"
                      loading={actingOn?.id === invite.id && actingOn.action === 'decline'}
                      disabled={held}
                      onClick={() => respond(invite.id, 'decline')}
                    >
                      Decline
                    </Button>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          <form
            onSubmit={create}
            className="rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] p-4"
          >
            <Label htmlFor="workspace-name">Workspace name</Label>
            <Input
              id="workspace-name"
              autoFocus={invites.length === 0}
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={64}
              placeholder="Acme Support"
            />
            <p className="mt-1.5 text-[12.5px] text-[var(--text-faint)]">
              URL: pineyard.app/<span className="text-[var(--text-muted)]">{slugPreview(name)}</span>
            </p>
            <FieldError>{error}</FieldError>
            <Button
              type="submit"
              variant="primary"
              loading={busy}
              disabled={actingOn !== null}
              className="mt-3 w-full"
            >
              Create workspace
            </Button>
          </form>
        </div>
      </main>
    </Sky>
  );
}
