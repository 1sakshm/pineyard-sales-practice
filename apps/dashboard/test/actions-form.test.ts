import { describe, expect, it } from 'vitest';
import {
  buildActionBody,
  buildPatchBody,
  defaultConditions,
  fieldOfIssue,
  initialValues,
  issuesFrom,
  spreadsheetIdFrom,
  valuesFromInput,
} from '@/lib/actions/form';
import { sourceFor } from '@/lib/actions/catalog';
import { ApiError } from '@/lib/api';

/**
 * What an action form posts, and how a refusal finds its way back to a field.
 *
 * Pure, so the body each form sends is pinned without mounting one — the shape
 * is the platform's contract, and a form is where a contract quietly acquires
 * a second, wrong version of itself.
 */

const lookup = sourceFor('google_sheets', 'lookup_row')!;

describe('a new action’s starting values', () => {
  it('seeds the fields the catalogue gives a default', () => {
    const values = initialValues(lookup);

    expect(values.match_value).toBe('{{callee_phone}}');
  });

  it('leaves everything else empty rather than guessing', () => {
    const values = initialValues(lookup);

    expect(values.spreadsheet_id).toBe('');
    expect(values.sheet_name).toBe('');
  });
});

describe('the body a sheet lookup posts', () => {
  const values = {
    spreadsheet_id: 'sheet-abc',
    sheet_name: 'Leads',
    match_column: 'Phone',
    match_value: '{{callee_phone}}',
    columns: [{ header: 'Business', variable: 'business_name' }],
  };

  it('names the stage, the source and the input the platform expects', () => {
    const body = buildActionBody({
      source: lookup,
      stage: 'pre_call',
      name: 'Leads sheet',
      values,
    });

    expect(body.stage).toBe('pre_call');
    expect(body.source).toEqual({
      kind: 'tool',
      tool_slug: 'google_sheets',
      tool_fn: 'lookup_row',
    });
    // `match_mode` is not a field anybody fills in: every lookup this form
    // saves matches on the phone number, so the platform is told so.
    expect(body.input).toEqual({ ...values, match_mode: 'phone' });
  });

  it('carries the connection when one had to be chosen', () => {
    const body = buildActionBody({
      source: lookup,
      stage: 'pre_call',
      name: 'Leads sheet',
      values,
      connectionId: 'conn-1',
    });

    expect(body.source).toMatchObject({ connection_id: 'conn-1' });
  });

  it('omits the connection when the tool is already bound', () => {
    const body = buildActionBody({ source: lookup, stage: 'pre_call', name: 'n', values });

    expect('connection_id' in (body.source as object)).toBe(false);
  });

  it('drops an empty optional field rather than posting a blank', () => {
    // The platform reads an empty string as a value somebody chose. A blank
    // `sheet_name` is a form field nobody filled in, and posting it makes the
    // refusal name a field the author never touched.
    const body = buildActionBody({
      source: lookup,
      stage: 'pre_call',
      name: 'n',
      values: { ...values, sheet_name: '' },
    });

    expect('sheet_name' in body.input).toBe(false);
  });

  it('drops a column row with neither half filled in', () => {
    const body = buildActionBody({
      source: lookup,
      stage: 'pre_call',
      name: 'n',
      values: { ...values, columns: [...values.columns, { header: '', variable: '' }] },
    });

    expect(body.input.columns).toHaveLength(1);
  });
});

