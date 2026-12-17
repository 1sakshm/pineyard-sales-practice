import { describe, expect, it } from 'vitest';
import {
  CsvImportError,
  aggregateAddResults,
  buildHeadline,
  buildSampleCsv,
  cellAt,
  chunkIds,
  deriveVariableMap,
  destinationOf,
  duplicateHeaderColumns,
  emittedHeaders,
  findVariableMappingConflicts,
  guessColumnMapping,
  parseCsv,
  previewRows,
  UPLOAD_PART_BYTES,
  serialiseMappedCsv,
  serialiseMappedCsvParts,
  setDestination,
  setIncluded,
  splitTags,
  storageKey,
  translateRows,
  type ColumnMapping,
  type VariableSources,
} from '@/lib/campaigns/csv-import';

/**
 * The CSV import rules.
 *
 * Pure, because every one of them is a claim about the operator's own file and
 * a claim that is wrong is one they act on: a mis-parsed row imports the wrong
 * number, a mis-guessed header dials a postcode, a mis-derived variable puts
 * one column's value into a prompt under another column's name.
 */

describe('parseCsv', () => {
  it('reads quoted fields with embedded commas, quotes and newlines', () => {
    const parsed = parseCsv('phone,name\n"+911","Doe, ""Jr"""\n"+912","two\nlines"\n');

    expect(parsed.headers).toEqual(['phone', 'name']);
    expect(parsed.rows[0].cells).toEqual(['+911', 'Doe, "Jr"']);
    expect(parsed.rows[1].cells).toEqual(['+912', 'two\nlines']);
  });

  it('handles CRLF and a BOM on the first header only', () => {
    const parsed = parseCsv('﻿phone,name\r\n+911,Ada\r\n');

    expect(parsed.headers).toEqual(['phone', 'name']);
    expect(parsed.rows[0].cells).toEqual(['+911', 'Ada']);
  });

  it('normalises a CRLF inside a quoted field to a newline', () => {
    const parsed = parseCsv('phone,note\r\n+911,"a\r\nb"\r\n');

    expect(parsed.rows[0].cells[1]).toBe('a\nb');
  });

  it('trims headers but leaves cells alone', () => {
    const parsed = parseCsv(' phone , name \n +911 , Ada \n');

    expect(parsed.headers).toEqual(['phone', 'name']);
    expect(parsed.rows[0].cells).toEqual([' +911 ', ' Ada ']);
  });

  it('keeps a ragged row as it is and reads a missing cell as empty', () => {
    const parsed = parseCsv('phone,name,city\n+911\n');

    expect(parsed.rows[0].cells).toEqual(['+911']);
    expect(cellAt(parsed.rows[0], 2)).toBe('');
  });

  it('numbers rows by the line they end on, counting blank lines and wrapped fields', () => {
    const parsed = parseCsv('phone\n\n+911\n"+912\n2"\n+913\n');

    // Line 1 header, line 2 blank, line 3 first row, lines 4-5 the wrapped
    // one, line 6 the last. The server measures the same way.
    expect(parsed.rows.map((row) => row.line)).toEqual([3, 5, 6]);
  });

  it('tells an empty file apart from one with no rows under its header', () => {
    expect(() => parseCsv('')).toThrowError(CsvImportError);
    expect(() => parseCsv('')).toThrowError(/no header row/);
    expect(() => parseCsv('phone,name\n')).toThrowError(/no contacts under it/);

    try {
      parseCsv('phone\n');
    } catch (error) {
      expect((error as CsvImportError).code).toBe('NO_ROWS');
    }
  });

  it('reads a final row with no trailing newline', () => {
    expect(parseCsv('phone\n+911').rows).toHaveLength(1);
  });
});

describe('guessColumnMapping', () => {
  it('guesses contact fields through spacing, underscores and case', () => {
    const mapping = guessColumnMapping(['Phone Number', 'Full_Name', 'E-Mail', 'Segment']);

    expect(mapping.phone).toBe(0);
    expect(mapping.name).toBe(1);
    expect(mapping.email).toBe(2);
    expect(mapping.tags).toBe(3);
    expect(mapping.metadata.size).toBe(0);
  });

  it('maps no variable when it is given no sources, and stores what it did not claim', () => {
    const mapping = guessColumnMapping(['phone', 'order_number', 'balance']);

    expect(mapping.variables).toEqual({});
    expect([...mapping.metadata]).toEqual([1, 2]);
  });

  it('leaves a second candidate for the same field as extra data', () => {
    const mapping = guessColumnMapping(['phone', 'mobile']);

    expect(mapping.phone).toBe(0);
    expect(mapping.metadata.has(1)).toBe(true);
  });
});

/**
 * Auto-mapping is exact, and the whole design rests on what "exact" means:
 * `storageKey` — trim and lowercase — which is not a second opinion about the
 * header but the very function that decides the `Contact.metadata` key the
 * dispatcher resolves against at call time. A match is a key identity.
 *
 * The tests that pin the NON-matches are the important ones. Drifting onto
 * `normaliseHeader` would make them all pass as matches and would silently
 * reintroduce the fuzzy guessing the importer deliberately refuses.
 */
