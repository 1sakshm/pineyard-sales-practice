'use client';

import { useState } from 'react';
import { X } from 'lucide-react';
import { Checkbox, Input, Select } from '@/components/ui/primitives';
import {
  CONTACT_FIELDS,
  CONTACT_FIELD_LABEL,
  VARIABLE_NAME_ERROR,
  VARIABLE_NAME_PATTERN,
  cellAt,
  destinationOf,
  duplicateHeaderColumns,
  findVariableMappingConflicts,
  setDestination,
  setIncluded,
  type ColumnMapping,
  type ContactField,
  type ParsedCsv,
  type VariableOrigin,
} from '@/lib/campaigns/csv-import';

/**
 * One row per column of the file, and the sample values beside the dropdown.
 *
 * **The sample column is the point of this table.** A campaign's variable
 * mapping is otherwise a free-text box on a settings form with the CSV nowhere
 * on screen, so a typo in it is invisible until a live call renders an empty
 * prompt token. Three values from the operator's own file, immediately left of
 * the control that decides where they go, means the mapping is verified by eye
 * rather than recalled.
 *
 * The mapping is applied by rewriting the header row before the file is sent
 * (`serialiseMappedCsv`), because header names are the only mapping the upload
 * endpoint reads. So every choice here is a real one — nothing on this table
 * is a preference the server will ignore.
 */

const SKIP = '__none__';
const FREE_TEXT = '__free_text__';

/** What each origin is allowed to claim on screen. They are worded apart
 *  because they are different claims: one is a name coincidence this app
 *  noticed, the other is the operator's own saved mapping being replayed. */
const ORIGIN_HINT: Record<VariableOrigin, string> = {
  agent: 'matched automatically',
  campaign: 'from this campaign\u2019s mapping',
};

/** The first three values that are actually there, wide-gapped.
 *
 *  The first gap is a non-breaking space: HTML collapses runs of ordinary
 *  spaces, and the wide gap is what keeps three samples readable as three
 *  rather than as one run-on string. */
const SAMPLE_GAP = '\u00A0 ';

export function sampleFor(parsed: ParsedCsv, column: number): string {
  const values: string[] = [];

  for (const row of parsed.rows) {
    const value = cellAt(row, column).trim();
    if (value) values.push(value);
    if (values.length === 3) break;
  }

  return values.length === 0 ? '—' : values.join(SAMPLE_GAP);
}

