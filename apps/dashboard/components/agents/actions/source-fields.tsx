'use client';

import { Plus, X } from 'lucide-react';
import { Field } from '@/components/agents/panel';
import { Button, Checkbox, Input, Select } from '@/components/ui/primitives';
import type { ActionField, ActionSource } from '@/lib/actions/catalog';
import type { FieldValue, FormValues, MappingRow } from '@/lib/actions/form';
import type { ScopeGroup } from '@/lib/actions/scope';
import { TemplateField } from './template-field';
import type { SheetChoices } from './use-sheet-columns';

/**
 * A source's own fields, drawn from the catalogue rather than written out per
 * source.
 *
 * Six forms hand-written would be six places to forget that a template field
 * needs the picker, that a required field says so, that an error has to land
 * on the control the platform named. The catalogue already holds every field's
 * key, label and kind because the create body needs them; this renders it.
 *
 * The three list kinds are the shapes the platform's own inputs take
 * (`columns`, `values`, `attendees`) and each has exactly one form that draws
 * it — they are not a general-purpose list widget and should not become one.
 */
export function SourceFields({
  source,
  scope,
  values,
  errors,
  sheet,
  onChange,
}: {
  source: ActionSource;
  scope: ScopeGroup[] | null;
  values: FormValues;
  errors: Record<string, string>;
  /** What the spreadsheet named above has, when it could be read. */
  sheet?: SheetChoices;
  onChange: (key: string, value: FieldValue) => void;
}) {
  return (
    <>
      {source.fields.map((field) => (
        <SourceFieldRow
          key={field.key}
          field={field}
          scope={scope}
          value={values[field.key]}
          error={errors[field.key]}
          sheet={sheet}
          onChange={(next) => onChange(field.key, next)}
        />
      ))}
    </>
  );
}

/**
 * The fields a spreadsheet read can fill the choices of.
 *
 * `sheet_name` takes the tabs, `match_column` the headers. Keyed by field
 * name rather than by kind because they are `text` fields like any other —
 * what makes them pickable is the spreadsheet above them, not their shape.
 */
function choicesFor(field: ActionField, sheet: SheetChoices | undefined): string[] {
  if (!sheet) return [];
  if (field.key === 'sheet_name') return sheet.tabs;
  if (field.key === 'match_column') return sheet.columns;
  return [];
}

function SourceFieldRow({
  field,
  scope,
  value,
  error,
  sheet,
  onChange,
}: {
  field: ActionField;
  scope: ScopeGroup[] | null;
  value: FieldValue | undefined;
  error?: string;
  sheet?: SheetChoices;
  onChange: (next: FieldValue) => void;
}) {
  const id = `action-${field.key}`;
  const label = field.required ? field.label : `${field.label} (optional)`;
  // The one line about the spreadsheet sits under the spreadsheet field,
  // in place of its own hint: that is where the reader pasted the thing the
  // line is about.
  const hint = field.key === 'spreadsheet_id' && sheet?.note ? sheet.note : field.hint;

  if (field.kind === 'rows' || field.kind === 'values' || field.kind === 'emails') {
    return (
      <ListField
        field={field}
        id={id}
        label={label}
        scope={scope}
        value={Array.isArray(value) ? value : []}
        error={error}
        headers={field.kind === 'rows' ? (sheet?.columns ?? []) : []}
        onChange={onChange}
      />
    );
  }

  const choices = choicesFor(field, sheet);
  if (choices.length > 0) {
    const current = typeof value === 'string' ? value : '';
    return (
      <Field label={label} htmlFor={id} error={error} hint={hint}>
        <Select value={current} onChange={(event) => onChange(event.target.value)}>
          <option value="">Choose…</option>
          {/* What was typed before the read landed stays choosable, so a
              value the platform did not list is not silently replaced. */}
          {current !== '' && !choices.includes(current) ? (
            <option value={current}>{current}</option>
          ) : null}
          {choices.map((choice) => (
            <option key={choice} value={choice}>
              {choice}
            </option>
          ))}
        </Select>
      </Field>
    );
  }

  if (field.kind === 'boolean') {
    return (
      <Field label={label} htmlFor={id} error={error} hint={field.hint}>
        <Checkbox
          checked={value === true}
          onChange={(event) => onChange(event.target.checked)}
        />
      </Field>
    );
  }

  if (field.kind === 'template') {
    return (
      <div className="py-2.5">
        <TemplateField
          id={id}
          label={label}
          value={typeof value === 'string' ? value : ''}
          onChange={onChange}
          scope={scope}
          // The one field on any of these forms that holds prose. Everything
          // else is a line, and a newline in it is not a shape the platform
          // has.
          multiline={field.key === 'body' || field.key === 'description'}
          placeholder={field.placeholder}
        />
        {error ? (
          <p role="alert" className="mt-1.5 text-[12.5px] text-[var(--danger)]">
            {error}
          </p>
        ) : null}
        {field.hint ? (
          <p className="mt-1.5 text-[12px] text-[var(--text-faint)]">{field.hint}</p>
        ) : null}
      </div>
    );
  }

  return (
    <Field label={label} htmlFor={id} error={error} hint={hint}>
      <Input
        type={field.kind === 'number' ? 'number' : 'text'}
        value={value === undefined || value === null ? '' : String(value)}
        placeholder={field.placeholder}
        onChange={(event) =>
          onChange(
            field.kind === 'number'
              ? // An emptied number box is on its way to being retyped, not a
                // request for zero — which for a duration would silently book
                // an event of no length.
                event.target.value === ''
                ? ''
                : Number(event.target.value)
              : event.target.value,
          )
        }
      />
    </Field>
  );
}

