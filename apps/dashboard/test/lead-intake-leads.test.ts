import { describe, expect, it } from 'vitest';
import { firstLead, listPathSuggestions, readPath } from '@/lib/lead-intake/leads';

/**
 * Where a lead is in a payload, read the way the backend reads it: a mapping's
 * field paths are relative to each lead, so the field list has to be built
 * from the first lead rather than from the whole body.
 */

describe('readPath', () => {
  const body = { data: { leads: [{ phone: '1' }, { phone: '2' }] }, n: 0 };

  it('follows dot segments and indexes arrays by number', () => {
    expect(readPath(body, 'data.leads.1.phone')).toBe('2');
    expect(readPath(body, 'n')).toBe(0);
  });

  it('reads nothing for a word on an array, a segment on a scalar, or a missing key', () => {
    expect(readPath(body, 'data.leads.first')).toBeUndefined();
    expect(readPath(body, 'n.value')).toBeUndefined();
    expect(readPath(body, 'data.nothing')).toBeUndefined();
    expect(readPath(null, 'a')).toBeUndefined();
  });

  it('reads own keys only', () => {
    expect(readPath({}, 'constructor')).toBeUndefined();
    expect(readPath({ a: {} }, 'a.toString')).toBeUndefined();
  });
});

describe('firstLead', () => {
  it('is the body itself when there is no list path and the body is an object', () => {
    expect(firstLead({ Phone: '1' }, null)).toEqual({ found: true, lead: { Phone: '1' } });
  });

  it('is the first entry of a bare array body', () => {
    expect(firstLead([{ Phone: '1' }, { Phone: '2' }], null)).toEqual({ found: true, lead: { Phone: '1' } });
  });

  it('is the first entry of the list the path names', () => {
    expect(firstLead({ data: { leads: [{ phone: '1' }] } }, 'data.leads')).toEqual({
      found: true,
      lead: { phone: '1' },
    });
  });

  it('finds nothing when the path names no list, or an empty one', () => {
    expect(firstLead({ data: { leads: [] } }, 'data.leads')).toEqual({ found: false });
    expect(firstLead({ data: { leads: { phone: '1' } } }, 'data.leads')).toEqual({ found: false });
    expect(firstLead({ data: {} }, 'data.leads')).toEqual({ found: false });
  });
});

describe('listPathSuggestions', () => {
  it('names each list of objects in the body, without looking inside one', () => {
    const body = {
      data: { leads: [{ phone: '1', addresses: [{ city: 'x' }] }] },
      meta: { pages: [{ n: 1 }] },
      Current: { Tags: ['a', 'b'] },
    };
    expect(listPathSuggestions(body)).toEqual(['data.leads', 'meta.pages']);
  });

  it('suggests nothing for a bare array body, which is read as the list already', () => {
    expect(listPathSuggestions([{ phone: '1', items: [{ a: 1 }] }])).toEqual([]);
  });

  it('suggests nothing for a body with no lists of objects', () => {
    expect(listPathSuggestions({ Current: { Phone: '1', Tags: ['a'] } })).toEqual([]);
  });
});
