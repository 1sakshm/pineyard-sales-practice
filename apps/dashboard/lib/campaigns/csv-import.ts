/**
 * Reading a contacts CSV, and saying honestly what will happen to it.
 *
 * **The backend infers the mapping from header names and takes nothing else.**
 * `POST …/campaigns/:id/contacts:upload` is a multipart request whose only
 * field is the file; the server lowercases and trims each header, treats
 * `phone`/`name`/`email`/`tags` as contact columns and keeps every other
 * non-empty column as metadata keyed by that lowercased header. There is no
 * mapping parameter, and inventing one would produce a control that reports
 * success and changes nothing.
 *
 * So the mapping is expressed in the only language that endpoint speaks: the
 * **header row is rewritten** before the file is sent (`serialiseMappedCsv`).
 * Pointing a column at Phone number renames its header to `phone`; skipping a
 * column omits it; storing one keeps it, under a header that cannot collide
 * with a reserved name. Nothing here is a private protocol — the file that
 * lands on the server is a file the operator could have saved themselves.
 *
 * Two things this file deliberately does **not** do:
 *
 * - **It does not decide whether a number is valid.** The server uses
 *   libphonenumber's full metadata, which is not a dependency of this app and
 *   is not going to become one for a preview. A second, weaker validator here
 *   would disagree with the server on exactly the rows an operator cares about
 *   — the ones that were rejected. What is mirrored is only what is pure and
 *   exact: a blank cell, and the backend's own `HARMLESS_FORMAT` shape rule.
 *   Everything else is reported *after* the upload, from the server's own
 *   `invalid[]`, which is the authority.
 * - **It does not re-derive the default country.** That is `campaign.defaultCountry`,
 *   the same field the upload route passes to the parser. The review step names
 *   it; it never computes one.
 */

import type { TopupResult } from '@/lib/types';

/** The four headers the backend gives a column of its own. Everything else is
 *  metadata, verbatim, keyed by the lowercased header. */
export const CONTACT_FIELDS = ['phone', 'name', 'email', 'tags'] as const;

export type ContactField = (typeof CONTACT_FIELDS)[number];

export const CONTACT_FIELD_LABEL: Record<ContactField, string> = {
  phone: 'Phone number',
  name: 'Name',
  email: 'Email',
  tags: 'Tags',
};

/** The backend's grammar for a `variableMap` value, restated so a typo is
 *  caught in the box the operator typed it into rather than by a PATCH that
 *  takes the whole upload's mapping down with it. */
export const VARIABLE_NAME_PATTERN = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

export const VARIABLE_NAME_ERROR =
  'Use letters, numbers and underscores, starting with a letter or underscore.';

/** `POST …/campaigns/:id/contacts` refuses more than this many ids in one
 *  request. The upload endpoint has no such cap — it takes a whole file. */
export const MAX_CONTACTS_PER_REQUEST = 10_000;

/* ------------------------------------------------------------------ parsing */

export interface CsvRecord {
  cells: string[];
  /**
   * The line this record **ended** on, 1-based, with the header as line 1.
   *
   * The server reports a rejected row by the same measure (`info.lines` from
   * its parser), and blank lines and quoted fields spanning several lines both
   * make this diverge from the record's index. A row number pointing at the
   * wrong line is worse than none, because it sends the operator to a row that
   * looks fine.
   */
  line: number;
}

export interface ParsedCsv {
  headers: string[];
  rows: CsvRecord[];
}

export type CsvImportErrorCode = 'NO_HEADER' | 'NO_ROWS';

/** A problem with the file as a whole — no row in it could have succeeded. */
export class CsvImportError extends Error {
  constructor(
    readonly code: CsvImportErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'CsvImportError';
  }
}

const NO_HEADER_MESSAGE = 'That file has no header row. The first line must name the columns.';
const NO_ROWS_MESSAGE = 'That file has a header row but no contacts under it.';

/**
 * A real RFC-4180 character scanner.
 *
 * `split(',')` is wrong on the first file with a comma inside a quoted name,
 * which is most exports of most CRMs. Quoted fields, embedded commas and
 * newlines, `""` escapes, CRLF and a BOM on the first header are all handled;
 * ragged rows are kept as they are, because a short row is a row with empty
 * trailing cells rather than a file-level fault.
 */
export function parseCsv(text: string): ParsedCsv {
  // Only the first character: a BOM anywhere else is data, and stripping it
  // would edit a value the operator can see in their own file.
  const source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;

  const records: CsvRecord[] = [];
  let cells: string[] = [];
  let field = '';
  let line = 1;
  let quoted = false;
  let index = 0;

  const endField = () => {
    cells.push(field);
    field = '';
  };

  const endRecord = (endLine: number) => {
    endField();
    // A line holding nothing at all is skipped, exactly as the server's parser
    // skips it — but `line` has already counted it, so the numbering still
    // matches the file.
    if (!(cells.length === 1 && cells[0] === '')) records.push({ cells, line: endLine });
    cells = [];
  };

  while (index < source.length) {
    const char = source[index];

    if (quoted) {
      if (char === '"') {
        if (source[index + 1] === '"') {
          field += '"';
          index += 2;
          continue;
        }
        quoted = false;
        index += 1;
        continue;
      }
      if (char === '\r' && source[index + 1] === '\n') {
        field += '\n';
        line += 1;
        index += 2;
        continue;
      }
      if (char === '\n') line += 1;
      field += char;
      index += 1;
      continue;
    }

    if (char === '"') {
      quoted = true;
      index += 1;
      continue;
    }
    if (char === ',') {
      endField();
      index += 1;
      continue;
    }
    if (char === '\r') {
      index += 1;
      continue;
    }
    if (char === '\n') {
      endRecord(line);
      line += 1;
      index += 1;
      continue;
    }

    field += char;
    index += 1;
  }

  if (field !== '' || cells.length > 0) endRecord(line);

  if (records.length === 0) throw new CsvImportError('NO_HEADER', NO_HEADER_MESSAGE);

  const [header, ...rows] = records;

  if (rows.length === 0) throw new CsvImportError('NO_ROWS', NO_ROWS_MESSAGE);

  return { headers: header.cells.map((cell) => cell.trim()), rows };
}

