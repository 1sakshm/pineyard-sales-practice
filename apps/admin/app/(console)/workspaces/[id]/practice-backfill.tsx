'use client';

import { useRouter } from 'next/navigation';
import { useId, useState } from 'react';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Button } from '@/components/ui/primitives';
import type { PracticeBackfillResult } from '@/lib/types';
import { rescoreBackfillPractice } from './practice-actions';

/**
 * The scoring-rules backfill (v2 spec §6, audit Top #1): calls scored under
 * older rules — where a point the agent never raised counted as "not
 * applicable" — are scored again from what was stored, under the current
 * rules. No call is placed again and lead overrides survive.
 *
 * `workspaceId` names one workspace; `null` runs it across every workspace
 * with calls left on old rules (the console overview). Each request is
 * budgeted, so while `remaining` is above zero the control offers to run
 * again rather than pretending it finished.
 */
export function PracticeBackfillControl({ workspaceId }: { workspaceId: string | null }) {
  const router = useRouter();
  const checkboxId = useId();
  const platform = workspaceId === null;
  const [upgradePersonas, setUpgradePersonas] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [last, setLast] = useState<PracticeBackfillResult | null>(null);

  async function run() {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      const result = await rescoreBackfillPractice(workspaceId, { upgradePersonas });
      if (!result.ok) {
        setError(result.message);
        if (result.running) setConfirming(false);
        return;
      }
      setConfirming(false);
      setLast(result.result);
      setNote(result.message);
      router.refresh();
    } catch {
      setError('The request failed before the API answered. Some calls may have been re-scored; run it again to see what is left.');
    } finally {
      setBusy(false);
    }
  }

  const more = last !== null && last.remaining > 0;

  return (
    <div className="space-y-2 rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] p-4 text-[13px]">
      <p className="font-medium">Re-score calls under the current rules</p>
      <p className="text-[12.5px] text-[var(--text-muted)]">
        Calls scored under the old rules counted a point the agent never raised as not applicable.
        This scores them again from what each call stored. No call is placed again, and scores a
        lead overrode keep the lead&rsquo;s value.
        {platform ? ' Runs across every workspace that still has calls on the old rules.' : ''}
      </p>
      <label htmlFor={checkboxId} className="flex items-start gap-2 text-[12.5px]">
        <input
          id={checkboxId}
          type="checkbox"
          className="mt-0.5"
          checked={upgradePersonas}
          disabled={busy}
          onChange={(event) => setUpgradePersonas(event.target.checked)}
        />
        <span>
          Also move personas onto the current rules, so future calls are judged the same way.
        </span>
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="sm"
          variant={more ? 'primary' : 'secondary'}
          loading={busy && !confirming}
          disabled={busy}
          onClick={() => {
            setError(null);
            setConfirming(true);
          }}
        >
          {more ? `Run again: ${last?.remaining ?? 0} left` : 'Re-score old calls'}
        </Button>
      </div>
      {error && !confirming ? (
        <p role="alert" className="text-[12.5px] text-[var(--danger)]">
          {error}
        </p>
      ) : null}
      {note ? (
        <p role="status" className="text-[12.5px] text-[var(--success)]">
          {note}
        </p>
      ) : null}

      <ConfirmDialog
        open={confirming}
        title={platform ? 'Re-score old calls on every workspace' : 'Re-score this workspace’s old calls'}
        consequence={
          platform
            ? 'Calls on every workspace scored under the old rules are scored again, and the new scores replace the old ones on each lead’s reports.'
            : 'This workspace’s calls scored under the old rules are scored again, and the new scores replace the old ones on its leads’ reports.'
        }
        detail={
          <p className="text-[12.5px] text-[var(--text-muted)]">
            Up to 2,000 calls per run. Scores a lead overrode are kept.
            {upgradePersonas ? ' Personas still on the old wording are moved onto the current rules too.' : ''}
          </p>
        }
        confirmLabel="Re-score"
        busy={busy}
        error={error}
        onConfirm={() => void run()}
        onCancel={() => {
          setConfirming(false);
          setError(null);
        }}
      />
    </div>
  );
}
