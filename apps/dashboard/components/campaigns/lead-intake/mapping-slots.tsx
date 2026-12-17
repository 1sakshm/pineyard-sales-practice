'use client';

import { useId, useState } from 'react';
import { ArrowDown, ArrowUp, X } from 'lucide-react';
import { Button, Input } from '@/components/ui/primitives';
import {
  CONTACT_FIELDS,
  FIELD_LABELS,
  addVariable,
  movePath,
  removePath,
  removeVariable,
  type SlotTarget,
} from '@/lib/lead-intake/mapping';
import type { LeadMapping } from '@/lib/types';

/**
 * What the mapping fills, slot by slot: Phone, Name, Email, Tags and each
 * agent variable, every one an ordered list of fields.
 *
 * **The order is the rule.** The first field with a value is used, so the
 * list reads top to bottom as "try this, then this" — which is why it has
 * arrows and not drag handles: the arrows are reachable by keyboard and say
 * exactly what they do.
 */

const iconButton =
  'inline-flex h-6 w-6 items-center justify-center rounded-[5px] text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)] disabled:cursor-not-allowed disabled:opacity-40';

export function MappingSlots({
  mapping,
  onChange,
  declared,
  disabled,
  listPathError,
}: {
  mapping: LeadMapping;
  onChange: (next: LeadMapping) => void;
  /** The campaign agent's declared variables; null when they could not be read. */
  declared: string[] | null;
  disabled: boolean;
  /** Why a save refused the list path, drawn beside its box. */
  listPathError?: string | null;
}) {
  const [newName, setNewName] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const newId = useId();
  const listPathId = useId();
  const listPathErrorId = useId();

  const add = () => {
    const result = addVariable(mapping, newName.trim());
    if ('problem' in result) {
      setProblem(result.problem);
      return;
    }
    setProblem(null);
    setNewName('');
    onChange(result.mapping);
  };

  return (
    <section aria-label="What each field fills" className="space-y-3">
      <h4 className="text-[13px] font-medium">What the mapping fills</h4>

      {CONTACT_FIELDS.map((field) => (
        <Slot
          key={field}
          label={FIELD_LABELS[field]}
          required={field === 'phone'}
          paths={mapping.fields[field]}
          target={{ kind: 'field', field }}
          mapping={mapping}
          onChange={onChange}
          disabled={disabled}
          hint={field === 'tags' ? 'A field may hold one tag or a list of them.' : undefined}
        />
      ))}

      <div className="border-t border-[var(--border)] pt-3">
        <h5 className="text-[12.5px] font-medium">Agent variables</h5>
        <p className="mt-0.5 text-[12.5px] text-[var(--text-muted)]">
          Stored on the contact under the variable’s name, for the agent to use on the call.
        </p>
        <div className="mt-2 space-y-3">
          {Object.entries(mapping.variables).map(([name, paths]) => (
            <Slot
              key={name}
              label={name}
              groupLabel={`Variable ${name}`}
              mono
              paths={paths}
              target={{ kind: 'variable', name }}
              mapping={mapping}
              onChange={onChange}
              disabled={disabled}
              warning={
                declared && !declared.includes(name)
                  ? 'The agent does not declare this variable yet.'
                  : undefined
              }
              onRemove={() => onChange(removeVariable(mapping, name))}
            />
          ))}
        </div>
        {!disabled ? (
          <form
            className="mt-2 flex flex-wrap items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              add();
            }}
          >
            <label htmlFor={newId} className="sr-only">
              New variable name
            </label>
            <Input
              id={newId}
              value={newName}
              placeholder="variable_name"
              onChange={(e) => setNewName(e.target.value)}
              className="h-8 max-w-[220px] font-mono text-[12.5px]"
            />
            <Button type="submit" className="h-8" disabled={!newName.trim()}>
              Add variable
            </Button>
          </form>
        ) : null}
        {problem ? (
          <p role="alert" className="mt-1.5 text-[12.5px] text-[var(--danger)]">
            {problem}
          </p>
        ) : null}
      </div>

      <div className="border-t border-[var(--border)] pt-3">
        <label htmlFor={listPathId} className="block text-[12.5px] font-medium">
          Leads are in a list at…
        </label>
        <p className="mt-0.5 text-[12.5px] text-[var(--text-muted)]">
          Leave empty when each request carries one lead — the usual webhook. Otherwise the path of the
          list, and every field above is read inside each entry.
        </p>
        <Input
          id={listPathId}
          value={mapping.listPath ?? ''}
          disabled={disabled}
          placeholder="e.g. data.leads"
          onChange={(e) => onChange({ ...mapping, listPath: e.target.value === '' ? null : e.target.value })}
          className="mt-1.5 h-8 max-w-[320px] font-mono text-[12.5px]"
          aria-invalid={listPathError ? true : undefined}
          aria-describedby={listPathError ? listPathErrorId : undefined}
        />
        {listPathError ? (
          <p id={listPathErrorId} className="mt-1 text-[12px] text-[var(--danger)]">
            {listPathError}
          </p>
        ) : null}
      </div>
    </section>
  );
}

