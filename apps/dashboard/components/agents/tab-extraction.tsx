'use client';

import { Plus, X } from 'lucide-react';
import { Button, Input, Select, Textarea } from '@/components/ui/primitives';
import { Switch } from '@/components/agents/switch';
import { Panel, PanelBody, PanelHeader, wireControl } from '@/components/agents/panel';
import { readExtraction, writeExtraction } from '@/components/agents/agent-form';
import type { AgentFormValues } from '@/components/agents/agent-form';

/**
 * Narrowed so this tab serves an agent and its inbound face alike. Extraction
 * is per-persona on a `BI` agent, so the face carries its own config and the
 * backend's mirror is off in that mode.
 */
export type ExtractionValues = Pick<
  AgentFormValues,
  'extraction_enabled' | 'extraction_config'
>;

export interface ExtractionForm {
  values: ExtractionValues;
  set<K extends keyof ExtractionValues>(key: K, value: ExtractionValues[K]): void;
}
import type { ExtractionConfig, ExtractionKey, ExtractionType } from '@/lib/types';
import {
  DEFAULT_EXTRACTION_PROMPT,
  EXTRACTION_TYPES,
  MAX_EXTRACTION_KEYS,
  MAX_EXTRACTION_KEY_DESCRIPTION_CHARS,
  MAX_EXTRACTION_KEY_VALUES,
  MAX_EXTRACTION_KEY_VALUE_CHARS,
  RESERVED_EXTRACTION_KEY,
} from '@/lib/types';

/**
 * What the agent pulls out of a finished call.
 *
 * **Two toggles that answer different questions**, and are never collapsed:
 * `extraction_enabled` says the feature is on for this agent at all,
 * `inlineEnabled` says the extraction runs at the end of each call. One switch
 * would make "on, but not running yet" unexpressible — and that is the state
 * an agent is in while its config is being written.
 *
 * Every limit that can be reached is a live counter rather than something
 * discovered by pressing Save. This surface's fields are long and the reader
 * has usually finished thinking before they find out.
 */

const VARIABLE_NAME = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

const BLANK_KEY: ExtractionKey = { name: '', type: 'string' };

/**
 * What an agent that has never had an extraction config edits.
 *
 * The prompt is the default rather than empty because there is no longer a box
 * to type one into. The platform accepts an empty one — its schema has no
 * minimum length — which is exactly the problem: a blank would be sent, stored
 * and handed to the extraction model as the whole of its task line, and the
 * reader has no field to notice it in.
 */
const EMPTY_CONFIG: ExtractionConfig = {
  prompt: DEFAULT_EXTRACTION_PROMPT,
  keys: [],
  inlineEnabled: true,
};