/** A cell a ragged row does not have. Absent and empty are the same claim
 *  about a spreadsheet, and the server reads both as empty. */
export function cellAt(record: CsvRecord, column: number): string {
  return record.cells[column] ?? '';
}

/* ------------------------------------------------------------------ mapping */

export interface ColumnMapping {
  /** `-1` when nothing is pointed at the phone column. */
  phone: number;
  name?: number;
  email?: number;
  tags?: number;
  /** Columns stored on the contact as extra data. Never holds a contact-field
   *  column: those have columns of their own. */
  metadata: Set<number>;
  /** `column index → agent variable name`. */
  variables: Record<number, string>;
  /**
   * `column index → what decided it`, for the subset of `variables` this app
   * chose rather than the operator.
   *
   * Purely for what the mapper says on screen; it never reaches the wire. A
   * column the operator points anywhere is deleted from it, so the badge can
   * never outlive the decision it describes.
   */
  autoVariables: Record<number, VariableOrigin>;
}

/** Which of the two exact-match sources claimed a column. They are shown
 *  differently because they are different claims: one is a name coincidence
 *  this app noticed, the other is the operator's own saved decision. */
export type VariableOrigin = 'agent' | 'campaign';

/** The names an upload can be auto-mapped against. Both optional, and both
 *  absent is the honest default: with no agent and no saved map there is
 *  nothing to match, and nothing is guessed. */
export interface VariableSources {
  /** `Agent.variables`, as declared. */
  agent?: readonly string[];
  /** `Campaign.variableMap` — storage key → variable name. */
  campaignMap?: Readonly<Record<string, string>>;
}

export type Destination =
  | { kind: 'skip' }
  | { kind: 'store' }
  | { kind: 'contact'; field: ContactField }
  | { kind: 'variable'; name: string };

function clone(mapping: ColumnMapping): ColumnMapping {
  return {
    phone: mapping.phone,
    name: mapping.name,
    email: mapping.email,
    tags: mapping.tags,
    metadata: new Set(mapping.metadata),
    variables: { ...mapping.variables },
    autoVariables: { ...mapping.autoVariables },
  };
}

function slotOf(mapping: ColumnMapping, field: ContactField): number {
  return field === 'phone' ? mapping.phone : (mapping[field] ?? -1);
}

function setSlot(mapping: ColumnMapping, field: ContactField, column: number): void {
  if (field === 'phone') mapping.phone = column;
  else if (column < 0) mapping[field] = undefined;
  else mapping[field] = column;
}

function claimedField(mapping: ColumnMapping, column: number): ContactField | null {
  for (const field of CONTACT_FIELDS) if (slotOf(mapping, field) === column) return field;

  return null;
}

/**
 * Fuzzy aliases, for contact fields only.
 *
 * **Variables are never matched fuzzily**, and the reason is still the one
 * this comment has always given: a wrong contact-field guess is visible in the
 * sample column beside it and costs a correction, while a wrong variable guess
 * writes a plausible wrong value into a live prompt, where nothing on the call
 * says which column it came from.
 *
 * Variables are matched **exactly** instead — see `matchVariables`. That is a
 * narrower claim than anything in this list, and deliberately so.
 */
const GUESSES: Record<ContactField, readonly string[]> = {
  phone: ['phone', 'phonenumber', 'mobile', 'mobilenumber', 'number', 'msisdn', 'contact', 'contactnumber'],
  name: ['name', 'fullname', 'firstname', 'contactname', 'customername'],
  email: ['email', 'emailaddress', 'mail'],
  tags: ['tags', 'tag', 'labels', 'segment'],
};

/** Lowercased with whitespace, underscores and hyphens dropped, so
 *  `Phone Number`, `phone_number` and `phone-number` are one word. */
export function normaliseHeader(header: string): string {
  return header.toLowerCase().replace(/[\s_-]+/g, '');
}

/**
 * The header as a name to compare: trimmed and lowercased.
 *
 * Not a second opinion about what the header means — no run of characters is
 * stripped, so this equals the header for every header an operator would call
 * spelled the same. That is the entire reason matching a variable on it is
 * safe where a fuzzy alias would not be.
 *
 * **It is not `storageKey`**, and the two must not be confused. `storageKey`
 * runs the header through `emittedHeaders`, which renames a stored column
 * whose header is a reserved contact-field name to `<name>_extra` — so for
 * exactly those columns the `Contact.metadata` key differs from the header.
 * Anything read out of `Campaign.variableMap`, which is keyed the stored way,
 * must use `storageKey`; only a comparison against a *name* belongs here.
 */
