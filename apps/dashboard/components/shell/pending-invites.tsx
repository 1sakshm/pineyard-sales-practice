'use client';

import Link from 'next/link';
import { Mail } from 'lucide-react';
import { useWorkspace } from '@/components/workspace-provider';
import { pendingInvitesOf } from '@/lib/practice/access';

const ROLE_WORD: Record<string, string> = { ADMIN: 'an admin', MEMBER: 'a member' };

/**
 * Pending workspace invitations, for an account with no workspace role (S27).
 *
 * Invitations are accepted on /onboarding, and the provider deliberately
 * never sends a sales lead or a sales rep there — onboarding would create an
 * empty workspace for somebody who is not a new customer. Without this the
 * scenario in the audit happens exactly: a manager set up as a lead is then
 * invited as ADMIN by their CEO, signs in, lands in Sales Practice, and is
 * never told. Shown above the page, never dismissable while the invite is
 * pending, because the only other way to find it is typing a URL.
 */
export function PendingInvitesNotice({ className = '' }: { className?: string }) {
  const { me } = useWorkspace();
  const invites = pendingInvitesOf(me);
  if (invites.length === 0) return null;
  const first = invites[0];
  const text =
    invites.length === 1
      ? `You're invited to join ${first.workspace?.name ?? 'a workspace'}${ROLE_WORD[first.role] ? ` as ${ROLE_WORD[first.role]}` : ''}.`
      : `You have ${invites.length} workspace invitations.`;
  return (
    <div
      role="status"
      className={`flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-[var(--accent)]/25 bg-[var(--accent)]/[0.06] px-4 py-2 text-[13px] sm:px-8 ${className}`}
    >
      <Mail size={14} aria-hidden className="shrink-0 text-[var(--accent)]" />
      <p className="min-w-0 flex-1">{text}</p>
      <Link href="/onboarding" className="shrink-0 font-medium text-[var(--accent)] underline-offset-2 hover:underline">
        {invites.length === 1 ? 'Review invitation' : 'Review invitations'}
      </Link>
    </div>
  );
}
