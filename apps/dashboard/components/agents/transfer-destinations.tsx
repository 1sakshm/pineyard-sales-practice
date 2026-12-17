'use client';

import { useState } from 'react';
import { ChevronDown, ChevronUp, Plus, X } from 'lucide-react';
import { Button, Input, Textarea } from '@/components/ui/primitives';
import { wireControl } from '@/components/agents/panel';
import type { TransferDestination } from '@/lib/types';
import {
  MAX_DESTINATION_DESCRIPTION_CHARS,
  MAX_DESTINATION_KEY_CHARS,
  MAX_DESTINATION_LABEL_CHARS,
  MAX_TRANSFER_DESTINATIONS,
} from '@/lib/types';

/**
 * The transfer catalogue.
 *
 * **One destination is the simple case, and stays simple.** A workspace with a
 * single number sees one number field and never meets the array shape; the
 * catalogue is an optional section below it. The moment a named destination
 * exists the platform prefers the catalogue, so the single field is *hidden* —
 * never cleared, because emptying the catalogue must bring the stored number
 * back rather than reveal a blank somebody has to fill in again.
 */

/** A blank row. `key` fills itself in from the label as it is typed. */
const EMPTY: TransferDestination = { key: '', label: '', number: '', llmDescription: '' };

/**
 * The label, as an identifier.
 *
 * The key is what the model sees and the platform requires it to match
 * `^[a-z][a-z0-9_]*$` — but a required field with a regex, sitting beside a
 * plain-English label that could generate it, is a form asking the reader to
 * do the computer's job. Leading digits are dropped rather than prefixed:
 * the pattern requires a letter first, and inventing one would put a character
 * in the model's vocabulary that the reader never typed.
 */
export function slugifyKey(label: string): string {
  return label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^[^a-z]+/, '')
    .replace(/_+$/, '')
    .slice(0, MAX_DESTINATION_KEY_CHARS);
}

/** Mirrors the backend's rule: a template resolves per call and is not a
 *  number yet, so it cannot be checked here or there. */
function isTemplate(value: string): boolean {
  return value.includes('{{');
}

/**
 * A deliberately loose E.164 shape check.
 *
 * The backend canonicalizes with a real parser and is the authority; this only
 * catches what is obviously not a number, so the reader hears about it while
 * their cursor is still in the field rather than after a save. It must never
 * be stricter than the backend, or it would refuse numbers the platform
 * accepts.
 */
function looksDialable(value: string): boolean {
  return /^\+?[\d\s().-]{6,}$/.test(value.trim());
}