describe('a sheet lookup, which always matches on the phone number', () => {
  // The platform compares exact, case-insensitive text unless told otherwise,
  // and a sheet cell `919876543210` is not the text `+919876543210` the call
  // renders `{{callee_phone}}` as. `match_mode: "phone"` compares the last ten
  // digits instead. The form offers no choice: a lookup here is always a
  // phone lookup, so every save must say so.
  const saved = {
    spreadsheet_id: 'sheet-abc',
    sheet_name: 'Leads',
    match_column: 'Phone',
    match_value: '{{callee_phone}}',
    columns: [{ header: 'Business', variable: 'business_name' }],
  };

  it('tells the platform to match phone numbers on a new lookup', () => {
    const body = buildActionBody({
      source: lookup,
      stage: 'pre_call',
      name: 'Leads sheet',
      values: { ...initialValues(lookup), spreadsheet_id: 'sheet-abc', sheet_name: 'Leads' },
    });

    expect(body.input.match_mode).toBe('phone');
  });

  it('adds phone matching when a lookup saved before it existed is edited', () => {
    const body = buildPatchBody({
      source: lookup,
      stage: 'pre_call',
      name: 'Leads sheet',
      values: valuesFromInput(lookup, saved),
    });

    expect(body.input).toEqual({ ...saved, match_mode: 'phone' });
  });

  it('turns a lookup stored with exact matching into a phone lookup on save', () => {
    // No form of this app ever wrote `exact`, but the input is a free record
    // upstream. Kept as it was, the next save would re-post the very mode
    // that misses the number being called.
    const body = buildPatchBody({
      source: lookup,
      stage: 'pre_call',
      name: 'Leads sheet',
      values: valuesFromInput(lookup, { ...saved, match_mode: 'exact' }),
    });

    expect(body.input.match_mode).toBe('phone');
  });

  it('never adds a match mode to any other source’s input', () => {
    const others = [
      { source: sourceFor('google_sheets', 'append_extraction')!, stage: 'post_call' as const },
      { source: sourceFor('google_sheets', 'append_row')!, stage: 'post_call' as const },
      { source: sourceFor('google_calendar', 'create_event')!, stage: 'post_call' as const },
      { source: sourceFor('gmail', 'send_email')!, stage: 'post_call' as const },
      { source: sourceFor(null, null)!, stage: 'pre_call' as const },
    ];

    for (const { source, stage } of others) {
      const values = initialValues(source);
      const created = buildActionBody({ source, stage, name: 'n', values, functionId: 'fn-1' });
      const edited = buildPatchBody({ source, stage, name: 'n', values });

      expect('match_mode' in created.input, source.id).toBe(false);
      expect('match_mode' in edited.input, source.id).toBe(false);
    }
  });
});

describe('the body an edit sends', () => {
  it('never names the stage or the source, which the platform refuses on an edit', () => {
    // The PATCH is strict: an unknown key is a 422, and `stage` and `source`
    // are exactly the two things an edit cannot change. Sending the create
    // body to the edit route fails every save.
    const body = buildPatchBody({
      source: lookup,
      stage: 'pre_call',
      name: 'Leads sheet',
      values: { spreadsheet_id: 'sheet-abc', sheet_name: 'Leads' },
      exposeAs: 'lead',
    });

    expect('stage' in body).toBe(false);
    expect('source' in body).toBe(false);
    expect(body).toMatchObject({
      name: 'Leads sheet',
      input: { spreadsheet_id: 'sheet-abc', sheet_name: 'Leads' },
      expose_as: 'lead',
    });
  });

  it('sends null to clear the exposed name, which undefined cannot say', () => {
    // Omitted, the platform keeps the name that was there. `null` is the
    // only spelling of "no longer exposed", and the edit route accepts it.
    const body = buildPatchBody({
      source: lookup,
      stage: 'pre_call',
      name: 'n',
      values: {},
      exposeAs: null,
    });

    expect(body.expose_as).toBeNull();
  });

  it('carries whether the call waits on it, and how long', () => {
    const body = buildPatchBody({
      source: lookup,
      stage: 'pre_call',
      name: 'n',
      values: {},
      required: true,
      timeoutMs: 8000,
    });

    expect(body.required).toBe(true);
    expect(body.timeout_ms).toBe(8000);
  });

  it('sends an explicit false, so unticking "required" lands on an edit', () => {
    // The create builder omits a false: the platform's default is false and a
    // key that restates it says nothing. On an edit, omitting it leaves the
    // row required, which is the opposite of what unticking asked for.
    const body = buildPatchBody({
      source: lookup,
      stage: 'pre_call',
      name: 'n',
      values: {},
      required: false,
    });

    expect(body.required).toBe(false);
  });

  it('sends an empty condition list on a post-call edit, so clearing them lands', () => {
    // On a create an empty list is a key that says nothing. On an edit it is
    // the only way to say "stop waiting" — omitted, the platform keeps the
    // conditions the reader just removed, and the action goes on skipping.
    const body = buildPatchBody({
      source: lookup,
      stage: 'post_call',
      name: 'n',
      values: {},
      skipUnless: [],
    });

    expect(body.skip_unless).toEqual([]);
  });

  it('still sends no conditions on a pre-call edit, which the platform refuses', () => {
    const body = buildPatchBody({
      source: lookup,
      stage: 'pre_call',
      name: 'n',
      values: {},
      skipUnless: [],
    });

    expect('skip_unless' in body).toBe(false);
  });
});

