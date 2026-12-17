'use client';

import { useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import { useClerk } from '@clerk/nextjs';
import { ChevronDown, LogOut, Mail, MessageCircle, Plus } from 'lucide-react';
import { useWorkspace } from '@/components/workspace-provider';
import { pendingInvitesOf } from '@/lib/practice/access';
import { supportWhatsAppUrl } from './support';

/**
 * Who is signed in, and the way out — for an account with no workspace role.
 *
 * A sales lead who leads a team but holds no workspace role never sees the
 * workspace switcher, and the switcher was the only place that said which
 * account this was or offered Log out. So the main target user of Sales
 * Practice could not sign out, could not tell which of their two Google
 * accounts they were on, and had no route to support (audit Top-10 #2, B2).
 *
 * A disclosure, not `role="menu"`: the rows are a mixture of links and one
 * button, and the menu pattern promises arrow-key navigation it would not
 * keep — the rule the notification bell set. Escape and an outside click
 * close it and hand focus back to the trigger.
 *
 * It also carries pending workspace invitations (S27): the only place they
 * were ever shown is /onboarding, which an account like this is never sent to.
 */
export function AccountMenu() {
  const { me } = useWorkspace();
  const { signOut } = useClerk();
  const [open, setOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (!me) return null;
  const email = me.account.email;
  const name = me.account.name?.trim() || null;
  const initial = (name ?? email).trim().charAt(0).toUpperCase() || '?';
  const invites = pendingInvitesOf(me);

  const doSignOut = async () => {
    setSigningOut(true);
    try {
      await signOut({ redirectUrl: '/sign-in' });
    } finally {
      setSigningOut(false);
    }
  };

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={`Account: ${email}`}
        className="flex max-w-[260px] items-center gap-2 rounded-[var(--radius)] px-1.5 py-1 text-[13px] hover:bg-[var(--surface-hover)]"
      >
        <span
          aria-hidden
          className="relative flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] text-[11.5px] font-semibold text-[var(--accent-fg)]"
        >
          {initial}
          {invites.length > 0 ? (
            <span className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full border border-[var(--bg)] bg-[var(--danger)]" />
          ) : null}
        </span>
        <span className="hidden min-w-0 truncate text-[var(--text-muted)] sm:inline">{email}</span>
        <ChevronDown size={13} aria-hidden className="shrink-0 text-[var(--text-faint)]" />
      </button>

      {open ? (
        <div
          id={panelId}
          role="dialog"
          aria-label="Account"
          className="absolute right-0 z-40 mt-1 w-[280px] rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--bg)] py-1.5 shadow-[var(--shadow-menu)]"
        >
          <div className="border-b border-[var(--border)] px-3 pb-2 pt-1">
            <p className="text-[11.5px] text-[var(--text-faint)]">Signed in as</p>
            {name ? <p className="truncate text-[13px] font-medium">{name}</p> : null}
            <p className="truncate text-[13px] text-[var(--text-muted)]">{email}</p>
          </div>

          {invites.length > 0 ? (
            <Link
              href="/onboarding"
              onClick={() => setOpen(false)}
              className="flex items-start gap-2 px-3 py-2 text-[13px] hover:bg-[var(--surface-hover)]"
            >
              <Mail size={14} aria-hidden className="mt-0.5 shrink-0 text-[var(--accent)]" />
              <span>
                {invites.length === 1
                  ? `Invitation to join ${invites[0].workspace?.name ?? 'a workspace'}`
                  : `${invites.length} workspace invitations`}
                <span className="block text-[12px] text-[var(--text-muted)]">Review and accept</span>
              </span>
            </Link>
          ) : (
            <Link
              href="/onboarding"
              onClick={() => setOpen(false)}
              className="flex items-center gap-2 px-3 py-2 text-[13px] hover:bg-[var(--surface-hover)]"
            >
              <Plus size={14} aria-hidden className="shrink-0 text-[var(--text-muted)]" />
              Create or join a workspace
            </Link>
          )}

          <a
            href={supportWhatsAppUrl()}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-2 px-3 py-2 text-[13px] hover:bg-[var(--surface-hover)]"
          >
            <MessageCircle size={14} aria-hidden className="shrink-0 text-[var(--text-muted)]" />
            For support, WhatsApp us
          </a>

          <div className="my-1 h-px bg-[var(--border)]" />
          <button
            type="button"
            onClick={() => void doSignOut()}
            disabled={signingOut}
            aria-busy={signingOut || undefined}
            className="flex w-full items-center gap-2 px-3 py-2 text-left text-[13px] hover:bg-[var(--surface-hover)] disabled:opacity-60"
          >
            <LogOut size={14} aria-hidden className="shrink-0 text-[var(--text-muted)]" />
            Sign out
          </button>
        </div>
      ) : null}
    </div>
  );
}
