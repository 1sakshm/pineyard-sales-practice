'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Plus, Trash2, Undo2 } from 'lucide-react';
import { Button, Checkbox, Input, Select, Textarea } from '@/components/ui/primitives';
import type { CriterionType } from '@/lib/practice/types';
import {
  LIMITS,
  blankCriterion,
  moveCriterion,
  newUid,
  questionLint,
  scoreMath,
  type DraftCriterion,
  type DraftErrors,
} from './persona-draft';

/**
 * The persona's scorecard as editable rows: question, answer type, weight
 * 1–5, must-pass, and the two things the AI reads beside the question — when
 * the point applies at all, and what counts as a yes.
 *
 * - Rows are keyed by a stable `uid`, never their index (B24): removing row 2
 *   must not hand row 3's error, label or focus to the row that slides up.
 * - Must-pass is offered only on a yes/no question: a 0–10 answer has no
 *   "missed" to fail on, and switching a row to 0–10 clears it.
 * - An unconditional point read as "not answered" scores **no** (rules v2), so
 *   "Only applies sometimes" is the only way a point may come back N/A — and it
 *   then has to say when it applies.
 * - Errors are wired to their field with `aria-describedby`; the one live
 *   announcement is the form's summary, not up to thirty row alerts.
 */
export function CriteriaEditor({
  criteria,
  onChange,
  errors,
  passScore,
  readOnly = false,
}: {
  criteria: DraftCriterion[];
  onChange: (next: DraftCriterion[]) => void;
  errors: DraftErrors;
  /** For the per-point share of the score. */
  passScore?: number;
  readOnly?: boolean;
}) {
  const base = useId();
  const inputs = useRef(new Map<string, HTMLInputElement>());
  const addButton = useRef<HTMLButtonElement>(null);
  const [focusUid, setFocusUid] = useState<string | 'add' | null>(null);
  const [removed, setRemoved] = useState<{ row: DraftCriterion; index: number } | null>(null);
  const [open, setOpen] = useState<Set<string>>(() => new Set());

  // Rows from older callers may arrive without a uid; the form gives them one
  // on load, and this fallback keeps the editor usable on its own.
  const rows = criteria.map((c, i) => ({ c, uid: c.uid ?? `i${i}` }));
  const math = scoreMath(criteria, passScore ?? 0);

  useEffect(() => {
    if (focusUid === null) return;
    if (focusUid === 'add') addButton.current?.focus();
    else inputs.current.get(focusUid)?.focus();
    setFocusUid(null);
  }, [focusUid, criteria]);

  const set = (index: number, patch: Partial<DraftCriterion>) =>
    onChange(criteria.map((c, i) => (i === index ? { ...c, ...patch } : c)));

  const remove = (index: number) => {
    const row = criteria[index];
    const next = criteria.filter((_, i) => i !== index);
    onChange(next);
    setRemoved({ row: { ...row, uid: row.uid ?? newUid() }, index });
    const neighbour = next[index] ?? next[index - 1];
    setFocusUid(neighbour?.uid ?? 'add');
  };

  const undo = () => {
    if (!removed) return;
    const next = criteria.slice();
    next.splice(Math.min(removed.index, next.length), 0, removed.row);
    onChange(next);
    setFocusUid(removed.row.uid ?? null);
    setRemoved(null);
  };

  const move = (index: number, by: -1 | 1) => {
    onChange(moveCriterion(criteria, index, by));
    const uid = criteria[index]?.uid;
    if (uid) setFocusUid(uid);
  };

  const toggleOpen = (uid: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(uid)) next.delete(uid);
      else next.add(uid);
      return next;
    });

  return (
    <div>
      {rows.length === 0 ? (
        <p className="py-3 text-[13px] text-[var(--text-faint)]">No scorecard points yet.</p>
      ) : (
        <ol className="divide-y divide-[var(--border)]">
          {rows.map(({ c: criterion, uid }, index) => {
            const id = `${base}-${uid}`;
            const qError = errors[`criteria.${index}.question`];
            const fatalError = errors[`criteria.${index}.fatal`];
            const whenError = errors[`criteria.${index}.appliesWhen`];
            const lint = questionLint(criterion.question, criterion.type);
            const conditional = typeof criterion.appliesWhen === 'string';
            const detailsOpen = open.has(uid) || Boolean(criterion.guidance?.trim() || criterion.modelAnswer?.trim());
            const describedBy = [qError ? `${id}-qe` : null, lint ? `${id}-lint` : null, `${id}-qn`]
              .filter(Boolean)
              .join(' ');
            const share = math.shares[index];
            return (
              <li key={uid} className="py-3" data-testid="criterion-row">
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <label htmlFor={`${id}-q`} className="block text-[12px] font-medium text-[var(--text-muted)]">
                    Point {index + 1}
                    {share !== undefined && math.totalWeight > 0 ? (
                      <span className="ml-1.5 font-normal text-[var(--text-faint)]">
                        · worth {Math.round(share)} of 100
                      </span>
                    ) : null}
                  </label>
                  {!readOnly ? (
                    <span className="flex items-center gap-0.5">
                      <button
                        type="button"
                        onClick={() => move(index, -1)}
                        disabled={index === 0}
                        className="flex h-7 w-7 items-center justify-center rounded-[var(--radius)] text-[var(--text-muted)] hover:bg-[var(--surface-hover)] disabled:opacity-35"
                        aria-label={`Move point ${index + 1} up`}
                      >
                        <ArrowUp size={14} aria-hidden />
                      </button>
                      <button
                        type="button"
                        onClick={() => move(index, 1)}
                        disabled={index === rows.length - 1}
                        className="flex h-7 w-7 items-center justify-center rounded-[var(--radius)] text-[var(--text-muted)] hover:bg-[var(--surface-hover)] disabled:opacity-35"
                        aria-label={`Move point ${index + 1} down`}
                      >
                        <ArrowDown size={14} aria-hidden />
                      </button>
                    </span>
                  ) : null}
                </div>
                <Input
                  id={`${id}-q`}
                  data-field={`criteria.${index}.question`}
                  ref={(node) => {
                    if (node) inputs.current.set(uid, node);
                    else inputs.current.delete(uid);
                  }}
                  value={criterion.question}
                  maxLength={LIMITS.question}
                  disabled={readOnly}
                  aria-invalid={qError ? true : undefined}
                  aria-describedby={describedBy}
                  onChange={(event) => set(index, { question: event.target.value })}
                  placeholder="Did the agent ask about budget?"
                />
                <div className="mt-1 flex items-start justify-between gap-3">
                  <div>
                    {qError ? (
                      <p id={`${id}-qe`} className="text-[12.5px] text-[var(--danger)]">
                        {qError}
                      </p>
                    ) : null}
                    {lint ? (
                      <p id={`${id}-lint`} className="text-[12px] text-[var(--warning)]">
                        {lint}
                      </p>
                    ) : null}
                  </div>
                  <span id={`${id}-qn`} className="shrink-0 text-[11.5px] tabular-nums text-[var(--text-faint)]">
                    {criterion.question.length}/{LIMITS.question}
                  </span>
                </div>

                <div className="mt-2 flex flex-wrap items-end gap-3">
                  <label className="flex flex-col gap-1 text-[12px] font-medium text-[var(--text-muted)]">
                    Answer
                    <Select
                      value={criterion.type}
                      disabled={readOnly}
                      className="w-[150px]"
                      onChange={(event) => {
                        const type = event.target.value as CriterionType;
                        set(index, { type, fatal: type === 'yes_no' ? criterion.fatal : false });
                      }}
                    >
                      <option value="yes_no">Yes / No</option>
                      <option value="scale_0_10">0–10 scale</option>
                    </Select>
                  </label>
                  <label className="flex flex-col gap-1 text-[12px] font-medium text-[var(--text-muted)]">
                    Weight
                    <Select
                      value={String(criterion.weight)}
                      disabled={readOnly}
                      className="w-[90px]"
                      onChange={(event) => set(index, { weight: Number(event.target.value) })}
                    >
                      {[1, 2, 3, 4, 5].map((w) => (
                        <option key={w} value={w}>
                          {w}
                        </option>
                      ))}
                    </Select>
                  </label>
                  {criterion.type === 'yes_no' ? (
                    <label className="flex h-9 items-center gap-2 text-[13px]">
                      <Checkbox
                        checked={criterion.fatal}
                        data-field={`criteria.${index}.fatal`}
                        disabled={readOnly}
                        aria-describedby={fatalError ? `${id}-fe` : undefined}
                        onChange={(event) => set(index, { fatal: event.target.checked })}
                      />
                      Must-pass
                      <span className="text-[12px] text-[var(--text-faint)]">(a “No” makes the score 0)</span>
                    </label>
                  ) : null}
                  <label className="flex h-9 items-center gap-2 text-[13px]">
                    <Checkbox
                      checked={conditional}
                      disabled={readOnly}
                      onChange={(event) => set(index, { appliesWhen: event.target.checked ? '' : null })}
                    />
                    Only applies sometimes
                  </label>
                  {!readOnly ? (
                    <Button
                      type="button"
                      variant="ghost"
                      className="ml-auto"
                      aria-label={`Remove point ${index + 1}`}
                      onClick={() => remove(index)}
                    >
                      <Trash2 size={14} aria-hidden />
                      Remove
                    </Button>
                  ) : null}
                </div>
                {fatalError ? (
                  <p id={`${id}-fe`} className="mt-1 text-[12.5px] text-[var(--danger)]">
                    {fatalError}
                  </p>
                ) : null}

                {conditional ? (
                  <div className="mt-2">
                    <label htmlFor={`${id}-when`} className="mb-1 block text-[12px] font-medium text-[var(--text-muted)]">
                      Applies only when…
                    </label>
                    <Input
                      id={`${id}-when`}
                      data-field={`criteria.${index}.appliesWhen`}
                      value={criterion.appliesWhen ?? ''}
                      maxLength={LIMITS.appliesWhen}
                      disabled={readOnly}
                      placeholder="the customer raises price"
                      aria-invalid={whenError ? true : undefined}
                      aria-describedby={`${id}-whenhelp${whenError ? ` ${id}-whene` : ''}`}
                      onChange={(event) => set(index, { appliesWhen: event.target.value })}
                    />
                    <p id={`${id}-whenhelp`} className="mt-1 text-[12px] text-[var(--text-faint)]">
                      When this does not happen in the call, the point is left out instead of scored “No”. ·{' '}
                      <span className="tabular-nums">
                        {(criterion.appliesWhen ?? '').length}/{LIMITS.appliesWhen}
                      </span>
                    </p>
                    {whenError ? (
                      <p id={`${id}-whene`} className="mt-1 text-[12.5px] text-[var(--danger)]">
                        {whenError}
                      </p>
                    ) : null}
                  </div>
                ) : null}

                <button
                  type="button"
                  aria-expanded={detailsOpen}
                  aria-controls={`${id}-more`}
                  onClick={() => toggleOpen(uid)}
                  className="mt-2 inline-flex items-center gap-1 text-[12px] text-[var(--text-muted)] hover:text-[var(--text)]"
                >
                  {detailsOpen ? <ChevronDown size={13} aria-hidden /> : <ChevronRight size={13} aria-hidden />}
                  What counts as yes{criterion.guidance?.trim() ? ' · set' : ''}
                </button>
                <div id={`${id}-more`} hidden={!detailsOpen} className="mt-2 flex flex-col gap-3">
                  <div>
                    <label htmlFor={`${id}-g`} className="mb-1 block text-[12px] font-medium text-[var(--text-muted)]">
                      What counts as yes <span className="font-normal text-[var(--text-faint)]">(the AI reads this)</span>
                    </label>
                    <Textarea
                      id={`${id}-g`}
                      rows={2}
                      value={criterion.guidance ?? ''}
                      maxLength={LIMITS.guidance}
                      disabled={readOnly}
                      placeholder="Yes if the agent asks for a number or a range. Asking “is budget a concern?” is not enough."
                      aria-describedby={`${id}-gn`}
                      onChange={(event) => set(index, { guidance: event.target.value })}
                    />
                    <p id={`${id}-gn`} className="mt-1 text-right text-[11.5px] tabular-nums text-[var(--text-faint)]">
                      {(criterion.guidance ?? '').length}/{LIMITS.guidance}
                    </p>
                  </div>
                  <div>
                    <label htmlFor={`${id}-m`} className="mb-1 block text-[12px] font-medium text-[var(--text-muted)]">
                      Model answer{' '}
                      <span className="font-normal text-[var(--text-faint)]">(for coaching; not scored, no new version)</span>
                    </label>
                    <Textarea
                      id={`${id}-m`}
                      rows={2}
                      value={criterion.modelAnswer ?? ''}
                      maxLength={LIMITS.modelAnswer}
                      disabled={readOnly}
                      placeholder="“Before I share pricing, roughly what budget have you set aside for this?”"
                      aria-describedby={`${id}-mn`}
                      onChange={(event) => set(index, { modelAnswer: event.target.value })}
                    />
                    <p id={`${id}-mn`} className="mt-1 text-right text-[11.5px] tabular-nums text-[var(--text-faint)]">
                      {(criterion.modelAnswer ?? '').length}/{LIMITS.modelAnswer}
                    </p>
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      )}

      {removed ? (
        <p role="status" className="mt-2 flex items-center gap-2 text-[12.5px] text-[var(--text-muted)]">
          Removed “{removed.row.question.trim() || 'an empty point'}”.
          <button
            type="button"
            onClick={undo}
            className="inline-flex items-center gap-1 font-medium text-[var(--accent)] hover:underline"
          >
            <Undo2 size={13} aria-hidden />
            Undo
          </button>
        </p>
      ) : null}
      {errors.criteria ? <p className="mt-1 text-[12.5px] text-[var(--danger)]">{errors.criteria}</p> : null}
      {!readOnly && criteria.length < LIMITS.maxCriteria ? (
        <Button
          ref={addButton}
          data-field="criteria"
          type="button"
          className="mt-2"
          onClick={() => {
            const row = blankCriterion();
            onChange([...criteria, row]);
            setRemoved(null);
            setFocusUid(row.uid ?? null);
          }}
        >
          <Plus size={14} aria-hidden />
          Add point
        </Button>
      ) : null}
    </div>
  );
}