/**
 * The three list shapes: header→variable rows, plain cells, and addresses.
 *
 * A `<ul>` with a real label, so the rows are announced as a group and a
 * refusal naming the list has something to attach to.
 */
function ListField({
  field,
  id,
  label,
  scope,
  value,
  error,
  headers,
  onChange,
}: {
  field: ActionField;
  id: string;
  label: string;
  scope: ScopeGroup[] | null;
  value: MappingRow[] | string[];
  error?: string;
  /** The sheet's headers, offered on a row's header half as suggestions
   *  rather than as the only choices: a column the sheet does not have yet
   *  is still a header somebody may mean to add. */
  headers: string[];
  onChange: (next: FieldValue) => void;
}) {
  const rows = field.kind === 'rows';
  const headerList = headers.length > 0 ? `${id}-headers` : undefined;
  const addLabel =
    field.kind === 'rows' ? 'Add a column' : field.kind === 'emails' ? 'Add an attendee' : 'Add a cell';

  return (
    <div className="py-2.5">
      <p className="mb-1.5 text-[12px] font-medium text-[var(--text-muted)]">{label}</p>

      <ul aria-label={field.label} id={id} className="flex flex-col gap-2">
        {(value as Array<MappingRow | string>).map((entry, index) => (
          <li key={index} className="flex items-start gap-2">
            {rows ? (
              <>
                <Input
                  aria-label={`Column header ${index + 1}`}
                  list={headerList}
                  value={(entry as MappingRow).header}
                  placeholder="Header in the sheet"
                  onChange={(event) =>
                    onChange(replaceRow(value as MappingRow[], index, { header: event.target.value }))
                  }
                />
                <Input
                  aria-label={`${field.rowValueLabel ?? 'Variable name'} ${index + 1}`}
                  value={(entry as MappingRow).variable}
                  placeholder={
                    field.rowValue === 'value' ? 'What to write' : 'Variable the prompt uses'
                  }
                  onChange={(event) =>
                    onChange(
                      replaceRow(value as MappingRow[], index, { variable: event.target.value }),
                    )
                  }
                />
              </>
            ) : field.kind === 'values' ? (
              // A cell is a template — the whole point of a custom row is to
              // compose it out of what the call produced.
              <div className="min-w-0 flex-1">
                <TemplateField
                  id={`${id}-${index}`}
                  label={`Cell ${index + 1}`}
                  value={entry as string}
                  onChange={(next) => onChange(replaceAt(value as string[], index, next))}
                  scope={scope}
                />
              </div>
            ) : (
              <Input
                aria-label={`Attendee ${index + 1}`}
                type="email"
                value={entry as string}
                onChange={(event) =>
                  onChange(replaceAt(value as string[], index, event.target.value))
                }
              />
            )}

            <Button
              type="button"
              variant="ghost"
              aria-label={`Remove ${field.label.toLowerCase()} ${index + 1}`}
              onClick={() => onChange(removeAt(value, index))}
            >
              <X aria-hidden className="size-3.5" />
            </Button>
          </li>
        ))}
      </ul>

      {headerList ? (
        <datalist id={headerList}>
          {headers.map((header) => (
            <option key={header} value={header} />
          ))}
        </datalist>
      ) : null}

      <Button
        type="button"
        variant="ghost"
        className="mt-2"
        onClick={() =>
          onChange(
            rows
              ? [...(value as MappingRow[]), { header: '', variable: '' }]
              : [...(value as string[]), ''],
          )
        }
      >
        <Plus aria-hidden className="size-3.5" />
        {addLabel}
      </Button>

      {error ? (
        <p role="alert" className="mt-1.5 text-[12.5px] text-[var(--danger)]">
          {error}
        </p>
      ) : null}
      {field.hint ? (
        <p className="mt-1.5 text-[12px] text-[var(--text-faint)]">{field.hint}</p>
      ) : null}
    </div>
  );
}

function replaceRow(rows: MappingRow[], index: number, patch: Partial<MappingRow>): MappingRow[] {
  return rows.map((row, at) => (at === index ? { ...row, ...patch } : row));
}

function replaceAt(list: string[], index: number, next: string): string[] {
  return list.map((entry, at) => (at === index ? next : entry));
}

function removeAt(list: MappingRow[] | string[], index: number): FieldValue {
  return (list as Array<MappingRow | string>).filter((_, at) => at !== index) as FieldValue;
}
