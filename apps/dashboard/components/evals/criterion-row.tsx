'use client';

import { useId, useState } from 'react';
import { MessageSquareQuote, PencilLine } from 'lucide-react';
import { Button, Select, Textarea } from '@/components/ui/primitives';
import { FormError } from '@/components/agents/form-modal';
import { AnswerChip, Pill } from './score';
import { answerLabel } from '@/lib/evals/format';
import type { Answer, CriterionResult, Evidence } from '@/lib/evals/types';

/**
 * One question on a scored call: the answer, why, the proof, and (for an
 * admin) the means to change it.
 *
 * The override is inline rather than in a dialog. A reviewer changes an answer
 * while reading the reason and the evidence beside it, and a modal would hide
 * both at the moment they matter.
 */

const SPEAKER: Record<string, string> = { agent: 'Agent', user: 'Caller' };

function EvidenceChip({
  evidence,
  linked,
  active,
  onOpen,
}: {
  evidence: Evidence;
  linked: boolean;
  active: boolean;
  onOpen: () => void;
}) {
  const speaker = SPEAKER[evidence.role] ?? 'Speaker';
  const body = (
    <>
      <MessageSquareQuote size={13} aria-hidden className="mt-px shrink-0 text-[var(--text-faint)]" />
      <span className="min-w-0">
        <span className="font-medium text-[var(--text-muted)]">{speaker}: </span>
        <span className="text-[var(--text)]">&ldquo;{evidence.quote}&rdquo;</span>
      </span>
    </>
  );

  if (!linked) {
    return (
      <span
        title="This quote could not be found in the transcript"
        className="inline-flex max-w-full items-start gap-1.5 rounded-[var(--radius)] border border-dashed border-[var(--border-strong)] px-2 py-1 text-left text-[12px]"
      >
        {body}
      </span>
    );
  }

  return (
    <button
      type="button"
      onClick={onOpen}
      aria-pressed={active}
      aria-label={`Show in transcript: ${speaker} said "${evidence.quote}"`}
      className={`inline-flex max-w-full items-start gap-1.5 rounded-[var(--radius)] border px-2 py-1 text-left text-[12px] transition-colors ${
        active
          ? 'border-[var(--accent)] bg-[color-mix(in_srgb,var(--accent)_8%,transparent)]'
          : 'border-[var(--border-strong)] bg-[var(--bg)] hover:border-[var(--accent)] hover:bg-[var(--surface)]'
      }`}
    >
      {body}
    </button>
  );
}

/** The longest reviewer note the API accepts. */
const NOTE_MAX = 500;

/**
 * A scale answer the API will take: a whole number from 0 to 10, or N/A. A
 * stored answer outside that (a model that wrote 7.5) opens the picker on the
 * nearest whole step, so the select shows what Save would send.
 */
function pickableAnswer(answer: Answer, type: CriterionResult['type']): Answer {
  if (type !== 'scale_0_10' || typeof answer !== 'number') return answer;
  if (!Number.isFinite(answer)) return 0;
  return Math.min(10, Math.max(0, Math.round(answer)));
}

function validScaleAnswer(answer: Answer): boolean {
  return answer === 'na' || (typeof answer === 'number' && Number.isInteger(answer) && answer >= 0 && answer <= 10);
}