function Slot({
  label,
  groupLabel,
  required,
  mono,
  paths,
  target,
  mapping,
  onChange,
  disabled,
  hint,
  warning,
  onRemove,
}: {
  label: string;
  groupLabel?: string;
  required?: boolean;
  mono?: boolean;
  paths: string[];
  target: SlotTarget;
  mapping: LeadMapping;
  onChange: (next: LeadMapping) => void;
  disabled: boolean;
  hint?: string;
  warning?: string;
  onRemove?: () => void;
}) {
  return (
    <div role="group" aria-label={groupLabel ?? label}>
      <div className="flex flex-wrap items-center gap-2">
        <span className={`text-[12.5px] font-medium ${mono ? 'font-mono' : ''}`}>{label}</span>
        {required ? <span className="text-[11.5px] text-[var(--text-faint)]">Required</span> : null}
        {warning ? (
          <span className="rounded-[var(--radius)] border border-[var(--border-control)] px-1.5 py-0.5 text-[11.5px] text-[var(--text-muted)]">
            {warning}
          </span>
        ) : null}
        {onRemove && !disabled ? (
          <Button variant="ghost" onClick={onRemove} className="ml-auto h-6 px-1.5 text-[12px]" aria-label={`Remove variable ${label}`}>
            Remove
          </Button>
        ) : null}
      </div>

      {paths.length === 0 ? (
        <p className="mt-1 text-[12.5px] text-[var(--text-faint)]">
          {required
            ? 'No field yet — click the field holding the phone number.'
            : target.kind === 'variable'
              ? 'No field yet — a variable with none is not saved.'
              : 'No field — left empty.'}
        </p>
      ) : (
        <ol className="mt-1 space-y-1">
          {paths.map((path, i) => (
            <li
              key={path}
              className="flex items-center gap-1 rounded-[var(--radius)] border border-[var(--border)] px-2 py-1"
            >
              <span className="w-4 text-[11.5px] tabular-nums text-[var(--text-faint)]">{i + 1}</span>
              <code className="min-w-0 flex-1 break-all font-mono text-[12.5px]">{path}</code>
              {!disabled ? (
                <>
                  <button
                    type="button"
                    className={iconButton}
                    aria-label={`Move ${path} up`}
                    disabled={i === 0}
                    onClick={() => onChange(movePath(mapping, target, i, -1))}
                  >
                    <ArrowUp size={13} aria-hidden />
                  </button>
                  <button
                    type="button"
                    className={iconButton}
                    aria-label={`Move ${path} down`}
                    disabled={i === paths.length - 1}
                    onClick={() => onChange(movePath(mapping, target, i, 1))}
                  >
                    <ArrowDown size={13} aria-hidden />
                  </button>
                  <button
                    type="button"
                    className={iconButton}
                    aria-label={`Remove ${path}`}
                    onClick={() => onChange(removePath(mapping, target, path))}
                  >
                    <X size={13} aria-hidden />
                  </button>
                </>
              ) : null}
            </li>
          ))}
        </ol>
      )}
      {paths.length > 1 ? (
        <p className="mt-1 text-[12px] text-[var(--text-faint)]">The first one with a value is used.</p>
      ) : null}
      {hint ? <p className="mt-1 text-[12px] text-[var(--text-faint)]">{hint}</p> : null}
    </div>
  );
}
