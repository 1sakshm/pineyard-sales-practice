import { describe, expect, it } from 'vitest';
import {
  describeRange,
  formatSecs,
  parseCustom,
  presetKeyOf,
  readDurationRange,
  setDurationParams,
} from '@/lib/duration-filter';

const params = (init: Record<string, string>) => new URLSearchParams(init);

describe('readDurationRange', () => {
  it('reads whole seconds and normalises leading zeros', () => {
    expect(readDurationRange(params({ minDur: '060', maxDur: '300' }))).toEqual({ min: '60', max: '300' });
  });

  it('drops a bound the API would refuse rather than send it', () => {
    for (const bad of ['-1', '1.5', 'abc', '86401', '']) {
      expect(readDurationRange(params({ minDur: bad })).min, bad).toBe('');
    }
  });

  it('drops an inverted pair whole', () => {
    expect(readDurationRange(params({ minDur: '90', maxDur: '30' }))).toEqual({ min: '', max: '' });
  });
});

describe('presetKeyOf', () => {
  it('names a pair that equals a preset as that preset, anything else as custom', () => {
    expect(presetKeyOf({ min: '', max: '' })).toBe('any');
    expect(presetKeyOf({ min: '', max: '29' })).toBe('under30');
    expect(presetKeyOf({ min: '60', max: '' })).toBe('60');
    expect(presetKeyOf({ min: '60', max: '120' })).toBe('custom');
  });
});

describe('parseCustom', () => {
  it('treats a blank box as no bound', () => {
    expect(parseCustom(' ', '45')).toEqual({ range: { min: '', max: '45' } });
  });

  it('refuses what the API refuses, with a sentence', () => {
    expect(parseCustom('1.5', '')).toEqual({ error: expect.stringContaining('whole seconds') });
    expect(parseCustom('90', '45')).toEqual({ error: 'The minimum is longer than the maximum.' });
  });

  it('accepts an equal pair: both bounds are inclusive', () => {
    expect(parseCustom('30', '30')).toEqual({ range: { min: '30', max: '30' } });
  });
});

describe('setDurationParams', () => {
  it('uses the API names and omits an absent bound', () => {
    const search = new URLSearchParams();
    setDurationParams(search, { min: '30', max: '' });
    expect(search.toString()).toBe('minDurationSecs=30');
  });
});

describe('describeRange', () => {
  it('says a range in minutes and seconds', () => {
    expect(formatSecs(45)).toBe('45s');
    expect(formatSecs(90)).toBe('1m 30s');
    expect(formatSecs(120)).toBe('2 min');
    expect(describeRange({ min: '90', max: '180' })).toBe('1m 30s – 3 min');
    expect(describeRange({ min: '', max: '45' })).toBe('45s or less');
  });
});
