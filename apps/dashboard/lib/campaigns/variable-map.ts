import { VARIABLE_NAME_ERROR, VARIABLE_NAME_PATTERN } from '@/lib/campaigns/csv-import';

/**
 * The manual variable-map editor's row model.
 *
 * The CSV importer already writes this map — a column pointed at a variable
 * during an upload lands in `Campaign.variableMap`. This is the other half of
 * the same setting: an operator who did not upload a file, or who wants to
 * rename a variable without re-uploading one, editing the mapping directly.
 *
 * **Rows, not an object.** An object cannot hold a half-typed row: a column
 * with no variable chosen yet is a normal state of an editor and an impossible
 * state of a map, and a model that could not represent it would either drop
 * the row on every keystroke or invent a key nobody typed. The conversion to
 * the stored shape happens once, on save.
 *
 * The rules that matter are the two silent losses, and both are refused rather
 * than resolved: a repeated **column** would keep only the last row, because
 * the map is an object keyed by column; a repeated **variable** would send
 * whichever row the dispatcher writes last. Neither is visible in a saved map.
 */

export interface VariableMapRow {
  /** Stable across edits, so a React key survives a removal above it. Not the
   *  column: a column is edited, and a key that changes remounts the input the
   *  operator is typing in. */
  id: string;
  /** The uploaded column heading. Free text — a heading with a space or a
   *  currency sign in it is not an error. */
  column: string;
  /** The agent variable it fills. Has a grammar; the platform interpolates it
   *  by name. */
  variable: string;
}

/**
 * A ceiling on the editor, not on the API.
 *
 * A CSV can carry more columns than this and the importer may map them all —
 * this is the point past which hand-editing rows stops being the right tool,
 * and it keeps a paste accident from rendering a thousand inputs.
 */
export const MAX_VARIABLE_MAP_ROWS = 60;

let counter = 0;

/** Ids are per-session and never persisted. `crypto.randomUUID` is not used:
 *  this runs in tests and in older browsers, and uniqueness within one editor
 *  is the whole requirement. */
function nextId(): string {
  counter += 1;

  return `vm${counter}`;
}

function emptyRow(): VariableMapRow {
  return { id: nextId(), column: '', variable: '' };
}

/**
 * The stored map, as rows.
 *
 * A campaign that maps nothing opens on ONE empty row rather than on none: an
 * editor rendering as a bare Add button reads as broken, and the first thing
 * an operator wants is somewhere to type.
 *
 * The stored value is a JSON column and this dashboard may be older than the
 * row it is reading, so a shape it cannot read is an empty editor rather than
 * a crashed page — the rule `asExtraction` states for the agent snapshot.
 */
export function rowsFromVariableMap(map: unknown): VariableMapRow[] {
  const entries =
    typeof map === 'object' && map !== null && !Array.isArray(map)
      ? Object.entries(map as Record<string, unknown>)
      : [];

  const rows = entries
    .filter((entry): entry is [string, string] => typeof entry[1] === 'string')
    .map(([column, variable]) => ({ id: nextId(), column, variable }));

  return rows.length > 0 ? rows : [emptyRow()];
}

export function addVariableMapRow(rows: readonly VariableMapRow[]): VariableMapRow[] {
  if (rows.length >= MAX_VARIABLE_MAP_ROWS) return [...rows];

  return [...rows, emptyRow()];
}

export function setVariableMapRow(
  rows: readonly VariableMapRow[],
  id: string,
  patch: Partial<Omit<VariableMapRow, 'id'>>,
): VariableMapRow[] {
  return rows.map((row) => (row.id === id ? { ...row, ...patch } : row));
}

/** Removing the last row leaves one empty row: an editor must never render as
 *  an empty box with no way back into it. */
export function removeVariableMapRow(
  rows: readonly VariableMapRow[],
  id: string,
): VariableMapRow[] {
  const kept = rows.filter((row) => row.id !== id);

  return kept.length > 0 ? kept : [emptyRow()];
}

/**
 * The `Contact.metadata` key a column lands under.
 *
 * The importer stores every mapped column lower-cased and trimmed, and the
 * dispatcher resolves the map against that — so this is the form the map is
 * keyed by, and the form duplicates are judged in. Typing `City` when `city`
 * is already mapped is the same row twice, not two rows.
 */
function storageKey(column: string): string {
  return column.trim().toLowerCase();
}

/** Row id → what is wrong with it. Absent means the row is fine, which
 *  includes the wholly empty row the editor always carries. */
export function variableMapIssues(rows: readonly VariableMapRow[]): Record<string, string> {
  const issues: Record<string, string> = {};
  const columns = new Set<string>();
  const variables = new Set<string>();

  for (const row of rows) {
    const column = storageKey(row.column);
    const variable = row.variable.trim();

    // The editor's own blank row. Not a mistake until half of it is filled in.
    if (!column && !variable) continue;

    if (!variable) {
      issues[row.id] = 'Choose the agent variable this column fills.';
      continue;
    }

    if (!column) {
      issues[row.id] = 'Name the uploaded column this reads from.';
      continue;
    }

    if (!VARIABLE_NAME_PATTERN.test(variable)) {
      issues[row.id] = VARIABLE_NAME_ERROR;
      continue;
    }

    if (columns.has(column)) {
      issues[row.id] = `Another row already reads from “${column}”.`;
      continue;
    }

    if (variables.has(variable)) {
      issues[row.id] = `Another row already fills “${variable}”.`;
      continue;
    }

    columns.add(column);
    variables.add(variable);
  }

  return issues;
}

/**
 * What the editor puts on the wire. Call only on rows with no issues.
 *
 * **An editor emptied to nothing sends `null`, never `{}`.** `null` clears the
 * mapping, and a campaign with no mapping falls back to the agent's own
 * declared variables — which is what an operator who deleted their rows
 * expects. `{}` is a mapping that maps nothing, and the dispatcher reads it as
 * "send no variables at all": the agent would silently start receiving none.
 */
export function variableMapPayload(
  rows: readonly VariableMapRow[],
): Record<string, string> | null {
  const map: Record<string, string> = {};

  for (const row of rows) {
    const column = storageKey(row.column);
    const variable = row.variable.trim();

    if (column && variable) map[column] = variable;
  }

  return Object.keys(map).length > 0 ? map : null;
}
