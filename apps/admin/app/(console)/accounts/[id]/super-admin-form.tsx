'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Button, FieldError } from '@/components/ui/primitives';
import { StatusPill } from '@/components/ui/status-pill';
import { date } from '@/lib/format';
import { setSuperAdmin } from './actions';

/**
 * The flag that makes an account owner-equivalent in every workspace.
 *
 * Granting is the widest single permission the console can hand out, so it
 * takes the typed email and states the consequence first. Revoking is the safe
 * direction and takes a click. Neither sends anything until the dialog's own
 * button, and a refusal stays on screen rather than reading as done.
 */
export function SuperAdminForm({
  accountId,
  email,
  enabled,
  grantedAt = null,
}: {
  accountId: string;
  email: string;
  enabled: boolean;
  /** Newest grant's time. Null when unknown — a flag set outside the console
   *  has no audit row — and then no date is claimed. */
  grantedAt?: string | null;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  /**
   * `typedEmail` is what was typed into the dialog, forwarded verbatim. The
   * action re-reads the account and compares it there as well: this component
   * is the surface that collects the confirmation, not the place that can
   * enforce it, since the action is a POST endpoint of its own.
   */
  async function apply(typedEmail: string) {
    setBusy(true);
    setError(null);
    try {
      const result = await setSuperAdmin(accountId, !enabled, typedEmail);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setOpen(false);
      setDone(result.message);
      router.refresh();
    } catch {
      // The action returns every refusal the API can voice; what reaches
      // here is the request itself failing. Said in words, so the dialog
      // never sits busy with nothing to explain why.
      setError('The request failed before the API answered, so the change was not applied.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      {enabled ? (
        <p className="flex flex-wrap items-center gap-2 text-[13px]">
          <StatusPill tone="warning">super admin</StatusPill>
          <span className="text-[var(--text-muted)]">
            Can open every workspace on the platform with owner rights.
          </span>
          {/* Nothing rather than "Granted —": a null date means the flag was
              set outside the console, and a blank says less than a wrong date. */}
          {grantedAt ? (
            <span className="text-[var(--text-muted)]">Granted {date(grantedAt)}</span>
          ) : null}
        </p>
      ) : (
        <p className="text-[13px] text-[var(--text-muted)]">
          This account has the same access as any customer.
        </p>
      )}

      <Button
        type="button"
        variant={enabled ? 'secondary' : 'primary'}
        onClick={() => {
          setDone(null);
          setError(null);
          setOpen(true);
        }}
      >
        {enabled ? 'Revoke' : 'Grant super admin'}
      </Button>
      {done ? <p className="text-[12.5px] text-[var(--text-muted)]">{done}</p> : null}

      <ConfirmDialog
        open={open}
        title={enabled ? 'Revoke super admin' : 'Grant super admin'}
        consequence={
          enabled ? (
            <>
              <strong className="text-[var(--text)]">{email}</strong> will lose access to every
              workspace it is not a member of.
            </>
          ) : (
            <>
              <strong className="text-[var(--text)]">{email}</strong> will be able to open{' '}
              <strong className="text-[var(--text)]">every workspace on the platform</strong> with
              the same rights as its owner — renting numbers, running campaigns, deleting
              workspaces — without being invited.
            </>
          )
        }
        detail={
          enabled ? undefined : (
            <p className="text-[12.5px] text-[var(--text-muted)]">
              Every write it makes there is recorded under Super admin activity.
            </p>
          )
        }
        confirmLabel={enabled ? 'Revoke super admin' : 'Grant'}
        confirmWord={enabled ? undefined : email}
        // An email, not a name: the same mailbox whatever its case, so
        // insisting on the case would leave a correct answer inert.
        caseSensitive={false}
        destructive={!enabled}
        busy={busy}
        error={error}
        onConfirm={(typed) => void apply(typed)}
        onCancel={() => setOpen(false)}
      />
      {/* The dialog carries the error while it is open; this is for the case
          where nothing is open to carry it. */}
      {!open ? <FieldError>{error}</FieldError> : null}
    </div>
  );
}