describe('guessColumnMapping, auto-mapping variables', () => {
  const agent = ['order_number', 'city', 'plan'];

  it('maps a header that is literally a declared variable name', () => {
    const mapping = guessColumnMapping(['phone', 'order_number'], { agent });

    expect(mapping.variables[1]).toBe('order_number');
    expect(mapping.autoVariables[1]).toBe('agent');
  });

  it('matches case-insensitively and keeps the agent spelling, not the file spelling', () => {
    const mapping = guessColumnMapping(['phone', '  Order_Number  '], { agent });

    // The agent's spelling: the platform interpolates the variable by name,
    // so the file's casing must not reach the prompt.
    expect(mapping.variables[1]).toBe('order_number');
  });

  it('does not match a header that differs by spacing or punctuation', () => {
    const headers = ['phone', 'Order Number', 'ordernumber', 'order-number'];
    const mapping = guessColumnMapping(headers, { agent });

    expect(mapping.variables).toEqual({});
    expect(mapping.autoVariables).toEqual({});
    // Not dropped, though — still imported as extra data.
    expect([...mapping.metadata]).toEqual([1, 2, 3]);
  });

  it('leaves the phone column alone even when the agent declares that name', () => {
    const mapping = guessColumnMapping(['phone', 'city'], { agent: ['phone', 'city'] });

    expect(mapping.phone).toBe(0);
    expect(mapping.variables[0]).toBeUndefined();
    // The other column is unaffected by the contact field winning column 0.
    expect(mapping.variables[1]).toBe('city');
  });

  it('replays the campaign map, and the replay beats an agent name match', () => {
    const mapping = guessColumnMapping(['phone', 'city'], {
      agent,
      campaignMap: { city: 'customer_city' },
    });

    expect(mapping.variables[1]).toBe('customer_city');
    expect(mapping.autoVariables[1]).toBe('campaign');
  });

  it('stores every auto-mapped column as extra data', () => {
    // A variable whose source column was never stored resolves to nothing on
    // every call, so this is the difference between mapping and pretending to.
    const mapping = guessColumnMapping(['phone', 'city'], { agent });

    expect(mapping.metadata.has(1)).toBe(true);
  });

  it('derives a map that is additive over the campaign\u2019s existing one', () => {
    // `isAdditiveVariableMapUpdate` refuses a PATCH on a live campaign unless
    // every existing key keeps its value, and replay-before-agent-match is
    // what stops this from *re-pointing* one. Note the narrowness: the same
    // rule refuses a DROPPED key too, and nothing here can reproduce a key
    // whose column this file does not carry — the caller merges over the
    // existing map for that. These headers are also the easy case, where the
    // header and the storage key agree; the block below is the one that does
    // not.
    const headers = ['phone', 'city', 'plan'];
    const existing = { city: 'customer_city' };
    const mapping = guessColumnMapping(headers, { agent, campaignMap: existing });
    const derived = deriveVariableMap(headers, mapping);

    for (const [key, value] of Object.entries(existing)) expect(derived[key]).toBe(value);
    expect(derived.plan).toBe('plan');
  });

  it('ignores a campaign map entry no column in this file matches', () => {
    const headers = ['phone', 'plan'];
    const mapping = guessColumnMapping(headers, { campaignMap: { city: 'customer_city' } });

    expect(mapping.variables).toEqual({});
    expect(deriveVariableMap(headers, mapping)).toEqual({});
  });
});

/**
 * The cases where the header and the `Contact.metadata` key are *not* the same
 * string.
 *
 * `emittedHeaders` renames a stored column headed with a reserved contact-field
 * name to `<name>_extra`, and `Campaign.variableMap` is keyed the renamed way.
 * Every test in the block above uses headers where the two agree, so none of
 * them can see a replay that looks itself up under the wrong key.
 */
describe('guessColumnMapping, auto-mapping where the storage key is renamed', () => {
  // `Full Name` takes the name slot through the alias list, which leaves the
  // column literally headed `name` as extra data — emitted as `name_extra`.
  const RENAMED = ['phone', 'Full Name', 'name'];

  it('emits the reserved-name column under a renamed storage key', () => {
    const mapping = guessColumnMapping(RENAMED, {});

    expect(mapping.metadata.has(2)).toBe(true);
    expect(storageKey(RENAMED, mapping, 2)).toBe('name_extra');
  });

  it('replays a saved entry keyed the way the campaign stores it', () => {
    const mapping = guessColumnMapping(RENAMED, {
      agent: ['name'],
      campaignMap: { name_extra: 'customer_name' },
    });

    // Looked up under `name_extra`, not under `name`. Keyed by the header this
    // missed, and the agent pass below then claimed a column the campaign
    // already mapped.
    expect(mapping.variables[2]).toBe('customer_name');
    expect(mapping.autoVariables[2]).toBe('campaign');
  });

  it('stays additive over a saved entry whose column was renamed', () => {
    const existing = { name_extra: 'customer_name' };
    const mapping = guessColumnMapping(RENAMED, { agent: ['name'], campaignMap: existing });
    const derived = deriveVariableMap(RENAMED, mapping);

    // The whole point: re-uploading the same file must not re-point the
    // operator's own saved decision. `isAdditiveVariableMapUpdate` refuses
    // that on a campaign past DRAFT, and silently accepts it in DRAFT.
    for (const [key, value] of Object.entries(existing)) expect(derived[key]).toBe(value);
  });

  it('still matches the agent on the header, and keys the result the stored way', () => {
    const mapping = guessColumnMapping(RENAMED, { agent: ['name'] });

    // The operator's column is called `name` and the agent's variable is
    // called `name`; only the key it lands under is renamed.
    expect(mapping.variables[2]).toBe('name');
    expect(deriveVariableMap(RENAMED, mapping)).toEqual({ name_extra: 'name' });
  });

  it('maps a literal phone column that lost the slot to an alias', () => {
    // The comment used to claim "a header named `phone` stays the dial
    // column". It does not when an alias precedes it: `Mobile` takes the slot
    // and the `phone` column is extra data like any other.
    const headers = ['Mobile', 'phone'];
    const mapping = guessColumnMapping(headers, { agent: ['phone'] });

    expect(mapping.phone).toBe(0);
    expect(mapping.variables[0]).toBeUndefined();
    expect(mapping.variables[1]).toBe('phone');
    expect(deriveVariableMap(headers, mapping)).toEqual({ phone_extra: 'phone' });
  });
});

