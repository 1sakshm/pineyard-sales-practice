/**
 * Sales Practice report maths. Pure: rows in, numbers out. The workspace-wide
 * reports aggregate in SQL (services/practiceReports.ts, S20); these are the
 * rules those queries follow and the maths for one agent's own calls.
 *
 * The rules (PRD "Scoring, reports and leaderboard rules", v2 §5.4):
 * - Calls = every ended practice call; scored calls = calls with a
 *   score. TOO_SHORT calls count as calls and are left out of every
 *   average. Lead test calls are never in a report.
 * - Average score = mean of scored calls; pass rate = passed / scored.
 * - Trend (B9) = mean of the last 5 scored calls minus the up-to-5 before
 *   them; "flat" within 3 points; null with fewer than 6 scored calls, so a
 *   rep with a handful of calls is never measured against their first one.
 * - Improvement (PRD metric) = on one persona, mean of scored calls 4–6 minus
 *   mean of calls 1–3; needs 6 scored calls on that persona.
 * - Leaderboard: average desc, then pass rate desc, then more scored calls; a
 *   rep needs MIN_RANKED_CALLS scored calls to be ranked.
 * - Gaps (S26/B6): per persona AND criterion key (or, grouped by question on
 *   purpose, merged across personas), the share of calls that passed it among
 *   calls where it applied. Yes/no passes on "yes"; a 0-10 answer at 7+.
 *   The answer read is the EFFECTIVE one (a lead's override wins).
 * - A rep's weakest criteria (B8): pass share under 100 with ≥3 answers.
 */

import { answerPassed, isEvidenceKey } from './practiceScoring.js';

export const MIN_RANKED_CALLS = 3;
export const MIN_TREND_CALLS = 6;
const TREND_WINDOW = 5;
const FLAT_POINTS = 3;

export type TrendDirection = 'up' | 'flat' | 'down';

/** One practice call as the report maths reads it. `repId` is the sales agent (PracticeAgent) id. */
export interface StatSession {
  id: string;
  repId: string;
  personaId: string;
  personaName: string;
  difficulty: 'EASY' | 'MEDIUM' | 'HARD';
  status: string;
  scoreStatus: string;
  score: number | null;
  passed: boolean | null;
  durationSecs: number | null;
  costCredits: bigint | null;
  startedAt: Date;
  criteria: unknown;
  extracted: unknown;
  passScore?: number;
  scorecardVersion?: number;
}

export interface RepTotals {
  testCalls: number;
  scoredCalls: number;
  practiceSecs: number;
  averageScore: number | null;
  bestScore: number | null;
  passRate: number | null;
  trend: { direction: TrendDirection; change: number } | null;
  lastActiveAt: Date | null;
}

export interface CriterionRow {
  /** Null only for `groupBy=question` rows, which merge personas. */
  personaId: string | null;
  personaName: string | null;
  personaIds?: string[];
  key: string;
  question: string;
  section: string;
  type: string;
  applied: number;
  passed: number;
  passShare: number | null;
}

type RawCriterion = {
  key?: unknown;
  question?: unknown;
  section?: unknown;
  type?: unknown;
  answer?: unknown;
};

export function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

