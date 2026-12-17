'use client';

import { useState } from 'react';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Button } from '@/components/ui/primitives';
import { syncAgents } from './actions';

/**
 * Refreshes the agent pool from the provider.
 *
 * Confirmed, because a sync is not read-only in its effect: an agent the
 * provider no longer lists is marked removed here, and a removed agent can be
 * assigned to nobody and takes no calls. That is the right behaviour and it is
 * still a change to what every workspace can use, made by a button whose label
 * says only "sync".
 *
 * What a sync never does is also said, because it is the question the dialog
 * raises: assignment is staff's own record and a refresh cannot move an agent
 * between workspaces.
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
        title="Refresh the agent pool from the provider?"
        busy={running}
        confirmLabel="Sync the pool"
        consequence={
          <>
            The {mirrored} mirrored agent{mirrored === 1 ? '' : 's'}{' '}
            {mirrored === 1 ? 'is' : 'are'} matched against what the provider lists now. New
            agents land in the pool unassigned, ready to be given to a workspace; an agent the
            provider has dropped is marked removed and can be assigned to nobody.
          </>
        }
        detail={
          <p className="text-[12.5px] text-[var(--text-muted)]">
            Assignment is Pineyard&rsquo;s own record and is never moved by a sync — no workspace
            gains or loses an agent it holds.
          </p>
        }
        onCancel={() => {
          if (running) return;
          setConfirming(false);
        }}
        onConfirm={async () => {
          setRunning(true);
          const outcome = await syncAgents();
          setRunning(false);
          setResult(outcome);
          setConfirming(false);
        }}
      />
    </div>
  );
}