/**
 * What auto-mapping refuses to decide.
 *
 * Each of these was a mutation the suite did not catch, and each leaves a
 * wrong variable in a live prompt or blocks a file that used to import.
 */
describe('guessColumnMapping, what auto-mapping declines', () => {
  it('leaves a header two columns share alone', () => {
    // A duplicated header is not a key identity, and mapping both points two
    // columns at one variable — which blocks Continue on a file that imported
    // without complaint before anything was auto-mapped.
    const headers = ['phone', 'notes', 'notes'];
    const mapping = guessColumnMapping(headers, { agent: ['notes'] });

    expect(mapping.variables).toEqual({});
    expect(mapping.autoVariables).toEqual({});
    expect(findVariableMappingConflicts(headers, mapping)).toEqual([]);
  });

  it('maps a repeated header no more readily from the campaign than from the agent', () => {
    const headers = ['phone', 'notes', 'notes'];
    const mapping = guessColumnMapping(headers, { campaignMap: { notes: 'call_notes' } });

    expect(mapping.variables).toEqual({});
  });

  it('never matches an empty or whitespace-only header', () => {
    // An empty header is not a name, so neither source may claim it — it is
    // emitted as `column_extra`, which is this app's invention rather than
    // anything the operator wrote.
    const headers = ['phone', '', '   '];
    const mapping = guessColumnMapping(headers, {
      agent: ['city'],
      campaignMap: { column_extra: 'somewhere', '': 'nowhere' },
    });

    expect(mapping.variables).toEqual({});
    expect(mapping.autoVariables).toEqual({});
  });

  it('resolves two agent variables differing only in case by declaration order', () => {
    const first = guessColumnMapping(['phone', 'City'], { agent: ['city', 'CITY'] });
    const second = guessColumnMapping(['phone', 'City'], { agent: ['CITY', 'city'] });

    // Whichever was declared first — the spelling that reaches the prompt must
    // not depend on which end of the array the reader started from.
    expect(first.variables[1]).toBe('city');
    expect(second.variables[1]).toBe('CITY');
  });

  it('screens a saved value the campaign PATCH would refuse, without falling through', () => {
    const mapping = guessColumnMapping(['phone', 'city'], {
      agent: ['city'],
      campaignMap: { city: '9 not a name' },
    });

    // Load-bearing: falling through to the agent here would re-point a key the
    // campaign already holds, which the backend refuses outright past DRAFT.
    expect(mapping.variables).toEqual({});
  });

  it('survives an agent payload that is not the shape it is typed as', () => {
    // `agentVariables` reaches here through an unchecked `api<AgentDetail>`
    // cast, and this runs inside the CSV parse `try` — so a throw is painted
    // as "Could not read that file as CSV.", blaming the operator's file.
    const headers = ['phone', 'city'];
    const shapes = [
      { agent: { nope: true } },
      { agent: [null, 'city'] },
      { agent: 'city' },
      { campaignMap: null },
      { campaignMap: 'city' },
    ];

    for (const shape of shapes) {
      const sources = shape as unknown as VariableSources;
      expect(() => guessColumnMapping(headers, sources)).not.toThrow();
    }

    // And the one well-formed name among the malformed entries still lands.
    const mixed = { agent: [null, 'city'] } as unknown as VariableSources;
    expect(guessColumnMapping(headers, mixed).variables[1]).toBe('city');
  });
});

/**
 * The badge is only worth having if it disappears the moment the operator
 * takes the row over. `setDestination` is the single place that can happen,
 * which is why the entry is cleared there and nowhere else.
 */
describe('autoVariables', () => {
  const agent = ['city'];

  it('forgets a row the operator re-points', () => {
    const mapping = guessColumnMapping(['phone', 'city'], { agent });
    const next = setDestination(mapping, 1, { kind: 'variable', name: 'town' });

    expect(next.variables[1]).toBe('town');
    expect(next.autoVariables[1]).toBeUndefined();
  });

  it('forgets a row the operator excludes', () => {
    const mapping = guessColumnMapping(['phone', 'city'], { agent });
    const next = setIncluded(mapping, 1, false);

    expect(next.autoVariables[1]).toBeUndefined();
  });

  it('does not mutate the mapping it was given', () => {
    const mapping = guessColumnMapping(['phone', 'city'], { agent });
    setDestination(mapping, 1, { kind: 'skip' });

    expect(mapping.autoVariables[1]).toBe('agent');
  });
});

