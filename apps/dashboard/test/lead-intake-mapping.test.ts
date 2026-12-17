import { describe, expect, it } from 'vitest';
import {
  MAX_PATH_LENGTH,
  MAX_PATH_SEGMENTS,
  MAX_RULE_VALUE,
  MAX_VARIABLE_NAME,
  emptyMapping,
  mappingIssues,
  mappingProblems,
  pathProblem,
  variableNameProblem,
} from '@/lib/lead-intake/mapping';

/**
 * The rules a mapping is checked against before it is sent. Each mirrors a
 * refusal the backend would otherwise answer with a 400 naming a field path.
 */

describe('variableNameProblem', () => {
  // The backend's rule is `name in Object.prototype`, so every inherited
  // name is refused, not only the three that rewrite an object: a variable
  // named toString would pass here and land as a 400 in the banner.
  it.each(['__proto__', 'constructor', 'prototype', 'toString', 'hasOwnProperty', 'valueOf', '__defineGetter__'])(
    'refuses %s, which an object already carries',
    (name) => {
      expect(variableNameProblem(name)).toMatch(/cannot be used/i);
    },
  );

  it('takes a name of the longest allowed length and refuses one longer', () => {
    expect(MAX_VARIABLE_NAME).toBe(100);
    expect(variableNameProblem('a'.repeat(MAX_VARIABLE_NAME))).toBeNull();
    expect(variableNameProblem('a'.repeat(MAX_VARIABLE_NAME + 1))).toMatch(/at most 100 characters/);
  });

  it('still takes an ordinary name', () => {
    expect(variableNameProblem('crm_id')).toBeNull();
  });
});

// The backend's path schema, so a bad path is refused beside its box rather
// than as a 400 naming a field the reader has to decode.
describe('pathProblem', () => {
  it('takes a plain dotted path', () => {
    expect(pathProblem('Current.Phone')).toBeNull();
    expect(pathProblem('items.0.phone')).toBeNull();
  });

  it('bounds the length', () => {
    expect(MAX_PATH_LENGTH).toBe(200);
    expect(pathProblem('a'.repeat(MAX_PATH_LENGTH))).toBeNull();
    expect(pathProblem('a'.repeat(MAX_PATH_LENGTH + 1))).toMatch(/at most 200 characters/);
    expect(pathProblem('')).toMatch(/1 to 200 characters/);
  });

  it('bounds the number of parts', () => {
    expect(MAX_PATH_SEGMENTS).toBe(10);
    expect(pathProblem(Array(MAX_PATH_SEGMENTS).fill('a').join('.'))).toBeNull();
    expect(pathProblem(Array(MAX_PATH_SEGMENTS + 1).fill('a').join('.'))).toMatch(/at most 10 parts/);
  });

  it.each(['a..b', '.a', 'a.'])('refuses an empty part in %s', (path) => {
    expect(pathProblem(path)).toMatch(/empty part/);
  });
});

describe('mappingProblems', () => {
  const withRule = (value: string) => ({
    ...emptyMapping(),
    fields: { phone: ['Phone'], name: [], email: [], tags: [] },
    skipIf: [{ path: 'DoNotCall', op: 'equals' as const, value }],
  });

  it('names the control each problem belongs to', () => {
    const issues = mappingIssues({
      ...emptyMapping(),
      listPath: 'data..leads',
      skipIf: [
        { path: '', op: 'equals', value: '1' },
        { path: 'a.', op: 'isEmpty' },
        { path: 'Flag', op: 'equals', value: '' },
      ],
    });
    expect(issues).toEqual([
      { field: 'fields.phone', message: 'Choose at least one field for Phone.' },
      {
        field: 'listPath',
        message: 'The list path cannot have an empty part (two dots in a row, or a dot at either end).',
      },
      { field: 'skipIf.0.path', message: 'Skip rule 1 needs a field.' },
      {
        field: 'skipIf.1.path',
        message: 'Skip rule 2 field cannot have an empty part (two dots in a row, or a dot at either end).',
      },
      { field: 'skipIf.2.value', message: 'Skip rule 3 needs a value to compare with.' },
    ]);
    // The flat list is the same problems, in the order the form shows them.
    expect(
      mappingProblems({ ...emptyMapping(), listPath: 'data..leads', skipIf: [{ path: '', op: 'equals', value: '1' }] }),
    ).toEqual([
      'Choose at least one field for Phone.',
      'The list path cannot have an empty part (two dots in a row, or a dot at either end).',
      'Skip rule 1 needs a field.',
    ]);
  });

  it('refuses a list path or a rule path of too many parts, and takes a blank list path', () => {
    const deep = Array(MAX_PATH_SEGMENTS + 1).fill('a').join('.');
    expect(mappingIssues({ ...withRule('1'), listPath: deep })).toEqual([
      { field: 'listPath', message: 'The list path may have at most 10 parts.' },
    ]);
    expect(mappingIssues({ ...withRule('1'), skipIf: [{ path: deep, op: 'equals', value: '1' }] })).toEqual([
      { field: 'skipIf.0.path', message: 'Skip rule 1 field may have at most 10 parts.' },
    ]);
    // Blank is "the whole body", which is sent as null, not as an empty path.
    expect(mappingIssues({ ...withRule('1'), listPath: '   ' })).toEqual([]);
  });

  it('refuses a skip rule value longer than the backend keeps', () => {
    expect(MAX_RULE_VALUE).toBe(200);
    expect(mappingProblems(withRule('x'.repeat(MAX_RULE_VALUE)))).toEqual([]);
    expect(mappingProblems(withRule('x'.repeat(MAX_RULE_VALUE + 1)))).toEqual([
      'Skip rule 1 value may be at most 200 characters.',
    ]);
  });
});