export function TransferDestinations({
  destinations,
  onChange,
  number,
  onNumberChange,
  idPrefix = 'settings',
}: {
  destinations: TransferDestination[];
  onChange: (next: TransferDestination[]) => void;
  number: string;
  onNumberChange: (next: string) => void;
  /**
   * Namespaces every `id` this editor mints, for the reason `BehaviourPanels`
   * threads one: two copies of these controls sharing an `id` break every
   * label association on the second. The panels around it are already
   * prefixed, so without this the mechanism has a hole in the one component
   * it wraps — which is worse than not having it, because the next person
   * assumes a coverage that is not there.
   */
  idPrefix?: string;
}) {
  const id = (name: string) => `${idPrefix}-${name}`;
  /**
   * Which fields the reader has been in, so a freshly added row is not met
   * with three red messages for fields nobody has typed in yet. Keyed by
   * position and field; a removal shifts the indices, which at worst forgets
   * that a field was touched and shows one error later than it could.
   */
  const [touched, setTouched] = useState<Set<string>>(new Set());

  /**
   * Rows whose key the reader has edited directly. Until then the key tracks
   * the label; afterwards it is theirs, and a later label edit must not
   * silently overwrite the value the model is being given.
   */
  const [manualKeys, setManualKeys] = useState<Set<number>>(new Set());

  const hasCatalogue = destinations.length > 0;
  const atCap = destinations.length >= MAX_TRANSFER_DESTINATIONS;

  const touch = (index: number, field: string) =>
    setTouched((current) => new Set(current).add(`${index}.${field}`));

  const wasTouched = (index: number, field: string) => touched.has(`${index}.${field}`);

  const update = (index: number, patch: Partial<TransferDestination>) =>
    onChange(destinations.map((entry, i) => (i === index ? { ...entry, ...patch } : entry)));

  const updateLabel = (index: number, label: string) =>
    update(index, {
      label,
      ...(manualKeys.has(index) ? {} : { key: slugifyKey(label) }),
    });

  const remove = (index: number) => {
    onChange(destinations.filter((_, i) => i !== index));
    setManualKeys((current) => {
      const next = new Set<number>();
      for (const at of current) next.add(at > index ? at - 1 : at);
      next.delete(index);
      return next;
    });
  };

  const move = (index: number, by: -1 | 1) => {
    const next = [...destinations];
    const target = index + by;
    [next[index], next[target]] = [next[target], next[index]];
    onChange(next);
  };

  /** Keys already used by an earlier row — the one rule that spans the list. */
  const duplicateAt = (index: number): boolean => {
    const key = destinations[index].key.trim();
    if (!key) return false;
    return destinations.some((entry, i) => i < index && entry.key.trim() === key);
  };

  return (
    <div className="flex flex-col gap-4">
      {/* Hidden rather than removed while the catalogue is in use: the stored
          value is what the platform falls back to the day it is emptied. */}
      {!hasCatalogue ? (
        <LabelledRow
          id={id('transfer-number')}
          label="Number"
          hint="In E.164 form, like +919876543210."
        >
          <Input value={number} onChange={(event) => onNumberChange(event.target.value)} />
        </LabelledRow>
      ) : null}

      <div className="flex flex-col gap-2.5">
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <p className="text-[13.5px] font-medium">
            Named destinations{' '}
            {!hasCatalogue ? (
              <span className="font-normal text-[var(--text-faint)]">(optional)</span>
            ) : null}
          </p>
          {hasCatalogue ? (
            <p className="text-[12.5px] text-[var(--text-faint)]">
              {destinations.length} of {MAX_TRANSFER_DESTINATIONS}
            </p>
          ) : null}
        </div>

        <p className="max-w-[68ch] text-[12.5px] text-[var(--text-muted)]">
          {hasCatalogue
            ? 'The agent chooses between these mid-call, using the descriptions below. Remove them all to go back to a single number.'
            : 'Add named destinations — one per branch or team — and the agent chooses between them mid-call. Leave this empty to always dial the single number above.'}
        </p>

        {destinations.map((entry, index) => (
          <DestinationRow
            key={index}
            index={index}
            idPrefix={idPrefix}
            entry={entry}
            duplicate={duplicateAt(index)}
            first={index === 0}
            last={index === destinations.length - 1}
            wasTouched={(field) => wasTouched(index, field)}
            onTouch={(field) => touch(index, field)}
            onLabel={(value) => updateLabel(index, value)}
            onKey={(value) => {
              setManualKeys((current) => new Set(current).add(index));
              update(index, { key: value });
            }}
            onNumber={(value) => update(index, { number: value })}
            onDescription={(value) => update(index, { llmDescription: value })}
            onRemove={() => remove(index)}
            onMove={(by) => move(index, by)}
          />
        ))}

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            disabled={atCap}
            onClick={() => onChange([...destinations, { ...EMPTY }])}
          >
            <Plus size={14} /> Add destination
          </Button>
          {atCap ? (
            <p className="text-[12.5px] text-[var(--text-muted)]">
              {MAX_TRANSFER_DESTINATIONS} is the most the voice platform accepts.
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function DestinationRow({
  index,
  idPrefix,
  entry,
  duplicate,
  first,
  last,
  wasTouched,
  onTouch,
  onLabel,
  onKey,
  onNumber,
  onDescription,
  onRemove,
  onMove,
}: {
  index: number;
  idPrefix: string;
  entry: TransferDestination;
  duplicate: boolean;
  first: boolean;
  last: boolean;
  wasTouched: (field: string) => boolean;
  onTouch: (field: string) => void;
  onLabel: (value: string) => void;
  onKey: (value: string) => void;
  onNumber: (value: string) => void;
  onDescription: (value: string) => void;
  onRemove: () => void;
  onMove: (by: -1 | 1) => void;
}) {
  const at = `${idPrefix}-destination-${index}`;

  // Each error is shown only once its own field has been visited, so adding a
  // row is not an accusation. The duplicate key is the exception: it is a fact
  // about two rows, and the reader did not necessarily touch either.
  const labelError =
    wasTouched('label') && !entry.label.trim() ? 'A label is required.' : null;
  const keyError = duplicate
    ? `This name is already used by an earlier destination — give it a different one.`
    : null;
  const numberError =
    wasTouched('number') && !isTemplate(entry.number) && !looksDialable(entry.number)
      ? 'Enter a number in E.164 form, like +919876543210, or a {{template}}.'
      : null;
  const descriptionError =
    wasTouched('description') && !entry.llmDescription.trim()
      ? 'Say when to use this one — the agent has nothing else to choose on.'
      : null;

  return (
    <div
      role="group"
      aria-label={`Destination ${index + 1}`}
      className="rounded-[var(--radius)] border border-[var(--border)] px-3.5 py-3"
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <p className="text-[12px] font-medium tracking-[0.04em] text-[var(--text-faint)] uppercase">
          Destination {index + 1}
        </p>
        <div className="flex items-center gap-1">
          <IconButton label={`Move destination ${index + 1} up`} disabled={first} onClick={() => onMove(-1)}>
            <ChevronUp size={14} />
          </IconButton>
          <IconButton label={`Move destination ${index + 1} down`} disabled={last} onClick={() => onMove(1)}>
            <ChevronDown size={14} />
          </IconButton>
          <IconButton label={`Remove destination ${index + 1}`} onClick={onRemove}>
            <X size={14} />
          </IconButton>
        </div>
      </div>

      <div className="flex flex-col gap-2.5">
        <LabelledRow id={`${at}-label`} label="Label" error={labelError}>
          <Input
            value={entry.label}
            maxLength={MAX_DESTINATION_LABEL_CHARS}
            placeholder="Sales desk"
            onBlur={() => onTouch('label')}
            onChange={(event) => {
              onTouch('label');
              onLabel(event.target.value);
            }}
          />
        </LabelledRow>

        <LabelledRow id={`${at}-number`} label="Number" error={numberError}>
          <Input
            value={entry.number}
            placeholder="+919876543210"
            onBlur={() => onTouch('number')}
            onChange={(event) => {
              onTouch('number');
              onNumber(event.target.value);
            }}
          />
        </LabelledRow>

        <LabelledRow
          id={`${at}-description`}
          label="When to use"
          hint="The agent reads this to decide. Be specific."
          error={descriptionError}
        >
          <Textarea
            rows={2}
            value={entry.llmDescription}
            maxLength={MAX_DESTINATION_DESCRIPTION_CHARS}
            placeholder="Pricing, quotes and anything about new business."
            onBlur={() => onTouch('description')}
            onChange={(event) => {
              onTouch('description');
              onDescription(event.target.value);
            }}
          />
        </LabelledRow>

        {/* Behind a disclosure: it fills itself in from the label, and is
            offered because it is the value the model actually sees. */}
        <details className="text-[12.5px]">
          <summary className="cursor-pointer text-[var(--text-muted)]">
            Name the agent sees: <code className="font-mono">{entry.key || '—'}</code>
          </summary>
          <div className="mt-2">
            <LabelledRow id={`${at}-key`} label="Name the agent sees" error={keyError}>
              <Input
                value={entry.key}
                maxLength={MAX_DESTINATION_KEY_CHARS}
                onChange={(event) => onKey(event.target.value)}
              />
            </LabelledRow>
          </div>
        </details>
      </div>
    </div>
  );
}

function LabelledRow({
  id,
  label,
  hint,
  error,
  children,
}: {
  id: string;
  label: string;
  hint?: string;
  error?: string | null;
  children: React.ReactNode;
}) {
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [errorId, hintId].filter(Boolean).join(' ') || undefined;

  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-[12px] font-medium text-[var(--text-muted)]">
        {label}
      </label>
      {wireControl(children, {
        id,
        'aria-describedby': describedBy,
        'aria-invalid': error ? true : undefined,
      })}
      {error ? (
        <p id={errorId} role="alert" className="mt-1 text-[12.5px] text-[var(--danger)]">
          {error}
        </p>
      ) : null}
      {hint ? (
        <p id={hintId} className="mt-1 text-[12px] text-[var(--text-faint)]">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

function IconButton({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="inline-flex h-7 w-7 items-center justify-center rounded-[var(--radius)] text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text)] disabled:cursor-not-allowed disabled:opacity-40"
    >
      {children}
    </button>
  );
}
