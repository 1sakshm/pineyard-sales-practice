import { describe, expect, it } from 'vitest';
import {
  MAX_VARIABLE_MAP_ROWS,
  addVariableMapRow,
  removeVariableMapRow,
  rowsFromVariableMap,
  setVariableMapRow,
  variableMapIssues,
  variableMapPayload,
} from '@/lib/campaigns/variable-map';

/**
 * The manual variable-map editor's row model.
 *
 * The CSV importer already writes this map — a column pointed at a variable
 * lands here on upload. This is the other half: an operator who did not upload
 * a file, or who wants to rename a variable without re-uploading one, editing
 * the mapping directly.
 *
 * Rows rather than an object, because an object cannot hold a half-typed row:
 * a column with no variable yet is a normal state of an editor and an
 * impossible state of a map. The conversion happens once, on save.
 */

const rowsOf = (...pairs: [string, string][]) =>
  pairs.map(([column, variable], index) => ({ id: `r${index}`, column, variable }));

describe('rowsFromVariableMap', () => {
  it('reads the stored map into rows, in its own order', () => {
    expect(rowsFromVariableMap({ city: 'lead_city', stage: 'lead_stage' })).toEqual([
      { id: expect.any(String), column: 'city', variable: 'lead_city' },
      { id: expect.any(String), column: 'stage', variable: 'lead_stage' },
    ]);
  });

  /** A campaign that maps nothing opens on one empty row, not on nothing at
   *  all: an editor with no rows and an Add button reads as broken. */
  it('opens a campaign with no mapping on a single empty row', () => {
    expect(rowsFromVariableMap(null)).toEqual([{ id: expect.any(String), column: '', variable: '' }]);
    expect(rowsFromVariableMap({})).toEqual([{ id: expect.any(String), column: '', variable: '' }]);
  });

  /** The stored map is a JSON column and this dashboard may be older than the
   *  row. A shape it cannot read is an empty editor, never a crashed page. */
  it('reads an unusable stored value as an empty editor', () => {
    expect(rowsFromVariableMap(['city'])).toHaveLength(1);
    expect(rowsFromVariableMap({ city: 5 })).toEqual([
      { id: expect.any(String), column: '', variable: '' },
    ]);
  });

  it('gives every row a distinct id, so React keys survive a reorder', () => {
    const rows = rowsFromVariableMap({ a: 'x', b: 'y' });

    expect(new Set(rows.map((r) => r.id)).size).toBe(2);
  });
});

describe('editing rows', () => {
  it('adds an empty row at the end', () => {
    const rows = addVariableMapRow(rowsOf(['city', 'lead_city']));

    expect(rows).toHaveLength(2);
    expect(rows[1]).toMatchObject({ column: '', variable: '' });
  });

  it('refuses to add past the cap', () => {
    const full = Array.from({ length: MAX_VARIABLE_MAP_ROWS }, (_, i) => ({
      id: `r${i}`,
      column: `c${i}`,
      variable: `v${i}`,
    }));

    expect(addVariableMapRow(full)).toHaveLength(MAX_VARIABLE_MAP_ROWS);
  });

  it('changes one field of one row and leaves the rest alone', () => {
    const rows = rowsOf(['city', 'lead_city'], ['stage', 'lead_stage']);

    expect(setVariableMapRow(rows, 'r1', { variable: 'stage_name' })).toEqual([
      { id: 'r0', column: 'city', variable: 'lead_city' },
      { id: 'r1', column: 'stage', variable: 'stage_name' },
    ]);
  });

  /** Removing the last row leaves one empty row rather than nothing: the
   *  editor must never render as an empty box with no way back in. */
  it('leaves one empty row when the last is removed', () => {
    expect(removeVariableMapRow(rowsOf(['city', 'lead_city']), 'r0')).toEqual([
      { id: expect.any(String), column: '', variable: '' },
    ]);
  });
});

describe('variableMapIssues', () => {
  const issues = (...pairs: [string, string][]) => variableMapIssues(rowsOf(...pairs));

  it('finds nothing wrong with a well-formed map', () => {
    expect(issues(['city', 'lead_city'], ['stage', 'lead_stage'])).toEqual({});
  });

  /** A row nobody filled in is not an error — it is the empty row the editor
   *  always keeps. Only a half-filled row is a mistake. */
  it('ignores a wholly empty row', () => {
    expect(issues(['', ''])).toEqual({});
  });

  it('names a row that has a column and no variable', () => {
    expect(issues(['city', ''])).toEqual({ r0: 'Choose the agent variable this column fills.' });
  });

  it('names a row that has a variable and no column', () => {
    expect(issues(['', 'lead_city'])).toEqual({ r0: 'Name the uploaded column this reads from.' });
  });

  /**
   * The platform interpolates a variable by name, so the target half has a
   * grammar the source half does not — a spreadsheet heading with a space or a
   * currency sign in it is not an error, and the same rule the CSV mapper
   * applies is applied here.
   */
  it('names a variable that is not a valid variable name', () => {
    expect(issues(['city', '1st choice']).r0)
      .toBe('Use letters, numbers and underscores, starting with a letter or underscore.');
  });

  /**
   * The map is an object keyed by column, so a repeated column silently drops
   * every row but the last. Compared case-insensitively because the importer
   * stores metadata under the lower-cased heading, which is what the runtime
   * resolves the map against.
   */
  it('names the second of two rows reading the same column', () => {
    expect(issues(['City', 'a'], ['city', 'b'])).toEqual({
      r1: 'Another row already reads from “city”.',
    });
  });

  /**
   * The same silent loss in the other direction: two columns feeding one
   * variable send whichever the dispatcher happens to write last.
   */
  it('names the second of two rows filling the same variable', () => {
    expect(issues(['city', 'place'], ['town', 'place'])).toEqual({
      r1: 'Another row already fills “place”.',
    });
  });
});

describe('variableMapPayload', () => {
  it('keys the map by the lower-cased column the importer stores under', () => {
    expect(variableMapPayload(rowsOf(['  City ', 'lead_city']))).toEqual({ city: 'lead_city' });
  });

  it('drops the empty rows an editor always carries', () => {
    expect(variableMapPayload(rowsOf(['city', 'lead_city'], ['', '']))).toEqual({
      city: 'lead_city',
    });
  });

  /**
   * An editor emptied to nothing sends `null`, which CLEARS the mapping — and
   * a campaign with no mapping falls back to the agent's own declared
   * variables. `{}` would be a mapping that maps nothing, and the dispatcher
   * reads that as "send no variables at all": an operator who deleted their
   * rows would silently stop the agent receiving anything.
   */
  it('sends null rather than an empty map when every row is emptied', () => {
    expect(variableMapPayload(rowsOf(['', '']))).toBeNull();
  });
});
