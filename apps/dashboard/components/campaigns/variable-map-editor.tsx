'use client';

import { useState } from 'react';
import { Plus, X } from 'lucide-react';
import { MonoChip } from '@/components/agents/panel';
import {
  MAX_VARIABLE_MAP_ROWS,
  addVariableMapRow,
  removeVariableMapRow,
  setVariableMapRow,
  type VariableMapRow,
} from '@/lib/campaigns/variable-map';

/**
 * The manual mapping between an uploaded column and an agent variable.
 *
 * The CSV importer writes this map on upload, from the column mapper. This is
 * how it is changed **without** re-uploading a file — which matters because
 * the map is the one setting an operator routinely gets slightly wrong on the
 * first pass, and re-uploading a spreadsheet to correct one variable name is
 * not a correction, it is a re-import.
 *
 * **Rows with two halves, and the halves are not symmetrical.** The left is
 * the uploaded column heading: free text, because a heading with a space or a
 * currency sign in it is not an error, and matched lower-cased because that is
 * how the importer stored it. The right is an agent variable: the platform
 * interpolates it by name, so it has a grammar, and it is offered as a select
 * over what the agent's prompt actually refers to — with free text beside it,
 * because the agent mirror is a snapshot and an operator whose prompt is ahead
 * of the last sync must not be locked out of naming a variable that exists.
 */

/**
 * The select value that reveals the free-text box.
 *
 * A CONTROL, never a value. It happens to satisfy the platform's
 * variable-name grammar, so a row left holding it would validate and save —
 * the agent would be handed a variable named after this component's
 * internals. Choosing it therefore clears the row's variable and records the
 * choice in this component's own state instead, which is also the honest
 * description of a row whose target has not been named yet.
 */
export const OTHER_VARIABLE = '__other__';

const controlClass =
  'h-9 w-full rounded-[var(--radius)] border border-[var(--border-control)] bg-[var(--bg)] px-2.5 text-[13.5px] focus:border-[var(--accent)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-60';

export function VariableMapEditor({
  rows,
  onChange,
  declared,
  disabled,
  issues,
}: {
  rows: VariableMapRow[];
  onChange: (next: VariableMapRow[]) => void;
  /**
   * The variable names the agent's prompt refers to. `null` when they are not
   * known — no agent chosen, the request failed, or an API that predates the
   * field — and every row then falls back to free text rather than offering an
   * empty select, which is a dead end.
   */
  declared: string[] | null;
  disabled: boolean;
  /** Row id → what is wrong with it, from `variableMapIssues`. */
  issues: Record<string, string>;
}) {
  /**
   * The rows whose target is being typed rather than picked.
   *
   * Component state rather than a value in the row, because "I am naming this
   * one myself" is a fact about the editor and not about the mapping. Kept
   * across re-renders so the box does not vanish mid-word, and never
   * persisted: a saved map has no such state, and reopening the form on a
   * variable the agent declares should show the list.
   */
  const [typing, setTyping] = useState<ReadonlySet<string>>(() => new Set());

  if (disabled) return <ReadOnlyRows rows={rows} />;

  const atCap = rows.length >= MAX_VARIABLE_MAP_ROWS;

  const setTypingFor = (id: string, on: boolean) =>
    setTyping((current) => {
      const next = new Set(current);
      if (on) next.add(id);
      else next.delete(id);

      return next;
    });

  return (
    <div className="flex flex-col gap-2 py-1.5">
      <ul className="flex flex-col gap-2">
        {rows.map((row, index) => (
          <MappingRow
            key={row.id}
            row={row}
            index={index}
            declared={declared}
            issue={issues[row.id] ?? null}
            typing={typing.has(row.id)}
            onTyping={(on) => setTypingFor(row.id, on)}
            onChange={(patch) => onChange(setVariableMapRow(rows, row.id, patch))}
            onRemove={() => {
              setTypingFor(row.id, false);
              onChange(removeVariableMapRow(rows, row.id));
            }}
          />
        ))}
      </ul>

      <div>
        <button
          type="button"
          disabled={atCap}
          onClick={() => onChange(addVariableMapRow(rows))}
          className="inline-flex items-center gap-1.5 rounded-[var(--radius)] border border-[var(--border-control)] px-2.5 py-1.5 text-[12.5px] hover:bg-[var(--surface)] disabled:cursor-not-allowed disabled:opacity-60"
        >
          <Plus size={14} aria-hidden />
          Add a mapping
        </button>
        {atCap ? (
          <p className="mt-1.5 text-[12.5px] text-[var(--text-faint)]">
            {MAX_VARIABLE_MAP_ROWS} mappings is the most this editor holds. Upload a CSV from the
            Contacts tab to map a wider spreadsheet in one pass.
          </p>
        ) : null}
      </div>
    </div>
  );
}

