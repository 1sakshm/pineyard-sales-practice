import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  applyLeadMapping,
  firstValue,
  leadMappingSchema,
  NoLeadsError,
  readPath,
  type LeadMapping,
} from '../src/lib/leadMapping.js';

/**
 * A campaign's mapping: where each piece of a lead lives in a payload the
 * campaign did not get to choose the shape of.
 *
 * The properties it protects are the fixed format's — one bad lead never fails
 * the request, a repeated phone is one person — plus the mapping's own: a path
 * that runs into nothing yields nothing rather than an error, and the first
 * non-empty value among a slot's paths wins.
 */

const fixture = JSON.parse(
  readFileSync(new URL('./fixtures/crm-lead-webhook.json', import.meta.url), 'utf8'),
) as Record<string, Record<string, unknown>>;

function mapping(input: unknown): LeadMapping {
  return leadMappingSchema.parse(input);
}

function issuePaths(input: unknown): string[] {
  const parsed = leadMappingSchema.safeParse(input);
  if (parsed.success) throw new Error('expected the mapping to be refused');
  return parsed.error.issues.map((issue) => issue.path.join('.'));
}

const phoneOnly = { fields: { phone: ['phone'] } };

describe('leadMappingSchema', () => {
  it('fills the optional parts with their empty values', () => {
    expect(mapping(phoneOnly)).toEqual({
      listPath: null,
      fields: { phone: ['phone'], name: [], email: [], tags: [] },
      variables: {},
      skipIf: [],
    });
  });

  it('accepts a single string path and normalises it to a list of one', () => {
    const parsed = mapping({
      fields: { phone: 'a.phone', name: 'a.name' },
      variables: { crm_id: 'a.id' },
    });

    expect(parsed.fields.phone).toEqual(['a.phone']);
    expect(parsed.fields.name).toEqual(['a.name']);
    expect(parsed.variables).toEqual({ crm_id: ['a.id'] });
  });

  it('requires at least one phone path', () => {
    expect(issuePaths({ fields: { phone: [] } })).toEqual(['fields.phone']);
    expect(issuePaths({ fields: {} })).toEqual(['fields.phone']);
  });

  it('caps a slot at five paths', () => {
    expect(issuePaths({ fields: { phone: ['a', 'b', 'c', 'd', 'e', 'f'] } })).toEqual([
      'fields.phone',
    ]);
  });

  it('bounds a path by length and by segment count, and refuses empty segments', () => {
    expect(issuePaths({ fields: { phone: ['a'.repeat(201)] } })).toEqual(['fields.phone.0']);
    expect(issuePaths({ fields: { phone: [Array(11).fill('a').join('.')] } })).toEqual([
      'fields.phone.0',
    ]);
    expect(issuePaths({ fields: { phone: ['a..b'] } })).toEqual(['fields.phone.0']);
    expect(issuePaths({ fields: { phone: [''] } })).toEqual(['fields.phone.0']);
    expect(mapping({ fields: { phone: [Array(10).fill('a').join('.')] } }).fields.phone).toHaveLength(1);
  });

  it('refuses a variable name that is not an identifier', () => {
    expect(issuePaths({ ...phoneOnly, variables: { 'crm id': ['x'] } })).toEqual(['variables.crm id']);
    expect(issuePaths({ ...phoneOnly, variables: { '1st': ['x'] } })).toEqual(['variables.1st']);
  });

  it('refuses a variable name every object already has', () => {
    // Parsed as Express parses a body, so `__proto__` is a real own key.
    for (const name of ['__proto__', 'constructor', 'prototype', 'toString', 'valueOf']) {
      const input = JSON.parse(`{"fields":{"phone":["phone"]},"variables":{"${name}":["x"],"crm_id":["y"]}}`);

      expect(issuePaths(input)).toEqual([`variables.${name}`]);
    }
  });

  it('refuses the reserved pineyard_ prefix, whatever its case', () => {
    expect(issuePaths({ ...phoneOnly, variables: { pineyard_campaign_id: ['x'] } })).toEqual([
      'variables.pineyard_campaign_id',
    ]);
    expect(issuePaths({ ...phoneOnly, variables: { PINEYARD_thing: ['x'] } })).toEqual([
      'variables.PINEYARD_thing',
    ]);
  });

  it('caps variables at fifty and requires a path for each', () => {
    const many = Object.fromEntries(Array.from({ length: 51 }, (_, i) => [`v${i}`, ['x']]));

    expect(issuePaths({ ...phoneOnly, variables: many })).toEqual(['variables']);
    expect(issuePaths({ ...phoneOnly, variables: { crm_id: [] } })).toEqual(['variables.crm_id']);
  });

  it('caps skip rules at ten and requires a value for the comparing ops', () => {
    const rule = { path: 'x', op: 'isEmpty' };

    expect(issuePaths({ ...phoneOnly, skipIf: Array(11).fill(rule) })).toEqual(['skipIf']);
    expect(issuePaths({ ...phoneOnly, skipIf: [{ path: 'x', op: 'equals' }] })).toEqual([
      'skipIf.0.value',
    ]);
    expect(issuePaths({ ...phoneOnly, skipIf: [{ path: 'x', op: 'notEquals' }] })).toEqual([
      'skipIf.0.value',
    ]);
    expect(issuePaths({ ...phoneOnly, skipIf: [{ path: 'x', op: 'contains', value: 'a' }] })).toEqual([
      'skipIf.0.op',
    ]);
    expect(mapping({ ...phoneOnly, skipIf: [rule] }).skipIf).toEqual([rule]);
  });

  it('names an unknown key rather than ignoring it', () => {
    expect(issuePaths({ ...phoneOnly, skipif: [] })).toEqual(['']);
    expect(issuePaths({ fields: { phone: ['p'], mobile: ['m'] } })).toEqual(['fields']);
  });

  it('accepts a listPath and checks it like any other path', () => {
    expect(mapping({ ...phoneOnly, listPath: 'data.leads' }).listPath).toBe('data.leads');
    expect(issuePaths({ ...phoneOnly, listPath: 'data..leads' })).toEqual(['listPath']);
  });
});