export function ExtractionTab({ form, drift }: { form: ExtractionForm; drift?: string[] }) {
  const { values, set } = form;

  /**
   * The keys the two directions disagree on, when this agent has two.
   *
   * A standing fact rather than a warning that fires on save, and never a
   * block: diverging is a legitimate thing to want. But it is the one
   * divergence with a consequence nobody sees — a campaign's goal matches on
   * the keys a call extracted, so an inbound call extracting different ones
   * silently stops counting toward exactly the goal it should.
   */

  const stored = readExtraction(values);
  // An agent that has never had one edits a blank rather than a null: the
  // fields have to be there to be typed into, and writing the blank back only
  // happens once something is actually changed.
  // A stored prompt is kept exactly as it is, down to its own spacing — this
  // tab no longer shows one, and rewriting somebody's words because a page was
  // opened is the edit nobody sees. Only a config whose prompt is blank gets
  // the default, and blank is decided after a trim: a prompt of spaces is an
  // empty prompt to everybody except a truthiness check.
  const config = stored
    ? { ...stored, prompt: stored.prompt.trim() ? stored.prompt : DEFAULT_EXTRACTION_PROMPT }
    : EMPTY_CONFIG;
  const enabled = values.extraction_enabled === true;

  const write = (next: ExtractionConfig) => set('extraction_config', writeExtraction(next));

  const updateKey = (index: number, patch: Partial<ExtractionKey>) =>
    write({
      ...config,
      keys: config.keys.map((key, i) => (i === index ? { ...key, ...patch } : key)),
    });

  return (
    <div className="flex flex-col gap-5">
      {drift && drift.length > 0 ? (
        <p
          role="status"
          className="rounded-[var(--radius)] border border-[var(--border-strong)] px-3.5 py-2.5 text-[13px] text-[var(--text-muted)]"
        >
          The outbound and inbound configurations extract different keys:{' '}
          {drift.map((name, index) => (
            <span key={name}>
              {index > 0 ? ', ' : ''}
              <span className="font-mono text-[var(--text)]">{name}</span>
            </span>
          ))}
          . A campaign&rsquo;s goal matches on the keys a call extracted, so a call answered on
          one side may not count toward a goal set up for the other.
        </p>
      ) : null}
      <Panel>
        <PanelHeader title="Post-call extraction" meta="Reading a finished call." />
        <PanelBody className="divide-y divide-[var(--border)] py-0">
          <SwitchRow
            id="extraction-enabled"
            label="Extract details from calls"
            hint="Reads the transcript once the call ends and fills in the fields below."
            checked={enabled}
            onChange={(next) => set('extraction_enabled', next)}
          />
          <SwitchRow
            id="extraction-inline"
            label="Run after each call"
            hint="Off means the fields are configured but nothing runs yet."
            checked={config.inlineEnabled}
            onChange={(next) => write({ ...config, inlineEnabled: next })}
          />
          <SwitchRow
            id="extraction-tool-logs"
            label="Include tool call logs"
            hint="Gives the analysis what the agent looked up, not only what was said."
            checked={config.includeToolLogs === true}
            onChange={(next) => write({ ...config, includeToolLogs: next })}
          />
        </PanelBody>
      </Panel>

      <Panel>
        <PanelHeader
          title="Fields to extract"
          meta={`${config.keys.length} of ${MAX_EXTRACTION_KEYS}`}
        />
        <PanelBody className="flex flex-col gap-2.5">
          {config.keys.length === 0 ? (
            <p className="text-[13px] text-[var(--text-muted)]">
              No fields yet. Add one for each thing you want back from a call.
            </p>
          ) : null}

          {config.keys.map((key, index) => (
            <KeyRow
              key={index}
              index={index}
              entry={key}
              duplicate={config.keys.some((other, i) => i < index && other.name === key.name && key.name !== '')}
              onChange={(patch) => updateKey(index, patch)}
              onRemove={() =>
                write({ ...config, keys: config.keys.filter((_, i) => i !== index) })
              }
            />
          ))}

          <div>
            <Button
              type="button"
              disabled={config.keys.length >= MAX_EXTRACTION_KEYS}
              onClick={() => write({ ...config, keys: [...config.keys, { ...BLANK_KEY }] })}
            >
              <Plus size={14} /> Add field
            </Button>
          </div>
        </PanelBody>
      </Panel>
    </div>
  );
}

function KeyRow({
  index,
  entry,
  duplicate,
  onChange,
  onRemove,
}: {
  index: number;
  entry: ExtractionKey;
  duplicate: boolean;
  onChange: (patch: Partial<ExtractionKey>) => void;
  onRemove: () => void;
}) {
  const at = `extraction-key-${index}`;
  const values = entry.values ?? [];

  const nameError = nameProblem(entry.name, duplicate);
  const valuesError = duplicateAnswer(values);

  return (
    <div
      role="group"
      aria-label={`Field ${index + 1}`}
      className="rounded-[var(--radius)] border border-[var(--border)] px-3.5 py-3"
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <p className="text-[12px] font-medium tracking-[0.04em] text-[var(--text-faint)] uppercase">
          Field {index + 1}
        </p>
        <button
          type="button"
          aria-label={`Remove field ${index + 1}`}
          onClick={onRemove}
          className="inline-flex h-7 w-7 items-center justify-center rounded-[var(--radius)] text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
        >
          <X size={14} />
        </button>
      </div>

      <div className="flex flex-col gap-2.5">
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-[minmax(0,1fr)_170px]">
          <Labelled id={`${at}-name`} label="Name" error={nameError}>
            <Input
              value={entry.name}
              placeholder="intent"
              onChange={(event) => onChange({ name: event.target.value })}
            />
          </Labelled>
          <Labelled id={`${at}-type`} label="Type">
            <Select
              value={entry.type}
              onChange={(event) => onChange({ type: event.target.value as ExtractionType })}
            >
              {EXTRACTION_TYPES.map((type) => (
                <option key={type} value={type}>
                  {type}
                </option>
              ))}
            </Select>
          </Labelled>
        </div>

        <Labelled
          id={`${at}-description`}
          label="Description"
          hint="What this field means, and the rule for filling it in."
        >
          <Textarea
            rows={3}
            value={entry.description ?? ''}
            maxLength={MAX_EXTRACTION_KEY_DESCRIPTION_CHARS}
            onChange={(event) => onChange({ description: event.target.value })}
          />
        </Labelled>

        <label className="flex items-center gap-2 text-[13px]">
          <input
            type="checkbox"
            checked={entry.analytics === true}
            onChange={(event) =>
              onChange({
                analytics: event.target.checked,
                // The pinned list is only read for a lead-bucket field, so
                // unmarking one drops it rather than leaving a list nothing
                // consumes attached to the key forever.
                ...(event.target.checked ? {} : { values: undefined }),
              })
            }
            className="h-3.5 w-3.5 accent-[var(--accent)]"
          />
          Use for lead buckets
        </label>

        {entry.analytics ? (
          <Answers
            at={at}
            values={values}
            error={valuesError}
            onChange={(next) => onChange({ values: next })}
          />
        ) : null}
      </div>
    </div>
  );
}