function MappingRow({
  row,
  index,
  declared,
  issue,
  typing,
  onTyping,
  onChange,
  onRemove,
}: {
  row: VariableMapRow;
  index: number;
  declared: string[] | null;
  issue: string | null;
  typing: boolean;
  onTyping: (on: boolean) => void;
  onChange: (patch: Partial<Omit<VariableMapRow, 'id'>>) => void;
  onRemove: () => void;
}) {
  /**
   * The options, and why the stored value is always one of them.
   *
   * A variable the agent no longer declares — a prompt edited since, an agent
   * swapped — is still shown and still selected. Dropped from the list, the
   * select would fall back to its first option and silently rewrite a working
   * mapping to a variable nobody chose. The sentinel is filtered out in case a
   * stored map somehow carries it, so it can never appear twice.
   */
  const options =
    declared === null
      ? null
      : [...new Set([...declared, row.variable].filter(Boolean))].filter(
          (name) => name !== OTHER_VARIABLE,
        );

  // No list to pick from means the box is the only control there can be.
  const showFreeText = options === null || typing;

  const columnId = `vm-column-${row.id}`;
  const variableId = `vm-variable-${row.id}`;
  const selectId = `${variableId}-select`;
  const issueId = `vm-issue-${row.id}`;

  /**
   * One name per control, always.
   *
   * While a name is being typed there are two controls in this half of the row
   * — the list, still there so going back is one click rather than a deleted
   * row, and the box. They must not share an accessible name: a screen reader
   * announcing "Agent variable 1" twice gives no way to tell which is which,
   * and it made the two indistinguishable to this component's own tests.
   */
  const primaryId = options === null ? variableId : selectId;

  return (
    <li className="flex flex-col gap-1">
      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1">
          <label htmlFor={columnId} className="mb-1 block text-[12px] text-[var(--text-muted)]">
            Uploaded column {index + 1}
          </label>
          <input
            id={columnId}
            value={row.column}
            maxLength={200}
            aria-invalid={issue ? true : undefined}
            aria-describedby={issue ? issueId : undefined}
            onChange={(event) => onChange({ column: event.target.value })}
            className={controlClass}
          />
        </div>

        <span aria-hidden className="pb-2 text-[var(--text-faint)]">
          →
        </span>

        <div className="min-w-0 flex-1">
          <label htmlFor={primaryId} className="mb-1 block text-[12px] text-[var(--text-muted)]">
            {options === null ? `Variable name ${index + 1}` : `Agent variable ${index + 1}`}
          </label>

          {/* Both, when the operator chose "something else": the select keeps
              its place so they can go back to the list without deleting the
              row. */}
          {options !== null ? (
            <select
              id={selectId}
              value={typing ? OTHER_VARIABLE : row.variable}
              onChange={(event) => {
                const chosen = event.target.value;
                onTyping(chosen === OTHER_VARIABLE);
                // Cleared, not set to the sentinel: the row's variable has not
                // been named yet, and that is exactly what empty means.
                onChange({ variable: chosen === OTHER_VARIABLE ? '' : chosen });
              }}
              className={controlClass}
            >
              <option value="">Choose a variable…</option>
              {options.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
              <option value={OTHER_VARIABLE}>Something else…</option>
            </select>
          ) : null}

          {showFreeText ? (
            <input
              id={variableId}
              value={row.variable}
              maxLength={100}
              placeholder="first_name"
              aria-label={options === null ? undefined : `Variable name ${index + 1}`}
              aria-invalid={issue ? true : undefined}
              aria-describedby={issue ? issueId : undefined}
              onChange={(event) => onChange({ variable: event.target.value })}
              className={`${controlClass} ${options !== null ? 'mt-1.5' : ''} font-mono`}
            />
          ) : null}
        </div>

        <button
          type="button"
          onClick={onRemove}
          aria-label={`Remove mapping ${index + 1}`}
          className="mb-0.5 rounded-[var(--radius)] p-1.5 text-[var(--text-faint)] hover:bg-[var(--surface)] hover:text-[var(--text)]"
        >
          <X size={15} aria-hidden />
        </button>
      </div>

      {issue ? (
        <p id={issueId} role="alert" className="text-[12.5px] text-[var(--danger)]">
          {issue}
        </p>
      ) : null}
    </li>
  );
}

/**
 * The same mapping as facts.
 *
 * A greyed-out control promises a capability that is coming, and on a running
 * campaign this one is not — the API refuses a changed `variableMap` outright.
 */
function ReadOnlyRows({ rows }: { rows: readonly VariableMapRow[] }) {
  const filled = rows.filter((row) => row.column.trim() && row.variable.trim());

  if (filled.length === 0) {
    return (
      <p className="max-w-[68ch] py-1.5 text-[13px] text-[var(--text-muted)]">
        No contact fields are passed to the agent. Calls carry the name and number only.
      </p>
    );
  }

  return (
    <ul className="flex flex-col gap-1 py-1.5 text-[12.5px]">
      {filled.map((row) => (
        <li key={row.id} className="flex items-center gap-1.5">
          <MonoChip>{row.column.trim().toLowerCase()}</MonoChip>
          <span aria-hidden className="text-[var(--text-faint)]">
            →
          </span>
          <span className="sr-only">maps to</span>
          <MonoChip>{row.variable.trim()}</MonoChip>
        </li>
      ))}
    </ul>
  );
}