describe('readPath', () => {
  const body = { a: { b: { c: 'deep' } }, items: [{ phone: '1' }, { phone: '2' }], s: 'text' };

  it('walks dot-separated keys', () => {
    expect(readPath(body, 'a.b.c')).toBe('deep');
    expect(readPath(body, 'a.b')).toEqual({ c: 'deep' });
  });

  it('indexes an array with a numeric segment', () => {
    expect(readPath(body, 'items.1.phone')).toBe('2');
    expect(readPath(body, 'items.5.phone')).toBeUndefined();
  });

  it('yields nothing when the path runs into a non-object', () => {
    expect(readPath(body, 's.length')).toBeUndefined();
    expect(readPath(body, 'a.b.c.d')).toBeUndefined();
    expect(readPath(body, 'missing.x')).toBeUndefined();
    expect(readPath(null, 'a')).toBeUndefined();
    expect(readPath(body, 'items.length')).toBeUndefined();
  });

  it('reads only the payload’s own keys, never the prototype’s', () => {
    expect(readPath(body, 'constructor')).toBeUndefined();
    expect(readPath(body, 'a.__proto__')).toBeUndefined();
    expect(readPath(body, 'a.toString')).toBeUndefined();
  });
});

describe('firstValue', () => {
  it('skips null, undefined, empty and whitespace-only strings, in order', () => {
    const body = { a: null, b: '', c: '   ', d: 'found', e: 'later' };

    expect(firstValue(body, ['a', 'missing', 'b', 'c', 'd', 'e'])).toBe('found');
  });

  it('keeps zero and false: they are values, not absences', () => {
    expect(firstValue({ a: 0 }, ['a'])).toBe(0);
    expect(firstValue({ a: false }, ['a'])).toBe(false);
  });

  it('is undefined when no path has a value', () => {
    expect(firstValue({ a: null }, ['a', 'b'])).toBeUndefined();
    expect(firstValue({}, [])).toBeUndefined();
  });

  it('skips a value the slot cannot use and tries the next path', () => {
    const isString = (value: unknown) => typeof value === 'string';

    expect(firstValue({ a: { n: 1 }, b: 7, c: 'text' }, ['a', 'b', 'c'], isString)).toBe('text');
    expect(firstValue({ a: { n: 1 } }, ['a'], isString)).toBeUndefined();
  });
});

