/**
 * What an action form holds, and what it posts.
 *
 * Pure and testable without a DOM, for the reason the dialing window's rules
 * live in a lib: the body is the platform's contract, and a contract assembled
 * inside JSX is one that can only be reached through a render — which is how
 * it acquires a second, slightly different version of itself.
 */

import { ApiError } from '@/lib/api';
import { extractPlaceholders } from '@/lib/variables/registry';
import type { ActionSource } from './catalog';
import type { ActionStage } from './stage';

/**
 * Where a free-form input's key/template rows live in the form's values.
 *
 * Prefixed so it cannot collide with a field key the catalogue names, and
 * stripped on the way out — the rows BECOME the input object rather than
 * sitting inside it.
 */
export const FREE_INPUT_KEY = '__input';

/** One row of a header→variable or header→template mapping. */
export interface MappingRow {
  header: string;
  /** The variable a lookup's column becomes, or the template a column holds. */
  variable: string;
}

export type FieldValue = string | number | boolean | MappingRow[] | string[];
export type FormValues = Record<string, FieldValue>;

export interface ActionBody {
  stage: ActionStage;
  name: string;
  source:
    | { kind: 'tool'; tool_slug: string; tool_fn: string; connection_id?: string }
    | { kind: 'function'; function_id: string };
  input: Record<string, unknown>;
  /** `null` clears it — the one spelling of "no longer exposed" the edit
   *  route accepts. Omitted keeps whatever was there. */
  expose_as?: string | null;
  required?: boolean;
  timeout_ms?: number;
  skip_unless?: string[];
}

/** A new action's fields, seeded from the catalogue's own defaults. */
export function initialValues(
  source: ActionSource,
  context: { extractionKeys?: readonly string[] } = {},
): FormValues {
  const values: FormValues = {};

  if (source.freeInput) values[FREE_INPUT_KEY] = [];

  for (const field of source.fields) {
    if (field.initial !== undefined) {
      values[field.key] = field.initial;
      continue;
    }

    // The append's columns ARE the extraction keys, in the common case — a
    // form that starts blank asks somebody to retype what the agent already
    // declares. An agent that extracts nothing starts empty, which is the
    // platform's own default rather than an unfilled row.
    if (field.seedFromExtraction) {
      values[field.key] = (context.extractionKeys ?? []).map((key) => ({
        header: key,
        variable: `{{extraction.${key}}}`,
      }));
      continue;
    }

    values[field.key] =
      field.kind === 'rows'
        ? []
        : field.kind === 'values' || field.kind === 'emails'
          ? []
          : field.kind === 'boolean'
            ? false
            : '';
  }

  return values;
}

/**
 * A saved action's `input` as the form's own values.
 *
 * The mirror of `cleanInput`, and the half that is easy to forget. Two things
 * it must do:
 *
 * - **Rename an append's row halves back.** Without it, editing a working
 *   append shows every "what to write" box blank, and saving posts the blanks
 *   over what was there.
 * - **Keep a key this build does not draw.** The form posts its whole input,
 *   so an omission is a removal — a field the platform added after this build
 *   shipped would be silently deleted by the next save.
 */
export function valuesFromInput(
  source: ActionSource,
  input: Record<string, unknown>,
): FormValues {
  const values = initialValues(source);

  // A free-form input is the object itself, so every key is a row rather than
  // a field to look up in the catalogue.
  if (source.freeInput) {
    return {
      [FREE_INPUT_KEY]: Object.entries(input).map(([header, value]) => ({
        header,
        variable: String(value ?? ''),
      })),
    };
  }

  for (const [key, raw] of Object.entries(input)) {
    const field = source.fields.find((candidate) => candidate.key === key);

    if (Array.isArray(raw)) {
      values[key] =
        field?.kind === 'rows'
          ? raw.map((row) => ({
              header: String(readKey(row, 'header') ?? ''),
              variable: String(readKey(row, field.rowValue ?? 'variable') ?? ''),
            }))
          : (raw.map((entry) => String(entry ?? '')) as string[]);
      continue;
    }

    values[key] = raw as FieldValue;
  }

  return values;
}

function readKey(row: unknown, key: string): unknown {
  return row && typeof row === 'object' ? (row as Record<string, unknown>)[key] : undefined;
}