function variableKey(header: string): string {
  return header.trim().toLowerCase();
}

/**
 * Points the columns whose headers *are* variable names at those variables.
 *
 * Runs after the contact-field pass and only over what that pass left as
 * extra data, so a column the pass claimed keeps its field. Note that this is
 * a weaker guarantee than "a header named `phone` stays the dial column": with
 * headers `Mobile, phone` the alias list gives the slot to `Mobile`, and the
 * literal `phone` column is extra data like any other.
 *
 * Two sources, and the order between them is load-bearing:
 *
 * 1. **The campaign's saved map**, replayed by storage key. Not a guess at all
 *    — the operator's own earlier decision about this exact column.
 * 2. **A declared agent variable** whose name equals the header.
 *
 * Replaying first is what keeps the derived map from *re-pointing* a key the
 * campaign already holds, which the backend refuses on a campaign past DRAFT
 * (`isAdditiveVariableMapUpdate`): replay reproduces such an entry verbatim,
 * so the agent pass never reaches a column the campaign already maps.
 * Reversing the two would fail the upload over a mapping the operator never
 * touched.
 *
 * That is the whole of the claim, and it is narrower than "auto-mapping cannot
 * trip the lock". The same rule refuses a *dropped* key just as firmly, and
 * nothing here can reproduce a key whose column is absent from this file — so
 * the caller merges the derived map over the campaign's existing one rather
 * than sending it alone. See the stage-two comment in `csv-upload.tsx`.
 *
 * The agent's spelling wins over the file's, because the platform interpolates
 * the variable by name and the file's casing must not reach the prompt.
 */
function matchVariables(
  mapping: ColumnMapping,
  headers: string[],
  sources: VariableSources,
): void {
  const byName = new Map<string, string>();
  // Both sources cross an unvalidated `api<AgentDetail>` cast, so a wrong
  // shape arrives here as data rather than as a type error — and because this
  // runs inside the parse `try`, a throw would be painted as "Could not read
  // that file as CSV.", blaming the operator's file for a backend problem.
  for (const name of Array.isArray(sources.agent) ? sources.agent : []) {
    if (typeof name !== 'string') continue;
    const key = variableKey(name);
    // First declaration wins, so two agent variables differing only in case
    // resolve by declaration order rather than by whichever happens to be last.
    if (key && !byName.has(key)) byName.set(key, name);
  }

  const campaignMap =
    typeof sources.campaignMap === 'object' && sources.campaignMap !== null
      ? sources.campaignMap
      : {};

  /**
   * Headers that more than one still-unclaimed column shares.
   *
   * A duplicated header is not a key identity — which is the whole licence for
   * matching variables at all — and mapping both columns points two columns at
   * one variable, which `findVariableMappingConflicts` then blocks. That would
   * stop the operator on a file they never mapped, and on one that imported
   * without complaint before. They stay extra data, exactly as before.
   */
  const ambiguous = new Set<string>();
  const seen = new Set<string>();
  headers.forEach((header, column) => {
    if (!mapping.metadata.has(column)) return;
    const key = variableKey(header);
    if (!key) return;
    if (seen.has(key)) ambiguous.add(key);
    seen.add(key);
  });

  headers.forEach((header, column) => {
    // Only columns the contact-field pass left alone.
    if (!mapping.metadata.has(column)) return;

    const key = variableKey(header);
    if (!key || ambiguous.has(key)) return;

    /**
     * Replay is looked up under the key the entry was **written** with.
     *
     * `Campaign.variableMap` is keyed by `storageKey`, and that is not the
     * header: `emittedHeaders` renames a stored column headed `phone`, `name`,
     * `email` or `tags` to `<name>_extra`. Looking a saved entry up under the
     * raw header misses it for exactly those columns, and the agent pass below
     * would then claim a column the campaign already maps — the one thing the
     * order of these two sources exists to prevent.
     *
     * Safe to read mid-loop: `emittedHeaders` treats `store` and `variable`
     * alike, so the assignment below cannot change any column's storage key.
     */
    const stored = storageKey(headers, mapping, column);
    const replayed =
      stored !== null && Object.prototype.hasOwnProperty.call(campaignMap, stored)
        ? campaignMap[stored]
        : undefined;

    // The agent is matched on the header as a *name*, not on the storage key:
    // the operator's column is called `name` and the agent's variable is
    // called `name`. `deriveVariableMap` keys the result by `storageKey` on
    // its own, so the entry still lands where the dispatcher will read it.
    const matched = replayed ?? byName.get(key);
    // An invalid replayed value returns here rather than falling through to
    // the agent, and that is load-bearing: falling through would re-point a
    // key the campaign already holds, which the backend refuses outright on a
    // campaign past DRAFT.
    if (typeof matched !== 'string' || !VARIABLE_NAME_PATTERN.test(matched)) return;

    mapping.variables[column] = matched;
    mapping.autoVariables[column] = replayed === undefined ? 'agent' : 'campaign';
  });
}

/**
 * The opening mapping for a freshly-read file.
 *
 * `sources` is optional, and omitting it is exactly the old behaviour: contact
 * fields guessed, every other column stored as extra data, no variable
 * mapped.
 */
