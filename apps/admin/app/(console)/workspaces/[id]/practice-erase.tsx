'use client';

import { useRouter } from 'next/navigation';
import { useId, useState, type FormEvent } from 'react';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Button, Input } from '@/components/ui/primitives';
import { erasePracticeAgent } from './practice-actions';

/** What the operator types to arm the erase. */
export const ERASE_WORD = 'ERASE';

/**
 * Acting on a data-erasure request for a sales agent (S21).
 *
 * The staff API serves the erase but no list of a workspace's agents, so the
 * agent is named by id — the one on the "Agent removed" row of the activity
 * log (its target id). A typo erases
 * nothing: the API answers 404 for an id that is not this workspace's agent,
 * and 409 for one still on a team, and either sentence is shown as it is.
 *
 * Erasing cannot be undone, so it takes a typed word.
 */
export function PracticeEraseAgent({ workspaceId }: { workspaceId: string }) {
  const router = useRouter();
  const inputId = useId();
  const hintId = `${inputId}-hint`;
  const [agentId, setAgentId] = useState('');
  const [confirming, setConfirming] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  function submit(event: FormEvent) {
    event.preventDefault();
    setNote(null);
    const id = agentId.trim();
    if (!id) {
      setError('Enter the sales agent’s id.');
      return;
    }
    setError(null);
    setConfirming(id);
  }

  async function erase(id: string) {
    setBusy(true);
    setError(null);
    try {
      const result = await erasePracticeAgent(workspaceId, id);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setConfirming(null);
      setAgentId('');
      setNote(result.message);
      router.refresh();
    } catch {
      setError('The request failed before the API answered, so nothing is known to be erased. Check the activity log before trying again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={submit}
      noValidate
      className="space-y-2 rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] p-4 text-[13px]"
    >
      <label htmlFor={inputId} className="block font-medium">
        Erase a removed sales agent&rsquo;s data
      </label>
      <p id={hintId} className="text-[12.5px] text-[var(--text-muted)]">
        For a data-erasure request. Their email and name are replaced, and the transcripts and
        quotes of every call they made are deleted; the scores stay in the workspace&rsquo;s
        figures. The agent must have been removed from their team first. Their id is on the
        &ldquo;Agent removed&rdquo; row of the activity log below.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          id={inputId}
          value={agentId}
          onChange={(event) => {
            setAgentId(event.target.value);
            setError(null);
            setNote(null);
          }}
          placeholder="Sales agent id"
          autoComplete="off"
          spellCheck={false}
          maxLength={200}
          aria-describedby={hintId}
          aria-invalid={error && confirming === null ? true : undefined}
          className="w-[280px] font-mono text-[12.5px]"
        />
        <Button type="submit" size="sm" variant="danger" disabled={busy}>
          Erase…
        </Button>
      </div>
      {error && confirming === null ? (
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
        open={confirming !== null}
        title="Erase this agent’s data"
        consequence={
          <>
            The sales agent <code className="text-[12px]">{confirming}</code> loses their email,
            name and every transcript and quote. This cannot be undone.
          </>
        }
        detail={
          <p className="text-[12.5px] text-[var(--text-muted)]">
            Their scores stay. To practise again they would have to be added again by email.
          </p>
        }
        confirmLabel="Erase"
        confirmWord={ERASE_WORD}
        destructive
        busy={busy}
        error={error}
        onConfirm={(typed) => {
          if (typed !== ERASE_WORD || confirming === null) return;
          void erase(confirming);
        }}
        onCancel={() => {
          setConfirming(null);
          setError(null);
        }}
      />
    </form>
  );
}