describe('the mapping model', () => {
  const headers = ['a', 'b', 'c'];

  it('displaces the previous claimant into extra data rather than dropping it', () => {
    const first = setDestination(guessColumnMapping(headers), 0, {
      kind: 'contact',
      field: 'phone',
    });
    const second = setDestination(first, 1, { kind: 'contact', field: 'phone' });

    expect(second.phone).toBe(1);
    expect(destinationOf(second, 0)).toEqual({ kind: 'store' });
  });

  it('never mutates the mapping it was given', () => {
    const mapping = guessColumnMapping(headers);
    setDestination(mapping, 0, { kind: 'variable', name: 'x' });

    expect(mapping.variables).toEqual({});
  });

  it('puts a variable-targeted column into extra data too', () => {
    const mapping = setDestination(guessColumnMapping(headers), 2, {
      kind: 'variable',
      name: 'order_id',
    });

    expect(mapping.metadata.has(2)).toBe(true);
    expect(destinationOf(mapping, 2)).toEqual({ kind: 'variable', name: 'order_id' });
  });

  it('clears the slot, the extra data and the variable when a column is skipped', () => {
    const mapped = setDestination(guessColumnMapping(headers), 1, {
      kind: 'variable',
      name: 'plan',
    });
    const skipped = setDestination(mapped, 1, { kind: 'skip' });

    expect(skipped.metadata.has(1)).toBe(false);
    expect(skipped.variables[1]).toBeUndefined();
    expect(destinationOf(skipped, 1)).toEqual({ kind: 'skip' });
  });

  it('treats unticking Include as exactly Skip, and ticking as Store', () => {
    const mapping = setDestination(guessColumnMapping(headers), 0, {
      kind: 'variable',
      name: 'plan',
    });

    expect(destinationOf(setIncluded(mapping, 0, false), 0)).toEqual({ kind: 'skip' });
    // Ticking a column that already has a destination leaves it alone.
    expect(destinationOf(setIncluded(mapping, 0, true), 0)).toEqual({
      kind: 'variable',
      name: 'plan',
    });
  });
});

describe('the headers that go on the wire', () => {
  it('renames a mapped column to the name the server recognises', () => {
    const mapping = setDestination(guessColumnMapping(['Mobile', 'City']), 0, {
      kind: 'contact',
      field: 'phone',
    });

    expect(emittedHeaders(['Mobile', 'City'], mapping)).toEqual(['phone', 'City']);
  });

  it('omits a skipped column', () => {
    const headers = ['phone', 'notes'];
    const mapping = setDestination(guessColumnMapping(headers), 1, { kind: 'skip' });

    expect(emittedHeaders(headers, mapping)).toEqual(['phone', null]);
  });

  it('renames extra data that would otherwise be read as a contact column', () => {
    // The operator wants the second column dialled and the first kept as data.
    const headers = ['phone', 'mobile'];
    const mapping = setDestination(guessColumnMapping(headers), 1, {
      kind: 'contact',
      field: 'phone',
    });

    expect(emittedHeaders(headers, mapping)).toEqual(['phone_extra', 'phone']);
    expect(storageKey(headers, mapping, 0)).toBe('phone_extra');
    expect(storageKey(headers, mapping, 1)).toBeNull();
  });

  it('never renames a column onto a header the file already carries', () => {
    // The rename this app performs must not land on a name the operator
    // already used. The two columns would share one stored value, and the
    // warning would name a header that is not the one it is asking them to
    // rename — the collision is ours, not theirs.
    const headers = ['phone_extra', 'phone', 'phone'];
    const mapping = guessColumnMapping(headers);

    expect(emittedHeaders(headers, mapping)).toEqual(['phone_extra', 'phone', 'phone_extra_2']);
    expect(duplicateHeaderColumns(headers, mapping).size).toBe(0);
  });

  it('still leaves two genuinely identical headers as the operator wrote them', () => {
    // Their file, their duplicate: flagged for them to act on, never silently
    // rewritten under them.
    const headers = ['phone', 'plan', 'plan'];

    expect(emittedHeaders(headers, guessColumnMapping(headers))).toEqual(['phone', 'plan', 'plan']);
  });
});

describe('deriveVariableMap', () => {
  it('keys the map the way the contact stores it, in lower case', () => {
    const headers = ['phone', 'Order Number'];
    const mapping = setDestination(guessColumnMapping(headers), 1, {
      kind: 'variable',
      name: 'order_number',
    });

    expect(deriveVariableMap(headers, mapping)).toEqual({ 'order number': 'order_number' });
  });

  it('leaves out a name the campaign PATCH would refuse', () => {
    const headers = ['phone', 'plan'];
    const mapping = setDestination(guessColumnMapping(headers), 1, {
      kind: 'variable',
      name: '2plan',
    });

    expect(deriveVariableMap(headers, mapping)).toEqual({});
  });
});

describe('findVariableMappingConflicts', () => {
  it('blocks two included columns pointing at one variable', () => {
    const headers = ['phone', 'Plan A', 'Plan B'];
    let mapping = setDestination(guessColumnMapping(headers), 1, { kind: 'variable', name: 'plan' });
    mapping = setDestination(mapping, 2, { kind: 'variable', name: 'plan' });

    const [conflict] = findVariableMappingConflicts(headers, mapping);

    expect(conflict.kind).toBe('variable');
    expect(conflict.message).toContain('“Plan A” (column 2) and “Plan B” (column 3)');
    expect(conflict.message).toContain('Store as extra data');
  });

  it('ignores a second column pointing at the same variable once it is excluded', () => {
    const headers = ['phone', 'Plan A', 'Plan B'];
    let mapping = setDestination(guessColumnMapping(headers), 1, { kind: 'variable', name: 'plan' });
    mapping = setDestination(mapping, 2, { kind: 'variable', name: 'plan' });
    mapping = setIncluded(mapping, 2, false);

    expect(findVariableMappingConflicts(headers, mapping)).toEqual([]);
  });

  it('blocks a duplicate header when one of the pair feeds a variable', () => {
    const headers = ['phone', 'plan', 'plan'];
    const mapping = setDestination(guessColumnMapping(headers), 1, {
      kind: 'variable',
      name: 'plan',
    });

    const [conflict] = findVariableMappingConflicts(headers, mapping);

    expect(conflict.kind).toBe('header');
    expect(conflict.message).toContain('Rename one in your file, or exclude it.');
  });

  it('leaves duplicate headers that feed only extra data as an advisory', () => {
    const headers = ['phone', 'plan', 'plan'];
    const mapping = guessColumnMapping(headers);

    expect(findVariableMappingConflicts(headers, mapping)).toEqual([]);
    expect(duplicateHeaderColumns(headers, mapping).get(2)).toBe('plan');
    // Attributed to the second of the pair — the one the operator can act on.
    expect(duplicateHeaderColumns(headers, mapping).has(1)).toBe(false);
  });
});