export function guessColumnMapping(headers: string[], sources?: VariableSources): ColumnMapping {
  const mapping: ColumnMapping = {
    phone: -1,
    metadata: new Set(),
    variables: {},
    autoVariables: {},
  };

  headers.forEach((header, column) => {
    const word = normaliseHeader(header);
    const field = CONTACT_FIELDS.find(
      (candidate) => slotOf(mapping, candidate) < 0 && GUESSES[candidate].includes(word),
    );

    if (field) setSlot(mapping, field, column);
    else mapping.metadata.add(column);
  });

  if (sources) matchVariables(mapping, headers, sources);

  return mapping;
}

export function destinationOf(mapping: ColumnMapping, column: number): Destination {
  const field = claimedField(mapping, column);
  if (field) return { kind: 'contact', field };

  const variable = mapping.variables[column];
  if (variable) return { kind: 'variable', name: variable };

  return mapping.metadata.has(column) ? { kind: 'store' } : { kind: 'skip' };
}

/**
 * Re-points one column, keeping the model's three invariants.
 *
 * - **A contact field is a single slot.** Pointing column B at Phone number
 *   releases column A's claim — and A is **displaced into extra data**, never
 *   dropped. Dropping it would silently remove a column from the import that
 *   the operator only re-pointed something else away from.
 * - **A variable target implies extra data.** The runtime resolves
 *   `Campaign.variableMap` against `Contact.metadata`, so a variable whose
 *   source column was never stored resolves to nothing on every call.
 * - **Skip clears all three.** An excluded column contributes no metadata, so
 *   a variable pointed at it would render empty.
 */
export function setDestination(
  mapping: ColumnMapping,
  column: number,
  destination: Destination,
): ColumnMapping {
  const next = clone(mapping);

  const held = claimedField(next, column);
  if (held) setSlot(next, held, -1);
  next.metadata.delete(column);
  delete next.variables[column];
  // Every operator action in the mapper — choosing a destination, typing a
  // name, unticking Include, cancelling a draft — arrives here, so this one
  // line is the whole guarantee that a badge never outlives its decision.
  delete next.autoVariables[column];

  switch (destination.kind) {
    case 'skip':
      break;

    case 'store':
      next.metadata.add(column);
      break;

    case 'contact': {
      const previous = slotOf(next, destination.field);
      if (previous >= 0 && previous !== column) next.metadata.add(previous);
      setSlot(next, destination.field, column);
      break;
    }

    case 'variable':
      next.metadata.add(column);
      next.variables[column] = destination.name;
      break;
  }

  return next;
}

/** Unticking Include is exactly Skip; ticking it stores the column, unless it
 *  already has a destination of its own. */
export function setIncluded(
  mapping: ColumnMapping,
  column: number,
  included: boolean,
): ColumnMapping {
  if (!included) return setDestination(mapping, column, { kind: 'skip' });
  if (destinationOf(mapping, column).kind !== 'skip') return mapping;

  return setDestination(mapping, column, { kind: 'store' });
}

export function includedColumns(mapping: ColumnMapping, headers: string[]): number[] {
  return headers
    .map((_, column) => column)
    .filter((column) => destinationOf(mapping, column).kind !== 'skip');
}

/* ------------------------------------------------------- headers on the wire */

/**
 * The header row as the server will read it.
 *
 * `null` for a column that is not sent at all. A stored column keeps its own
 * header, **except** where that header would be read as a contact column: a
 * spreadsheet with two `phone` columns, one of them extra data, would
 * otherwise have the server take whichever came last as the number to dial.
 */
export function emittedHeaders(headers: string[], mapping: ColumnMapping): (string | null)[] {
  const taken = new Set<string>(CONTACT_FIELDS);
  const emitted: (string | null)[] = headers.map(() => null);

  headers.forEach((header, column) => {
    const destination = destinationOf(mapping, column);
    if (destination.kind === 'contact') emitted[column] = destination.field;
  });

  /**
   * Every header that reaches the wire under its own name, whatever column it
   * sits in.
   *
   * A rename has to avoid all of them and not only the ones already emitted: a
   * literal `phone_extra` to the *left* of a second `phone` column was renamed
   * onto, and the collision was then reported to the operator as two columns of
   * theirs sharing a header — a rename they cannot perform, because the name in
   * the message is one this app invented.
   */
  const ownNames = new Set(
    headers
      .filter(
        (_, column) =>
          emitted[column] === null && destinationOf(mapping, column).kind !== 'skip',
      )
      .map((header) => header.trim().toLowerCase()),
  );

  headers.forEach((header, column) => {
    if (emitted[column] !== null) return;
    if (destinationOf(mapping, column).kind === 'skip') return;

    const own = header.trim();
    let candidate = own;

    // Renamed only where the header would be read as a contact column, or is
    // not a name at all. Two columns that genuinely share a header stay as
    // they are: that is the operator's file, and it is flagged rather than
    // silently rewritten under them.
    if (taken.has(own.toLowerCase()) || own === '') {
      const base = own || 'column';
      candidate = `${base}_extra`;
      let suffix = 2;

      while (taken.has(candidate.toLowerCase()) || ownNames.has(candidate.toLowerCase())) {
        candidate = `${base}_extra_${suffix++}`;
      }

      // Reserved from here, so a later rename does not land on this one.
      taken.add(candidate.toLowerCase());
    }

    emitted[column] = candidate;
  });

  return emitted;
}

