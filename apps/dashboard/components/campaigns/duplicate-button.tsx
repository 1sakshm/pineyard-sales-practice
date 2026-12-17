'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useApi } from '@/lib/api';
import { Button, Input, Label } from '@/components/ui/primitives';
import { ConfirmDialog } from '@/components/agents/confirm-dialog';
import { duplicateDialog, lifecycleMessage } from '@/lib/campaigns/lifecycle';
import type { Campaign } from '@/lib/types';

/**
 * Copy this campaign's configuration into a new draft.
 *
 * Its own button rather than a menu item, and offered in **every** status: the
 * commonest reason to want one is a campaign that has finished, and the second
 * commonest is one that is running well. It is not a lifecycle action — it
 * changes nothing about the campaign it is pressed on — so it sits beside the
 * cluster rather than inside it.
 *
 * The dialog leads with what does *not* come along. An operator duplicating a
 * campaign to call the same list again is duplicating the configuration, and a
 * copy that quietly arrives empty is a fact discovered at Start.
 */
export function DuplicateButton({
  campaign,
  workspaceId,
}: {
  campaign: Campaign;
  workspaceId: string;
}) {
  const api = useApi();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  /**
   * Seeded when the dialog opens, not when the button mounts.
   *
   * Renaming on the Settings tab reloads the campaign in place and this button
   * does not remount, so a seed taken once offered a copy named after a name
   * that is no longer anywhere on the page. Opening is also the only moment
   * the box exists, so nothing an operator typed is ever overwritten.
   */
  const [name, setName] = useState('');
  /** True while the copy is being made: the name box is held, because a name
   *  typed after the press is not the one the copy gets. */
  const [creating, setCreating] = useState(false);

  const copy = duplicateDialog();

  const create = async () => {
    const trimmed = name.trim();
    setCreating(true);
    let clone: Campaign;
    try {
      clone = await api<Campaign>(
        `/api/workspaces/${workspaceId}/campaigns/${campaign.id}/duplicate`,
        // An empty box is "name it for me", which is what the API does with an
        // absent key. Sending `''` would be a refusal instead.
        { method: 'POST', body: trimmed ? { name: trimmed } : {} },
      );
    } finally {
      setCreating(false);
    }

    // Straight to the one thing the copy is missing. Landing on its Overview
    // would show an empty campaign with no indication of what to do next.
    router.push(`/campaigns/${clone.id}?tab=contacts`);
  };

  return (
    <>
      <Button
        variant="secondary"
        onClick={() => {
          setName(`${campaign.name} (copy)`);
          setOpen(true);
        }}
      >
        Duplicate
      </Button>

      {open ? (
        <ConfirmDialog
          title={copy.title}
          confirmLabel={copy.cta}
          onConfirm={create}
          onClose={() => setOpen(false)}
          messageFor={(err) => lifecycleMessage(err, 'Could not duplicate this campaign.')}
          pendingNotice="Making the copy."
        >
          <p>{copy.body}</p>

          <div className="mt-3">
            <Label htmlFor="duplicate-name">Name of the copy</Label>
            <Input
              id="duplicate-name"
              value={name}
              disabled={creating}
              onChange={(event) => setName(event.target.value)}
            />
            <p className="mt-1.5 text-[12px] text-[var(--text-faint)]">
              Leave this empty and the copy is named for you.
            </p>
          </div>
        </ConfirmDialog>
      ) : null}
    </>
  );
}
