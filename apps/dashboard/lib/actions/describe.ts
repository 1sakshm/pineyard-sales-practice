/**
 * An owned action's `input`, reduced to the two or three facts that say what
 * it actually does — for the list row, where the whole configuration will not
 * fit and the reader's question is only ever "which sheet?", "to whom?".
 *
 * Per-source rather than generic, because the distinguishing field is
 * different for every source: a dump of the input object buries "Leads" under
 * `match_mode` and `columns`, and a row that names no field at all — which is
 * what this list showed before the workspace owned anything — leaves two
 * sheet lookups on one agent indistinguishable.
 *
 * A source this build does not know still gets a summary. The platform adds
 * hook sources on its own release train, and rendering nothing for one would
 * say "configured with nothing" about an action that runs on every call.
 */

export interface InputField {
  label: string;
  value: string;
}

/** As many fields as fit a list row before it wraps into a paragraph. */
const MAX_FIELDS = 4;

/**
 * The fields worth showing per source, in the order they answer "what is
 * this". Keys not named here are left out even on a known source: `match_mode`
 * and `calendar_id` are configuration, not identity, and the edit form is
 * where the whole of it is read.
 */
const KNOWN: Record<string, Array<{ key: string; label: string }>> = {
  'google_sheets:lookup_row': [
    { key: 'spreadsheet_id', label: 'Spreadsheet' },
    { key: 'sheet_name', label: 'Sheet' },
  ],
  'google_sheets:append_extraction': [
    { key: 'spreadsheet_id', label: 'Spreadsheet' },
    { key: 'sheet_name', label: 'Sheet' },
  ],
  'google_sheets:append_row': [
    { key: 'spreadsheet_id', label: 'Spreadsheet' },
    { key: 'sheet_name', label: 'Sheet' },
  ],
  'google_calendar:create_event': [
    { key: 'summary', label: 'Event' },
    { key: 'start', label: 'Starts' },
  ],
  'gmail:send_email': [
    { key: 'to', label: 'To' },
    { key: 'subject', label: 'Subject' },
  ],
};

export function describeInput(
  toolSlug: string | null | undefined,
  toolFn: string | null | undefined,
  input: Record<string, unknown> | undefined,
): InputField[] {
  if (!input) return [];

  const known = KNOWN[`${toolSlug ?? ''}:${toolFn ?? ''}`];
  const fields: InputField[] = [];

  if (known) {
    for (const { key, label } of known) {
      const value = scalar(input[key]);
      if (value !== null) fields.push({ label, value });
    }

    // A lookup's whole point is which column it matches against what, and the
    // two halves are meaningless apart — a row saying "Phone" does not say
    // what it is compared to. Joined rather than given two rows of their own.
    const column = scalar(input.match_column);
    const against = scalar(input.match_value);
    if (column !== null && against !== null) {
      fields.push({ label: 'Match', value: `${column} = ${against}` });
    }

    return fields.slice(0, MAX_FIELDS);
  }

  // Unknown source: the input's own scalar fields, under their own names. A
  // nested value is skipped rather than JSON-stringified — a row is not where
  // anybody reads an object, and the truncation would read as a bug.
  for (const [key, raw] of Object.entries(input)) {
    if (fields.length >= MAX_FIELDS) break;
    const value = scalar(raw);
    if (value !== null) fields.push({ label: key, value });
  }

  return fields;
}

/**
 * The value as a string, or `null` when it is not a single value.
 *
 * `false` and `0` are values somebody configured and are kept; an empty string
 * is not, because a field rendered as `Sheet:` with nothing after it is worse
 * than the field being absent.
 */
function scalar(value: unknown): string | null {
  if (typeof value === 'string') return value.trim() === '' ? null : value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  return null;
}