/**
 * The values a conditional action should wait for, given what is in its key
 * field.
 *
 * An agent books a callback on one call in five. Without a condition the other
 * four try to create an event starting at nothing — the action errors, and
 * reads as broken when it is doing exactly what it was asked to.
 *
 * Every path the field names, not only the first: `{{extraction.date}} at
 * {{extraction.time}}` needs both, and waiting on one of them is a hook that
 * still fails half the time it fires.
 *
 * A field holding a fixed value yields nothing. It is there on every call, so
 * a condition on it can never fail — and a setting that can never fail reads
 * as one that might.
 */
export function defaultConditions(source: ActionSource, values: FormValues): string[] {
  if (!source.conditionFrom) return [];

  const value = values[source.conditionFrom];
  if (typeof value !== 'string') return [];

  return extractPlaceholders(value);
}

export function buildActionBody(params: {
  source: ActionSource;
  stage: ActionStage;
  name: string;
  values: FormValues;
  /** Required when the tool is not yet bound on the agent; ignored otherwise. */
  connectionId?: string;
  /** Function hooks only. */
  functionId?: string;
  exposeAs?: string;
  required?: boolean;
  timeoutMs?: number;
  skipUnless?: string[];
}): ActionBody {
  const body: ActionBody = {
    stage: params.stage,
    name: params.name,
    source:
      params.source.slug && params.source.fn
        ? {
            kind: 'tool',
            tool_slug: params.source.slug,
            tool_fn: params.source.fn,
            // Only when one had to be chosen. An already-bound tool ignores it
            // upstream, and sending an empty string would fail the workspace
            // check rather than being read as "not supplied".
            ...(params.connectionId ? { connection_id: params.connectionId } : {}),
          }
        : { kind: 'function', function_id: params.functionId ?? '' },
    input: inputFor(params.source, params.values),
  };

  if (params.exposeAs) body.expose_as = params.exposeAs;
  if (params.required === true) body.required = true;
  if (typeof params.timeoutMs === 'number' && params.timeoutMs > 0) {
    body.timeout_ms = params.timeoutMs;
  }

  // Post-call only, and only when there are any. The Pineyard backend refuses
  // conditions on a pre-call action — the voice platform itself would accept
  // them — and an empty list is a key that says nothing while looking like a
  // setting somebody chose.
  if (params.stage === 'post_call' && params.skipUnless && params.skipUnless.length > 0) {
    body.skip_unless = params.skipUnless;
  }

  return body;
}

/** What an edit may change. The platform's PATCH is strict: a key outside
 *  this set is a 422, and `stage` and `source` — what an edit cannot change —
 *  are exactly the keys the create body carries that this must not. */
export interface PatchBody {
  name: string;
  input: Record<string, unknown>;
  /** `null` clears it — the one spelling of "no longer exposed" the edit
   *  route accepts. Omitted keeps whatever was there. */
  expose_as?: string | null;
  required?: boolean;
  timeout_ms?: number;
  skip_unless?: string[];
}

/** The platform's own bounds on a timeout, in milliseconds. Restated here so
 *  the form can refuse before a round trip, and nowhere else. The ceiling is
 *  Vocobase's `TIMEOUT_MAX_MS` (`lifecycleHooks/crud.service.ts`). */
/** Vocobase's `SKIP_UNLESS_MAX` (`lifecycleHooks/crud.service.ts`): the most
 *  values one action may wait for. */
export const CONDITIONS_MAX = 10;

export const TIMEOUT_MS_MIN = 100;
export const TIMEOUT_MS_MAX = 30_000;

/**
 * What an empty timeout falls back to, for this source.
 *
 * The platform gives the two actions that CREATE something — an event, an
 * email — 15 s instead of the 3 s a lookup gets, because one cut off at 3 s
 * may still have landed and a retry makes a second. Stated per source so the
 * hint names the budget the action will actually run with.
 */
export function defaultTimeoutMs(source: ActionSource): number {
  const key = `${source.slug}/${source.fn}`;
  return key === 'google_calendar/create_event' || key === 'gmail/send_email' ? 15_000 : 3_000;
}

/**
 * The Google limits the platform refuses on, restated so the form can refuse
 * first. Vocobase `lifecycleHooks/googleCalendar.ts` (duration 5–1440 minutes,
 * `MAX_ATTENDEES`) and `lifecycleHooks/googleMail.ts` (`MAX_RECIPIENTS`,
 * counted across to, cc, bcc and reply_to together).
 */
export const DURATION_MINUTES_MIN = 5;
export const DURATION_MINUTES_MAX = 1440;
export const MAX_ATTENDEES = 10;
export const MAX_RECIPIENTS = 10;

