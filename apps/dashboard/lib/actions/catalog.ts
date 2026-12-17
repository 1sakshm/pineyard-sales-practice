/**
 * Every action a workspace can add to an agent, in one array.
 *
 * One array rather than a component per source, because two things this
 * surface has to do are cheap against a list and expensive against a switch
 * statement spread over six forms: **withhold a source until the platform
 * release that runs it is out**, and **never offer a stage a source it would
 * refuse**. Both are a filter here; both are a bug waiting to happen anywhere
 * else.
 *
 * The shapes are the platform's own, restated from §6 of the design so the
 * editor and the picker read one table. Nothing here is invented: a field this
 * file names that the platform does not accept is a 422 on submit, and a field
 * it accepts that this file omits is a capability nobody can reach.
 */

import type { ActionStage } from './stage';

/** One control on a source's form. */
export interface ActionField {
  /** The key inside the hook's `input`. Dotted nowhere — the platform's input
   *  shapes are flat apart from the two row lists, which have their own kind. */
  key: string;
  label: string;
  /**
   * What to draw.
   *
   * `template` is a text field with the `{{` picker on it — the only kind
   * whose value is resolved per call. `rows` and `values` are the two list
   * shapes the Sheets functions take, and each has exactly one form that
   * draws it.
   */
  kind: 'text' | 'template' | 'number' | 'boolean' | 'rows' | 'values' | 'emails';
  /** Refused by the platform when empty, so the form says so before submitting. */
  required?: boolean;
  hint?: string;
  placeholder?: string;
  /** What a new action's field starts at. Absent means empty. */
  initial?: string | number | boolean;
  /**
   * The key the platform expects a `rows` list's second half under.
   *
   * The two Sheets shapes differ in exactly this: `lookup_row` maps a column
   * to a **variable** the prompt names, `append_extraction` maps a header to a
   * **value** it writes. One row editor serves both, so the rename happens on
   * the way out — posting `variable` to an append is accepted as an object
   * with an unknown key and writes nothing, which is silent.
   */
  rowValue?: 'variable' | 'value';
  /** What the second half of a row is called on screen. */
  rowValueLabel?: string;
  /**
   * Seed this list from the agent's extraction keys.
   *
   * Only on the append, where the keys ARE the columns anybody wants written.
   * A lookup's columns name headers in somebody's spreadsheet and have nothing
   * to do with what the call extracted.
   */
  seedFromExtraction?: boolean;
}

export interface ActionSource {
  /** Stable across renders and saved nowhere: `slug:fn`, or `function`. */
  id: string;
  /** `null` on a function hook, which names a function id instead of a tool. */
  slug: string | null;
  fn: string | null;
  label: string;
  description: string;
  stages: ActionStage[];
  /**
   * Whether an admin must have connected a Google account before this can run.
   * A function carries its own URL and headers, so it needs none — gating it
   * on a connection would be a gate on the wrong thing.
   */
  needsConnection: boolean;
  /**
   * The field whose templated value decides whether this action can run at
   * all — an event's start, an email's recipient.
   *
   * It seeds the *Runs only when* condition, which is what stops an agent that
   * books a callback on one call in five from erroring on the other four. A
   * source with no such field takes no condition by default: inventing one
   * would mark an action as conditional on a value it does not depend on.
   * The editor is drawn on every post-call source either way — this only
   * decides what it starts with.
   */
  conditionFrom?: string;
  /**
   * The whole `input` is a free object the author composes, rather than the
   * named fields above.
   *
   * Only a function hook: the platform passes the object straight to whatever
   * URL the function names, so there is no shape to draw. The form holds it as
   * key/template rows under `FREE_INPUT_KEY`.
   */
  freeInput?: boolean;
  /**
   * Input keys every save of this source posts, whatever the form holds.
   *
   * For a platform setting the product has already decided, so there is
   * nothing to draw: a control whose one right answer is fixed is a control
   * somebody can only get wrong. Applied last, over the form's values, so an
   * action stored with another value — or with none, before the key was
   * fixed — is brought onto it by its next save rather than left as it was.
   */
  fixedInput?: Readonly<Record<string, unknown>>;
  /**
   * True for a source the platform cannot run yet (§9 of the design: Calendar
   * and Gmail as post-call hook sources land in a Vocobase release). Hidden
   * behind `NEXT_PUBLIC_ACTIONS_GOOGLE_HOOKS` so this app can ship first.
   */
  awaitingPlatform?: boolean;
  fields: ActionField[];
}