describe('a post-call action’s conditions', () => {
  it('sends the paths it waits for', () => {
    const body = buildActionBody({
      source: lookup,
      stage: 'post_call',
      name: 'n',
      values: {},
      skipUnless: ['extraction.callback_at'],
    });

    expect(body.skip_unless).toEqual(['extraction.callback_at']);
  });

  it('omits the key when there are none, rather than sending an empty list', () => {
    const body = buildActionBody({
      source: lookup,
      stage: 'post_call',
      name: 'n',
      values: {},
      skipUnless: [],
    });

    expect('skip_unless' in body).toBe(false);
  });

  it('never sends conditions on a pre-call action, which the platform refuses', () => {
    const body = buildActionBody({
      source: lookup,
      stage: 'pre_call',
      name: 'n',
      values: {},
      skipUnless: ['extraction.callback_at'],
    });

    expect('skip_unless' in body).toBe(false);
  });
});

describe('a spreadsheet pasted as a link', () => {
  it('takes the id out of the URL, which is what people actually have', () => {
    expect(
      spreadsheetIdFrom('https://docs.google.com/spreadsheets/d/1AbC-dEf_123/edit#gid=0'),
    ).toBe('1AbC-dEf_123');
  });

  it('leaves a bare id alone', () => {
    expect(spreadsheetIdFrom('1AbC-dEf_123')).toBe('1AbC-dEf_123');
  });

  it('leaves something it does not recognise alone, rather than mangling it', () => {
    // Guessing here would turn a value the platform would have accepted into
    // one it refuses, and the author would have no idea why.
    expect(spreadsheetIdFrom('not a link')).toBe('not a link');
  });
});

describe('a refusal that names its field', () => {
  it('reads the issues the backend passed through', () => {
    const err = new ApiError('VALIDATION_FAILED', 'Invalid', 422, {
      issues: [{ field: 'input.sheet_name', message: 'Sheet not found' }],
    });

    expect(issuesFrom(err)).toEqual([{ field: 'input.sheet_name', message: 'Sheet not found' }]);
  });

  it('reads them when the backend sent the list itself as the details', () => {
    // The two repos ship separately and the envelope is settled on the other
    // side. Reading one shape only would drop every issue on the day it
    // differs, leaving a refusal with no field attached and no way to notice.
    const err = new ApiError('VALIDATION_FAILED', 'Invalid', 422, [
      { field: 'expose_as', message: 'Required' },
    ]);

    expect(issuesFrom(err)).toEqual([{ field: 'expose_as', message: 'Required' }]);
  });

  it('answers nothing for a failure that is not a validation refusal', () => {
    expect(issuesFrom(new ApiError('UPSTREAM_ERROR', 'boom', 502))).toEqual([]);
  });

  it('answers nothing for a malformed issue list rather than throwing', () => {
    const err = new ApiError('VALIDATION_FAILED', 'Invalid', 422, { issues: 'nope' });

    expect(issuesFrom(err)).toEqual([]);
  });

  it('maps an input path to the field the form draws', () => {
    expect(fieldOfIssue('input.sheet_name')).toBe('sheet_name');
    expect(fieldOfIssue('expose_as')).toBe('expose_as');
  });

  it('maps the platform’s camelCase names onto the form’s own keys', () => {
    // The platform names its fields the way it spells them — `skipUnless`,
    // `exposeAs` — and the form keys them the way the request body does.
    // Unmapped, every one of these sits in the banner beside a control that
    // could have shown it.
    expect(fieldOfIssue('skipUnless[1]')).toBe('skip_unless');
    expect(fieldOfIssue('skipUnless')).toBe('skip_unless');
    expect(fieldOfIssue('exposeAs')).toBe('expose_as');
    expect(fieldOfIssue('timeoutMs')).toBe('timeout_ms');
  });

  it('maps a path into a row list to that list’s own field', () => {
    // `input.columns[2].header` is the platform naming one cell of a row
    // editor. The list is what the form can highlight, so that is where the
    // message goes — attached to nothing, it would sit in the banner and the
    // author would hunt every row for it.
    expect(fieldOfIssue('input.columns[2].header')).toBe('columns');
  });
});