describe('applyLeadMapping', () => {
  it('reads the whole body as one lead when listPath is null', () => {
    const { rows, invalid } = applyLeadMapping(
      { contact: { mobile: '9876543210', first: '  Ravi ' } },
      mapping({ fields: { phone: ['contact.mobile'], name: ['contact.first'] } }),
      'IN',
    );

    expect(invalid).toEqual([]);
    expect(rows).toEqual([
      { row: 0, phone: '+919876543210', name: 'Ravi', tags: [], metadata: {} },
    ]);
  });

  it('reads a bare top-level array as a list of leads when listPath is null', () => {
    const { rows, invalid } = applyLeadMapping(
      [{ p: '9876543210' }, { q: '1' }, { p: '9876543211' }],
      mapping({ fields: { phone: ['p'] } }),
      'IN',
    );

    expect(rows.map((row) => [row.row, row.phone])).toEqual([
      [0, '+919876543210'],
      [2, '+919876543211'],
    ]);
    expect(invalid).toEqual([{ index: 1, reason: 'PHONE_NOT_FOUND' }]);
  });

  it('refuses a bare top-level array longer than one push may carry', () => {
    const leads = Array.from({ length: 1001 }, () => ({ p: '9876543210' }));

    let thrown: unknown;
    try {
      applyLeadMapping(leads, mapping({ fields: { phone: ['p'] } }), 'IN');
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(NoLeadsError);
    expect((thrown as NoLeadsError).code).toBe('TOO_MANY_LEADS');
  });

  it('reads each element of the array listPath names, reporting by index', () => {
    const { rows, invalid } = applyLeadMapping(
      { data: { leads: [{ p: '9876543210' }, { p: 'abc' }, { q: '1' }, { p: '9876543211' }] } },
      mapping({ listPath: 'data.leads', fields: { phone: ['p'] } }),
      'IN',
    );

    expect(rows.map((row) => [row.row, row.phone])).toEqual([
      [0, '+919876543210'],
      [3, '+919876543211'],
    ]);
    expect(invalid).toEqual([
      { index: 1, reason: 'INVALID_PHONE' },
      { index: 2, reason: 'PHONE_NOT_FOUND' },
    ]);
  });

  it('throws NoLeadsError when listPath does not resolve to an array', () => {
    const m = mapping({ listPath: 'data.leads', fields: { phone: ['p'] } });

    expect(() => applyLeadMapping({ data: { leads: { p: '1' } } }, m, 'IN')).toThrow(NoLeadsError);
    expect(() => applyLeadMapping({ data: {} }, m, 'IN')).toThrow(NoLeadsError);
    expect(() => applyLeadMapping('not json', m, 'IN')).toThrow(NoLeadsError);
  });

  it('refuses more leads than one push may carry', () => {
    const leads = Array.from({ length: 1001 }, () => ({ p: '9876543210' }));

    expect(() =>
      applyLeadMapping({ leads }, mapping({ listPath: 'leads', fields: { phone: ['p'] } }), 'IN'),
    ).toThrow(NoLeadsError);
  });

  it('answers an empty list with no rows and nothing invalid', () => {
    expect(
      applyLeadMapping({ leads: [] }, mapping({ listPath: 'leads', fields: { phone: ['p'] } }), 'IN'),
    ).toEqual({ rows: [], invalid: [] });
  });

  it('reports a lead that is not an object as INVALID_FIELDS', () => {
    const { invalid } = applyLeadMapping(
      { leads: ['9876543210', null, [1]] },
      mapping({ listPath: 'leads', fields: { phone: ['p'] } }),
      'IN',
    );

    expect(invalid).toEqual([
      { index: 0, reason: 'INVALID_FIELDS' },
      { index: 1, reason: 'INVALID_FIELDS' },
      { index: 2, reason: 'INVALID_FIELDS' },
    ]);
  });

  describe('phone', () => {
    const m = mapping({ fields: { phone: ['Phone', 'Mobile'] } });

    it('falls back through its paths to the first non-empty one', () => {
      expect(applyLeadMapping({ Phone: '  ', Mobile: '9876543210' }, m, 'IN').rows[0]!.phone).toBe(
        '+919876543210',
      );
    });

    it('is PHONE_NOT_FOUND when no path has a value', () => {
      expect(applyLeadMapping({ Phone: null, Mobile: '' }, m, 'IN').invalid).toEqual([
        { index: 0, reason: 'PHONE_NOT_FOUND' },
      ]);
    });

    it('is INVALID_PHONE when the value found is not a number, without trying the next path', () => {
      expect(applyLeadMapping({ Phone: 'call me', Mobile: '9876543210' }, m, 'IN').invalid).toEqual([
        { index: 0, reason: 'INVALID_PHONE' },
      ]);
      expect(applyLeadMapping({ Phone: -5, Mobile: '9876543210' }, m, 'IN').invalid).toEqual([
        { index: 0, reason: 'INVALID_PHONE' },
      ]);
    });

    it('passes over a value no phone could be — an object, a fraction, a boolean — to the next path', () => {
      for (const unusable of [{ n: 1 }, ['9876543210'], 98765.4321, 98765432101234567890, true]) {
        expect(applyLeadMapping({ Phone: unusable, Mobile: '9876543210' }, m, 'IN').rows[0]!.phone).toBe(
          '+919876543210',
        );
        expect(applyLeadMapping({ Phone: unusable }, m, 'IN').invalid).toEqual([
          { index: 0, reason: 'PHONE_NOT_FOUND' },
        ]);
      }
    });

    it('accepts a JSON number when it is a safe integer', () => {
      expect(applyLeadMapping({ Phone: 9876543210 }, m, 'IN').rows[0]!.phone).toBe('+919876543210');
    });

    it('reads a bare national number in the campaign’s country', () => {
      expect(applyLeadMapping({ Phone: '2025550123' }, m, 'US').rows[0]!.phone).toBe('+12025550123');
    });
  });

  describe('name and email', () => {
    const m = mapping({ fields: { phone: ['p'], name: ['n', 'n2'], email: ['e'] } });

    it('are trimmed strings', () => {
      const [row] = applyLeadMapping({ p: '9876543210', n: ' Asha ', e: ' a@b.co ' }, m, 'IN').rows;

      expect(row!.name).toBe('Asha');
      expect(row!.email).toBe('a@b.co');
    });

    it('are dropped, not fatal, when over 200 characters or not a string', () => {
      const { rows, invalid } = applyLeadMapping(
        { p: '9876543210', n: 'x'.repeat(201), e: 42 },
        m,
        'IN',
      );

      expect(invalid).toEqual([]);
      expect(rows[0]).not.toHaveProperty('name');
      expect(rows[0]).not.toHaveProperty('email');
    });

    it('pass over a value that is not a string to the next path', () => {
      const [row] = applyLeadMapping({ p: '9876543210', n: { first: 'A' }, n2: 'Asha' }, m, 'IN').rows;

      expect(row!.name).toBe('Asha');
    });
  });

  describe('tags', () => {
    const m = mapping({ fields: { phone: ['p'], tags: ['t', 'u'] } });

    it('takes a string as one tag', () => {
      expect(applyLeadMapping({ p: '9876543210', t: ' vip ' }, m, 'IN').rows[0]!.tags).toEqual(['vip']);
    });

    it('takes an array of strings, dropping blanks and non-strings', () => {
      expect(
        applyLeadMapping({ p: '9876543210', t: ['a', ' ', 3, ' b '] }, m, 'IN').rows[0]!.tags,
      ).toEqual(['a', 'b']);
    });

    it('falls back to the next path when the first is empty', () => {
      expect(applyLeadMapping({ p: '9876543210', t: '', u: 'late' }, m, 'IN').rows[0]!.tags).toEqual([
        'late',
      ]);
    });

    it('passes over a value with no string in it to the next path', () => {
      for (const unusable of [7, { a: 'x' }, [], [1, 2], true]) {
        expect(
          applyLeadMapping({ p: '9876543210', t: unusable, u: ['late'] }, m, 'IN').rows[0]!.tags,
        ).toEqual(['late']);
      }
    });

    it('drops an overlong tag and keeps at most twenty', () => {
      const tags = applyLeadMapping(
        { p: '9876543210', t: ['x'.repeat(51), ...Array.from({ length: 25 }, (_, i) => `t${i}`)] },
        m,
        'IN',
      ).rows[0]!.tags;

      expect(tags).toHaveLength(20);
      expect(tags[0]).toBe('t0');
    });
  });

  describe('variables', () => {
    const m = mapping({
      fields: { phone: ['p'] },
      variables: { crm_id: ['id', 'alt_id'], score: ['score'], vip: ['vip'], nested: ['obj'], list: ['arr'] },
    });

    it('stores stringified scalars under the variable name', () => {
      const [row] = applyLeadMapping(
        { p: '9876543210', alt_id: ' X-1 ', score: 7, vip: false },
        m,
        'IN',
      ).rows;

      expect(row!.metadata).toEqual({ crm_id: 'X-1', score: '7', vip: 'false' });
    });

    it('skips an object or array value for that slot', () => {
      const [row] = applyLeadMapping({ p: '9876543210', obj: { a: 1 }, arr: [1] }, m, 'IN').rows;

      expect(row!.metadata).toEqual({});
    });

    it('passes over an object or array value to the next path', () => {
      const [row] = applyLeadMapping({ p: '9876543210', id: { v: 1 }, alt_id: 'X-2' }, m, 'IN').rows;

      expect(row!.metadata).toEqual({ crm_id: 'X-2' });
    });

    it('skips a value over 1000 characters rather than failing the lead', () => {
      const { rows, invalid } = applyLeadMapping({ p: '9876543210', id: 'x'.repeat(1001) }, m, 'IN');

      expect(invalid).toEqual([]);
      expect(rows[0]!.metadata).toEqual({});
    });
  });

  describe('skipIf', () => {
    function skipped(rule: object, lead: object): boolean {
      const { invalid } = applyLeadMapping(
        { p: '9876543210', ...lead },
        mapping({ fields: { phone: ['p'] }, skipIf: [rule] }),
        'IN',
      );
      return invalid.some((entry) => entry.reason === 'SKIPPED_BY_RULE');
    }

    it('equals compares the stringified value, trimmed and without case', () => {
      const rule = { path: 'flag', op: 'equals', value: ' Yes ' };

      expect(skipped(rule, { flag: 'yes' })).toBe(true);
      expect(skipped(rule, { flag: '  YES' })).toBe(true);
      expect(skipped(rule, { flag: 'no' })).toBe(false);
      expect(skipped(rule, {})).toBe(false);
      expect(skipped({ path: 'n', op: 'equals', value: '1' }, { n: 1 })).toBe(true);
      expect(skipped({ path: 'b', op: 'equals', value: 'TRUE' }, { b: true })).toBe(true);
    });

    it('notEquals matches anything equals does not, an absent value included', () => {
      const rule = { path: 'event', op: 'notEquals', value: 'created' };

      expect(skipped(rule, { event: 'Created' })).toBe(false);
      expect(skipped(rule, { event: 'Updated' })).toBe(true);
      expect(skipped(rule, {})).toBe(true);
    });

    it('isEmpty and isNotEmpty use the slot rule for empty', () => {
      expect(skipped({ path: 'x', op: 'isEmpty' }, {})).toBe(true);
      expect(skipped({ path: 'x', op: 'isEmpty' }, { x: '  ' })).toBe(true);
      expect(skipped({ path: 'x', op: 'isEmpty' }, { x: 0 })).toBe(false);
      expect(skipped({ path: 'x', op: 'isNotEmpty' }, { x: 'a' })).toBe(true);
      expect(skipped({ path: 'x', op: 'isNotEmpty' }, { x: null })).toBe(false);
    });

    it('skips on any matching rule and reports the first one’s index', () => {
      const m = mapping({
        fields: { phone: ['p'] },
        skipIf: [
          { path: 'a', op: 'equals', value: '1' },
          { path: 'b', op: 'equals', value: '1' },
          { path: 'c', op: 'equals', value: '1' },
        ],
      });

      expect(applyLeadMapping({ p: '9876543210', b: '1', c: '1' }, m, 'IN')).toEqual({
        rows: [],
        invalid: [{ index: 0, reason: 'SKIPPED_BY_RULE', rule: 1 }],
      });
    });

    it('is judged before the phone, so a skipped lead with no number is still a skip', () => {
      const m = mapping({ fields: { phone: ['p'] }, skipIf: [{ path: 'dnc', op: 'equals', value: '1' }] });

      expect(applyLeadMapping({ dnc: '1' }, m, 'IN').invalid).toEqual([
        { index: 0, reason: 'SKIPPED_BY_RULE', rule: 0 },
      ]);
    });
  });

  it('folds a phone repeated in one request as the fixed format does', () => {
    const { rows } = applyLeadMapping(
      {
        leads: [
          { p: '9876543210', n: 'First', t: ['a'], c: 'Pune', id: '1' },
          { p: '+91 98765 43210', t: [], id: '2' },
        ],
      },
      mapping({
        listPath: 'leads',
        fields: { phone: ['p'], name: ['n'], tags: ['t'] },
        variables: { city: ['c'], crm_id: ['id'] },
      }),
      'IN',
    );

    expect(rows).toEqual([
      {
        row: 0,
        phone: '+919876543210',
        name: 'First',
        tags: ['a'],
        metadata: { city: 'Pune', crm_id: '2' },
      },
    ]);
  });

  describe('a CRM lead webhook', () => {
    const crm = mapping({
      fields: { phone: ['Current.Phone', 'Current.Mobile'], name: ['Current.FirstName'] },
      variables: { crm_id: ['Current.ProspectID'] },
      skipIf: [{ path: 'Current.DoNotCall', op: 'equals', value: '1' }],
    });

    it('reads one lead out of a ~240-field record', () => {
      expect(applyLeadMapping(fixture, crm, 'IN')).toEqual({
        rows: [
          {
            row: 0,
            phone: '+919000000001',
            name: 'Test Person',
            tags: [],
            metadata: { crm_id: String(fixture.Current!.ProspectID) },
          },
        ],
        invalid: [],
      });
    });

    it('skips the lead when the record says do not call', () => {
      const flagged = { ...fixture, Current: { ...fixture.Current, DoNotCall: '1' } };

      expect(applyLeadMapping(flagged, crm, 'IN')).toEqual({
        rows: [],
        invalid: [{ index: 0, reason: 'SKIPPED_BY_RULE', rule: 0 }],
      });
    });
  });
});
