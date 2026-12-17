import { describe, expect, it } from 'vitest';
import { agentSpoke, readAnswer, scoreCall, type Criterion } from '../src/lib/practiceScoring.js';
import { buildPersonaPrompt, PERSONA_LIBRARY } from '../src/lib/practiceLibrary.js';

const card: Criterion[] = [
  { key: 'asked_budget', question: 'Asked budget?', type: 'yes_no', weight: 2, fatal: false },
  { key: 'objection', question: 'Objection handling', type: 'scale_0_10', weight: 3, fatal: false },
  { key: 'no_false_promises', question: 'No false promises?', type: 'yes_no', weight: 1, fatal: true },
];

describe('readAnswer', () => {
  it('reads yes/no from words, booleans and 1/0', () => {
    for (const v of ['yes', 'YES', 'true', true, 1, '1']) expect(readAnswer('yes_no', v)).toBe('yes');
    for (const v of ['no', 'false', false, 0, '0']) expect(readAnswer('yes_no', v)).toBe('no');
    for (const v of [null, undefined, 'maybe', 2, {}]) expect(readAnswer('yes_no', v)).toBe('na');
  });

  it('reads 0-10 from numbers and numeric text, and refuses anything outside', () => {
    expect(readAnswer('scale_0_10', 7)).toBe(7);
    expect(readAnswer('scale_0_10', '7')).toBe(7);
    expect(readAnswer('scale_0_10', ' 6.5 ')).toBe(6.5);
    for (const v of [11, -1, 'seven', '', null]) expect(readAnswer('scale_0_10', v)).toBe('na');
  });
});

describe('scoreCall', () => {
  it('weights yes/no in full and 0-10 proportionally', () => {
    const r = scoreCall(card, { asked_budget: true, objection: '6', no_false_promises: 'yes' }, 70);
    // (2 + 3×0.6 + 1) / 6 = 4.8 / 6 = 80%
    expect(r).toMatchObject({ score: 80, passed: true, fatalFailed: false });
    expect(r.answers.map((a) => a.answer)).toEqual(['yes', 6, 'yes']);
  });

  it('rules 1 (old calls): leaves a missing answer out of both sides of the sum', () => {
    const r = scoreCall(card, { asked_budget: false, no_false_promises: true }, 70, { rules: 1 });
    // (0 + 1) / 3 = 33%
    expect(r.score).toBe(33);
    expect(r.passed).toBe(false);
    expect(r.answers[1]).toMatchObject({ key: 'objection', answer: 'na', raw: null });
  });

  it('rules 2: a missing 0-10 answer on a non-conditional criterion scores 0', () => {
    const r = scoreCall(card, { asked_budget: false, no_false_promises: true }, 70);
    // (0 + 0 + 1) / 6 = 17%
    expect(r.score).toBe(17);
    expect(r.answers[1]).toMatchObject({ key: 'objection', answer: 0, aiAnswer: 0, raw: null });
  });

  it('scores 0 and fails on a fatal "no"', () => {
    expect(scoreCall(card, { asked_budget: true, objection: 10, no_false_promises: 'no' }, 70)).toMatchObject({
      score: 0,
      passed: false,
      fatalFailed: true,
    });
  });

  it('cannot score a call where no criterion applied (rules 1, or every criterion conditional)', () => {
    expect(scoreCall(card, {}, 70, { rules: 1 })).toMatchObject({ score: null, passed: null });
    const conditional = card.map((c) => ({ ...c, appliesWhen: 'the customer raises it' }));
    expect(scoreCall(conditional, {}, 70)).toMatchObject({ score: null, passed: null, coveragePct: 0 });
  });

  it('passes exactly at the pass score', () => {
    const one: Criterion[] = [{ key: 'x', question: 'x', type: 'scale_0_10', weight: 1, fatal: false }];
    expect(scoreCall(one, { x: 7 }, 70).passed).toBe(true);
    expect(scoreCall(one, { x: 6 }, 70).passed).toBe(false);
  });
});

describe('agentSpoke', () => {
  it('needs a non-empty line from the user side', () => {
    expect(agentSpoke([{ role: 'assistant', content: 'Hello?' }, { role: 'user', content: '  ' }])).toBe(false);
    expect(agentSpoke([{ role: 'user', content: 'Hi, this is Ravi from Acme.' }])).toBe(true);
    expect(agentSpoke(null)).toBe(false);
  });
});

describe('the persona library', () => {
  it('covers all three difficulties with valid, unique scorecard keys', () => {
    expect(new Set(PERSONA_LIBRARY.map((p) => p.difficulty))).toEqual(new Set(['EASY', 'MEDIUM', 'HARD']));
    for (const p of PERSONA_LIBRARY) {
      const keys = p.criteria.map((c) => c.key);
      expect(new Set(keys).size).toBe(keys.length);
      for (const k of keys) expect(k).toMatch(/^[a-z][a-z0-9_]{0,63}$/);
      for (const c of p.criteria) if (c.fatal) expect(c.type).toBe('yes_no');
    }
  });

  it('builds a prompt that keeps the customer in character and states the difficulty', () => {
    const p = PERSONA_LIBRARY.find((x) => x.difficulty === 'HARD')!;
    const prompt = buildPersonaPrompt(p.name, p.difficulty, p.promptFields);
    expect(prompt).toContain(`You are ${p.name}`);
    expect(prompt).toContain('Difficulty: Hard.');
    expect(prompt).toContain('Never say you are an AI');
  });
});