describe('previewRows', () => {
  const headers = ['phone', 'name'];

  function mappingFor(): ColumnMapping {
    return guessColumnMapping(headers);
  }

  it('names a blank phone cell and a cell that is not a number at all', () => {
    const parsed = parseCsv('phone,name\n,Ada\nnot a number,Bo\n+919876543210,Cy\n');
    const preview = previewRows(parsed, mappingFor());

    expect(preview.total).toBe(3);
    expect(preview.ready).toBe(1);
    expect(preview.problems.map((problem) => problem.problem)).toEqual([
      'No phone number in the mapped column.',
      'That is not a phone number. Use digits, with an optional leading +.',
    ]);
    expect(preview.problems[0].row).toBe(2);
  });

  it('counts a repeated number once, whatever punctuation it was typed with', () => {
    const parsed = parseCsv('phone,name\n+91 98765 43210,Ada\n+919876543210,Bo\n');
    const preview = previewRows(parsed, mappingFor());

    expect(preview.ready).toBe(1);
    expect(preview.duplicatesInFile).toBe(1);
  });

  it('reports every row as unusable when no column is mapped to phone', () => {
    const parsed = parseCsv('a,b\n1,2\n');
    const preview = previewRows(parsed, { phone: -1, metadata: new Set(), variables: {}, autoVariables: {} });

    expect(preview.ready).toBe(0);
    expect(preview.problems).toHaveLength(1);
  });
});

describe('splitTags', () => {
  it('splits on any of the three separators and drops blanks', () => {
    expect(splitTags(' vip; lapsed ,, india|')).toEqual(['vip', 'lapsed', 'india']);
    expect(splitTags('')).toEqual([]);
  });
});

describe('serialiseMappedCsv', () => {
  it('sends the mapped headers, drops skipped columns and re-quotes values', () => {
    const parsed = parseCsv('Mobile,Full Name,Notes\n+911,"Doe, Ada",secret\n');
    let mapping = guessColumnMapping(parsed.headers);
    mapping = setDestination(mapping, 2, { kind: 'skip' });

    expect(serialiseMappedCsv(parsed, mapping).text).toBe('phone,name\n+911,"Doe, Ada"\n');
  });

  it('maps every sent line back to the line in the operator’s own file', () => {
    const parsed = parseCsv('phone\n\n+911\n+912\n');
    const serialised = serialiseMappedCsv(parsed, guessColumnMapping(parsed.headers));

    // The blank line is not sent, so the server's row 2 is the operator's row 3.
    expect(serialised.sourceLines).toEqual({ 2: 3, 3: 4 });
    expect(translateRows([{ row: 2, phone: 'x', reason: 'bad' }], serialised)).toEqual([
      { row: 3, phone: 'x', reason: 'bad' },
    ]);
  });

  /**
   * A quoted header holding a newline — spreadsheet exports wrap them —
   * survives to the wire, so the emitted header spans two physical lines and
   * every data row lands one line later than a single-line seed assumes. The
   * server reports rejects by end line, header lines included; numbered off a
   * seed of 1, every translated reject named the row *after* the bad one, so
   * the result table pointed the operator at a perfectly good number.
   */
  it('numbers rejected rows from where the header actually ends', () => {
    const parsed = parseCsv('"Order\nRef",phone\nA,12345\nB,+919876543210\n');
    const serialised = serialiseMappedCsv(parsed, guessColumnMapping(parsed.headers));

    // The header occupies lines 1–2 of the emitted file, exactly as it does in
    // the operator's own: row A ends on line 3 there and line 3 here.
    expect(serialised.text.startsWith('"Order\nRef",phone\n')).toBe(true);
    expect(serialised.sourceLines).toEqual({ 3: 3, 4: 4 });

    // A server rejection of row 3 names the operator's row 3 — the bad row,
    // not its neighbour.
    expect(translateRows([{ row: 3, phone: '12345', reason: 'bad' }], serialised)).toEqual([
      { row: 3, phone: '12345', reason: 'bad' },
    ]);
  });

  it('leaves a row number it cannot place alone rather than inventing one', () => {
    const parsed = parseCsv('phone\n+911\n');
    const serialised = serialiseMappedCsv(parsed, guessColumnMapping(parsed.headers));

    expect(translateRows([{ row: 99 }], serialised)).toEqual([{ row: 99 }]);
  });

  it('sends exactly the rows the preview counted as ready', () => {
    // Ten data rows: three this app can already rule out, two repeating a
    // number an earlier row carried, five to send. What the operator was told
    // would be skipped has to be what is missing from the file we send —
    // otherwise a bad row comes back a second time as a server rejection and a
    // repeat as "already on this campaign", and the report double-counts the
    // file.
    const parsed = parseCsv(
      [
        'phone,name',
        '+911,a',
        ',b',
        '+912,c',
        'not a number,d',
        '+911,e',
        '+913,f',
        '+914,g',
        'call me,h',
        '+912,i',
        '+915,j',
        '',
      ].join('\n'),
    );
    const mapping = guessColumnMapping(parsed.headers);
    const preview = previewRows(parsed, mapping);
    const serialised = serialiseMappedCsv(parsed, mapping);

    expect(preview.total).toBe(10);
    expect(preview.ready).toBe(5);
    expect(preview.problems.length).toBe(3);
    expect(preview.duplicatesInFile).toBe(2);

    expect(serialised.text).toBe('phone,name\n+911,a\n+912,c\n+913,f\n+914,g\n+915,j\n');
    // And every sent line still names the line it came from in their file.
    expect(serialised.sourceLines).toEqual({ 2: 2, 3: 4, 4: 7, 5: 8, 6: 11 });
  });
});