export function mean(values: number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

/** A call that happened: ended, not a start that never connected. */
export function isTestCall(s: Pick<StatSession, 'status'>): boolean {
  return s.status === 'ENDED';
}

export function isScored(s: Pick<StatSession, 'scoreStatus' | 'score'>): boolean {
  return s.scoreStatus === 'SCORED' && typeof s.score === 'number';
}

/** Oldest-first scores → trend; null under MIN_TREND_CALLS (B9). */
export function trendOf(scoresOldestFirst: number[]): RepTotals['trend'] {
  if (scoresOldestFirst.length < MIN_TREND_CALLS) return null;
  const recent = scoresOldestFirst.slice(-TREND_WINDOW);
  const before = scoresOldestFirst.slice(-TREND_WINDOW * 2, -recent.length);
  const change = round1((mean(recent) ?? 0) - (mean(before) ?? 0));
  const direction: TrendDirection = Math.abs(change) <= FLAT_POINTS ? 'flat' : change > 0 ? 'up' : 'down';
  return { direction, change };
}

/** Oldest-first scores on ONE persona → mean(calls 4–6) − mean(calls 1–3), or null under 6. */
export function improvementOf(scoresOldestFirst: number[]): number | null {
  if (scoresOldestFirst.length < 6) return null;
  const first = mean(scoresOldestFirst.slice(0, 3))!;
  const next = mean(scoresOldestFirst.slice(3, 6))!;
  return round1(next - first);
}

export function repTotals(sessions: StatSession[]): RepTotals {
  const tests = sessions.filter(isTestCall);
  const scored = tests.filter(isScored).sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime());
  const scores = scored.map((s) => s.score as number);
  const avg = mean(scores);
  const lastActive = sessions.reduce<Date | null>(
    (latest, s) => (latest === null || s.startedAt > latest ? s.startedAt : latest),
    null,
  );
  return {
    testCalls: tests.length,
    scoredCalls: scored.length,
    practiceSecs: tests.reduce((n, s) => n + (s.durationSecs ?? 0), 0),
    averageScore: avg === null ? null : round1(avg),
    bestScore: scores.length ? Math.max(...scores) : null,
    passRate: scored.length ? round1((100 * scored.filter((s) => s.passed === true).length) / scored.length) : null,
    trend: trendOf(scores),
    lastActiveAt: lastActive,
  };
}

export function readCriteria(raw: unknown): RawCriterion[] {
  return Array.isArray(raw) ? (raw as RawCriterion[]).filter((c) => c && typeof c === 'object') : [];
}

/** null = not applicable (left out); true/false = passed this criterion. */
export function criterionPassed(c: RawCriterion): boolean | null {
  return answerPassed(typeof c.type === 'string' ? c.type : 'yes_no', c.answer);
}

function sortRows(rows: CriterionRow[]): CriterionRow[] {
  return rows.sort((a, b) => {
    const left = a.passShare ?? 101;
    const right = b.passShare ?? 101;
    if (left !== right) return left - right;
    if (a.applied !== b.applied) return b.applied - a.applied;
    const persona = (a.personaName ?? '').localeCompare(b.personaName ?? '');
    return persona !== 0 ? persona : a.key.localeCompare(b.key);
  });
}

/**
 * Per-criterion pass shares, lowest first (ties: more calls first, then
 * persona, then key). `persona` keys rows on personaId+key (S26); `question`
 * merges rows across personas on key+question, on purpose.
 */
export function gaps(sessions: StatSession[], groupBy: 'persona' | 'question' = 'persona'): CriterionRow[] {
  const rows = new Map<string, CriterionRow & { latest: number }>();
  for (const s of sessions) {
    if (!isTestCall(s) || !isScored(s)) continue;
    for (const c of readCriteria(s.criteria)) {
      if (typeof c.key !== 'string') continue;
      const question = typeof c.question === 'string' ? c.question : c.key;
      const id = groupBy === 'persona' ? `${s.personaId}:${c.key}` : `${c.key}:${question}`;
      let row = rows.get(id);
      if (!row) {
        row = {
          personaId: groupBy === 'persona' ? s.personaId : null,
          personaName: groupBy === 'persona' ? s.personaName : null,
          ...(groupBy === 'question' ? { personaIds: [] as string[] } : {}),
          key: c.key,
          question,
          section: typeof c.section === 'string' ? c.section : '',
          type: typeof c.type === 'string' ? c.type : 'yes_no',
          applied: 0,
          passed: 0,
          passShare: null,
          latest: 0,
        };
        rows.set(id, row);
      }
      // The newest call names the row: a persona renamed or a question reworded reads as it is now.
      if (s.startedAt.getTime() >= row.latest) {
        row.latest = s.startedAt.getTime();
        if (groupBy === 'persona') {
          row.personaName = s.personaName;
          row.question = question;
        }
      }
      if (row.personaIds && !row.personaIds.includes(s.personaId)) row.personaIds.push(s.personaId);
      const verdict = criterionPassed(c);
      if (verdict !== null) {
        row.applied += 1;
        if (verdict) row.passed += 1;
      }
    }
  }
  return sortRows(
    [...rows.values()].map(({ latest: _latest, ...r }) => ({
      ...r,
      passShare: r.applied > 0 ? round1((100 * r.passed) / r.applied) : null,
    })),
  );
}

