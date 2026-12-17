import { describe, expect, it } from 'vitest';
import {
  criterionPassed,
  gaps,
  improvementOf,
  leaderboard,
  overviewNumbers,
  repTotals,
  trendOf,
  weakestCriteria,
  type StatSession,
} from '../src/lib/practiceStats.js';

let seq = 0;
function call(overrides: Partial<StatSession> = {}): StatSession {
  seq += 1;
  return {
    id: `s${seq}`,
    repId: 'rep-a',
    personaId: 'p1',
    personaName: 'Busy buyer',
    difficulty: 'MEDIUM',
    status: 'ENDED',
    scoreStatus: 'SCORED',
    score: 70,
    passed: true,
    durationSecs: 120,
    costCredits: 20_000n,
    startedAt: new Date(Date.UTC(2026, 10, 1, 10, seq)),
    criteria: [],
    extracted: null,
    ...overrides,
  };
}

describe('repTotals', () => {
  it('counts test calls, scores only SCORED ones and leaves TOO_SHORT out of averages', () => {
    const totals = repTotals([
      call({ score: 80, passed: true }),
      call({ score: 60, passed: false }),
      call({ scoreStatus: 'TOO_SHORT', score: null, passed: null, durationSecs: 30 }),
      call({ status: 'FAILED', scoreStatus: 'NONE', score: null, passed: null, durationSecs: 0 }),
    ]);
    expect(totals.testCalls).toBe(3);
    expect(totals.scoredCalls).toBe(2);
    expect(totals.averageScore).toBe(70);
    expect(totals.bestScore).toBe(80);
    expect(totals.passRate).toBe(50);
    expect(totals.practiceSecs).toBe(270);
  });

  it('answers null averages for a rep with no scored calls', () => {
    const totals = repTotals([]);
    expect(totals).toMatchObject({ testCalls: 0, averageScore: null, bestScore: null, passRate: null, trend: null });
  });
});

describe('trendOf', () => {
  it('compares the last five scores with the five before them', () => {
    expect(trendOf([50, 50, 50, 50, 50, 70, 70, 70, 70, 70])).toEqual({ direction: 'up', change: 20 });
    expect(trendOf([80, 80, 80, 80, 80, 60, 60, 60, 60, 60])).toEqual({ direction: 'down', change: -20 });
  });

  it('calls a change of three points or less flat', () => {
    expect(trendOf([70, 70, 70, 70, 70, 72, 72, 72, 72, 72])?.direction).toBe('flat');
  });

  it('needs six scored calls (B9): five recent against at least one before', () => {
    expect(trendOf([70])).toBeNull();
    expect(trendOf([40, 50, 60, 70, 80])).toBeNull();
    // last 5 (50..90 → 70) vs the one before (10): +60
    expect(trendOf([10, 50, 60, 70, 80, 90])).toEqual({ direction: 'up', change: 60 });
  });
});

describe('criterionPassed', () => {
  it('reads yes/no and the 7-of-10 bar, and leaves na out', () => {
    expect(criterionPassed({ type: 'yes_no', answer: 'yes' })).toBe(true);
    expect(criterionPassed({ type: 'yes_no', answer: 'no' })).toBe(false);
    expect(criterionPassed({ type: 'yes_no', answer: 'na' })).toBeNull();
    expect(criterionPassed({ type: 'scale_0_10', answer: 7 })).toBe(true);
    expect(criterionPassed({ type: 'scale_0_10', answer: 6 })).toBe(false);
  });
});