describe('the row lists, which the platform keys differently per function', () => {
  it('sends a lookup’s columns as header and variable', () => {
    const body = buildActionBody({
      source: sourceFor('google_sheets', 'lookup_row')!,
      stage: 'pre_call',
      name: 'n',
      values: { columns: [{ header: 'Business', variable: 'business_name' }] },
    });

    expect(body.input.columns).toEqual([{ header: 'Business', variable: 'business_name' }]);
  });

  it('sends an append’s columns as header and value', () => {
    // The platform's two shapes differ in one key: `lookup_row` maps a column
    // to a VARIABLE, `append_extraction` maps a header to a VALUE. One row
    // editor serving both has to rename on the way out — posting `variable`
    // here is accepted as an object with an unknown key and writes nothing,
    // which is the silent failure worth a test of its own.
    const body = buildActionBody({
      source: sourceFor('google_sheets', 'append_extraction')!,
      stage: 'post_call',
      name: 'n',
      values: { columns: [{ header: 'Callback', variable: '{{extraction.callback_at}}' }] },
    });

    expect(body.input.columns).toEqual([
      { header: 'Callback', value: '{{extraction.callback_at}}' },
    ]);
  });
});

describe('an append-extraction form opened fresh', () => {
  it('starts with a row per extraction key, which is what anybody wants written', () => {
    const values = initialValues(sourceFor('google_sheets', 'append_extraction')!, {
      extractionKeys: ['callback_at', 'email'],
    });

    expect(values.columns).toEqual([
      { header: 'callback_at', variable: '{{extraction.callback_at}}' },
      { header: 'email', variable: '{{extraction.email}}' },
    ]);
  });

  it('starts empty when the agent extracts nothing, rather than with a blank row', () => {
    const values = initialValues(sourceFor('google_sheets', 'append_extraction')!, {
      extractionKeys: [],
    });

    // Empty means the platform's own default: timestamp, session id and every
    // extracted value. A single blank row would look like a mapping somebody
    // started and would turn that default off.
    expect(values.columns).toEqual([]);
  });

  it('leaves a lookup’s columns alone, which name sheet headers rather than keys', () => {
    const values = initialValues(sourceFor('google_sheets', 'lookup_row')!, {
      extractionKeys: ['callback_at'],
    });

    expect(values.columns).toEqual([]);
  });
});

