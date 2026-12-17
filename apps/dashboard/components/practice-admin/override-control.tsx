'use client';

import { useId, useState } from 'react';
import { Pencil, Undo2 } from 'lucide-react';
import { Button, Textarea } from '@/components/ui/primitives';
import { answerLabel } from '@/lib/evals/format';
import { answerChoices, sameAnswer } from '@/lib/practice/calls';
import { formatDate } from '@/lib/practice/format';
import { usePracticeApi } from '@/lib/practice/api';
import type { Answer, AnsweredCriterion, CallDetail } from '@/lib/practice/types';
import { practiceMessage } from './states';

/**
 * A lead's correction of one scorecard answer (bigger bet "Score override",
 * PRD C11). The AI's own answer is kept beside it and said in words ("AI
 * said No"), the score is recomputed by the server, and the change can be
 * undone. N/A is offered only on a conditional point, a 0–10 answer only on a
 * 0–10 point — the server refuses anything else, and the control never offers
 * what it would refuse.
 *
 * The call comes back whole from every write; the page swaps it in, so the
 * score, the pass mark and "Reviewed by" all move together.
 */

const NOTE_MAX = 500;

export function OverrideControl({
  callId,
  criterion,
  enabled,
  onChanged,
}: {
  callId: string;
  criterion: AnsweredCriterion;
  /** Scored calls only. */
  enabled: boolean;
  onChanged: (call: CallDetail) => void;
}) {
  const api = usePracticeApi();
  const groupId = useId();
  const noteId = useId();
  const [open, setOpen] = useState(false);
  const aiAnswer = criterion.aiAnswer ?? criterion.answer;
  const [choice, setChoice] = useState<Answer>(criterion.answer);
  const [note, setNote] = useState(criterion.override?.note ?? '');
  const [busy, setBusy] = useState<'save' | 'revert' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const override = criterion.override ?? null;
  const choices = answerChoices(criterion);

  const save = async () => {
    setBusy('save');
    setError(null);
    try {
      const trimmed = note.trim();
      onChanged(await api.overrideCriterion(callId, criterion.key, { answer: choice, ...(trimmed ? { note: trimmed } : {}) }));
      setOpen(false);
    } catch (err) {
      setError(practiceMessage(err, 'The answer could not be changed. Try again.'));
    } finally {
      setBusy(null);
    }
  };

  const revert = async () => {
    setBusy('revert');
    setError(null);
    try {
      onChanged(await api.revertOverride(callId, criterion.key));
    } catch (err) {
      setError(practiceMessage(err, "The AI's answer could not be restored. Try again."));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="mt-1.5 text-[12px]">
      {override ? (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[var(--text-muted)]">
          <span>
            Changed from <span className="font-medium text-[var(--text)]">{answerLabel(aiAnswer, criterion.type)}</span> (AI)
            by {override.byEmail} · {formatDate(override.at)}
          </span>
          {enabled ? (
            <button
              type="button"
              onClick={() => void revert()}
              disabled={busy !== null}
              className="inline-flex items-center gap-1 rounded-[var(--radius)] px-1 text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)] disabled:opacity-60"
            >
              <Undo2 size={12} aria-hidden />
              {busy === 'revert' ? 'Restoring…' : "Restore AI's answer"}
            </button>
          ) : null}
          {override.note ? <p className="w-full text-[var(--text)]">“{override.note}”</p> : null}
        </div>
      ) : null}

      {enabled && !open ? (
        <button
          type="button"
          onClick={() => {
            setChoice(criterion.answer);
            setNote(override?.note ?? '');
            setError(null);
            setOpen(true);
          }}
          className="mt-0.5 inline-flex items-center gap-1 rounded-[var(--radius)] px-1 text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
          aria-label={`Change the answer to “${criterion.question}”`}
        >
          <Pencil size={12} aria-hidden />
          Change answer
        </button>
      ) : null}

      {open ? (
        <div className="mt-2 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-3">
          <p id={groupId} className="mb-1.5 font-medium text-[var(--text-muted)]">
            The right answer
          </p>
          <div role="radiogroup" aria-labelledby={groupId} className="flex flex-wrap gap-1">
            {choices.map((value) => {
              const picked = sameAnswer(choice, value);
              return (
                <button
                  key={String(value)}
                  type="button"
                  role="radio"
                  aria-checked={picked}
                  onClick={() => setChoice(value)}
                  className={`h-7 min-w-[34px] rounded-[var(--radius)] border px-2 text-[12.5px] tabular-nums focus-visible:outline-2 focus-visible:outline-[var(--accent)] ${
                    picked
                      ? 'border-[var(--text)] bg-[var(--text)] text-[var(--bg)]'
                      : 'border-[var(--border-control)] bg-[var(--bg)] hover:bg-[var(--surface-hover)]'
                  }`}
                >
                  {answerLabel(value, criterion.type)}
                  {sameAnswer(value, aiAnswer) ? <span className="sr-only"> (the AI&apos;s answer)</span> : null}
                </button>
              );
            })}
          </div>
          <label htmlFor={noteId} className="mt-2.5 mb-1 block font-medium text-[var(--text-muted)]">
            Why (optional)
          </label>
          <Textarea
            id={noteId}
            rows={2}
            maxLength={NOTE_MAX}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder="What the AI missed"
          />
          <p className="mt-1 text-right text-[11.5px] text-[var(--text-faint)] tabular-nums">
            {note.length}/{NOTE_MAX}
          </p>
          <div className="mt-1 flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setOpen(false)} disabled={busy !== null}>
              Cancel
            </Button>
            <Button
              variant="primary"
              onClick={() => void save()}
              loading={busy === 'save'}
              disabled={sameAnswer(choice, criterion.answer) && (note.trim() === (override?.note ?? '').trim())}
            >
              Save answer
            </Button>
          </div>
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="mt-1 text-[12px] text-[var(--danger)]">
          {error}
        </p>
      ) : null}
    </div>
  );
}
