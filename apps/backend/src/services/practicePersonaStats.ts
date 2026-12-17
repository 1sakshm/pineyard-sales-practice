import { Prisma, type PracticePersona } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { answerPassed, readStoredAnswers } from '../lib/practiceScoring.js';
import type { ManagerScope } from './practiceAccess.js';
import { readCriteria, type PersonaStats } from './practicePersonas.js';

/**
 * Persona figures for the lead dashboard (B10, "Persona performance view").
 *
 * Everything is one or two SQL aggregates over narrow columns: the persona
 * list never loads sessions (S20), and lead test calls are never counted
 * (`isLeadTest = false`). A lead's figures are the calls made on THEIR team at
 * the time (`PracticeSession.leadId`, the S8 snapshot), never the agent's
 * current lead.
 *
 * "Calls" are ended calls (a FAILED start never happened, the reports' rule);
 * averages and pass rates are over scored calls, one decimal.
 */

export interface StatsWindow {
  from: Date;
  to: Date;
  /** The S8 snapshot to scope to; null = every team (super admin). */
  leadId: string | null;
}

/** How many scored calls before a pass rate is allowed to call a persona too hard or too easy. */
export const FLAG_MIN_SCORED = 10;
const TOO_HARD_BELOW = 25;
const TOO_EASY_ABOVE = 90;
/** Answers read for per-criterion pass shares; the newest calls on the current version. */
const CRITERIA_SAMPLE = 2000;

const round1 = (n: number) => Math.round(n * 10) / 10;
const pct = (part: number, whole: number) => (whole > 0 ? round1((100 * part) / whole) : null);

export function windowFor(scope: ManagerScope, q: { from?: Date; to?: Date; leadId?: string | null }, now = new Date()): StatsWindow {
  const to = q.to ?? now;
  return {
    from: q.from ?? new Date(to.getTime() - 30 * 86_400_000),
    to,
    leadId: scope.kind === 'lead' ? scope.leadId : (q.leadId ?? null),
  };
}

function leadClause(leadId: string | null): Prisma.Sql {
  return leadId ? Prisma.sql`AND "leadId" = ${leadId}` : Prisma.empty;
}

interface AggregateRow {
  calls: number;
  scored: number;
  avg: number | null;
  passes: number;
  last: Date | null;
}

/** Window stats for every persona in the workspace, keyed by persona id. */
export async function personaListStats(workspaceId: string, w: StatsWindow): Promise<Map<string, PersonaStats>> {
  const rows = await prisma.$queryRaw<Array<AggregateRow & { personaId: string }>>`
    SELECT "personaId",
           count(*) FILTER (WHERE status = 'ENDED')::int AS calls,
           count(*) FILTER (WHERE status = 'ENDED' AND "scoreStatus" = 'SCORED' AND score IS NOT NULL)::int AS scored,
           (avg(score) FILTER (WHERE status = 'ENDED' AND "scoreStatus" = 'SCORED' AND score IS NOT NULL))::float8 AS avg,
           count(*) FILTER (WHERE status = 'ENDED' AND "scoreStatus" = 'SCORED' AND score IS NOT NULL AND passed)::int AS passes,
           max("startedAt") FILTER (WHERE status = 'ENDED') AS last
      FROM "PracticeSession"
     WHERE "workspaceId" = ${workspaceId}
       AND "isLeadTest" = false
       AND "startedAt" >= ${w.from} AND "startedAt" < ${w.to}
       ${leadClause(w.leadId)}
     GROUP BY "personaId"`;
  return new Map(
    rows.map((r) => [
      r.personaId,
      { calls: r.calls, averageScore: r.avg === null ? null : round1(r.avg), passRate: pct(r.passes, r.scored), lastCallAt: r.last },
    ]),
  );
}

/** Persona ids (of those given) that have any agent call ever: those cannot be deleted. */
export async function personasWithCalls(personaIds: string[]): Promise<Set<string>> {
  if (personaIds.length === 0) return new Set();
  const rows = await prisma.practiceSession.groupBy({
    by: ['personaId'],
    where: { personaId: { in: personaIds }, isLeadTest: false },
  });
  return new Set(rows.map((r) => r.personaId));
}

export async function createdByEmails(accountIds: string[]): Promise<Map<string, string>> {
  const ids = [...new Set(accountIds)];
  if (!ids.length) return new Map();
  const accounts = await prisma.account.findMany({ where: { id: { in: ids } }, select: { id: true, email: true } });
  return new Map(accounts.map((a) => [a.id, a.email]));
}

/** Agents who see this persona when it is published (the unpublish confirmation). */
export async function audienceAgentCount(persona: Pick<PracticePersona, 'workspaceId' | 'audience' | 'teamLeadId'>): Promise<number> {
  if (persona.audience === 'TEAM' && !persona.teamLeadId) return 0;
  return prisma.practiceAgent.count({
    where: {
      workspaceId: persona.workspaceId,
      status: { not: 'REMOVED' },
      declinedAt: null,
      erasedAt: null,
      ...(persona.audience === 'TEAM' ? { leadId: persona.teamLeadId } : {}),
    },
  });
}