describe('chunkIds', () => {
  it('never exceeds the cap, even when asked to', () => {
    const ids = Array.from({ length: 10_001 }, (_, index) => `c-${index}`);

    expect(chunkIds(ids, 50_000).map((chunk) => chunk.length)).toEqual([10_000, 1]);
  });

  it('splits at the size asked for and returns nothing for nothing', () => {
    expect(chunkIds(['a', 'b', 'c'], 2).map((chunk) => chunk.length)).toEqual([2, 1]);
    expect(chunkIds([])).toEqual([]);
  });
});

describe('aggregateAddResults', () => {
  it('sums every request rather than reporting the last', () => {
    const total = aggregateAddResults([
      { added: 10_000, duplicates: 3, reopened: true },
      { added: 500, duplicates: 1, reopened: false },
    ]);

    expect(total).toEqual({ added: 10_500, duplicates: 4, reopened: true });
  });

  it('carries a warning and its count through', () => {
    const total = aggregateAddResults([
      { added: 1, duplicates: 0, reopened: false, warning: 'more matched', totalMatching: 42_000 },
    ]);

    expect(total.warning).toBe('more matched');
    expect(total.totalMatching).toBe(42_000);
  });
});

describe('buildHeadline', () => {
  function outcome(
    added: number,
    duplicates: number,
    extra: { reopened?: boolean; invalid?: number; skipped?: number } = {},
  ) {
    return {
      result: {
        added,
        duplicates,
        reopened: extra.reopened ?? false,
        invalid: Array.from({ length: extra.invalid ?? 0 }, (_, index) => ({
          row: index + 2,
          value: '',
          problem: 'bad',
        })),
      },
      skippedBeforeUpload: extra.skipped ?? 0,
      mappingSaved: null,
    };
  }

  it('says nothing was imported when the upload never landed', () => {
    expect(buildHeadline({ result: null, skippedBeforeUpload: 0, mappingSaved: null })).toBe(
      'Nothing was imported.',
    );
  });

  it('separates a file nobody could read from an empty one', () => {
    expect(buildHeadline(outcome(0, 0, { invalid: 3 }))).toBe(
      'Nothing was imported. No row in this file could be read.',
    );
    expect(buildHeadline(outcome(0, 0))).toBe('Nothing was imported.');
  });

  it('gives the genuine no-op its own sentence', () => {
    expect(buildHeadline(outcome(0, 500))).toBe(
      'Nothing changed. All 500 contacts in this file were already on this campaign.',
    );
  });

  it('reports the already-known count separately, never summed into the new one', () => {
    const headline = buildHeadline(outcome(200, 300));

    expect(headline).toContain('200 contacts added to this campaign.');
    expect(headline).toContain('300 contacts were already on it');
    expect(headline).not.toContain('500');
  });

  it('appends the re-open note to a success, and never to a no-op', () => {
    expect(buildHeadline(outcome(2, 0, { reopened: true }))).toContain('press Resume');
    expect(buildHeadline(outcome(0, 2, { reopened: true }))).not.toContain('press Resume');
  });

  it('says "contact" once and "contacts" otherwise', () => {
    expect(buildHeadline(outcome(1, 0))).toBe('1 contact added to this campaign.');
  });
});

/**
 * The sample file.
 *
 * Every rule here is about what the operator's next upload will auto-map to,
 * so each one is checked by feeding the sample straight back through
 * `parseCsv` + `guessColumnMapping` + `deriveVariableMap` — the exact path the
 * upload dialog takes. A test asserting the header string alone would pass on
 * a file that maps to nothing.
 */