/** The `Contact.metadata` key this column will land under, or `null` when it
 *  lands on a contact column of its own or is not sent. */
export function storageKey(
  headers: string[],
  mapping: ColumnMapping,
  column: number,
): string | null {
  if (destinationOf(mapping, column).kind === 'contact') return null;

  const emitted = emittedHeaders(headers, mapping)[column];

  return emitted === null ? null : emitted.trim().toLowerCase();
}

/**
 * The `variableMap` this mapping implies, keyed the way the campaign stores it.
 *
 * The backend keys the map by the **column header** and reads it against
 * `Contact.metadata`, which is keyed by the lowercased header — so the key
 * here is the storage key, not the header as typed.
 */
export function deriveVariableMap(
  headers: string[],
  mapping: ColumnMapping,
): Record<string, string> {
  const derived: Record<string, string> = {};

  for (const [raw, variable] of Object.entries(mapping.variables)) {
    const column = Number(raw);
    const key = storageKey(headers, mapping, column);
    if (key && VARIABLE_NAME_PATTERN.test(variable)) derived[key] = variable;
  }

  return derived;
}

/* ---------------------------------------------------------------- conflicts */

export interface MappingConflict {
  kind: 'variable' | 'header';
  message: string;
}

function quoteColumn(headers: string[], column: number): string {
  return `“${headers[column] || '(unnamed)'}” (column ${column + 1})`;
}

/**
 * The two collisions that must block Continue rather than warn.
 *
 * Either one silently puts one column's value into a live prompt under another
 * column's name, and there is nothing in the call, the campaign or the contact
 * that says which one won.
 */
export function findVariableMappingConflicts(
  headers: string[],
  mapping: ColumnMapping,
): MappingConflict[] {
  const conflicts: MappingConflict[] = [];
  const included = includedColumns(mapping, headers);

  const byVariable = new Map<string, number[]>();
  for (const column of included) {
    const variable = mapping.variables[column];
    if (!variable) continue;
    byVariable.set(variable, [...(byVariable.get(variable) ?? []), column]);
  }

  for (const [variable, columns] of byVariable) {
    if (columns.length < 2) continue;
    conflicts.push({
      kind: 'variable',
      message: `${columns
        .map((column) => quoteColumn(headers, column))
        .join(' and ')} both point at the agent variable ${variable}. Only one of them would reach the call, and which one is not predictable — send one to Store as extra data instead.`,
    });
  }

  const byKey = new Map<string, number[]>();
  for (const column of included) {
    const key = storageKey(headers, mapping, column);
    if (!key) continue;
    byKey.set(key, [...(byKey.get(key) ?? []), column]);
  }

  for (const [, columns] of byKey) {
    if (columns.length < 2) continue;
    if (!columns.some((column) => mapping.variables[column])) continue;
    conflicts.push({
      kind: 'header',
      message: `Two columns are both named ${headers[columns[0]] || '(unnamed)'} (column ${
        columns[0] + 1
      } and column ${
        columns[1] + 1
      }) and one is mapped to an agent variable. They share a single stored value, so the variable would get whichever column happened to be filled in on each row. Rename one in your file, or exclude it.`,
    });
  }

  return conflicts;
}

/**
 * Included columns that share a stored key with an earlier one, attributed to
 * the second and later of them — the ones the operator can act on.
 *
 * Advisory on its own: two extra-data columns with one header is the plain
 * importer's own behaviour and does not put a wrong value into a prompt. It
 * becomes blocking only when a variable points at one of them.
 */
export function duplicateHeaderColumns(
  headers: string[],
  mapping: ColumnMapping,
): Map<number, string> {
  const seen = new Map<string, number>();
  const duplicates = new Map<number, string>();

  for (const column of includedColumns(mapping, headers)) {
    const key = storageKey(headers, mapping, column);
    if (!key) continue;
    if (seen.has(key)) duplicates.set(column, headers[column] || '(unnamed)');
    else seen.set(key, column);
  }

  return duplicates;
}

/* ------------------------------------------------------------------ preview */

/** The separators a spreadsheet's tags cell might use, mirroring the server:
 *  the operator did not choose one, their CRM's export did. */
const TAG_SEPARATORS = /[;,|]/;

export function splitTags(raw: string): string[] {
  return raw
    .split(TAG_SEPARATORS)
    .map((tag) => tag.trim())
    .filter((tag) => tag.length > 0);
}

/**
 * The one phone rule this app can mirror exactly.
 *
 * It is the backend's own `HARMLESS_FORMAT`: a leading `+` is optional and may
 * only appear first, and letters, extensions and an interior `+` are rejected
 * outright rather than stripped — silently deleting characters is how a label
 * or a vanity number becomes a different dial target. Whether the digits form
 * a real number is decided by the server, with metadata this app does not ship.
 */
const HARMLESS_FORMAT = /^\+?[\d\s().-]+$/;

export const NO_PHONE_PROBLEM = 'No phone number in the mapped column.';
export const NOT_A_NUMBER_PROBLEM =
  'That is not a phone number. Use digits, with an optional leading +.';

export interface RowProblem {
  /** The line in the operator's own file, header as line 1. */
  row: number;
  value: string;
  problem: string;
}