describe('reopening a saved action', () => {
  it('reads an append’s columns back out of the platform’s own key', () => {
    // The mirror of the rename above, and the half that is easy to forget:
    // without it, editing a working append shows every "what to write" box
    // blank, and saving posts the blanks over what was there.
    const values = valuesFromInput(sourceFor('google_sheets', 'append_extraction')!, {
      spreadsheet_id: 'sheet-abc',
      columns: [{ header: 'Callback', value: '{{extraction.callback_at}}' }],
    });

    expect(values.columns).toEqual([
      { header: 'Callback', variable: '{{extraction.callback_at}}' },
    ]);
  });

  it('reads a lookup’s columns back as they were stored', () => {
    const values = valuesFromInput(sourceFor('google_sheets', 'lookup_row')!, {
      columns: [{ header: 'Business', variable: 'business_name' }],
    });

    expect(values.columns).toEqual([{ header: 'Business', variable: 'business_name' }]);
  });

  it('keeps a field the platform stored that this build does not draw', () => {
    // A key added upstream after this build shipped. Dropped here, the next
    // save would silently delete a setting somebody made — the form posts its
    // whole input, so an omission is a removal.
    const values = valuesFromInput(sourceFor('google_sheets', 'append_row')!, {
      spreadsheet_id: 'sheet-abc',
      value_input_option: 'RAW',
    });

    expect(values.value_input_option).toBe('RAW');
  });

  it('starts an absent field empty rather than undefined', () => {
    const values = valuesFromInput(sourceFor('google_sheets', 'lookup_row')!, {});

    expect(values.sheet_name).toBe('');
  });
});

describe('what a conditional action waits for, by default', () => {
  it('waits for the value its key field is templated from', () => {
    const calendar = sourceFor('google_calendar', 'create_event')!;

    // An agent books a callback on one call in five. Without a condition the
    // other four try to create an event starting at nothing, and the action
    // reads as broken when it is doing exactly what it should.
    expect(defaultConditions(calendar, { start: '{{extraction.callback_at}}' })).toEqual([
      'extraction.callback_at',
    ]);
  });

  it('waits for every value the field names, not only the first', () => {
    const calendar = sourceFor('google_calendar', 'create_event')!;

    expect(
      defaultConditions(calendar, { start: '{{extraction.date}} at {{extraction.time}}' }),
    ).toEqual(['extraction.date', 'extraction.time']);
  });

  it('waits for the recipient on an email', () => {
    const gmail = sourceFor('gmail', 'send_email')!;

    expect(defaultConditions(gmail, { to: '{{extraction.email}}' })).toEqual(['extraction.email']);
  });

  it('waits for nothing when the field is a fixed value', () => {
    const gmail = sourceFor('gmail', 'send_email')!;

    // A fixed address is there on every call, so a condition would be a
    // setting that can never fail and reads as one that might.
    expect(defaultConditions(gmail, { to: 'ops@pineyard.example' })).toEqual([]);
  });

  it('waits for nothing on a source with no key field', () => {
    expect(defaultConditions(sourceFor('google_sheets', 'append_row')!, {})).toEqual([]);
  });
});

describe('a function hook', () => {
  const fn = sourceFor(null, null)!;

  it('names the function rather than a tool', () => {
    const body = buildActionBody({
      source: fn,
      stage: 'pre_call',
      name: 'Fetch the account',
      values: {},
      functionId: 'fn-7',
    });

    expect(body.source).toEqual({ kind: 'function', function_id: 'fn-7' });
  });

  it('sends its input as the free object the platform passes through', () => {
    // Not a `columns` list: a function takes whatever object it was written
    // to take, so the row editor is a key/value editor and the rows become
    // the object itself rather than a field inside it.
    const body = buildActionBody({
      source: fn,
      stage: 'post_call',
      name: 'Log the call',
      values: {
        __input: [
          { header: 'contact_id', variable: '{{pineyard_contact_id}}' },
          { header: 'summary', variable: '{{transcript_summary}}' },
        ],
      },
      functionId: 'fn-7',
    });

    expect(body.input).toEqual({
      contact_id: '{{pineyard_contact_id}}',
      summary: '{{transcript_summary}}',
    });
  });

  it('sends an empty object when nothing is mapped, never the rows themselves', () => {
    const body = buildActionBody({
      source: fn,
      stage: 'post_call',
      name: 'Ping',
      values: { __input: [] },
      functionId: 'fn-7',
    });

    expect(body.input).toEqual({});
  });

  it('reads a saved function input back as rows', () => {
    const values = valuesFromInput(fn, { contact_id: '{{pineyard_contact_id}}' });

    expect(values.__input).toEqual([{ header: 'contact_id', variable: '{{pineyard_contact_id}}' }]);
  });
});