export function CsvColumnMapper({
  parsed,
  mapping,
  onChange,
  agentVariables,
  variablesUnavailable = false,
}: {
  parsed: ParsedCsv;
  mapping: ColumnMapping;
  onChange: (next: ColumnMapping) => void;
  /** The agent's declared variables. Empty is a real answer — the free-text
   *  option is still offered, because a campaign's map may name a variable the
   *  agent has not declared. */
  agentVariables: string[];
  /** The agent could not be read. Said out loud rather than rendered as an
   *  agent with no variables, which is a different and false claim. */
  variablesUnavailable?: boolean;
}) {
  /** Columns whose destination is being typed rather than picked. Held here
   *  because a half-typed name is not a mapping: it reaches `mapping.variables`
   *  only once it validates, or the derived map would be refused by the PATCH
   *  and take the whole upload's mapping down over a typo still on screen. */
  const [drafts, setDrafts] = useState<Record<number, string>>({});

  const duplicates = duplicateHeaderColumns(parsed.headers, mapping);
  const conflicts = findVariableMappingConflicts(parsed.headers, mapping);

  // A variable the campaign already names but the agent has not declared is
  // still offered, rather than silently reverting to Skip when it is re-opened.
  const declared = Array.from(
    new Set([...agentVariables, ...Object.values(mapping.variables)]),
  ).filter((name) => name.trim().length > 0);

  const included = parsed.headers.filter(
    (_, column) => destinationOf(mapping, column).kind !== 'skip',
  ).length;

  /** Counted from the mapping rather than from the file, so it falls as rows
   *  are taken over and the line disappears when none are left.
   *
   *  Split by origin because the two are different claims, and a summary that
   *  says "matched automatically" over rows every badge calls "from this
   *  campaign's mapping" contradicts itself. */
  const origins = Object.values(mapping.autoVariables);
  const autoCount = origins.length;
  const agentCount = origins.filter((origin) => origin === 'agent').length;

  const commitDraft = (column: number, value: string) => {
    setDrafts((current) => ({ ...current, [column]: value }));

    onChange(
      VARIABLE_NAME_PATTERN.test(value)
        ? setDestination(mapping, column, { kind: 'variable', name: value })
        : // Still stored, just not pointed anywhere: an invalid name must not
          // quietly remove the column from the import as well.
          setDestination(mapping, column, { kind: 'store' }),
    );
  };

  const cancelDraft = (column: number) => {
    setDrafts((current) => {
      const next = { ...current };
      delete next[column];
      return next;
    });
    onChange(setDestination(mapping, column, { kind: 'skip' }));
  };

  return (
    <div>
      <div className="mb-2.5 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 className="text-[13.5px] font-medium">Map columns</h3>
        <p className="text-[12.5px] text-[var(--text-muted)]">
          {/* "Included", not "mapped": a column kept as extra data has no
              destination and is still going to be sent, and a count that
              called it unmapped would read as a column about to be lost. */}
          {included} of {parsed.headers.length} columns included
        </p>
      </div>

      {autoCount > 0 ? (
        <p
          // Deliberately not a live region. This renders with the mapper, and
          // an `aria-live` node present at first paint is not announced — it
          // would then fire on every row the operator takes over, reading a
          // falling count as news. Each row carries its own `aria-describedby`
          // hint, which is where the claim belongs.
          className="mb-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-[12.5px] text-[var(--text-muted)]"
        >
          {/* Named as a thing to check, not as a thing done: these rows reach a
              live prompt, and the sample column beside each one is what makes
              checking them a glance rather than a task. Worded over both
              origins — each row's own badge says which one it was. */}
          {autoCount === 1
            ? '1 column already has a destination below — check it before continuing.'
            : `${autoCount} columns already have destinations below — check them before continuing.`}
          {agentCount > 0
            ? ` ${agentCount === 1 ? 'One was' : `${agentCount} were`} matched to an agent variable by name.`
            : ''}
        </p>
      ) : null}

      {variablesUnavailable ? (
        <p
          role="status"
          className="mb-3 rounded-[var(--radius)] border border-[var(--warning)] px-3 py-2 text-[12.5px] text-[var(--warning)]"
        >
          This campaign’s agent could not be read, so its declared variables are not listed. You can
          still type a variable name, and importing works either way.
        </p>
      ) : null}

      <div className="overflow-hidden rounded-[var(--radius-lg)] border border-[var(--border)]">
        <div className="grid grid-cols-[1fr_1.3fr_1.4fr_auto] gap-x-3 border-b border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-[11.5px] font-medium tracking-[0.06em] text-[var(--text-faint)] uppercase">
          <span>File column</span>
          <span>Sample</span>
          <span>Destination</span>
          <span>Include</span>
        </div>

        {parsed.headers.map((header, column) => {
          const destination = destinationOf(mapping, column);
          const origin = mapping.autoVariables[column];
          const hintId = `csv-auto-${column}`;
          const label = header || '(unnamed)';
          const editing = column in drafts;
          const draft = drafts[column] ?? '';
          const draftInvalid = editing && draft.length > 0 && !VARIABLE_NAME_PATTERN.test(draft);

          const value =
            destination.kind === 'contact'
              ? `contact:${destination.field}`
              : editing
                ? FREE_TEXT
                : destination.kind === 'variable'
                  ? `var:${destination.name}`
                  : SKIP;

          return (
            <div
              key={`${header}-${column}`}
              className="grid grid-cols-[1fr_1.3fr_1.4fr_auto] items-start gap-x-3 border-b border-[var(--border)] px-3 py-2.5 last:border-0"
            >
              <div className="min-w-0">
                <p className="truncate font-mono text-[12.5px]" title={label}>
                  {header ? header : <span className="text-[var(--text-faint)]">(unnamed)</span>}
                </p>
                {duplicates.has(column) ? (
                  <p className="mt-1 text-[12px] text-[var(--danger)]">
                    Another column is also named “{duplicates.get(column)}”. Only the last one is
                    kept.
                  </p>
                ) : null}
              </div>

              <p className="min-w-0 truncate text-[12.5px] text-[var(--text-muted)]">
                {sampleFor(parsed, column)}
              </p>

              <div className="min-w-0">
                {editing ? (
                  <div className="flex items-start gap-1.5">
                    <div className="min-w-0 flex-1">
                      <Input
                        autoFocus
                        value={draft}
                        placeholder="order_number"
                        aria-label={`New variable name for column ${label}`}
                        aria-invalid={draftInvalid || undefined}
                        onChange={(event) => commitDraft(column, event.target.value)}
                        className="font-mono"
                      />
                      {draftInvalid ? (
                        <p role="alert" className="mt-1 text-[12px] text-[var(--danger)]">
                          {VARIABLE_NAME_ERROR}
                        </p>
                      ) : null}
                    </div>
                    <button
                      type="button"
                      aria-label={`Cancel new variable name for column ${label}`}
                      onClick={() => cancelDraft(column)}
                      className="mt-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
                    >
                      <X size={14} />
                    </button>
                  </div>
                ) : (
                  <Select
                    value={value}
                    aria-label={`Destination for column ${label}`}
                    // So the badge is spoken with the control it describes,
                    // not left as a visual-only footnote beside it.
                    aria-describedby={origin ? hintId : undefined}
                    onChange={(event) => {
                      const chosen = event.target.value;

                      if (chosen === FREE_TEXT) {
                        setDrafts((current) => ({ ...current, [column]: '' }));
                        onChange(setDestination(mapping, column, { kind: 'store' }));
                        return;
                      }

                      if (chosen === SKIP) {
                        if (destination.kind !== 'store') {
                          onChange(setDestination(mapping, column, { kind: 'skip' }));
                        }
                        return;
                      }

                      if (chosen.startsWith('contact:')) {
                        onChange(
                          setDestination(mapping, column, {
                            kind: 'contact',
                            field: chosen.slice('contact:'.length) as ContactField,
                          }),
                        );
                        return;
                      }

                      onChange(
                        setDestination(mapping, column, {
                          kind: 'variable',
                          name: chosen.slice('var:'.length),
                        }),
                      );
                    }}
                  >
                    {/* One sentinel with two readings, and the Include box is
                        what separates them: a column with no destination is
                        either kept as extra data or not sent at all. */}
                    <option value={SKIP}>
                      {destination.kind === 'store' ? 'Store as extra data' : 'Skip this column'}
                    </option>
                    <optgroup label="Contact">
                      {CONTACT_FIELDS.map((field) => (
                        <option key={field} value={`contact:${field}`}>
                          {CONTACT_FIELD_LABEL[field]}
                        </option>
                      ))}
                    </optgroup>
                    <optgroup label="Agent variable">
                      {declared.map((name) => (
                        <option key={name} value={`var:${name}`}>
                          {name}
                        </option>
                      ))}
                      <option value={FREE_TEXT}>Type a new name…</option>
                    </optgroup>
                  </Select>
                )}

                {origin && !editing ? (
                  <p id={hintId} className="mt-1 text-[12px] text-[var(--text-faint)]">
                    {ORIGIN_HINT[origin]}
                  </p>
                ) : null}
              </div>

              <div className="pt-2 text-right">
                {destination.kind === 'contact' ? (
                  // A contact field is included by definition, so there is
                  // nothing to tick — say so rather than showing a box that
                  // cannot be cleared.
                  <span className="text-[12.5px] text-[var(--text-muted)]">Always</span>
                ) : (
                  <Checkbox
                    checked={destination.kind !== 'skip'}
                    aria-label={`Include column ${label}`}
                    onChange={(event) => {
                      if (!event.target.checked) cancelDraft(column);
                      else onChange(setIncluded(mapping, column, true));
                    }}
                  />
                )}
              </div>
            </div>
          );
        })}
      </div>

      {conflicts.length > 0 ? (
        <div
          role="alert"
          className="mt-3 space-y-1.5 rounded-[var(--radius)] border border-[var(--danger)] px-3 py-2.5 text-[12.5px] text-[var(--danger)]"
        >
          {conflicts.map((conflict) => (
            <p key={conflict.message}>{conflict.message}</p>
          ))}
        </div>
      ) : null}

      {mapping.phone < 0 ? (
        <p
          role="alert"
          className="mt-3 rounded-[var(--radius)] border border-[var(--danger)] px-3 py-2.5 text-[12.5px] text-[var(--danger)]"
        >
          Map a column to Phone number to continue.
        </p>
      ) : null}
    </div>
  );
}