describe('buildSampleCsv', () => {
  const headersOf = (csv: string) => parseCsv(`${csv}\n+919999999999,x\n`).headers;

  it('leads with phone and name, then a column per declared variable in declaration order', () => {
    const csv = buildSampleCsv(['customer_name', 'due_amount'], null);

    expect(csv).toBe('phone,name,customer_name,due_amount');
  });

  it('emits the header row alone, with no data row under it', () => {
    const csv = buildSampleCsv(['due_amount'], null);

    expect(csv.split('\n').filter((line) => line !== '')).toHaveLength(1);
    // The dialog's own reading of it: a header and nothing to import.
    expect(() => parseCsv(csv)).toThrow(CsvImportError);
    expect(() => parseCsv(csv)).toThrow(/no contacts under it/);
  });

  it('auto-maps every variable column it emits, with no operator correction', () => {
    const agent = ['customer_name', 'due_amount'];
    const headers = headersOf(buildSampleCsv(agent, null));
    const mapping = guessColumnMapping(headers, { agent });

    expect(deriveVariableMap(headers, mapping)).toEqual({
      customer_name: 'customer_name',
      due_amount: 'due_amount',
    });
    expect(headers[mapping.phone]).toBe('phone');
  });

  /**
   * The header rule. Emitting the variable NAME here would add a second key
   * for a variable the campaign already maps, leaving the old key resolving
   * against no metadata on every future file.
   */
  it('prefers the storage key the campaign already maps to a variable', () => {
    const csv = buildSampleCsv(['customer_name'], { cust_name: 'customer_name' });

    expect(csv).toBe('phone,name,cust_name');
  });

  it('reproduces an existing mapping verbatim, so the upload PATCHes nothing', () => {
    const agent = ['customer_name'];
    const campaignMap = { cust_name: 'customer_name' };
    const headers = headersOf(buildSampleCsv(agent, campaignMap));

    const derived = deriveVariableMap(headers, guessColumnMapping(headers, { agent, campaignMap }));

    expect(derived).toEqual(campaignMap);
  });

  it('excludes a mapped variable the agent does not declare', () => {
    const csv = buildSampleCsv(['customer_name'], {
      cust_name: 'customer_name',
      old_key: 'retired_variable',
    });

    expect(csv).toBe('phone,name,cust_name');
  });

  it('emits phone and name alone when the agent declares no variables', () => {
    expect(buildSampleCsv([], null)).toBe('phone,name');
  });

  /**
   * A variable named for a contact field. `emittedHeaders` renames a STORED
   * column headed `name` to `name_extra`, which no longer equals the variable
   * name — so keeping both columns would emit one that does not auto-map.
   */
  it('gives the column to a variable named for a contact field, dropping the field', () => {
    const csv = buildSampleCsv(['name'], null);

    expect(csv).toBe('phone,name');

    const headers = headersOf(csv);
    const mapping = guessColumnMapping(headers, { agent: ['name'] });

    // One column, not two headed the same way. The contact-field pass claims
    // it, so the variable is the half that is lost — and no header could have
    // won it, since anything but its own name fails the exact match.
    expect(headers).toEqual(['phone', 'name']);
    expect(headers[mapping.name ?? -1]).toBe('name');
    expect(deriveVariableMap(headers, mapping)).toEqual({});
  });

  it('never emits a duplicate header when a variable is named phone', () => {
    const agent = ['phone', 'customer_name'];
    const headers = headersOf(buildSampleCsv(agent, null));
    const mapping = guessColumnMapping(headers, { agent });

    expect(headers.filter((header) => header === 'phone')).toHaveLength(1);
    expect(duplicateHeaderColumns(headers, mapping).size).toBe(0);
    // The column is the dial column; the variable is the half that is lost,
    // and no header could have won it.
    expect(headers[mapping.phone]).toBe('phone');
    expect(deriveVariableMap(headers, mapping)).toEqual({ customer_name: 'customer_name' });
  });

  it('skips a declared variable whose name is not a legal variable name', () => {
    // `deriveVariableMap` drops these, so a column for one would be a column
    // that stores metadata nothing reads.
    expect(buildSampleCsv(['9lives', 'customer_name'], null)).toBe('phone,name,customer_name');
  });

  /**
   * The fuzzy contact-field pass is the trap here, and it is not the reserved
   * names that spring it. `GUESSES.tags` holds `labels` and `segment`;
   * `GUESSES.email` holds `mail` and `emailaddress`. A variable so named is
   * claimed as a CONTACT FIELD, `serialiseMappedCsv` rewrites its header to
   * `tags`, and the value lands on the contact instead of in the prompt —
   * silently, on every call.
   *
   * `phone` and `name` cannot spring it because columns 1 and 2 hold those
   * slots. So the sample holds the other two slots, and only when it must.
   */
  it('occupies the tags slot when a variable would otherwise be claimed by it', () => {
    const agent = ['segment'];
    const csv = buildSampleCsv(agent, null);

    expect(csv).toBe('phone,name,tags,segment');

    const headers = headersOf(csv);

    expect(deriveVariableMap(headers, guessColumnMapping(headers, { agent }))).toEqual({
      segment: 'segment',
    });
  });

  it('occupies the email slot when a variable would otherwise be claimed by it', () => {
    const agent = ['mail'];
    const headers = headersOf(buildSampleCsv(agent, null));

    expect(headers).toEqual(['phone', 'name', 'email', 'mail']);
    expect(deriveVariableMap(headers, guessColumnMapping(headers, { agent }))).toEqual({
      mail: 'mail',
    });
  });

  it('occupies a slot once, however many variables would be claimed by it', () => {
    expect(buildSampleCsv(['segment', 'labels'], null)).toBe('phone,name,tags,segment,labels');
  });

  it('adds no slot-holder when no variable needs one', () => {
    expect(buildSampleCsv(['customer_name', 'due_amount'], null)).toBe(
      'phone,name,customer_name,due_amount',
    );
  });

  /**
   * The whole claim, end to end: the sample, filled in, is a file the upload
   * sends with its contact column named `phone` and every variable column
   * carried as metadata under the key the dispatcher reads.
   */
  it('round-trips: filled in, it serialises to the file the server wants', () => {
    const agent = ['customer_name', 'due_amount'];
    const filled = `${buildSampleCsv(agent, null)}\n+919999999999,Priya,Priya Sharma,4500\n`;

    const parsed = parseCsv(filled);
    const mapping = guessColumnMapping(parsed.headers, { agent });
    const { text } = serialiseMappedCsv(parsed, mapping);

    expect(text).toBe('phone,name,customer_name,due_amount\n+919999999999,Priya,Priya Sharma,4500\n');
    expect(previewRows(parsed, mapping).problems).toEqual([]);
    expect(deriveVariableMap(parsed.headers, mapping)).toEqual({
      customer_name: 'customer_name',
      due_amount: 'due_amount',
    });
  });

  it('quotes a storage key holding a comma, so the file is still one header row', () => {
    const csv = buildSampleCsv(['customer_name'], { 'last, first': 'customer_name' });
    const headers = headersOf(csv);

    expect(headers).toEqual(['phone', 'name', 'last, first']);
  });
});