/**
 * The first Google limit these values break, or `null`.
 *
 * Recipients are counted the platform's way: each field split on commas,
 * blanks dropped. A template such as `{{extraction.email}}` counts as the one
 * address it usually renders to — what it renders is only known on the call,
 * which is exactly why the platform refuses rather than truncates there.
 */
export function googleLimitProblem(
  source: ActionSource,
  values: FormValues,
): ValidationIssue | null {
  if (source.slug === 'google_calendar' && source.fn === 'create_event') {
    const duration = values.duration_minutes;
    if (
      typeof duration === 'number' &&
      (!Number.isInteger(duration) ||
        duration < DURATION_MINUTES_MIN ||
        duration > DURATION_MINUTES_MAX)
    ) {
      return {
        field: 'duration_minutes',
        message: `Minutes must be a whole number between ${DURATION_MINUTES_MIN} and ${DURATION_MINUTES_MAX}.`,
      };
    }

    const attendees = Array.isArray(values.attendees)
      ? (values.attendees as Array<string | MappingRow>).filter(
          (entry) => typeof entry === 'string' && entry.trim() !== '',
        ).length
      : 0;
    if (attendees > MAX_ATTENDEES) {
      return {
        field: 'attendees',
        message: `An event can invite at most ${MAX_ATTENDEES} attendees.`,
      };
    }
  }

  if (source.slug === 'gmail' && source.fn === 'send_email') {
    const count = ['to', 'cc', 'bcc', 'reply_to'].reduce((total, key) => {
      const value = values[key];
      return typeof value === 'string'
        ? total + value.split(',').filter((part) => part.trim() !== '').length
        : total;
    }, 0);
    if (count > MAX_RECIPIENTS) {
      return {
        field: 'to',
        message: `An email can name at most ${MAX_RECIPIENTS} recipients across To, Cc, Bcc and Reply to.`,
      };
    }
  }

  return null;
}

/**
 * The body an edit sends.
 *
 * Its own builder rather than the create body with two keys deleted, so the
 * shape is pinned in one place: an edit that posts the create body fails
 * every save, on every source, with a refusal that names a field the reader
 * never touched.
 */
export function buildPatchBody(params: {
  source: ActionSource;
  stage: ActionStage;
  name: string;
  values: FormValues;
  /** A string sets it, `null` clears it, `undefined` leaves it alone. */
  exposeAs?: string | null;
  required?: boolean;
  timeoutMs?: number;
  skipUnless?: string[];
}): PatchBody {
  const body: PatchBody = {
    name: params.name,
    input: inputFor(params.source, params.values),
  };

  if (params.exposeAs) body.expose_as = params.exposeAs;
  else if (params.exposeAs === null) body.expose_as = null;
  // An explicit false, unlike the create: omitted, the platform keeps the row
  // required, which is the opposite of what unticking the box asked for.
  if (typeof params.required === 'boolean') body.required = params.required;
  if (typeof params.timeoutMs === 'number' && params.timeoutMs > 0) {
    body.timeout_ms = params.timeoutMs;
  }

  // ALWAYS on a post-call edit, an empty list included. A PATCH that omits
  // the key leaves the platform's list as it was — and as it was is the
  // condition the reader just removed, so the action would go on skipping
  // calls it was told to run on. Still never on a pre-call one, which the
  // Pineyard backend refuses (the voice platform would accept it).
  if (params.stage === 'post_call') body.skip_unless = params.skipUnless ?? [];

  return body;
}

/**
 * The `input` either builder posts: what the form holds, then the source's
 * fixed keys over it.
 *
 * One function for both routes, because a fixed key that only the create
 * applied would leave every action saved before it on the old behaviour
 * forever — an edit re-posts the stored value, and nothing else would ever
 * change it. Last, so the fixed value wins over whatever an older save
 * stored under the same key.
 */
function inputFor(source: ActionSource, values: FormValues): Record<string, unknown> {
  const input = source.freeInput
    ? freeInput(values[FREE_INPUT_KEY])
    : cleanInput(values, source);

  return { ...input, ...source.fixedInput };
}

/**
 * The form's values as the platform's `input`.
 *
 * **An empty field is dropped, never posted as `""`.** The platform reads an
 * empty string as a value somebody chose, so a blank optional field would make
 * the refusal name a field the author never touched — and on a field with a
 * default upstream, would override the default with nothing.
 */
