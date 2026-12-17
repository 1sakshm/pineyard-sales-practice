'use client';

import { useState } from 'react';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Button } from '@/components/ui/primitives';
import { syncTiers } from './actions';

/**
 * Refreshes the catalogue from the platform.
 *
 * Confirmed, because a sync is not read-only in its effect: a tier the platform
 * no longer lists is retired here, and a retired tier can be assigned to nobody
 * new. That is the right behaviour and it is still a change to what Pineyard can
 * sell, made by a button whose label says only "sync".
 *
 * The result is reported in words rather than as a spinner that stops. A sync
 * that read nothing retires nothing and says so — reporting that as "Synced" is
 * how a platform outage passes for a catalogue that shrank.
 */
export function SyncButton({ mirrored }: { mirrored: number }) {
  const [running, setRunning] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);

  return (
    <div className="flex items-center gap-3">
      {result ? (
        <p
          role="status"
          className={`max-w-[46ch] text-[12.5px] ${
            result.ok ? 'text-[var(--text-muted)]' : 'text-[var(--danger)]'
          }`}
        >
          {result.message}
        </p>
      ) : null}
      <Button
        onClick={() => {
          setResult(null);
          setConfirming(true);
        }}
      >
        Sync catalogue
      </Button>

      <ConfirmDialog
        open={confirming}
        title="Reconcile the catalogue with the platform?"
        busy={running}
        confirmLabel="Sync the catalogue"
        consequence={
          <>
            The {mirrored} mirrored tier{mirrored === 1 ? '' : 's'} {mirrored === 1 ? 'is' : 'are'}{' '}
            matched against what the platform lists now. New tiers appear unpriced, and a tier the
            platform has dropped is retired here — it keeps its accounts and its price, but can be
            assigned to nobody new.
          </>
        }
        detail={
          <p className="text-[12.5px] text-[var(--text-muted)]">
            Prices and the default tier are Pineyard&rsquo;s own and are never overwritten by a sync.
          </p>
        }
        onCancel={() => {
          if (running) return;
          setConfirming(false);
        }}
        onConfirm={async () => {
          setRunning(true);
          const outcome = await syncTiers();
          setRunning(false);
          setResult(outcome);
          setConfirming(false);
        }}
      />
    </div>
  );
}