/**
 * Production reaches the API through the dashboard's own origin, and Vercel
 * refuses a request body over 4.5 MB there before the backend sees it. A
 * 9,838-row, 102-column export is 5.8 MB, so one file has to travel as
 * several requests, each a complete CSV the server reads on its own.
 */
describe('serialiseMappedCsvParts', () => {
  const bytes = (text: string) => new TextEncoder().encode(text).length;

  it('stays one part, identical to the whole file, when it fits', () => {
    const parsed = parseCsv('phone,name\n+911,a\n+912,b\n');
    const mapping = guessColumnMapping(parsed.headers);

    expect(serialiseMappedCsvParts(parsed, mapping)).toEqual([serialiseMappedCsv(parsed, mapping)]);
  });

  it('keeps every part under the cap, headed, and in file order', () => {
    const rows = Array.from({ length: 40 }, (_, i) => `+91${1000 + i},Name ${i}`);
    const parsed = parseCsv(`phone,name\n${rows.join('\n')}\n`);
    const parts = serialiseMappedCsvParts(parsed, guessColumnMapping(parsed.headers), 120);

    expect(parts.length).toBeGreaterThan(1);
    for (const part of parts) {
      expect(bytes(part.text)).toBeLessThanOrEqual(120);
      expect(part.text.startsWith('phone,name\n')).toBe(true);
    }
    const sent = parts.flatMap((part) => part.text.trim().split('\n').slice(1));
    expect(sent).toEqual(rows);
  });

  it('numbers each part from its own header, mapped back to the operator\u2019s file', () => {
    // Blank line 3 is not sent, so the operator's lines are 2, 4, 5, 6.
    const parsed = parseCsv('phone\n+9110001\n\n+9110002\n+9110003\n+9110004\n');
    const parts = serialiseMappedCsvParts(parsed, guessColumnMapping(parsed.headers), 24);

    expect(parts.map((part) => part.text)).toEqual([
      'phone\n+9110001\n+9110002\n',
      'phone\n+9110003\n+9110004\n',
    ]);
    expect(parts.map((part) => part.sourceLines)).toEqual([
      { 2: 2, 3: 4 },
      { 2: 5, 3: 6 },
    ]);
    // The server's row 3 in the second request is the operator's row 6.
    expect(translateRows([{ row: 3 }], parts[1]!)).toEqual([{ row: 6 }]);
  });

  it('counts a quoted cell spanning lines where it ends, in each part', () => {
    const parsed = parseCsv('phone,note\n+911,"a\nb"\n+912,"c\nd"\n');
    const parts = serialiseMappedCsvParts(parsed, guessColumnMapping(parsed.headers), 20);

    expect(parts).toHaveLength(2);
    expect(parts[0]!.sourceLines).toEqual({ 3: 3 });
    expect(parts[1]!.sourceLines).toEqual({ 3: 5 });
  });

  it('sends a row larger than the cap on its own rather than dropping it', () => {
    const parsed = parseCsv(`phone,note\n+911,${'x'.repeat(50)}\n+912,y\n`);
    const parts = serialiseMappedCsvParts(parsed, guessColumnMapping(parsed.headers), 30);

    expect(parts.map((part) => part.text.split('\n')[1])).toEqual([`+911,${'x'.repeat(50)}`, '+912,y']);
  });

  it('sizes parts in bytes, not characters', () => {
    // Devanagari is three bytes a character in UTF-8, which is what goes on the wire.
    const parsed = parseCsv('phone,name\n+911,\u0905\u0928\u0941\n+912,\u0905\u0928\u0941\n');
    const parts = serialiseMappedCsvParts(parsed, guessColumnMapping(parsed.headers), 30);

    expect(parts).toHaveLength(2);
    for (const part of parts) expect(bytes(part.text)).toBeLessThanOrEqual(30);
  });

  it('also cuts a part at the row cap, however small the rows', () => {
    const parsed = parseCsv('phone\n+9110001\n+9110002\n+9110003\n+9110004\n+9110005\n');
    const parts = serialiseMappedCsvParts(parsed, guessColumnMapping(parsed.headers), 1_000_000, 2);

    expect(parts.map((part) => part.text)).toEqual([
      'phone\n+9110001\n+9110002\n',
      'phone\n+9110003\n+9110004\n',
      'phone\n+9110005\n',
    ]);
    expect(parts[2]!.sourceLines).toEqual({ 2: 6 });
  });

  /** The backend's per-request ceiling: one upload links in one transaction
   *  sized for ten thousand rows, and a phone-only file is ~15 bytes a row. */
  it('sends at most 10,000 rows a part by default', () => {
    const rows = Array.from({ length: 10_001 }, (_, i) => `+91${9_000_000_000 + i}`);
    const parsed = parseCsv(`phone\n${rows.join('\n')}\n`);
    const parts = serialiseMappedCsvParts(parsed, guessColumnMapping(parsed.headers));

    expect(parts.map((part) => part.text.trim().split('\n').length - 1)).toEqual([10_000, 1]);
  });

  it('leaves room under the proxy\u2019s 4.5 MB limit by default', () => {
    expect(UPLOAD_PART_BYTES).toBeLessThan(4.5 * 1024 * 1024 - 64 * 1024);
  });
});