describe('gaps', () => {
  it('lists criteria lowest pass share first, among calls where they applied', () => {
    const budget = (answer: string) => ({ key: 'budget', question: 'Asked budget?', type: 'yes_no', answer });
    const close = (answer: number | string) => ({ key: 'close', question: 'Asked for next step?', type: 'scale_0_10', answer });
    const rows = gaps([
      call({ criteria: [budget('yes'), close(3)] }),
      call({ criteria: [budget('no'), close(8)] }),
      call({ criteria: [budget('na'), close(2)] }),
    ]);
    expect(rows.map((r) => [r.key, r.applied, r.passed, r.passShare])).toEqual([
      ['close', 3, 1, 33.3],
      ['budget', 2, 1, 50],
    ]);
  });

  it('ignores calls that are not scored', () => {
    const rows = gaps([call({ scoreStatus: 'PENDING', criteria: [{ key: 'x', type: 'yes_no', answer: 'no' }] })]);
    expect(rows).toEqual([]);
  });

  it('only calls a rep weak on a criterion with at least three answers', () => {
    const c = (answer: string) => [{ key: 'budget', question: 'Asked budget?', type: 'yes_no', answer }];
    expect(weakestCriteria([call({ criteria: c('no') }), call({ criteria: c('no') })])).toEqual([]);
    expect(weakestCriteria([call({ criteria: c('no') }), call({ criteria: c('no') }), call({ criteria: c('yes') })])).toHaveLength(1);
  });
});

describe('gaps v2 (S26/B6/B8)', () => {
  const budget = (answer: string, question = 'Asked budget?') => ({ key: 'budget', question, type: 'yes_no', answer });

  it('keeps the same key on two personas apart, naming each persona', () => {
    const rows = gaps([
      call({ personaId: 'p1', personaName: 'Manoj', criteria: [budget('no')] }),
      call({ personaId: 'p2', personaName: 'Priya', criteria: [budget('yes')] }),
    ]);
    expect(rows.map((r) => [r.personaId, r.personaName, r.key, r.passShare])).toEqual([
      ['p1', 'Manoj', 'budget', 0],
      ['p2', 'Priya', 'budget', 100],
    ]);
  });

  it('merges on purpose with groupBy=question, listing every persona', () => {
    const rows = gaps(
      [
        call({ personaId: 'p1', criteria: [budget('no')] }),
        call({ personaId: 'p2', criteria: [budget('yes')] }),
      ],
      'question',
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ personaId: null, personaName: null, personaIds: ['p1', 'p2'], applied: 2, passShare: 50 });
  });

  it('never lists a criterion every call passed as a weakness', () => {
    const c = (answer: string) => [budget(answer)];
    expect(weakestCriteria([call({ criteria: c('yes') }), call({ criteria: c('yes') }), call({ criteria: c('yes') })])).toEqual([]);
  });
});

describe('improvementOf (PRD metric)', () => {
  it('is calls 4–6 minus calls 1–3 on one persona, and null under six', () => {
    expect(improvementOf([40, 50, 60, 70, 80, 90])).toBe(30);
    expect(improvementOf([40, 50, 60, 70, 80])).toBeNull();
    // Only the first six count.
    expect(improvementOf([40, 50, 60, 70, 80, 90, 0, 0])).toBe(30);
  });
});

describe('leaderboard', () => {
  const reps = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }];
  const three = (repId: string, score: number, passed = true) =>
    [1, 2, 3].map(() => call({ repId, score, passed }));

  it('ranks by average, then pass rate, and keeps reps under three scored calls apart', () => {
    const byRep = new Map<string, StatSession[]>([
      ['a', three('a', 80)],
      ['b', three('b', 90)],
      ['c', [...three('c', 80, false)]],
      ['d', [call({ repId: 'd', score: 100 })]],
    ]);
    const { ranked, unranked } = leaderboard(reps, byRep);
    expect(ranked.map((e) => [e.rep.id, e.rank])).toEqual([
      ['b', 1],
      ['a', 2],
      ['c', 3],
    ]);
    expect(unranked.map((e) => [e.rep.id, e.rank])).toEqual([['d', null]]);
  });
});

describe('overviewNumbers', () => {
  it('counts active reps and sums credits across calls', () => {
    const numbers = overviewNumbers([call({ repId: 'a' }), call({ repId: 'b' }), call({ repId: 'b', status: 'FAILED' })]);
    expect(numbers.activeReps).toBe(2);
    expect(numbers.costCredits).toBe(60_000n);
  });
});