/**
 * Whether the two Google post-call sources may be offered.
 *
 * Read as a whole literal every call, never destructured or cached: Next
 * inlines `process.env.NEXT_PUBLIC_*` textually at build time, so a
 * destructured read compiles to `undefined` and the flag would be permanently
 * off with nothing to debug.
 */
function googleHooksEnabled(): boolean {
  const flag = process.env.NEXT_PUBLIC_ACTIONS_GOOGLE_HOOKS;
  return flag === '1' || flag === 'true';
}

const SOURCES: ActionSource[] = [
  {
    id: 'google_sheets:lookup_row',
    slug: 'google_sheets',
    fn: 'lookup_row',
    label: 'Look up a row in Google Sheets',
    description:
      'Match the number being called against a column, and hand the row’s values to the prompt.',
    stages: ['pre_call'],
    needsConnection: true,
    // The platform compares exact, case-insensitive text unless told
    // otherwise (Vocobase `lifecycleHooks/sheetLookup.ts`), and the number
    // being called renders as `+919876543210` while a sheet usually holds
    // `919876543210` or `09876543210` — so a lookup left on its default
    // misses the very lead it was added to find. `phone` compares the last ten
    // digits instead. Every lookup this form offers is a phone lookup, so it
    // is fixed rather than asked: one keyed on an email or an id would never
    // match, and that is a lookup this form does not offer.
    fixedInput: { match_mode: 'phone' },
    fields: [
      {
        key: 'spreadsheet_id',
        label: 'Spreadsheet',
        kind: 'text',
        required: true,
        hint: 'Paste the sheet’s link or its id.',
      },
      { key: 'sheet_name', label: 'Sheet', kind: 'text', required: true },
      {
        key: 'match_column',
        label: 'Match column',
        kind: 'text',
        required: true,
        hint: 'The column header holding the phone numbers.',
      },
      {
        key: 'match_value',
        label: 'Match against',
        kind: 'template',
        required: true,
        // Every request for this feature has been "find the lead we are about
        // to ring". A blank is a form nobody can fill without knowing the
        // template vocabulary first.
        initial: '{{callee_phone}}',
      },
      {
        key: 'columns',
        label: 'Columns to use',
        kind: 'rows',
        rowValue: 'variable',
        rowValueLabel: 'Variable name',
        hint: 'Each column becomes a variable the prompt can name.',
      },
    ],
  },
  {
    id: 'google_sheets:append_extraction',
    slug: 'google_sheets',
    fn: 'append_extraction',
    label: 'Append the extraction to a sheet',
    description: 'Write what the call extracted as a new row.',
    stages: ['post_call'],
    needsConnection: true,
    fields: [
      { key: 'spreadsheet_id', label: 'Spreadsheet', kind: 'text', required: true },
      { key: 'sheet_name', label: 'Sheet', kind: 'text', required: true },
      {
        key: 'columns',
        label: 'Columns',
        kind: 'rows',
        rowValue: 'value',
        rowValueLabel: 'What to write',
        seedFromExtraction: true,
        // The platform's own default when the key is absent, which is why an
        // agent that extracts nothing leaves this empty rather than seeding a
        // blank row — a blank row would turn that default off.
        hint: 'Leave empty to write the timestamp, the session id and every extracted value.',
      },
    ],
  },
  {
    id: 'google_sheets:append_row',
    slug: 'google_sheets',
    fn: 'append_row',
    label: 'Append a custom row',
    description: 'Write a row you compose yourself, cell by cell.',
    stages: ['post_call'],
    needsConnection: true,
    fields: [
      { key: 'spreadsheet_id', label: 'Spreadsheet', kind: 'text', required: true },
      { key: 'sheet_name', label: 'Sheet', kind: 'text', required: true },
      { key: 'values', label: 'Cells', kind: 'values', required: true },
    ],
  },
  {
    id: 'google_calendar:create_event',
    slug: 'google_calendar',
    fn: 'create_event',
    label: 'Create a calendar event',
    description: 'Book the callback the conversation agreed to.',
    stages: ['post_call'],
    needsConnection: true,
    awaitingPlatform: true,
    conditionFrom: 'start',
    fields: [
      { key: 'summary', label: 'Title', kind: 'template', required: true },
      {
        key: 'start',
        label: 'Starts',
        kind: 'template',
        required: true,
        hint: 'Usually an extracted time, such as {{extraction.callback_at}}.',
      },
      {
        key: 'end',
        label: 'Ends',
        kind: 'template',
        hint: 'Leave empty to end it the minutes below after it starts.',
      },
      {
        key: 'duration_minutes',
        label: 'Minutes',
        kind: 'number',
        initial: 30,
        hint: 'From 5 to 1440. Ignored when an end time is set.',
      },
      { key: 'timezone', label: 'Time zone', kind: 'text' },
      { key: 'description', label: 'Description', kind: 'template' },
      { key: 'attendees', label: 'Attendees', kind: 'emails' },
      { key: 'calendar_id', label: 'Calendar', kind: 'text', initial: 'primary' },
      { key: 'add_meet', label: 'Add a Meet link', kind: 'boolean', initial: false },
    ],
  },
  {
    id: 'gmail:send_email',
    slug: 'gmail',
    fn: 'send_email',
    label: 'Send an email',
    description: 'Mail a summary, a confirmation or a follow-up.',
    stages: ['post_call'],
    needsConnection: true,
    awaitingPlatform: true,
    conditionFrom: 'to',
    fields: [
      { key: 'to', label: 'To', kind: 'template', required: true },
      { key: 'subject', label: 'Subject', kind: 'template', required: true },
      { key: 'body', label: 'Body', kind: 'template', required: true },
      { key: 'cc', label: 'Cc', kind: 'template' },
      { key: 'bcc', label: 'Bcc', kind: 'template' },
      { key: 'reply_to', label: 'Reply to', kind: 'template' },
    ],
  },
  {
    id: 'function',
    slug: null,
    fn: null,
    label: 'Call a function',
    description: 'One of this workspace’s functions, with an input you compose.',
    stages: ['pre_call', 'post_call'],
    needsConnection: false,
    // A function's input is free-form — the platform passes the object
    // through — so the form draws key/template rows rather than named fields.
    freeInput: true,
    fields: [],
  },
];

/**
 * The sources a stage may add, minus anything the platform cannot run yet.
 *
 * The flag governs ADDING only. A hook that already exists is still looked up
 * by `sourceFor`, or turning the flag off would make a live action unreadable
 * and uneditable — a worse state than never having offered it.
 */
export function actionSources(stage: ActionStage): ActionSource[] {
  const googleHooks = googleHooksEnabled();

  return SOURCES.filter(
    (source) => source.stages.includes(stage) && (googleHooks || !source.awaitingPlatform),
  );
}

/** The source a saved hook is an instance of, or `null` for one this build
 *  does not know. A hook naming no tool is a function hook. */
export function sourceFor(
  slug: string | null | undefined,
  fn: string | null | undefined,
): ActionSource | null {
  if (!slug) return SOURCES.find((source) => source.id === 'function') ?? null;

  return SOURCES.find((source) => source.slug === slug && source.fn === fn) ?? null;
}