export interface CsvPreview {
  /** Data rows in the file. */
  total: number;
  /** Rows with nothing this app can already rule out. Not a promise: the
   *  server decides whether each number is real. */
  ready: number;
  problems: RowProblem[];
  /** Rows repeating a number an earlier row in the same file already carried.
   *  The server keeps one contact per workspace phone, so these collapse. */
  duplicatesInFile: number;
}

/**
 * Every row sorted into the ones this app has already ruled out and the ones
 * it is sending.
 *
 * **One walk, one set of rules.** The preview counts what comes out of this and
 * the serialiser sends what comes out of this, so the two cannot disagree about
 * which rows the operator was told about. They did: the preview reported the
 * bad rows and the in-file repeats as skipped and the serialiser sent the file
 * whole, so each of those rows was counted twice on the result — once here and
 * again as a server rejection or as "already on this campaign".
 */
function sortRows(
  parsed: ParsedCsv,
  mapping: ColumnMapping,
): { preview: CsvPreview; ready: CsvRecord[] } {
  const problems: RowProblem[] = [];
  const ready: CsvRecord[] = [];
  const seen = new Set<string>();
  let duplicatesInFile = 0;

  for (const record of parsed.rows) {
    const raw = mapping.phone < 0 ? '' : cellAt(record, mapping.phone).trim();

    if (!raw) {
      problems.push({ row: record.line, value: '', problem: NO_PHONE_PROBLEM });
      continue;
    }

    if (!HARMLESS_FORMAT.test(raw)) {
      problems.push({ row: record.line, value: raw, problem: NOT_A_NUMBER_PROBLEM });
      continue;
    }

    // Compared with the punctuation removed, because `+91 98765 43210` and
    // `+919876543210` are one number and two strings. Not canonicalised — that
    // needs the metadata this app does not carry — so this counts the
    // duplicates it can see and never claims to have counted them all.
    const compact = raw.replace(/[\s().-]/g, '');
    if (seen.has(compact)) duplicatesInFile += 1;
    else {
      seen.add(compact);
      ready.push(record);
    }
  }

  return {
    preview: { total: parsed.rows.length, ready: ready.length, problems, duplicatesInFile },
    ready,
  };
}

export function previewRows(parsed: ParsedCsv, mapping: ColumnMapping): CsvPreview {
  return sortRows(parsed, mapping).preview;
}

/* -------------------------------------------------------------- serialising */