function AnswerPicker({
  type,
  value,
  onChange,
  labelId,
}: {
  type: CriterionResult['type'];
  value: Answer;
  onChange: (next: Answer) => void;
  labelId: string;
}) {
  if (type === 'scale_0_10') {
    return (
      <Select
        aria-labelledby={labelId}
        value={String(value)}
        onChange={(event) => onChange(event.target.value === 'na' ? 'na' : Number(event.target.value))}
        className="w-[150px]"
      >
        {Array.from({ length: 11 }, (_, n) => (
          <option key={n} value={n}>
            {n} out of 10
          </option>
        ))}
        <option value="na">Not applicable</option>
      </Select>
    );
  }

  const options: { value: Answer; label: string }[] = [
    { value: 'yes', label: 'Yes' },
    { value: 'no', label: 'No' },
    { value: 'na', label: 'N/A' },
  ];
  return (
    <div
      role="radiogroup"
      aria-labelledby={labelId}
      className="inline-flex rounded-[var(--radius)] border border-[var(--border-control)] p-0.5"
    >
      {options.map((option) => {
        const checked = value === option.value;
        return (
          <button
            key={String(option.value)}
            type="button"
            role="radio"
            aria-checked={checked}
            onClick={() => onChange(option.value)}
            className={`h-7 min-w-[48px] rounded-[5px] px-2.5 text-[12.5px] transition-colors ${
              checked
                ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                : 'text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]'
            }`}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

export function CriterionRow({
  result,
  evidenceLines,
  activeEvidence,
  onEvidence,
  canOverride,
  reviewer,
  onOverride,
}: {
  result: CriterionResult;
  /** The transcript line each evidence item quotes, or null when not found. */
  evidenceLines: (number | null)[];
  /** `${key}:${index}` of the evidence currently shown, if it is one of these. */
  activeEvidence: string | null;
  onEvidence: (evidenceIndex: number) => void;
  canOverride: boolean;
  reviewer: string | null;
  /** Resolves on success; rejects with the sentence to show. */
  onOverride: (answer: Answer, note: string) => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Answer>(result.answer);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const labelId = useId();
  const noteId = useId();

  const open = () => {
    setDraft(pickableAnswer(result.answer, result.type));
    setNote((result.reviewer_note ?? '').slice(0, NOTE_MAX));
    setError(null);
    setEditing(true);
  };

  const save = async () => {
    if (result.type === 'scale_0_10' && !validScaleAnswer(draft)) {
      setError('Choose a whole number from 0 to 10, or Not applicable.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onOverride(draft, note.trim());
      setEditing(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The answer could not be changed.');
    } finally {
      setSaving(false);
    }
  };

  const unchanged = draft === result.answer && note.trim() === (result.reviewer_note ?? '').trim();

  return (
    <li className="px-4 py-3.5" data-criterion={result.key}>
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-[13.5px] leading-snug font-medium">{result.question}</p>
          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px] text-[var(--text-faint)]">
            <span>Weight {result.weight}</span>
            {result.fatal ? <Pill tone="negative">Must-pass</Pill> : null}
          </p>
        </div>
        <AnswerChip answer={result.answer} type={result.type} />
      </div>

      {result.reason ? (
        <p className="mt-2 text-[13px] leading-[1.55] text-[var(--text-muted)]">{result.reason}</p>
      ) : null}

      {result.evidence.length > 0 ? (
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          {result.evidence.map((evidence, index) => (
            <EvidenceChip
              key={index}
              evidence={evidence}
              linked={evidenceLines[index] !== null && evidenceLines[index] !== undefined}
              active={activeEvidence === `${result.key}:${index}`}
              onOpen={() => onEvidence(index)}
            />
          ))}
        </div>
      ) : null}

      {result.overridden ? (
        <div className="mt-2.5 rounded-[var(--radius)] bg-[var(--surface)] px-3 py-2 text-[12px] text-[var(--text-muted)]">
          <p>
            AI said <span className="font-medium text-[var(--text)]">{answerLabel(result.ai_answer, result.type)}</span>
            {' · '}changed by <span className="font-medium text-[var(--text)]">{reviewer ?? 'your team'}</span>
          </p>
          {result.reviewer_note ? <p className="mt-1 text-[var(--text)]">&ldquo;{result.reviewer_note}&rdquo;</p> : null}
        </div>
      ) : null}

      {canOverride && !editing ? (
        <button
          type="button"
          onClick={open}
          className="mt-2 inline-flex items-center gap-1.5 rounded-[var(--radius)] px-1.5 py-1 text-[12.5px] text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
        >
          <PencilLine size={13} aria-hidden />
          Change answer
        </button>
      ) : null}

      {editing ? (
        <div className="mt-3 rounded-[var(--radius)] border border-[var(--border-strong)] p-3">
          <p id={labelId} className="mb-2 text-[12px] font-medium text-[var(--text-muted)]">
            Correct answer
          </p>
          <AnswerPicker type={result.type} value={draft} onChange={setDraft} labelId={labelId} />
          <label htmlFor={noteId} className="mt-3 mb-1.5 block text-[12px] font-medium text-[var(--text-muted)]">
            Note for the team <span className="font-normal text-[var(--text-faint)]">(optional)</span>
          </label>
          <Textarea
            id={noteId}
            rows={2}
            maxLength={NOTE_MAX}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder="Why the answer is different"
          />
          <FormError>{error}</FormError>
          <div className="mt-3 flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setEditing(false)} disabled={saving}>
              Cancel
            </Button>
            <Button type="button" variant="primary" loading={saving} disabled={unchanged} onClick={() => void save()}>
              Save answer
            </Button>
          </div>
        </div>
      ) : null}
    </li>
  );
}
