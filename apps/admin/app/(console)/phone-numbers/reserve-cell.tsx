'use client';

import { useState } from 'react';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Button } from '@/components/ui/primitives';
import { setPhoneNumberReserved } from './actions';

/**
 * Reserve a number for internal use, or release it back to the public pool.
 *
 * Confirmed both ways, because both change who can rent the number and
 * neither shows anywhere a customer would notice: a reserved number simply
 * stops being offered, and an unreserved one starts. A rented number keeps its
 * workspace either way — the dialog says what happens when that rental ends,
 * which is the part that is easy to get wrong.
 */
export function ReserveCell({
  didId,
  did,
  reserved,
  workspaceName,
}: {
  didId: string;
  did: string;
  reserved: boolean;
  /** The workspace renting it now, if any. */
  workspaceName: string | null;
}) {
  const [saving, setSaving] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);

  const next = !reserved;

  return (
    <div className="min-w-[150px]">
      <Button
        size="sm"
        variant="ghost"
        onClick={() => {
          setResult(null);
          setError(null);
          setConfirming(true);
        }}
      >
        {reserved ? 'Unreserve' : 'Reserve for internal use'}
      </Button>

      {result ? (
        <p role="status" className="mt-1 text-[12px] text-[var(--text-muted)]">
          {result}
        </p>
      ) : null}
      {error && !confirming ? (
        <p role="alert" className="mt-1 text-[12px] text-[var(--danger)]">
          {error}
        </p>
      ) : null}

      <ConfirmDialog
        open={confirming}
        title={next ? `Reserve ${did} for internal use?` : `Return ${did} to the public pool?`}
        busy={saving}
        confirmLabel={next ? 'Reserve it' : 'Unreserve it'}
        error={error}
        consequence={
          next ? (
            <>
              No workspace can rent this number any more; only staff can assign it.
              {workspaceName ? (
                <>
                  {' '}
                  It stays with <strong className="text-[var(--text)]">{workspaceName}</strong>{' '}
                  for now, and when that rental ends it returns to the reserved set, not to the
                  public pool.
                </>
              ) : null}
            </>
          ) : workspaceName ? (
            <>
              It stays with <strong className="text-[var(--text)]">{workspaceName}</strong>.
              When that rental ends it goes to the public pool, where any workspace can rent it.
            </>
          ) : (
            <>Any workspace can rent this number from now on.</>
          )
        }
        onCancel={() => {
          if (saving) return;
          setConfirming(false);
          setError(null);
        }}
        onConfirm={async () => {
          setSaving(true);
          setError(null);
          const outcome = await setPhoneNumberReserved(didId, next);
          setSaving(false);
          if (outcome.ok) {
            setConfirming(false);
            setResult(outcome.message);
          } else {
            setError(outcome.message);
          }
        }}
      />
    </div>
  );
}