function cleanInput(values: FormValues, source: ActionSource): Record<string, unknown> {
  const input: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(values)) {
    if (typeof value === 'string') {
      if (value.trim() === '') continue;
      input[key] = value;
      continue;
    }

    if (Array.isArray(value)) {
      const rows = cleanList(value);
      if (rows.length === 0) continue;
      input[key] = renameRows(rows, source.fields.find((field) => field.key === key)?.rowValue);
      continue;
    }

    input[key] = value;
  }

  return input;
}

/** A row with neither half filled in is an empty row of an editor, not a
 *  mapping. A half-filled one is kept, so the platform can say which half. */
function cleanList(value: MappingRow[] | string[]): MappingRow[] | string[] {
  return (value as Array<MappingRow | string>).filter((entry) =>
    typeof entry === 'string'
      ? entry.trim() !== ''
      : entry.header.trim() !== '' || entry.variable.trim() !== '',
  ) as MappingRow[] | string[];
}

/**
 * Key/template rows as the object a function is handed.
 *
 * An empty mapping is `{}` and never the rows themselves: the platform sends
 * whatever this is straight to the function's URL, so leaking the editor's own
 * shape would post `{"__input": [...]}` to somebody's endpoint.
 */
function freeInput(value: FieldValue | undefined): Record<string, unknown> {
  if (!Array.isArray(value)) return {};

  return Object.fromEntries(
    (value as MappingRow[])
      .filter((row) => typeof row !== 'string' && row.header.trim() !== '')
      .map((row) => [row.header, row.variable]),
  );
}

/**
 * A row list under the key the platform expects its second half in.
 *
 * `lookup_row` takes `variable`, the appends take `value`. The row editor
 * holds one shape; this is where it becomes the platform's.
 */
function renameRows(
  rows: MappingRow[] | string[],
  rowValue: 'variable' | 'value' | undefined,
): unknown[] {
  if (rowValue !== 'value') return rows;

  return (rows as MappingRow[]).map((row) => ({ header: row.header, value: row.variable }));
}

/**
 * The id out of a pasted Google Sheets URL.
 *
 * What anybody actually has is the link from their address bar. Asking for
 * "the id" and refusing the link is a form that demands the reader do a
 * string operation by hand.
 *
 * Anything unrecognised is returned **unchanged**: guessing would turn a value
 * the platform would have accepted into one it refuses, with nothing on screen
 * to say the field had been rewritten.
 */
export function spreadsheetIdFrom(value: string): string {
  const match = /\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/.exec(value);
  return match?.[1] ?? value;
}

export interface ValidationIssue {
  field: string;
  message: string;
}

/**
 * The per-field refusals a 422 carried.
 *
 * **Two shapes are read, and that is deliberate.** The platform's issues pass
 * through the backend verbatim, and which envelope key they land under is
 * settled in the other repo, which ships separately. Reading one shape only
 * would drop every issue on the day they differ — leaving a refusal with no
 * field attached, and nothing on screen to say that anything was lost.
 */
export function issuesFrom(error: unknown): ValidationIssue[] {
  if (!(error instanceof ApiError) || error.code !== 'VALIDATION_FAILED') return [];

  const details = error.details;
  const raw = Array.isArray(details)
    ? details
    : details && typeof details === 'object'
      ? (details as { issues?: unknown }).issues
      : null;

  if (!Array.isArray(raw)) return [];

  return raw
    .map((issue) =>
      issue && typeof issue === 'object'
        ? {
            field: String((issue as { field?: unknown }).field ?? ''),
            message: String((issue as { message?: unknown }).message ?? ''),
          }
        : null,
    )
    .filter((issue): issue is ValidationIssue => issue !== null && issue.field !== '');
}

/**
 * The form field an issue's path names.
 *
 * `input.columns[2].header` is the platform naming one cell of a row editor.
 * The list is what the form can highlight, so the message goes there —
 * attached to nothing it sits in the banner, and the author hunts every row
 * for it.
 */
export function fieldOfIssue(path: string): string {
  const withoutPrefix = path.startsWith('input.') ? path.slice('input.'.length) : path;
  const head = withoutPrefix.split(/[.[]/)[0] ?? withoutPrefix;
  // The platform spells its fields `skipUnless`, `exposeAs`, `timeoutMs`;
  // the form keys them as the request body does. An input key is already
  // snake_case and passes through unchanged.
  return head.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
}
