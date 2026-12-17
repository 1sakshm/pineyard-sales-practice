import { describe, expect, it } from 'vitest';
import {
  answerLabel,
  cleanSections,
  criterionFailed,
  deriveKey,
  findEvidenceLine,
  percent,
  scheduleSentence,
  SCORECARD_NAME_MAX,
  scorecardProblems,
  scoreTone,
  sectionPoints,
  utcDays,
  weightTotal,
} from '@/lib/evals/format';
import { TEMPLATES } from '@/lib/evals/templates';

describe('scores', () => {
  it('reads a fatal failure as negative whatever the number', () => {
    expect(scoreTone({ score: 90, passed: false, fatal: true })).toBe('negative');
  });

  it('reads a pending evaluation as muted, not as zero', () => {
    expect(scoreTone({ score: null, passed: null })).toBe('muted');
  });

  it('keeps a tiny share visible and never prints a fake zero', () => {
    expect(percent(0.004)).toBe('<1%');
    expect(percent(null)).toBeNull();
    expect(percent(0.825)).toBe('83%');
  });
});

describe('answers', () => {
  it('names each kind of answer', () => {
    expect(answerLabel('yes', 'yes_no')).toBe('Yes');
    expect(answerLabel('na', 'yes_no')).toBe('N/A');
    expect(answerLabel(7, 'scale_0_10')).toBe('7/10');
  });

  it('does not count N/A as a failure', () => {
    expect(criterionFailed({ answer: 'na', type: 'yes_no' })).toBe(false);
    expect(criterionFailed({ answer: 'no', type: 'yes_no' })).toBe(true);
    expect(criterionFailed({ answer: 3, type: 'scale_0_10' })).toBe(true);
  });

  it('scores a section the way the backend does', () => {
    const base = { key: 'k', section: 's', question: 'q', fatal: false, ai_answer: 'yes' as const, overridden: false, reason: '', evidence: [] };
    expect(
      sectionPoints([
        { ...base, type: 'yes_no', weight: 10, answer: 'yes' },
        { ...base, type: 'scale_0_10', weight: 10, answer: 5 },
        { ...base, type: 'yes_no', weight: 10, answer: 'na' },
      ]),
    ).toEqual({ earned: 15, possible: 20 });
  });
});

describe('scorecards', () => {
  it('derives a legal, unique key', () => {
    const taken = new Set(['did_the_agent_greet']);
    expect(deriveKey('Did the agent greet?', taken)).toBe('did_the_agent_greet_2');
    expect(deriveKey('123 numbers first', new Set())).toMatch(/^[a-z][a-z0-9_]*$/);
    expect(deriveKey('', new Set())).toBe('question');
  });

  it('names each problem by the control it belongs to', () => {
    const problems = scorecardProblems({
      name: ' ',
      pass_score: 70,
      sections: [{ name: 'Opening', criteria: [{ key: 'a', question: '', type: 'yes_no', weight: 0, fatal: false }] }],
    });
    expect(problems.map((p) => p.path)).toEqual(['name', 's0.c0.question', 's0.c0.weight']);
  });

  it('refuses a scorecard attached to no agent', () => {
    const draft = {
      name: 'Audit',
      pass_score: 70,
      sections: [{ name: 'Opening', criteria: [{ key: 'a', question: 'q', type: 'yes_no' as const, weight: 5, fatal: false }] }],
    };
    expect(scorecardProblems({ ...draft, agent_ids: [] }).map((p) => p.path)).toEqual(['agents']);
    expect(scorecardProblems({ ...draft, agent_ids: ['a1'] })).toEqual([]);
  });

  it('drops fatal from a scale question', () => {
    const [section] = cleanSections([
      { name: ' A ', criteria: [{ key: 'a', question: 'q', type: 'scale_0_10', weight: 5, fatal: true }] },
    ]);
    expect(section.name).toBe('A');
    expect(section.criteria[0].fatal).toBe(false);
  });

  it('ships templates that pass their own validation with weights summing to 100', () => {
    for (const template of TEMPLATES) {
      expect(scorecardProblems(template)).toEqual([]);
      expect(template.name.length).toBeLessThanOrEqual(SCORECARD_NAME_MAX);
      expect(weightTotal(template.sections)).toBe(100);
    }
  });
});

describe('evidence', () => {
  const transcript = [
    { role: 'agent', content: 'Hello, this is Priya from Acme Homes.', timestamp: '2026-10-18T10:00:00Z' },
    { role: 'user', content: "I'm not sure it's in my budget, honestly.", timestamp: '2026-10-18T10:00:10Z' },
    { role: 'agent', content: 'I understand. We have plans from ten lakh.', timestamp: '2026-10-18T10:00:20Z' },
  ];

  it('finds the quoted line despite punctuation drift', () => {
    expect(findEvidenceLine(transcript, { role: 'user', quote: 'not sure its in my budget', timestamp: null })).toBe(1);
  });

  it('falls back to the timestamp', () => {
    expect(
      findEvidenceLine(transcript, { role: 'agent', quote: 'xyz', timestamp: '2026-10-18T10:00:20Z' }),
    ).toBe(2);
  });

  it('matches an mm:ss evidence stamp against a line offset', () => {
    const withOffsets = transcript.map((line, i) => ({ ...line, offset: `00:${String(i * 10).padStart(2, '0')}` }));
    expect(findEvidenceLine(withOffsets, { role: 'agent', quote: 'xyz', timestamp: '00:20' })).toBe(2);
  });

  it('attaches nothing rather than a guess', () => {
    expect(findEvidenceLine(transcript, { role: 'agent', quote: 'completely different words', timestamp: null })).toBeNull();
  });
});

describe('dates and schedules', () => {
  it('builds a dense run of days', () => {
    expect(utcDays('2026-10-12T00:00:00Z', '2026-10-14T23:59:59Z')).toEqual([
      '2026-10-12',
      '2026-10-13',
      '2026-10-14',
    ]);
  });

  it('says a schedule in words', () => {
    expect(scheduleSentence({ frequency: 'weekly', day_of_week: 1, hour: 9, timezone: 'UTC' })).toMatch(
      /^Every Monday at 9:00 am/,
    );
    expect(scheduleSentence({ frequency: 'daily', day_of_week: null, hour: 18, timezone: 'UTC' })).toMatch(
      /^Every day at 6:00 pm/,
    );
  });
});