export interface PersonaPerformance {
  personaId: string;
  scorecardVersion: number;
  totals: { calls: number; scoredCalls: number; averageScore: number | null; passRate: number | null };
  distribution: Array<{ from: number; to: number; count: number }>;
  criteria: Array<{ key: string; question: string; applied: number; passed: number; passShare: number | null }>;
  versions: Array<{ version: number; createdAt: string; calls: number; averageScore: number | null; passRate: number | null }>;
  flag: 'TOO_HARD' | 'TOO_EASY' | null;
}

/** `GET /personas/:id/performance` (v2 §5.2). */
export async function personaPerformance(persona: PracticePersona, w: StatsWindow): Promise<PersonaPerformance> {
  const base = Prisma.sql`
      FROM "PracticeSession"
     WHERE "personaId" = ${persona.id}
       AND "workspaceId" = ${persona.workspaceId}
       AND "isLeadTest" = false
       AND "startedAt" >= ${w.from} AND "startedAt" < ${w.to}
       ${leadClause(w.leadId)}`;

  const [byVersion, buckets, versionRows, sample] = await Promise.all([
    prisma.$queryRaw<Array<AggregateRow & { version: number }>>`
      SELECT "scorecardVersion" AS version,
             count(*) FILTER (WHERE status = 'ENDED')::int AS calls,
             count(*) FILTER (WHERE status = 'ENDED' AND "scoreStatus" = 'SCORED' AND score IS NOT NULL)::int AS scored,
             (avg(score) FILTER (WHERE status = 'ENDED' AND "scoreStatus" = 'SCORED' AND score IS NOT NULL))::float8 AS avg,
             count(*) FILTER (WHERE status = 'ENDED' AND "scoreStatus" = 'SCORED' AND score IS NOT NULL AND passed)::int AS passes,
             max("startedAt") AS last
      ${base}
      GROUP BY "scorecardVersion"`,
    prisma.$queryRaw<Array<{ bucket: number; count: number }>>`
      SELECT LEAST(GREATEST(floor(score / 10.0), 0), 9)::int AS bucket, count(*)::int AS count
      ${base}
        AND status = 'ENDED' AND "scoreStatus" = 'SCORED' AND score IS NOT NULL
      GROUP BY 1`,
    prisma.practiceScorecardVersion.findMany({
      where: { personaId: persona.id },
      orderBy: { version: 'desc' },
      select: { version: true, createdAt: true },
    }),
    prisma.practiceSession.findMany({
      where: {
        personaId: persona.id,
        workspaceId: persona.workspaceId,
        isLeadTest: false,
        status: 'ENDED',
        scoreStatus: 'SCORED',
        scorecardVersion: persona.scorecardVersion,
        startedAt: { gte: w.from, lt: w.to },
        ...(w.leadId ? { leadId: w.leadId } : {}),
      },
      select: { answers: true },
      orderBy: { startedAt: 'desc' },
      take: CRITERIA_SAMPLE,
    }),
  ]);

  const sum = byVersion.reduce(
    (t, r) => ({ calls: t.calls + r.calls, scored: t.scored + r.scored, passes: t.passes + r.passes, points: t.points + (r.avg ?? 0) * r.scored }),
    { calls: 0, scored: 0, passes: 0, points: 0 },
  );
  const passRate = pct(sum.passes, sum.scored);

  const countOf = new Map(buckets.map((b) => [b.bucket, b.count]));
  const distribution = Array.from({ length: 10 }, (_, i) => ({ from: i * 10, to: i === 9 ? 100 : i * 10 + 9, count: countOf.get(i) ?? 0 }));

  const tally = new Map<string, { applied: number; passed: number }>();
  for (const s of sample) {
    for (const a of readStoredAnswers(s.answers)) {
      const passed = answerPassed(a.type, a.answer);
      if (passed === null) continue;
      const t = tally.get(a.key) ?? { applied: 0, passed: 0 };
      t.applied += 1;
      if (passed) t.passed += 1;
      tally.set(a.key, t);
    }
  }
  const criteria = readCriteria(persona.criteria).map((c) => {
    const t = tally.get(c.key) ?? { applied: 0, passed: 0 };
    return { key: c.key, question: c.question, applied: t.applied, passed: t.passed, passShare: pct(t.passed, t.applied) };
  });

  const stat = new Map(byVersion.map((r) => [r.version, r]));
  const versions = versionRows.map((v) => {
    const r = stat.get(v.version);
    return {
      version: v.version,
      createdAt: v.createdAt.toISOString(),
      calls: r?.calls ?? 0,
      averageScore: r?.avg == null ? null : round1(r.avg),
      passRate: r ? pct(r.passes, r.scored) : null,
    };
  });

  let flag: PersonaPerformance['flag'] = null;
  if (sum.scored >= FLAG_MIN_SCORED && passRate !== null) {
    if (passRate < TOO_HARD_BELOW) flag = 'TOO_HARD';
    else if (passRate > TOO_EASY_ABOVE) flag = 'TOO_EASY';
  }

  return {
    personaId: persona.id,
    scorecardVersion: persona.scorecardVersion,
    totals: {
      calls: sum.calls,
      scoredCalls: sum.scored,
      averageScore: sum.scored ? round1(sum.points / sum.scored) : null,
      passRate,
    },
    distribution,
    criteria,
    versions,
    flag,
  };
}
