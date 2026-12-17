'use client';

import { useState } from 'react';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Button } from '@/components/ui/primitives';
import { syncPhoneNumbers } from './actions';

/**
 * Refreshes the DID inventory from the telephony connection.
 *
 * Confirmed because its result needs reading, and because it can release a
 * rented number the carrier reports released (prices and renewals are never
 * touched). A rented number the provider stopped listing is reported in
 * the outcome sentence, and a spinner that merely stops would let that be the
 * one thing nobody sees.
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
        Sync from provider
      </Button>

      <ConfirmDialog
        open={confirming}
        title="Refresh the inventory from the telephony connection?"
        busy={running}
        confirmLabel="Sync the inventory"
        consequence={
          <>
            The {mirrored} mirrored number{mirrored === 1 ? '' : 's'}{' '}
            {mirrored === 1 ? 'is' : 'are'} matched against what the connection has purchased
            now. New numbers land in the pool, unrented; provider facts on existing rows are
            refreshed.
          </>
        }
        detail={
          <p className="text-[12.5px] text-[var(--text-muted)]">
            Prices and renewal dates are Pineyard&rsquo;s own records and are never touched by a
            sync. The one exception to tenancy: a number the carrier reports released is
            released here too — taken off its workspace, billing stopped — and listed under
            Released.
          </p>
        }
        onCancel={() => {
          if (running) return;
          setConfirming(false);
        }}
        onConfirm={async () => {
          setRunning(true);
          const outcome = await syncPhoneNumbers();
          setRunning(false);
          setResult(outcome);
          setConfirming(false);
        }}
      />
    </div>
  );
}
