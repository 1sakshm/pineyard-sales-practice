'use client';

import { useState } from 'react';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Button } from '@/components/ui/primitives';
import { StatusPill } from '@/components/ui/status-pill';
import { setDefaultTier } from './actions';

/**
 * Which tier an account with no assignment of its own is treated as holding.
 *
 * **An unpriced or retired tier cannot take this slot**, and the reason is
 * stated beside the control rather than in a tooltip — a disabled control whose
 * explanation needs a hover is unreadable on a touchscreen, and this one is
 * disabled for a reason the operator can act on in one click.
 *
 * `aria-disabled` rather than `disabled`, so the control keeps its place in the
 * tab order and a screen-reader user reaches the explanation instead of
 * skipping past a button that is simply absent to them.
 *
 * Moving the default re-prices every account that has no plan of its own, which
 * is a change to live billing for people who did nothing — so it goes through
 * the dialog, saying how many.
 */
export function DefaultCell({
  tierId,
  tierName,
  isDefault,
  priceable,
  currentDefaultName,
  unassignedAccounts,
}: {
  tierId: string;
  tierName: string;
  isDefault: boolean;
  /** Priced and active. The API refuses anything else with a 409. */
  priceable: boolean;
  currentDefaultName: string | null;
  /** Accounts holding no tier of their own — the ones this move re-prices. */
  unassignedAccounts: number | null;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);

  if (isDefault) {
    return <StatusPill tone="accent">Default</StatusPill>;
  }

  const reasonId = `default-blocked-${tierId}`;

  return (
    <div className="max-w-[230px] min-w-[150px]">
      <Button
        size="sm"
        variant="ghost"
        aria-disabled={!priceable || saving}
        aria-describedby={priceable ? undefined : reasonId}
        onClick={() => {
          if (!priceable || saving) return;
          setConfirming(true);
        }}
      >
        Make default
      </Button>

      {priceable ? null : (
        <p id={reasonId} className="mt-1 text-[12px] text-[var(--text-muted)]">
          Needs a list price and an active status — it is what prices every account with no
          plan of its own.
        </p>
      )}

      {error && !confirming ? (
        <p role="alert" className="mt-1 text-[12px] text-[var(--danger)]">
          {error}
        </p>
      ) : null}

      <ConfirmDialog
        open={confirming}
        title="Move the platform default?"
        busy={saving}
        confirmLabel="Make it the default"
        error={error}
        consequence={
          <>
            Every account with no tier of its own is priced at{' '}
            <strong className="text-[var(--text)]">{tierName}</strong>&rsquo;s list rate from
            now on
            {currentDefaultName ? (
              <>
                , instead of{' '}
                <strong className="text-[var(--text)]">{currentDefaultName}</strong>&rsquo;s.
              </>
            ) : (
              <>. There is no default at present, so those accounts are offered nothing today.</>
            )}
          </>
        }
        detail={
          unassignedAccounts !== null && unassignedAccounts > 0 ? (
            <p className="rounded-[var(--radius)] border border-[var(--warning)]/30 bg-[var(--warning-soft)] px-3 py-2 text-[12.5px] text-[var(--warning)]">
              This re-prices {unassignedAccounts} account
              {unassignedAccounts === 1 ? '' : 's'} that did nothing to ask for it. An account
              that must not move needs its own rate on its account page.
            </p>
          ) : null
        }
        onCancel={() => {
          if (saving) return;
          setConfirming(false);
          setError(null);
        }}
        onConfirm={async () => {
          setSaving(true);
          setError(null);
          const result = await setDefaultTier(tierId);
          setSaving(false);
          if (result.ok) setConfirming(false);
          else setError(result.message);
        }}
      />
    </div>
  );
}