function quoteCell(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

export interface SerialisedCsv {
  text: string;
  /**
   * `line in the file we send → line in the operator's own file`.
   *
   * The server reports a rejected row by the line it fell on in what it
   * received, and what it received has had blank lines and skipped columns
   * removed. Without this the result step would point an operator at a row
   * that looks fine.
   */
  sourceLines: Record<number, number>;
}

/**
 * The mapping, expressed as the file the server would have wanted.
 *
 * Skipped columns are dropped, a mapped column's header becomes the reserved
 * name, and everything else keeps its own header. Values are re-quoted rather
 * than trusted, so a cell holding a comma survives the round trip.
 *
 * **Only the rows the preview called ready are sent**, from the same walk that
 * counted them. A row the operator has already been told is being skipped must
 * not also arrive at the server: it would come back as a rejection or as a
 * contact already on the campaign, and the result step would count one row of
 * their file twice.
 */
export function serialiseMappedCsv(parsed: ParsedCsv, mapping: ColumnMapping): SerialisedCsv {
  return serialiseMappedCsvParts(parsed, mapping, Infinity)[0]!;
}

/**
 * The largest file one upload request carries, in bytes.
 *
 * Production reaches the API through this app's own origin
 * (`BACKEND_PROXY_ORIGIN`, see `next.config.ts`), and Vercel refuses a request
 * body over 4.5 MB there with `413 FUNCTION_PAYLOAD_TOO_LARGE` before the
 * backend ever sees it. A 9,838-row export with a hundred columns is 5.8 MB.
 * Set below the limit with room for the multipart wrapper.
 */
export const UPLOAD_PART_BYTES = 4_000_000;

/**
 * Rows a single upload request may carry, whatever their size.
 *
 * The backend links one request's contacts in one transaction sized for its
 * own `MAX_CONTACTS_PER_REQUEST` (10,000), and the byte cap alone does not
 * bound that: a phone-only file is ~15 bytes a row, so a 4 MB part would be a
 * quarter of a million rows and time the transaction out.
 */
export const UPLOAD_PART_ROWS = 10_000;

/**
 * `serialiseMappedCsv`, cut into files of at most `maxBytes` and `maxRows`
 * each.
 *
 * Every part is a complete CSV with the same header row, so the server reads
 * each one exactly as it would the whole file, and numbers its lines from its
 * own header — which is why each part carries its own `sourceLines`. Rows stay
 * in file order and are never split, so a phone repeated across parts merges
 * in the same order it would have within one file. A single row bigger than
 * the cap travels alone rather than being dropped.
 */
export function serialiseMappedCsvParts(
  parsed: ParsedCsv,
  mapping: ColumnMapping,
  maxBytes = UPLOAD_PART_BYTES,
  maxRows = UPLOAD_PART_ROWS,
): SerialisedCsv[] {
  const emitted = emittedHeaders(parsed.headers, mapping);
  const columns = emitted
    .map((header, column) => ({ header, column }))
    .filter((entry): entry is { header: string; column: number } => entry.header !== null);

  // The header can span more than one physical line itself: a quoted header
  // holding a newline survives to the wire (`normaliseHeader` strips it for
  // guessing, `quoteCell` re-emits it verbatim). Seeded at 1 regardless, every
  // rejected row translated below would point one line late per extra header
  // line — naming a good row in the result table while the bad one goes unnamed.
  const headerText = columns.map((entry) => quoteCell(entry.header)).join(',');
  const headerLines = headerText.split('\n').length;
  // Bytes, not characters: UTF-8 is what goes on the wire, and a name in
  // Devanagari is three bytes a character.
  const encoder = new TextEncoder();
  const headerBytes = encoder.encode(headerText).length + 1;

  const parts: SerialisedCsv[] = [];
  let lines = [headerText];
  let sourceLines: Record<number, number> = {};
  let line = headerLines;
  let size = headerBytes;

  for (const record of sortRows(parsed, mapping).ready) {
    const text = columns.map((entry) => quoteCell(cellAt(record, entry.column))).join(',');
    const rowBytes = encoder.encode(text).length + 1;

    // `lines` holds the header too, so its length is the rows so far plus one.
    if (lines.length > 1 && (size + rowBytes > maxBytes || lines.length > maxRows)) {
      parts.push({ text: `${lines.join('\n')}\n`, sourceLines });
      lines = [headerText];
      sourceLines = {};
      line = headerLines;
      size = headerBytes;
    }

    // A cell holding a newline puts the record's end several lines further on,
    // exactly as it does in the operator's file.
    line += text.split('\n').length;
    sourceLines[line] = record.line;
    lines.push(text);
    size += rowBytes;
  }

  parts.push({ text: `${lines.join('\n')}\n`, sourceLines });
  return parts;
}

/* -------------------------------------------------------------------- sample */

/**
 * The file this campaign would accept without a single correction.
 *
 * `matchVariables` matches a variable **exactly** — no fuzzy aliases, and that
 * is deliberate — so an operator who does not already know the agent's declared
 * names cannot produce a file that auto-maps, and those names appear nowhere on
 * the Contacts tab. This turns them into a file.
 *
 * Header row only. Uploaded unedited it never reaches the server: `parseCsv`
 * throws `NO_ROWS` and the dialog says so. A placeholder row would instead have
 * travelled and come back as `1 rejected`, blaming the operator's file for a
 * value this app put in it.
 *
 * Three rules decide the headers, and each of them is a claim about what the
 * next upload will do rather than a formatting preference.
 */
export function buildSampleCsv(
  agentVariables: readonly string[],
  variableMap: Readonly<Record<string, string>> | null,
): string {
  /**
   * `variable name → the storage key the campaign ALREADY maps to it`.
   *
   * Rule one. `matchVariables` replays the campaign's saved map before it
   * consults the agent, keyed by `storageKey`, so emitting the saved key makes
   * the upload reproduce the operator's own entry verbatim — `deriveVariableMap`
   * derives it unchanged and stage two's PATCH is a no-op.
   *
   * Emitting the variable NAME instead would *add* a second key pointing at the
   * same variable, leaving `cust_name → customer_name` and
   * `customer_name → customer_name` both live, with the older key resolving
   * against no metadata on every file after this one.
   */
  const savedKey = new Map<string, string>();
  for (const [key, variable] of Object.entries(variableMap ?? {})) {
    // Crosses an unvalidated cast from the API, so a wrong shape arrives here
    // as data rather than as a type error.
    if (typeof key !== 'string' || typeof variable !== 'string') continue;
    if (!savedKey.has(variable)) savedKey.set(variable, key);
  }

  // `phone` and `name` are emitted first and always, which is also what holds
  // their two guess slots against a variable named `mobile` or `customer_name`.
  const taken = new Set(['phone', 'name']);
  const variableColumns: string[] = [];

  for (const name of Array.isArray(agentVariables) ? agentVariables : []) {
    if (typeof name !== 'string') continue;
    // `deriveVariableMap` drops a name this pattern refuses, so a column for
    // one would store metadata that nothing ever reads.
    if (!VARIABLE_NAME_PATTERN.test(name)) continue;

    const header = savedKey.get(name) ?? name;
    const key = header.trim().toLowerCase();
    /**
     * Rule two. A variable named for a contact field shares that field's
     * column rather than adding a second one headed the same way — two
     * identical headers is a file `duplicateHeaderColumns` flags as the
     * operator's own fault for something this app wrote. The variable loses
     * the mapping in that case and there is no header that would win it:
     * anything but its own name fails the exact match.
     */
    if (taken.has(key)) continue;

    taken.add(key);
    variableColumns.push(header);
  }

  /**
   * Rule three, and the one that is easy to miss. The contact-field pass is
   * FUZZY: `GUESSES.tags` holds `labels` and `segment`, `GUESSES.email` holds
   * `mail` and `emailaddress`. A variable so named is claimed as a contact
   * field, `serialiseMappedCsv` rewrites its header to `tags`, and its value
   * lands on the contact instead of in the prompt — silently, on every call.
   *
   * `phone` and `name` cannot be lost that way because their own columns hold
   * those slots. So the sample holds the other two slots as well, and only
   * when a declared variable would otherwise be swallowed by one.
   */
  const slotHolders = (['email', 'tags'] as const).filter((field) => {
    if (taken.has(field)) return false;

    return variableColumns.some((header) => GUESSES[field].includes(normaliseHeader(header)));
  });

  // Ahead of the variable columns: the pass claims the FIRST column matching a
  // field, so a holder behind the column it defends would defend nothing.
  // A column name is the operator's own CSV header, saved back to the
  // campaign by an earlier import, and this file is made to be opened in a
  // spreadsheet. One that a spreadsheet reads as a formula (`=HYPERLINK(...)`)
  // would run there, so it is left out of the sample rather than written.
  return [...['phone', 'name'], ...slotHolders, ...variableColumns.filter((header) => !readsAsFormula(header))]
    .map((header) => quoteCell(header))
    .join(',');
}

/** What Excel, Sheets and LibreOffice evaluate rather than show. */
export function readsAsFormula(cell: string): boolean {
  return /^[\s]*[=+\-@|]/.test(cell) || /^[\t\r\n]/.test(cell);
}

/** Server row numbers, restated in the operator's own file. A row we cannot
 *  place is left alone rather than renumbered to a line that means nothing. */
export function translateRows<T extends { row: number }>(
  rows: readonly T[],
  serialised: SerialisedCsv,
): T[] {
  return rows.map((row) => ({ ...row, row: serialised.sourceLines[row.row] ?? row.row }));
}

/* ----------------------------------------------------------------- batching */

/**
 * Ids in request-sized batches, and **never larger than the cap even when
 * asked for more**. The cap is the server's, so a caller that passes a bigger
 * size is asking for a request that will be refused.
 */
export function chunkIds(ids: readonly string[], size = MAX_CONTACTS_PER_REQUEST): string[][] {
  const limit = Math.max(1, Math.min(size, MAX_CONTACTS_PER_REQUEST));
  const chunks: string[][] = [];

  for (let index = 0; index < ids.length; index += limit) {
    chunks.push(ids.slice(index, index + limit));
  }

  return chunks;
}

/**
 * Several requests, reported as one.
 *
 * Sums rather than reporting the last: a selection split over three requests
 * that reported only the third would claim a few hundred contacts landed when
 * a few thousand did. `reopened` is true if **any** request re-opened the
 * campaign — it only happens once, on the first.
 */
export function aggregateAddResults(results: readonly TopupResult[]): TopupResult {
  const warning = results.find((result) => result.warning)?.warning;
  const totalMatching = results.find((result) => result.totalMatching !== undefined)?.totalMatching;

  return {
    added: results.reduce((sum, result) => sum + result.added, 0),
    duplicates: results.reduce((sum, result) => sum + result.duplicates, 0),
    reopened: results.some((result) => result.reopened),
    ...(warning ? { warning } : {}),
    ...(totalMatching !== undefined ? { totalMatching } : {}),
  };
}

/* ----------------------------------------------------------------- headline */

export interface UploadOutcome {
  /** What the campaign upload returned, or `null` when it never landed. */
  result: { added: number; duplicates: number; reopened: boolean; invalid: RowProblem[] } | null;
  /** Rows this app ruled out before sending, so the arithmetic on screen adds
   *  up to the file the operator picked. */
  skippedBeforeUpload: number;
  /** Whether the derived variable mapping was saved. `null` when there was
   *  none to save. */
  mappingSaved: boolean | null;
}

function contactCount(count: number): string {
  return `${count.toLocaleString()} contact${count === 1 ? '' : 's'}`;
}

/**
 * What happened, in one sentence, with no branch that overstates it.
 *
 * The endpoint creates the contacts **and** assigns them in one call, so there
 * is no "in your library but not on this campaign" outcome to report — that
 * split belongs to a two-endpoint design this backend does not have, and a
 * sentence describing it would send an operator looking through a library tab
 * for contacts that are on the campaign in front of them.
 *
 * What is left still needs five sentences, because the operator's next action
 * differs in each: fix the file, do nothing, press Resume, or nothing at all.
 */
export function buildHeadline(outcome: UploadOutcome): string {
  const { result } = outcome;

  if (result === null) return 'Nothing was imported.';

  const { added, duplicates } = result;
  const rejected = result.invalid.length + outcome.skippedBeforeUpload;

  let headline: string;

  if (added === 0 && duplicates === 0) {
    headline =
      rejected > 0
        ? 'Nothing was imported. No row in this file could be read.'
        : 'Nothing was imported.';
  } else if (added === 0) {
    // The genuine no-op, and worth its own sentence: every other branch here
    // reads as though the upload changed something.
    headline = `Nothing changed. All ${contactCount(
      duplicates,
    )} in this file were already on this campaign.`;
  } else if (duplicates === 0) {
    headline = `${contactCount(added)} added to this campaign.`;
  } else {
    // Reported separately and never summed: they describe different rows, and
    // an operator reading one total cannot tell how much of their file was new.
    headline = `${contactCount(added)} added to this campaign. ${contactCount(
      duplicates,
    )} were already on it and were left as they were.`;
  }

  if (result.reopened && added > 0) {
    headline +=
      ' This finished campaign is now paused, holding just the new contacts — press Resume to start dialling them.';
  }

  return headline;
}
