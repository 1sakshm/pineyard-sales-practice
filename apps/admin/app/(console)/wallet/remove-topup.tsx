'use client';

import { useState, useTransition } from 'react';
import { Button } from '@/components/ui/primitives';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { date, rupees } from '@/lib/format';
import { PAID_TOPUP_STATUSES, type TopupRow } from '@/lib/types';
import { deleteTopup } from './actions';

/**
 * The per-row Remove control on the top-ups table.
 *
 * Two things this dialog exists to say, because both surprise people
 * afterwards and neither is guessable from the word "Remove":
 *
 * - **It does not cancel the link.** The supplier exposes no endpoint that
 *   voids a link it has minted, so the URL stays live and payable until its
 *   own expiry. Anyone still holding it can pay it, and the money still lands
 *   in the wallet — it simply lands with no row here describing it.
 * - **It does not free a slot.** At most five links may be open at once, and a
 *   removed row still occupies one upstream. So this is never the way out of
 *   the refusal that says five are already open, which is the reason an
 *   operator is most likely to be reaching for it.
 *
 * A paid link has no control at all rather than a disabled one. The backend
 * refuses it, so a disabled button would promise a capability that is not
 * coming — the rule this console already applies to the customer app's
 * member-facing actions.
 */
export function RemoveTopup({ topup }: { topup: TopupRow }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  if (PAID_TOPUP_STATUSES.includes(topup.status)) {
    // Not blank: an empty cell in a column of buttons reads as a row that
    // failed to render. One word, and the status beside it says the rest.
    return <span className="text-[var(--text-faint)]">Paid</span>;
  }

  function confirm() {
    setError(null);
    startTransition(async () => {
      const result = await deleteTopup(topup.payment_order_id);
      if (result.ok) {
        setOpen(false);
        return;
      }
      // The dialog stays open on failure. Closing it would make the operator
      // repeat the action to find out why, and the reason is the whole point
      // here — a refusal means this link was paid after the page was drawn.
      setError(result.message);
    });
  }

  return (
    <>
      <Button
        size="sm"
        variant="danger"
        onClick={() => {
          setError(null);
          setOpen(true);
        }}
      >
        Remove
      </Button>

      <ConfirmDialog
        open={open}
        destructive
        busy={pending}
        error={error}
        title="Remove this payment link?"
        confirmLabel="Remove link"
        consequence={
          <>
            {rupees(topup.amount_rupees)} to the wallet, created{' '}
            {date(topup.created_at) ?? 'at an unrecorded time'}. It disappears from this
            listing and there is no way to bring it back.
          </>
        }
        detail={
          <div className="space-y-2 text-[13px] text-[var(--text-muted)]">
            <p>
              <strong className="text-[var(--text)]">
                This does not cancel the link.
              </strong>{' '}
              The voice platform has no way to void one it has already minted, so this
              URL stays live and payable until it expires on{' '}
              {date(topup.expires_at) ?? 'its own expiry'}. Anyone still holding it can
              pay it, and the money would reach the wallet with nothing here recording
              it.
            </p>
            <p>
              It also still counts against the five-open-link limit, so removing it is
              not what lets you mint another one.
            </p>
          </div>
        }
        onConfirm={confirm}
        onCancel={() => {
          if (!pending) setOpen(false);
        }}
      />
    </>
  );
}