/**
 * The pinned answer list.
 *
 * Offered only on a field marked for lead buckets, because that is the only
 * place it is read — a list nothing consumes looks unfinished forever. An
 * empty list is a real and different choice, and the hint says so rather than
 * leaving the reader to guess whether they have to fill it in.
 */
function Answers({
  at,
  values,
  error,
  onChange,
}: {
  at: string;
  values: string[];
  error: string | null;
  onChange: (next: string[]) => void;
}) {
  const errorId = error ? `${at}-values-error` : undefined;

  return (
    <div className="rounded-[var(--radius)] bg-[var(--surface)] px-3 py-2.5">
      <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-x-4">
        <p className="text-[12px] font-medium text-[var(--text-muted)]">Answers</p>
        <p className="text-[12px] text-[var(--text-faint)]">
          {values.length} of {MAX_EXTRACTION_KEY_VALUES}
        </p>
      </div>

      <div className="flex flex-col gap-1.5">
        {values.map((value, index) => (
          <div key={index} className="flex items-center gap-1.5">
            <Input
              aria-label={`Answer ${index + 1}`}
              value={value}
              maxLength={MAX_EXTRACTION_KEY_VALUE_CHARS}
              aria-describedby={errorId}
              onChange={(event) =>
                onChange(values.map((entry, i) => (i === index ? event.target.value : entry)))
              }
            />
            <button
              type="button"
              aria-label={`Remove answer ${index + 1}`}
              onClick={() => onChange(values.filter((_, i) => i !== index))}
              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[var(--radius)] text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
            >
              <X size={13} />
            </button>
          </div>
        ))}
      </div>

      {error ? (
        <p id={errorId} role="alert" className="mt-1.5 text-[12.5px] text-[var(--danger)]">
          {error}
        </p>
      ) : null}

      <div className="mt-2">
        <Button
          type="button"
          disabled={values.length >= MAX_EXTRACTION_KEY_VALUES}
          onClick={() => onChange([...values, ''])}
        >
          <Plus size={13} /> Add answer
        </Button>
      </div>

      <p className="mt-2 text-[12px] text-[var(--text-faint)]">
        Leave this empty to let the buckets be whatever comes back from the calls.
      </p>
    </div>
  );
}

/** Restates the platform's rules so the reader hears about a bad name while
 *  their cursor is still in the field. */
function nameProblem(name: string, duplicate: boolean): string | null {
  if (!name) return null;
  if (name === RESERVED_EXTRACTION_KEY) {
    return `"${RESERVED_EXTRACTION_KEY}" is reserved by the voice platform.`;
  }
  if (!VARIABLE_NAME.test(name)) {
    return 'Use letters, digits and underscores, starting with a letter.';
  }
  if (duplicate) return 'This name is already used by an earlier field.';
  return null;
}

/**
 * The readout collapses answers that differ only in case into one bucket, so
 * pinning both would promise a distinction that is not honoured — reported
 * here rather than refused on save.
 */
function duplicateAnswer(values: string[]): string | null {
  const seen = new Set<string>();

  for (const value of values) {
    const folded = value.trim().toLowerCase();
    if (!folded) continue;
    if (seen.has(folded)) {
      return `"${value.trim()}" repeats an earlier answer — answers differing only in case count as one bucket.`;
    }
    seen.add(folded);
  }

  return null;
}

function SwitchRow({
  id,
  label,
  hint,
  checked,
  onChange,
}: {
  id: string;
  label: string;
  hint: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <div className="grid grid-cols-1 items-start gap-x-6 gap-y-1.5 py-3.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,320px)]">
      <div>
        <label htmlFor={id} className="block cursor-pointer text-[13.5px] font-medium">
          {label}
        </label>
        <p id={`${id}-hint`} className="mt-0.5 text-[12.5px] text-[var(--text-muted)]">
          {hint}
        </p>
      </div>
      <Switch id={id} label={label} checked={checked} onChange={onChange} aria-describedby={`${id}-hint`} />
    </div>
  );
}

function Labelled({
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
