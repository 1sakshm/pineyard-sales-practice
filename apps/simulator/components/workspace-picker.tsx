'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { Button, Wordmark } from './ui';
import {
  DECLINE_CONFIRM,
  JOIN_TITLE,
  PICKER_HINT,
  PICKER_TITLE,
  SIGNED_IN_AS,
  USE_DIFFERENT_EMAIL,
  statusTag,
} from '@/lib/access-messages';
import type { Membership } from '@/lib/types';

/**
 * Where a rep chooses which team to practise with (S2).
 *
 * One email can be added by several teams, and the server never picks for the
 * rep: a team becomes theirs only when they press Join here, and every call
 * after that names the team it belongs to. With one pending invite this reads
 * as an invitation; with several it is a list.
 */
export function WorkspacePicker({
  email,
  memberships,
  busyId,
  error,
  onOpen,
  onJoin,
  onDecline,
  onSignOut,
}: {
  email: string | null;
  memberships: Membership[];
  /** The practiceAgentId being joined/declined/opened, while it is. */
  busyId: string | null;
  error: string | null;
  onOpen: (workspaceId: string) => void;
  onJoin: (practiceAgentId: string) => void;
  onDecline: (practiceAgentId: string) => void;
  onSignOut: () => void;
}) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const single = memberships.length === 1 && !memberships[0]!.joined;
  const single0 = single ? memberships[0]! : null;

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  return (
    <main className="flex min-h-screen flex-col items-center justify-center px-4 py-12">
      <div className="w-full max-w-[440px]">
        <div className="mb-6 text-center">
          <Wordmark />
        </div>
        <h1 ref={headingRef} tabIndex={-1} className="text-center text-[16px] font-semibold outline-none">
          {single0 ? JOIN_TITLE : PICKER_TITLE}
        </h1>
        <p className="mt-1.5 text-center text-[13.5px] text-[var(--text-muted)]">
          {single0
            ? `${single0.invitedBy ?? 'Your manager'} added you to practise with ${single0.workspaceName}.`
            : PICKER_HINT}
        </p>

        <ul className="mt-6 flex flex-col gap-2.5" aria-label="Teams">
          {memberships.map((m) => (
            <MembershipRow
              key={m.practiceAgentId}
              membership={m}
              busy={busyId === m.practiceAgentId}
              disabled={busyId !== null}
              onOpen={onOpen}
              onJoin={onJoin}
              onDecline={onDecline}
            />
          ))}
        </ul>

        {error ? (
          <p role="alert" className="mt-4 text-center text-[13.5px] font-medium text-[var(--danger)]">
            {error}
          </p>
        ) : null}

        <SignedInAs email={email} onSignOut={onSignOut} className="mt-8" />
      </div>
    </main>
  );
}

function MembershipRow({
  membership: m,
  busy,
  disabled,
  onOpen,
  onJoin,
  onDecline,
}: {
  membership: Membership;
  busy: boolean;
  disabled: boolean;
  onOpen: (workspaceId: string) => void;
  onJoin: (practiceAgentId: string) => void;
  onDecline: (practiceAgentId: string) => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const nameId = useId();
  const tag = statusTag(m.practiceStatus);

  return (
    <li
      aria-labelledby={nameId}
      className="rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] px-4 py-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p id={nameId} className="flex flex-wrap items-center gap-2 text-[14px] font-semibold">
            <span className="truncate">{m.workspaceName}</span>
            {tag ? (
              <span className="rounded-full border border-[var(--border-strong)] bg-[var(--bg)] px-2 py-px text-[11.5px] font-medium text-[var(--text-muted)]">
                {tag}
              </span>
            ) : null}
          </p>
          {m.invitedBy ? (
            <p className="mt-0.5 truncate text-[12.5px] text-[var(--text-muted)]">Added by {m.invitedBy}</p>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {m.joined ? (
            <Button variant="primary" disabled={disabled} onClick={() => onOpen(m.workspaceId)} aria-describedby={nameId}>
              {busy ? 'Opening…' : 'Open'}
            </Button>
          ) : confirming ? null : (
            <>
              <Button variant="ghost" disabled={disabled} onClick={() => setConfirming(true)} aria-describedby={nameId}>
                Decline
              </Button>
              <Button variant="primary" disabled={disabled} onClick={() => onJoin(m.practiceAgentId)} aria-describedby={nameId}>
                {busy ? 'Joining…' : 'Join'}
              </Button>
            </>
          )}
        </div>
      </div>
      {confirming && !m.joined ? (
        <div className="mt-3 border-t border-[var(--border)] pt-3">
          <p className="text-[13px] text-[var(--text-muted)]">{DECLINE_CONFIRM}</p>
          <div className="mt-2.5 flex justify-end gap-2">
            <Button variant="secondary" disabled={disabled} onClick={() => setConfirming(false)}>
              Keep invite
            </Button>
            <Button variant="danger" disabled={disabled} onClick={() => onDecline(m.practiceAgentId)}>
              {busy ? 'Declining…' : `Decline ${m.workspaceName}`}
            </Button>
          </div>
        </div>
      ) : null}
    </li>
  );
}

/** "Signed in as x@y · Use a different email" (Top#5). */
export function SignedInAs({
  email,
  onSignOut,
  className = '',
}: {
  email: string | null;
  onSignOut: () => void;
  className?: string;
}) {
  return (
    <p className={`text-center text-[13px] text-[var(--text-muted)] ${className}`}>
      {email ? (
        <>
          {SIGNED_IN_AS} <span className="font-medium text-[var(--text)]">{email}</span>
          <span aria-hidden> · </span>
        </>
      ) : null}
      <button
        type="button"
        onClick={onSignOut}
        className="rounded-sm underline underline-offset-2 hover:text-[var(--text)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
      >
        {USE_DIFFERENT_EMAIL}
      </button>
    </p>
  );
}