/** A rep's weakest criteria (B8): pass share under 100 with at least 3 answers. */
export function weakestCriteria(sessions: StatSession[], limit = 3): CriterionRow[] {
  return gaps(sessions)
    .filter((r) => r.applied >= MIN_RANKED_CALLS && r.passShare !== null && r.passShare < 100)
    .slice(0, limit);
}

export interface LeaderboardEntry<R> {
  rep: R;
  rank: number | null;
  totals: RepTotals;
}

export function rankEntries<R, T extends Pick<RepTotals, 'averageScore' | 'passRate' | 'scoredCalls'>>(
  entries: Array<{ rep: R; rank: number | null; totals: T }>,
): { ranked: Array<{ rep: R; rank: number | null; totals: T }>; unranked: Array<{ rep: R; rank: number | null; totals: T }> } {
  const ranked = entries
    .filter((e) => e.totals.scoredCalls >= MIN_RANKED_CALLS)
    .sort((a, b) => {
      const avg = (b.totals.averageScore ?? 0) - (a.totals.averageScore ?? 0);
      if (avg !== 0) return avg;
      const pass = (b.totals.passRate ?? 0) - (a.totals.passRate ?? 0);
      if (pass !== 0) return pass;
      return b.totals.scoredCalls - a.totals.scoredCalls;
    });
  ranked.forEach((e, i) => {
    e.rank = i + 1;
  });
  const unranked = entries
    .filter((e) => e.totals.scoredCalls < MIN_RANKED_CALLS)
    .sort((a, b) => b.totals.scoredCalls - a.totals.scoredCalls);
  return { ranked, unranked };
}

export function leaderboard<R extends { id: string }>(
  reps: R[],
  sessionsByRep: Map<string, StatSession[]>,
): { ranked: LeaderboardEntry<R>[]; unranked: LeaderboardEntry<R>[] } {
  return rankEntries(reps.map((rep) => ({ rep, rank: null as number | null, totals: repTotals(sessionsByRep.get(rep.id) ?? []) })));
}

export interface OverviewNumbers {
  testCalls: number;
  scoredCalls: number;
  activeReps: number;
  averageScore: number | null;
  passRate: number | null;
  practiceSecs: number;
  costCredits: bigint;
}

export function overviewNumbers(sessions: StatSession[]): OverviewNumbers {
  const totals = repTotals(sessions);
  return {
    testCalls: totals.testCalls,
    scoredCalls: totals.scoredCalls,
    activeReps: new Set(sessions.filter(isTestCall).map((s) => s.repId)).size,
    averageScore: totals.averageScore,
    passRate: totals.passRate,
    practiceSecs: totals.practiceSecs,
    costCredits: sessions.reduce((n, s) => n + (s.costCredits ?? 0n), 0n),
  };
}

/** Per persona: calls, scored, average. */
export function byPersona(sessions: StatSession[]) {
  const groups = new Map<string, StatSession[]>();
  for (const s of sessions) {
    const list = groups.get(s.personaId) ?? [];
    list.push(s);
    groups.set(s.personaId, list);
  }
  return [...groups.entries()]
    .map(([personaId, list]) => {
      const totals = repTotals(list);
      const latest = list.reduce((a, b) => (b.startedAt > a.startedAt ? b : a));
      return {
        personaId,
        personaName: latest.personaName,
        difficulty: latest.difficulty,
        testCalls: totals.testCalls,
        scoredCalls: totals.scoredCalls,
        averageScore: totals.averageScore,
        passRate: totals.passRate,
      };
    })
    .sort((a, b) => b.testCalls - a.testCalls);
}

/** Every extracted data point across a set of calls: key → values seen (latest first, ≤10 each). Evidence keys are left out. */
export function extractedSummary(sessions: Array<Pick<StatSession, 'startedAt' | 'extracted'>>): Record<string, unknown[]> {
  const out: Record<string, unknown[]> = {};
  const newest = [...sessions].sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime());
  for (const s of newest) {
    if (!s.extracted || typeof s.extracted !== 'object' || Array.isArray(s.extracted)) continue;
    for (const [key, value] of Object.entries(s.extracted as Record<string, unknown>)) {
      if (isEvidenceKey(key)) continue;
      if (value === null || value === undefined || value === '') continue;
      const list = (out[key] ??= []);
      if (list.length < 10) list.push(value);
    }
  }
  return out;
}
