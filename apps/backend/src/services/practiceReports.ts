import { Prisma, type PracticeAgent, type PracticeSession } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { env } from '../lib/env.js';
import { ApiError } from '../lib/errors.js';
import { toDisplayCredits } from '../lib/credits.js';
import {
  answerPassed,
  isOverridden,
  readStoredAnswers,
  type AnsweredCriterion,
} from '../lib/practiceScoring.js';
import { readDelivery } from '../lib/practiceDelivery.js';
import {
  byPersona,
  extractedSummary,
  improvementOf,
  mean,
  rankEntries,
  repTotals,
  round1,
  trendOf,
  weakestCriteria,
  type CriterionRow,
  type StatSession,
} from '../lib/practiceStats.js';
import type { ManagerScope } from './practiceAccess.js';
import { listAssignments } from './practiceAssignments.js';
import { serializeAgent } from './practiceTeam.js';

/**
 * Sales Practice reports for leads and super admins (v2 §5.4–5.5). Everything
 * is computed from local rows: scores are written by Pineyard's own scoring, so
 * reports never wait on the voice platform.
 *
 * Scope (S8): a lead's reports and calls are the calls whose `leadId`
 * SNAPSHOT is theirs — the calls made while the agent was on their team —
 * never "whoever is on the team now". Team lists (who is on my team) still
 * read `PracticeAgent.leadId`. A super admin sees every team and may filter
 * by lead. Lead test calls are in no report.
 *
 * Size (S20): workspace-wide figures are aggregated in SQL — per agent, per
 * persona, per criterion (over the `answers` JSON) — so a report never loads
 * call rows wholesale. Where a list is capped the response says `truncated`.
 */

export type VersionFilter = 'all' | 'latest';
export type Difficulty = 'EASY' | 'MEDIUM' | 'HARD';

export interface ReportFilters {
  from: Date;
  to: Date;
  personaId?: string;
  difficulty?: Difficulty;
  agentId?: string;
  /** A lead's own id, or a super admin's chosen lead; null = every team. */
  leadId: string | null;
  /** `latest` = only calls on each persona's current scorecard version. Default `all` (gaps default `latest`). */
  versions?: VersionFilter;
}

export type CallSort = 'startedAt' | '-startedAt' | 'score' | '-score' | 'duration' | '-duration';
export type CallResult = 'passed' | 'not_passed' | 'must_pass_missed';

export interface CallQuery {
  scoreStatus?: 'PENDING' | 'SCORED' | 'TOO_SHORT' | 'FAILED';
  /** `<personaId>:<key>`, parsed. */
  missed?: { personaId: string; key: string };
  result?: CallResult;
  minScore?: number;
  maxScore?: number;
  minDurationSecs?: number;
  sort?: CallSort;
  needsReview?: boolean;
  reviewed?: boolean;
  flagged?: boolean;
  hideTooShort?: boolean;
  assignmentId?: string;
}

export const CALLS_PAGE_MAX = 200;
/** Calls one agent's report reads for its maths (newest first). */
const AGENT_STATS_CAP = 2000;
/** The call rows an agent report lists. */
const AGENT_CALLS_LIST = 200;
/** Ids a `missed=` filter collects before saying the list is truncated. */
const MISSED_CAP = 10_000;
/** Rows a CSV export writes (header X-Truncated past this). */
export const EXPORT_CAP = 10_000;
const NEIGHBOR_CAP = 5_000;
const GAP_AGENTS = 5;
const AGREEMENT_TARGET = 80;
const CRITERIA_HISTORY_CALLS = 20;

// ---------------------------------------------------------------------------
// Where clauses: one Prisma shape and one SQL shape, kept in step.

/** Each persona's current scorecard version, as a Prisma OR (an empty OR matches nothing). */
async function latestVersionWhere(workspaceId: string): Promise<Prisma.PracticeSessionWhereInput> {
  const personas = await prisma.practicePersona.findMany({ where: { workspaceId }, select: { id: true, scorecardVersion: true } });
  return { OR: personas.map((p) => ({ personaId: p.id, scorecardVersion: p.scorecardVersion })) };
}

export async function whereOf(workspaceId: string, f: ReportFilters): Promise<Prisma.PracticeSessionWhereInput> {
  return {
    workspaceId,
    // v2: a lead's test call is never in a report.
    isLeadTest: false,
    startedAt: { gte: f.from, lt: f.to },
    ...(f.personaId ? { personaId: f.personaId } : {}),
    ...(f.difficulty ? { difficulty: f.difficulty } : {}),
    ...(f.agentId ? { practiceAgentId: f.agentId } : {}),
    // S8: the snapshot, never the agent's current lead.
    ...(f.leadId ? { leadId: f.leadId } : {}),
    ...(f.versions === 'latest' ? await latestVersionWhere(workspaceId) : {}),
  };
}

function sqlWhere(workspaceId: string, f: ReportFilters): Prisma.Sql {
  const parts: Prisma.Sql[] = [
    Prisma.sql`s."workspaceId" = ${workspaceId}`,
    Prisma.sql`s."isLeadTest" = false`,
    Prisma.sql`s."startedAt" >= ${f.from}`,
    Prisma.sql`s."startedAt" < ${f.to}`,
  ];
  if (f.personaId) parts.push(Prisma.sql`s."personaId" = ${f.personaId}`);
  if (f.difficulty) parts.push(Prisma.sql`s."difficulty"::text = ${f.difficulty}`);
  if (f.agentId) parts.push(Prisma.sql`s."practiceAgentId" = ${f.agentId}`);
  if (f.leadId) parts.push(Prisma.sql`s."leadId" = ${f.leadId}`);
  if (f.versions === 'latest') {
    parts.push(
      Prisma.sql`EXISTS (SELECT 1 FROM "PracticePersona" p WHERE p."id" = s."personaId" AND p."scorecardVersion" = s."scorecardVersion")`,
    );
  }
  return Prisma.join(parts, ' AND ');
}

const SCORED_SQL = Prisma.sql`s."status" = 'ENDED' AND s."scoreStatus" = 'SCORED' AND s."score" IS NOT NULL`;
const ANSWERS_SQL = Prisma.sql`jsonb_array_elements(CASE WHEN jsonb_typeof(s."answers") = 'array' THEN s."answers" ELSE '[]'::jsonb END)`;
const ANSWER_NUM = Prisma.sql`CASE WHEN jsonb_typeof(e->'answer') = 'number' THEN (e->>'answer')::numeric ELSE NULL END`;
/** criterionPassed in SQL: applied = an answer that is not N/A for its type. */
const APPLIED_SQL = Prisma.sql`((e->>'type') = 'scale_0_10' AND jsonb_typeof(e->'answer') = 'number')
  OR ((e->>'type') IS DISTINCT FROM 'scale_0_10' AND (e->>'answer') IN ('yes', 'no'))`;
const PASSED_SQL = Prisma.sql`((e->>'type') = 'scale_0_10' AND ${ANSWER_NUM} >= 7)
  OR ((e->>'type') IS DISTINCT FROM 'scale_0_10' AND (e->>'answer') = 'yes')`;
const MISSED_SQL = Prisma.sql`((e->>'type') = 'scale_0_10' AND ${ANSWER_NUM} < 7)
  OR ((e->>'type') IS DISTINCT FROM 'scale_0_10' AND (e->>'answer') = 'no')`;

// ---------------------------------------------------------------------------
// SQL aggregates

interface AggRow {
  key: string | null;
  calls: number;
  scored: number;
  sumScore: number;
  best: number | null;
  passed: number;
  secs: number;
  lastAt: Date | null;
  credits: string | null;
  easy: number;
  medium: number;
  hard: number;
}

/** Per agent (or, with `byAgent: false`, one row for the whole scope). */
async function aggregate(workspaceId: string, f: ReportFilters, byAgent: boolean): Promise<AggRow[]> {
  const key = byAgent ? Prisma.sql`s."practiceAgentId"` : Prisma.sql`NULL::text`;
  return prisma.$queryRaw<AggRow[]>`
    SELECT ${key} AS "key",
      count(*) FILTER (WHERE s."status" = 'ENDED')::int AS "calls",
      count(*) FILTER (WHERE ${SCORED_SQL})::int AS "scored",
      coalesce(sum(s."score") FILTER (WHERE ${SCORED_SQL}), 0)::float8 AS "sumScore",
      max(s."score") FILTER (WHERE ${SCORED_SQL}) AS "best",
      count(*) FILTER (WHERE ${SCORED_SQL} AND s."passed" = true)::int AS "passed",
      coalesce(sum(s."durationSecs") FILTER (WHERE s."status" = 'ENDED'), 0)::int AS "secs",
      max(s."startedAt") AS "lastAt",
      sum(t."costCredits")::text AS "credits",
      count(*) FILTER (WHERE ${SCORED_SQL} AND s."difficulty"::text = 'EASY')::int AS "easy",
      count(*) FILTER (WHERE ${SCORED_SQL} AND s."difficulty"::text = 'MEDIUM')::int AS "medium",
      count(*) FILTER (WHERE ${SCORED_SQL} AND s."difficulty"::text = 'HARD')::int AS "hard"
    FROM "PracticeSession" s
    JOIN "TestSession" t ON t."id" = s."testSessionId"
    WHERE ${sqlWhere(workspaceId, f)}
    ${byAgent ? Prisma.sql`GROUP BY s."practiceAgentId"` : Prisma.empty}`;
}

/** The last 10 scored calls per agent, oldest first: enough for the trend. */
async function recentScores(workspaceId: string, f: ReportFilters): Promise<Map<string, number[]>> {
  const rows = await prisma.$queryRaw<Array<{ agentId: string; score: number }>>`
    SELECT x."agentId", x."score" FROM (
      SELECT s."practiceAgentId" AS "agentId", s."score", s."startedAt", s."id",
        row_number() OVER (PARTITION BY s."practiceAgentId" ORDER BY s."startedAt" DESC, s."id" DESC) AS rn
      FROM "PracticeSession" s
      WHERE ${sqlWhere(workspaceId, f)} AND ${SCORED_SQL}
    ) x WHERE x.rn <= 10
    ORDER BY x."agentId", x."startedAt" ASC, x."id" ASC`;
  const out = new Map<string, number[]>();
  for (const r of rows) {
    const list = out.get(r.agentId) ?? [];
    list.push(r.score);
    out.set(r.agentId, list);
  }
  return out;
}

export interface Totals {
  testCalls: number;
  scoredCalls: number;
  practiceSecs: number;
  averageScore: number | null;
  bestScore: number | null;
  passRate: number | null;
  trend: { direction: 'up' | 'flat' | 'down'; change: number } | null;
  lastActiveAt: string | null;
  credits: string | null;
}

function creditsOf(text: string | null): bigint {
  if (!text) return 0n;
  try {
    return BigInt(text.split('.')[0]!);
  } catch {
    return 0n;
  }
}

function totalsFrom(row: AggRow | undefined, scores: number[] = []): Totals {
  if (!row) {
    return {
      testCalls: 0,
      scoredCalls: 0,
      practiceSecs: 0,
      averageScore: null,
      bestScore: null,
      passRate: null,
      trend: null,
      lastActiveAt: null,
      credits: toDisplayCredits(0n),
    };
  }
  return {
    testCalls: row.calls,
    scoredCalls: row.scored,
    practiceSecs: row.secs,
    averageScore: row.scored ? round1(row.sumScore / row.scored) : null,
    bestScore: row.best,
    passRate: row.scored ? round1((100 * row.passed) / row.scored) : null,
    trend: trendOf(scores),
    lastActiveAt: row.lastAt?.toISOString() ?? null,
    credits: toDisplayCredits(creditsOf(row.credits)),
  };
}

function mixOf(row: AggRow | undefined): Record<Difficulty, number> {
  return { EASY: row?.easy ?? 0, MEDIUM: row?.medium ?? 0, HARD: row?.hard ?? 0 };
}

interface PersonaAgg {
  personaId: string;
  personaName: string;
  difficulty: Difficulty;
  calls: number;
  scored: number;
  sumScore: number;
  passed: number;
  lastAt: Date | null;
}

/** Per persona in the scope. Exported for be-personas' persona list stats (v2 §5.2). */
export async function personaAggregates(workspaceId: string, f: ReportFilters): Promise<PersonaAgg[]> {
  return prisma.$queryRaw<PersonaAgg[]>`
    SELECT s."personaId",
      (array_agg(s."personaName" ORDER BY s."startedAt" DESC))[1] AS "personaName",
      (array_agg(s."difficulty"::text ORDER BY s."startedAt" DESC))[1] AS "difficulty",
      count(*) FILTER (WHERE s."status" = 'ENDED')::int AS "calls",
      count(*) FILTER (WHERE ${SCORED_SQL})::int AS "scored",
      coalesce(sum(s."score") FILTER (WHERE ${SCORED_SQL}), 0)::float8 AS "sumScore",
      count(*) FILTER (WHERE ${SCORED_SQL} AND s."passed" = true)::int AS "passed",
      max(s."startedAt") AS "lastAt"
    FROM "PracticeSession" s
    WHERE ${sqlWhere(workspaceId, f)}
    GROUP BY s."personaId"`;
}

/** Persona stats as the persona list reads them: `calls, averageScore, passRate, lastCallAt`. */
export async function personaTotals(workspaceId: string, f: ReportFilters) {
  const rows = await personaAggregates(workspaceId, f);
  return new Map(
    rows.map((r) => [
      r.personaId,
      {
        calls: r.calls,
        scoredCalls: r.scored,
        averageScore: r.scored ? round1(r.sumScore / r.scored) : null,
        passRate: r.scored ? round1((100 * r.passed) / r.scored) : null,
        lastCallAt: r.lastAt?.toISOString() ?? null,
      },
    ]),
  );
}

function personaStatsOut(rows: PersonaAgg[]) {
  return rows
    .map((r) => ({
      personaId: r.personaId,
      personaName: r.personaName,
      difficulty: r.difficulty,
      testCalls: r.calls,
      scoredCalls: r.scored,
      averageScore: r.scored ? round1(r.sumScore / r.scored) : null,
      passRate: r.scored ? round1((100 * r.passed) / r.scored) : null,
    }))
    .sort((a, b) => b.testCalls - a.testCalls || a.personaName.localeCompare(b.personaName));
}

export interface GapRow extends Omit<CriterionRow, 'section'> {
  agents: Array<{ agentId: string; agent: string; agentName: string | null; missed: number; applied: number }>;
}

interface CriterionAgg {
  personaId: string | null;
  personaName: string | null;
  personaIds: string[] | null;
  key: string;
  question: string;
  type: string;
  applied: number;
  passed: number;
}

interface MissAgg {
  personaId: string | null;
  key: string;
  question: string | null;
  agentId: string;
  applied: number;
  missed: number;
}

/**
 * Gaps in SQL over the `answers` JSON (S20, S26/B6). `persona`: one row per
 * persona + key, misses matched on persona + key. `question`: merged across
 * personas on key + question text, on purpose.
 */
async function criterionAggregates(workspaceId: string, f: ReportFilters, groupBy: 'persona' | 'question', withAgents: boolean) {
  const where = sqlWhere(workspaceId, f);
  const rows =
    groupBy === 'persona'
      ? await prisma.$queryRaw<CriterionAgg[]>`
          SELECT s."personaId",
            (array_agg(s."personaName" ORDER BY s."startedAt" DESC))[1] AS "personaName",
            NULL::text[] AS "personaIds",
            e->>'key' AS "key",
            (array_agg(coalesce(e->>'question', e->>'key') ORDER BY s."startedAt" DESC))[1] AS "question",
            (array_agg(coalesce(e->>'type', 'yes_no') ORDER BY s."startedAt" DESC))[1] AS "type",
            count(*) FILTER (WHERE ${APPLIED_SQL})::int AS "applied",
            count(*) FILTER (WHERE ${PASSED_SQL})::int AS "passed"
          FROM "PracticeSession" s CROSS JOIN LATERAL ${ANSWERS_SQL} e
          WHERE ${where} AND ${SCORED_SQL} AND jsonb_typeof(e) = 'object' AND (e->>'key') IS NOT NULL
          GROUP BY s."personaId", e->>'key'`
      : await prisma.$queryRaw<CriterionAgg[]>`
          SELECT NULL::text AS "personaId", NULL::text AS "personaName",
            array_agg(DISTINCT s."personaId") AS "personaIds",
            e->>'key' AS "key",
            coalesce(e->>'question', e->>'key') AS "question",
            (array_agg(coalesce(e->>'type', 'yes_no')))[1] AS "type",
            count(*) FILTER (WHERE ${APPLIED_SQL})::int AS "applied",
            count(*) FILTER (WHERE ${PASSED_SQL})::int AS "passed"
          FROM "PracticeSession" s CROSS JOIN LATERAL ${ANSWERS_SQL} e
          WHERE ${where} AND ${SCORED_SQL} AND jsonb_typeof(e) = 'object' AND (e->>'key') IS NOT NULL
          GROUP BY e->>'key', coalesce(e->>'question', e->>'key')`;

  let misses: MissAgg[] = [];
  if (withAgents) {
    const groupCols =
      groupBy === 'persona'
        ? Prisma.sql`s."personaId", e->>'key'`
        : Prisma.sql`e->>'key', coalesce(e->>'question', e->>'key')`;
    const personaCol = groupBy === 'persona' ? Prisma.sql`s."personaId"` : Prisma.sql`NULL::text`;
    const questionCol = groupBy === 'persona' ? Prisma.sql`NULL::text` : Prisma.sql`coalesce(e->>'question', e->>'key')`;
    const partition = groupBy === 'persona' ? Prisma.sql`x."personaId", x."key"` : Prisma.sql`x."key", x."question"`;
    misses = await prisma.$queryRaw<MissAgg[]>`
      SELECT y."personaId", y."key", y."question", y."agentId", y."applied", y."missed" FROM (
        SELECT x.*, row_number() OVER (PARTITION BY ${partition} ORDER BY x."missed" DESC, x."agentId") AS rn FROM (
          SELECT ${personaCol} AS "personaId", e->>'key' AS "key", ${questionCol} AS "question",
            s."practiceAgentId" AS "agentId",
            count(*) FILTER (WHERE ${APPLIED_SQL})::int AS "applied",
            count(*) FILTER (WHERE ${MISSED_SQL})::int AS "missed"
          FROM "PracticeSession" s CROSS JOIN LATERAL ${ANSWERS_SQL} e
          WHERE ${where} AND ${SCORED_SQL} AND jsonb_typeof(e) = 'object' AND (e->>'key') IS NOT NULL
          GROUP BY ${groupCols}, s."practiceAgentId"
        ) x WHERE x."missed" > 0
      ) y WHERE y.rn <= ${GAP_AGENTS}`;
  }
  return { rows, misses };
}

function criterionRowsOut(rows: CriterionAgg[]): Array<Omit<CriterionRow, 'section'>> {
  return rows
    .map((r) => ({
      personaId: r.personaId,
      personaName: r.personaName,
      ...(r.personaIds ? { personaIds: [...r.personaIds].sort() } : {}),
      key: r.key,
      question: r.question,
      type: r.type,
      applied: r.applied,
      passed: r.passed,
      passShare: r.applied > 0 ? round1((100 * r.passed) / r.applied) : null,
    }))
    .sort((a, b) => {
      const left = a.passShare ?? 101;
      const right = b.passShare ?? 101;
      if (left !== right) return left - right;
      if (a.applied !== b.applied) return b.applied - a.applied;
      const persona = (a.personaName ?? '').localeCompare(b.personaName ?? '');
      return persona !== 0 ? persona : a.key.localeCompare(b.key);
    });
}

// ---------------------------------------------------------------------------
// Agents, names, scorecard changes

async function agentsWithLeads(workspaceId: string, leadId: string | null, includeRemoved: boolean) {
  return prisma.practiceAgent.findMany({
    where: { workspaceId, ...(leadId ? { leadId } : {}), ...(includeRemoved ? {} : { status: { not: 'REMOVED' } }) },
    include: { lead: { select: { email: true } } },
    orderBy: [{ status: 'asc' }, { email: 'asc' }],
  });
}

type AgentWithLead = PracticeAgent & { lead?: { email: string } | null };
const agentOut = (a: AgentWithLead) => serializeAgent(a, a.lead?.email ?? null);

/**
 * The team plus anyone with calls in the scope: an agent moved to another
 * lead keeps their calls with the lead they made them for (S8), so they stay
 * on that lead's board for those calls.
 */
async function boardAgents(workspaceId: string, leadId: string | null, withCalls: Iterable<string>) {
  const team = await agentsWithLeads(workspaceId, leadId, false);
  const known = new Set(team.map((a) => a.id));
  const missing = [...withCalls].filter((id) => id && !known.has(id));
  if (missing.length === 0) return team;
  const extra = await prisma.practiceAgent.findMany({
    where: { workspaceId, id: { in: missing } },
    include: { lead: { select: { email: true } } },
  });
  return [...team, ...extra];
}

export interface ScorecardChange {
  personaId: string;
  personaName: string;
  fromVersion: number;
  toVersion: number;
  changedAt: string;
  callsBefore: number;
  callsAfter: number;
}

/** A lead never sees another team's TEAM persona. */
function personaVisibleTo(workspaceId: string, leadId: string | null): Prisma.PracticePersonaWhereInput {
  return {
    workspaceId,
    ...(leadId ? { OR: [{ audience: 'WORKSPACE' }, { teamLeadId: leadId }] } : {}),
  };
}

/** Scorecard versions created inside the window, with calls before/after in the scope. */
export async function scorecardChanges(workspaceId: string, f: ReportFilters): Promise<ScorecardChange[]> {
  const versions = await prisma.practiceScorecardVersion.findMany({
    where: {
      version: { gt: 1 },
      createdAt: { gte: f.from, lt: f.to },
      persona: {
        ...personaVisibleTo(workspaceId, f.leadId),
        ...(f.personaId ? { id: f.personaId } : {}),
        ...(f.difficulty ? { difficulty: f.difficulty } : {}),
      },
    },
    include: { persona: { select: { name: true } } },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 50,
  });
  if (versions.length === 0) return [];
  const personaIds = [...new Set(versions.map((v) => v.personaId))];
  const counts = await prisma.$queryRaw<Array<{ personaId: string; version: number; calls: number }>>`
    SELECT s."personaId", s."scorecardVersion" AS "version", count(*)::int AS "calls"
    FROM "PracticeSession" s
    WHERE ${sqlWhere(workspaceId, { ...f, versions: 'all' })} AND s."status" = 'ENDED'
      AND s."personaId" IN (${Prisma.join(personaIds)})
    GROUP BY s."personaId", s."scorecardVersion"`;
  return versions.map((v) => {
    const mine = counts.filter((c) => c.personaId === v.personaId);
    return {
      personaId: v.personaId,
      personaName: v.persona.name,
      fromVersion: v.version - 1,
      toVersion: v.version,
      changedAt: v.createdAt.toISOString(),
      callsBefore: mine.filter((c) => c.version < v.version).reduce((n, c) => n + c.calls, 0),
      callsAfter: mine.filter((c) => c.version >= v.version).reduce((n, c) => n + c.calls, 0),
    };
  });
}

// ---------------------------------------------------------------------------
// Agreement, improvement, delivery

export interface Agreement {
  reviewedCalls: number;
  overriddenCalls: number;
  reviewedCriteria: number;
  overriddenCriteria: number;
  criteriaAgreementPct: number | null;
  callAgreementPct: number | null;
  target: number;
}

/**
 * AI–lead agreement (PRD success metric, release gate 2): over SCORED calls a
 * lead reviewed (an override marks a call reviewed), the share of criteria
 * whose effective answer is still the AI's, and of calls with no criterion
 * changed.
 */
export async function agreementReport(workspaceId: string, f: ReportFilters): Promise<Agreement> {
  const [row] = await prisma.$queryRaw<Array<Omit<Agreement, 'criteriaAgreementPct' | 'callAgreementPct' | 'target'>>>`
    SELECT count(*)::int AS "reviewedCalls",
      count(*) FILTER (WHERE x.overridden > 0)::int AS "overriddenCalls",
      coalesce(sum(x.criteria), 0)::int AS "reviewedCriteria",
      coalesce(sum(x.overridden), 0)::int AS "overriddenCriteria"
    FROM (
      SELECT
        (SELECT count(*) FROM ${ANSWERS_SQL} e WHERE jsonb_typeof(e) = 'object') AS criteria,
        (SELECT count(*) FROM ${ANSWERS_SQL} e WHERE jsonb_typeof(e) = 'object'
           AND jsonb_typeof(e->'override') = 'object'
           AND (e->'override'->'answer') IS DISTINCT FROM coalesce(e->'aiAnswer', e->'answer')) AS overridden
      FROM "PracticeSession" s
      WHERE ${sqlWhere(workspaceId, f)} AND ${SCORED_SQL} AND s."reviewedAt" IS NOT NULL
    ) x`;
  const r = row ?? { reviewedCalls: 0, overriddenCalls: 0, reviewedCriteria: 0, overriddenCriteria: 0 };
  return {
    ...r,
    criteriaAgreementPct: r.reviewedCriteria ? round1((100 * (r.reviewedCriteria - r.overriddenCriteria)) / r.reviewedCriteria) : null,
    callAgreementPct: r.reviewedCalls ? round1((100 * (r.reviewedCalls - r.overriddenCalls)) / r.reviewedCalls) : null,
    target: AGREEMENT_TARGET,
  };
}

/** PRD improvement metric over the scope: per agent, mean over personas with 6 scored calls of mean(4–6) − mean(1–3). */
async function improvementReport(workspaceId: string, f: ReportFilters): Promise<{ samePersona: number | null; agents: number }> {
  const rows = await prisma.$queryRaw<Array<{ agentId: string; personaId: string; scores: number[] }>>`
    SELECT x."agentId", x."personaId", array_agg(x."score" ORDER BY x.rn) AS "scores" FROM (
      SELECT s."practiceAgentId" AS "agentId", s."personaId", s."score",
        row_number() OVER (PARTITION BY s."practiceAgentId", s."personaId" ORDER BY s."startedAt" ASC, s."id" ASC) AS rn
      FROM "PracticeSession" s
      WHERE ${sqlWhere(workspaceId, f)} AND ${SCORED_SQL}
    ) x WHERE x.rn <= 6
    GROUP BY x."agentId", x."personaId"
    HAVING count(*) = 6`;
  const byAgent = new Map<string, number[]>();
  for (const r of rows) {
    const value = improvementOf(r.scores);
    if (value === null) continue;
    const list = byAgent.get(r.agentId) ?? [];
    list.push(value);
    byAgent.set(r.agentId, list);
  }
  const perAgent = [...byAgent.values()].map((v) => mean(v)!);
  const avg = mean(perAgent);
  return { samePersona: avg === null ? null : round1(avg), agents: perAgent.length };
}

export interface DeliveryAverages {
  talkRatio: number | null;
  longestMonologueSecs: number | null;
  questionCount: number | null;
  fillerPerMin: number | null;
  calls: number;
}

function deliveryNum(field: string): Prisma.Sql {
  return Prisma.sql`CASE WHEN jsonb_typeof(s."delivery"->${field}) = 'number' THEN (s."delivery"->>${field})::float8 ELSE NULL END`;
}

async function deliveryAverages(workspaceId: string, f: ReportFilters): Promise<DeliveryAverages | null> {
  const [row] = await prisma.$queryRaw<
    Array<{ calls: number; talkRatio: number | null; longest: number | null; questions: number | null; fillers: number | null }>
  >`
    SELECT count(*)::int AS "calls",
      avg(${deliveryNum('talkRatio')}) AS "talkRatio",
      avg(${deliveryNum('longestMonologueSecs')}) AS "longest",
      avg(${deliveryNum('questionCount')}) AS "questions",
      avg(${deliveryNum('fillerPerMin')}) AS "fillers"
    FROM "PracticeSession" s
    WHERE ${sqlWhere(workspaceId, f)} AND s."status" = 'ENDED' AND jsonb_typeof(s."delivery") = 'object'`;
  if (!row || row.calls === 0) return null;
  const r1 = (v: number | null) => (v === null ? null : round1(Number(v)));
  return {
    talkRatio: r1(row.talkRatio),
    longestMonologueSecs: r1(row.longest),
    questionCount: r1(row.questions),
    fillerPerMin: r1(row.fillers),
    calls: row.calls,
  };
}

/** Scored or failed calls still on scoring rules 1 that a backfill could re-score (workspace-wide). */
export function backfillPendingWhere(workspaceId: string): Prisma.PracticeSessionWhereInput {
  return {
    workspaceId,
    scoringRulesVersion: { lt: 2 },
    status: 'ENDED',
    scoreStatus: { in: ['SCORED', 'FAILED'] },
    contentPrunedAt: null,
    extracted: { not: Prisma.AnyNull },
    durationSecs: { gte: 60 },
  };
}

// ---------------------------------------------------------------------------
// Reports

function delta(current: number | null, previous: number | null): number | null {
  if (current === null || previous === null) return null;
  return Math.round((current - previous) * 10) / 10;
}

/** Overview gap misser (§5.4): one of the ≤ 2 reps who miss a gap most. */
export interface GapMisser {
  agentId: string;
  agentName: string | null;
  email: string;
  missed: number;
  applied: number;
}

/**
 * The two reps who miss each gap most, keyed `personaId:key` — the same
 * persona + key matching as the Gaps page (S26/B6), most misses first.
 */
async function topMissersFor(
  workspaceId: string,
  gaps: Array<{ personaId: string | null; key: string }>,
  misses: MissAgg[],
): Promise<Map<string, GapMisser[]>> {
  const wanted = new Set(gaps.map((g) => `${g.personaId}:${g.key}`));
  const byGap = new Map<string, MissAgg[]>();
  for (const m of misses) {
    const id = `${m.personaId}:${m.key}`;
    if (!wanted.has(id)) continue;
    const list = byGap.get(id) ?? [];
    list.push(m);
    byGap.set(id, list);
  }
  const agentIds = [...new Set([...byGap.values()].flat().map((m) => m.agentId))];
  const agents = agentIds.length
    ? await prisma.practiceAgent.findMany({ where: { workspaceId, id: { in: agentIds } }, select: { id: true, email: true, name: true } })
    : [];
  const who = new Map(agents.map((a) => [a.id, a]));
  const out = new Map<string, GapMisser[]>();
  for (const [id, list] of byGap) {
    out.set(
      id,
      list
        .sort((a, b) => b.missed - a.missed || a.agentId.localeCompare(b.agentId))
        .slice(0, 2)
        .map((m) => ({
          agentId: m.agentId,
          agentName: who.get(m.agentId)?.name ?? null,
          email: who.get(m.agentId)?.email ?? 'Unknown',
          missed: m.missed,
          applied: m.applied,
        })),
    );
  }
  return out;
}

export async function overviewReport(workspaceId: string, f: ReportFilters, scope?: ManagerScope) {
  const span = f.to.getTime() - f.from.getTime();
  const previous: ReportFilters = { ...f, from: new Date(f.from.getTime() - span), to: f.from };
  const scopeFor: ManagerScope = scope ?? (f.leadId ? ({ kind: 'lead', leadId: f.leadId } as ManagerScope) : { kind: 'super_admin', leadId: null });
  const [perAgent, beforeRows, scores, agents, personas, criteria, changes, agreement, improvement, delivery, reviewQueue, pending, assignments] =
    await Promise.all([
      aggregate(workspaceId, f, true),
      aggregate(workspaceId, previous, true),
      recentScores(workspaceId, f),
      agentsWithLeads(workspaceId, f.leadId, false),
      personaAggregates(workspaceId, f),
      // With per-agent misses: each biggest gap names the two reps who miss it most.
      criterionAggregates(workspaceId, f, 'persona', true),
      scorecardChanges(workspaceId, f),
      agreementReport(workspaceId, f),
      improvementReport(workspaceId, f),
      deliveryAverages(workspaceId, f),
      prisma.practiceSession.count({
        where: { workspaceId, isLeadTest: false, needsReview: true, reviewedAt: null, ...(f.leadId ? { leadId: f.leadId } : {}) },
      }),
      prisma.practiceSession.count({ where: backfillPendingWhere(workspaceId) }),
      listAssignments(workspaceId, scopeFor, { status: 'open' }).then(
        (open) => ({ open: open.length, overdue: open.filter((a) => a.overdue).length }),
        () => ({ open: 0, overdue: 0 }),
      ),
    ]);

  const sum = (rows: AggRow[]) =>
    rows.reduce(
      (t, r) => ({
        calls: t.calls + r.calls,
        scored: t.scored + r.scored,
        sumScore: t.sumScore + r.sumScore,
        passed: t.passed + r.passed,
        secs: t.secs + r.secs,
        credits: t.credits + creditsOf(r.credits),
        active: t.active + (r.calls > 0 ? 1 : 0),
      }),
      { calls: 0, scored: 0, sumScore: 0, passed: 0, secs: 0, credits: 0n, active: 0 },
    );
  const now = sum(perAgent);
  const before = sum(beforeRows);
  const avg = now.scored ? round1(now.sumScore / now.scored) : null;
  const pass = now.scored ? round1((100 * now.passed) / now.scored) : null;
  const prevAvg = before.scored ? round1(before.sumScore / before.scored) : null;
  const prevPass = before.scored ? round1((100 * before.passed) / before.scored) : null;

  const rows = new Map(perAgent.map((r) => [r.key ?? '', r]));
  const boardMembers = await boardAgents(workspaceId, f.leadId, rows.keys());
  const gaps = criterionRowsOut(criteria.rows)
    .filter((g) => g.passShare !== null && g.passShare < 100)
    .slice(0, 5);
  const missers = await topMissersFor(workspaceId, gaps, criteria.misses);
  const board = rankEntries(boardMembers.map((a) => ({ rep: a, rank: null as number | null, totals: totalsFrom(rows.get(a.id), scores.get(a.id)) })));
  const row = (e: (typeof board.ranked)[number]) => ({ agent: agentOut(e.rep), rank: e.rank, totals: e.totals });

  return {
    window: { from: f.from.toISOString(), to: f.to.toISOString() },
    totals: {
      calls: now.calls,
      scoredCalls: now.scored,
      activeAgents: now.active,
      averageScore: avg,
      passRate: pass,
      practiceMinutes: Math.round(now.secs / 60),
      creditsSpent: toDisplayCredits(now.credits),
    },
    change: {
      calls: now.calls - before.calls,
      activeAgents: now.active - before.active,
      averageScore: delta(avg, prevAvg),
      passRate: delta(pass, prevPass),
    },
    team: { agents: agents.length, neverSignedIn: agents.filter((a) => a.status === 'INVITED').length },
    top: board.ranked.slice(0, 3).map(row),
    bottom: (board.ranked.length > 3 ? board.ranked.slice(-3).reverse() : []).map(row),
    personas: personaStatsOut(personas),
    biggestGaps: gaps.map((g) => ({ ...g, topMissers: missers.get(`${g.personaId}:${g.key}`) ?? [] })),
    scorecardChanges: changes,
    agreement,
    improvement,
    assignments,
    reviewQueue,
    delivery,
    rulesBackfill: { pending },
  };
}

/** The Agents page (be-security's route): the team with SQL totals and credits. */
export async function agentsReport(workspaceId: string, f: ReportFilters, opts: { includeRemoved?: boolean } = {}) {
  const [agents, perAgent, scores] = await Promise.all([
    agentsWithLeads(workspaceId, f.leadId, opts.includeRemoved ?? true),
    aggregate(workspaceId, f, true),
    recentScores(workspaceId, f),
  ]);
  const rows = new Map(perAgent.map((r) => [r.key ?? '', r]));
  return agents.map((a) => ({ ...agentOut(a), totals: totalsFrom(rows.get(a.id), scores.get(a.id)) }));
}

export async function leaderboardReport(workspaceId: string, f: ReportFilters) {
  const [perAgent, scores, changes] = await Promise.all([
    aggregate(workspaceId, f, true),
    recentScores(workspaceId, f),
    scorecardChanges(workspaceId, f),
  ]);
  const rows = new Map(perAgent.map((r) => [r.key ?? '', r]));
  const agents = await boardAgents(workspaceId, f.leadId, rows.keys());
  const { ranked, unranked } = rankEntries(
    agents.map((a) => ({ rep: a, rank: null as number | null, totals: totalsFrom(rows.get(a.id), scores.get(a.id)) })),
  );
  const row = (e: (typeof ranked)[number]) => ({ agent: agentOut(e.rep), rank: e.rank, totals: e.totals, mix: mixOf(rows.get(e.rep.id)) });
  return { ranked: ranked.map(row), unranked: unranked.map(row), minCalls: 3, scorecardChanges: changes };
}

export async function gapsReport(workspaceId: string, f: ReportFilters, groupBy: 'persona' | 'question' = 'persona'): Promise<GapRow[]> {
  const filters: ReportFilters = { ...f, versions: f.versions ?? 'latest' };
  const { rows, misses } = await criterionAggregates(workspaceId, filters, groupBy, true);
  const agentIds = [...new Set(misses.map((m) => m.agentId))];
  const agents = agentIds.length
    ? await prisma.practiceAgent.findMany({ where: { workspaceId, id: { in: agentIds } }, select: { id: true, email: true, name: true } })
    : [];
  const who = new Map(agents.map((a) => [a.id, a]));
  const idOf = (personaId: string | null, key: string, question: string | null) =>
    groupBy === 'persona' ? `${personaId}:${key}` : `${key}:${question}`;
  const byRow = new Map<string, MissAgg[]>();
  for (const m of misses) {
    const id = idOf(m.personaId, m.key, m.question);
    const list = byRow.get(id) ?? [];
    list.push(m);
    byRow.set(id, list);
  }
  return criterionRowsOut(rows).map((r) => ({
    ...r,
    agents: (byRow.get(idOf(r.personaId, r.key, r.question)) ?? [])
      .sort((a, b) => b.missed - a.missed || a.agentId.localeCompare(b.agentId))
      .slice(0, GAP_AGENTS)
      .map((m) => ({
        agentId: m.agentId,
        agent: who.get(m.agentId)?.email ?? 'Unknown',
        agentName: who.get(m.agentId)?.name ?? null,
        missed: m.missed,
        applied: m.applied,
      })),
  }));
}

// ---------------------------------------------------------------------------
// One agent

/**
 * The agent, if this manager may see their report: on the lead's team now, or
 * with calls made while on it (S8). One 404 for "not yours" and "no such agent".
 */
export async function agentForReport(workspaceId: string, agentId: string, scope: Pick<ManagerScope, 'leadId'>): Promise<AgentWithLead> {
  const agent = await prisma.practiceAgent.findFirst({
    where: {
      id: agentId,
      workspaceId,
      ...(scope.leadId ? { OR: [{ leadId: scope.leadId }, { sessions: { some: { leadId: scope.leadId, isLeadTest: false } } }] } : {}),
    },
    include: { lead: { select: { email: true } } },
  });
  if (!agent) throw new ApiError(404, 'NOT_FOUND', 'Sales agent not found.');
  return agent;
}

const STAT_SELECT = {
  id: true,
  practiceAgentId: true,
  personaId: true,
  personaName: true,
  difficulty: true,
  status: true,
  scoreStatus: true,
  score: true,
  passed: true,
  passScore: true,
  scorecardVersion: true,
  durationSecs: true,
  startedAt: true,
  answers: true,
  testSession: { select: { costCredits: true } },
} satisfies Prisma.PracticeSessionSelect;

type StatRow = Prisma.PracticeSessionGetPayload<{ select: typeof STAT_SELECT }>;

function statOf(r: StatRow): StatSession {
  return {
    id: r.id,
    repId: r.practiceAgentId ?? '',
    personaId: r.personaId,
    personaName: r.personaName,
    difficulty: r.difficulty,
    status: r.status,
    scoreStatus: r.scoreStatus,
    score: r.score,
    passed: r.passed,
    durationSecs: r.durationSecs,
    costCredits: r.testSession.costCredits,
    startedAt: r.startedAt,
    criteria: r.answers,
    extracted: null,
    passScore: r.passScore,
    scorecardVersion: r.scorecardVersion,
  };
}

export interface TrendPoint {
  callId: string;
  at: string;
  score: number;
  passed: boolean | null;
  passScore: number;
  personaId: string;
  personaName: string;
  difficulty: Difficulty;
  scorecardVersion: number;
}

function trendPoints(sessions: StatSession[]): TrendPoint[] {
  return sessions
    .filter((s) => s.status === 'ENDED' && s.scoreStatus === 'SCORED' && s.score !== null)
    .sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime() || a.id.localeCompare(b.id))
    .map((s) => ({
      callId: s.id,
      at: s.startedAt.toISOString(),
      score: s.score as number,
      passed: s.passed,
      passScore: s.passScore ?? 0,
      personaId: s.personaId,
      personaName: s.personaName,
      difficulty: s.difficulty,
      scorecardVersion: s.scorecardVersion ?? 1,
    }));
}

export async function agentReport(workspaceId: string, agent: AgentWithLead, f: ReportFilters, scope?: ManagerScope) {
  // S8: a lead sees this agent's calls made while on THEIR team (the snapshot).
  const scoped: ReportFilters = { ...f, agentId: agent.id };
  const where = await whereOf(workspaceId, scoped);
  const [statRows, callRows, team, changes, assignments] = await Promise.all([
    prisma.practiceSession.findMany({ where, select: STAT_SELECT, orderBy: [{ startedAt: 'desc' }, { id: 'desc' }], take: AGENT_STATS_CAP + 1 }),
    prisma.practiceSession.findMany({
      where,
      select: { ...CALL_ROW_SELECT, extracted: true },
      orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
      take: AGENT_CALLS_LIST,
    }),
    aggregate(workspaceId, { ...f, agentId: undefined }, false),
    scorecardChanges(workspaceId, scoped),
    scope
      ? listAssignments(workspaceId, scope, { status: 'open', agentId: agent.id }).catch(() => [])
      : Promise.resolve([]),
  ]);
  const truncated = statRows.length > AGENT_STATS_CAP;
  const sessions = statRows.slice(0, AGENT_STATS_CAP).map(statOf);
  const totals = repTotals(sessions);
  const credits = sessions.reduce((n, s) => n + (s.costCredits ?? 0n), 0n);
  const trend = trendPoints(sessions);

  const byPersonaPoints = new Map<string, TrendPoint[]>();
  for (const p of trend) {
    const list = byPersonaPoints.get(p.personaId) ?? [];
    list.push(p);
    byPersonaPoints.set(p.personaId, list);
  }
  const trendByPersona = [...byPersonaPoints.entries()]
    .map(([personaId, points]) => {
      const latest = points[points.length - 1]!;
      return { personaId, personaName: latest.personaName, difficulty: latest.difficulty, points, improvement: improvementOf(points.map((p) => p.score)) };
    })
    .sort((a, b) => b.points.length - a.points.length || a.personaName.localeCompare(b.personaName));
  const improvements = trendByPersona.map((t) => t.improvement).filter((v): v is number => v !== null);
  const improvement = improvements.length ? round1(mean(improvements)!) : null;

  // Per-point history (replaces the v1 "Extracted values" panel): the newest calls, oldest first.
  const history = new Map<string, { personaId: string; key: string; question: string; results: Array<{ callId: string; at: string; passed: boolean | null }> }>();
  const scoredNewestFirst = sessions.filter((s) => s.status === 'ENDED' && s.scoreStatus === 'SCORED');
  for (const s of scoredNewestFirst) {
    for (const a of readStoredAnswers(s.criteria)) {
      const id = `${s.personaId}:${a.key}`;
      let entry = history.get(id);
      if (!entry) {
        entry = { personaId: s.personaId, key: a.key, question: a.question, results: [] };
        history.set(id, entry);
      }
      if (entry.results.length < CRITERIA_HISTORY_CALLS) {
        entry.results.push({ callId: s.id, at: s.startedAt.toISOString(), passed: answerPassed(a.type, a.answer) });
      }
    }
  }
  const criteriaHistory = [...history.values()].map((h) => ({ ...h, results: h.results.reverse() }));

  const teamRow = team[0];
  return {
    agent: agentOut(agent),
    totals: {
      ...totals,
      lastActiveAt: totals.lastActiveAt?.toISOString() ?? null,
      credits: toDisplayCredits(credits),
    },
    personas: byPersona(sessions),
    weakest: weakestCriteria(sessions).map(({ section: _section, ...r }) => r),
    trend,
    trendByPersona,
    improvement,
    vsTeam: {
      averageScore: teamRow && teamRow.scored ? round1(teamRow.sumScore / teamRow.scored) : null,
      passRate: teamRow && teamRow.scored ? round1((100 * teamRow.passed) / teamRow.scored) : null,
    },
    assignments,
    criteriaHistory,
    scorecardChanges: changes,
    extracted: extractedSummary(callRows),
    calls: callRows.map((c) => callRowOut(c)),
    truncated,
  };
}

// ---------------------------------------------------------------------------
// Calls

export const CALL_ROW_SELECT = {
  id: true,
  practiceAgentId: true,
  personaId: true,
  personaName: true,
  difficulty: true,
  status: true,
  scoreStatus: true,
  score: true,
  passed: true,
  passScore: true,
  durationSecs: true,
  startedAt: true,
  endReason: true,
  fatalFailed: true,
  needsReview: true,
  reviewedAt: true,
  repFlags: true,
  scorecardVersion: true,
  isLeadTest: true,
  tooShortReason: true,
  answers: true,
  agent: { select: { id: true, email: true, name: true } },
  testSession: { select: { costCredits: true } },
} satisfies Prisma.PracticeSessionSelect;

type CallRowSource = Prisma.PracticeSessionGetPayload<{ select: typeof CALL_ROW_SELECT }>;

/** The v1 CallRow fields (kept: practiceReview's queue rows build on it). */
export function serializeCallRow(s: {
  id: string;
  practiceAgentId: string | null;
  personaId: string;
  personaName: string;
  difficulty: string;
  status: string;
  scoreStatus: string;
  score: number | null;
  passed: boolean | null;
  durationSecs: number | null;
  startedAt: Date;
  endReason: string | null;
}) {
  return {
    id: s.id,
    agentId: s.practiceAgentId,
    personaId: s.personaId,
    personaName: s.personaName,
    difficulty: s.difficulty,
    status: s.status,
    scoreStatus: s.scoreStatus,
    score: s.score,
    passed: s.passed,
    durationSecs: s.durationSecs,
    startedAt: s.startedAt,
    endReason: s.endReason,
  };
}

/** CallRow v2 (§5.5). */
export function callRowOut(s: CallRowSource, missedKey?: string) {
  const answers = readStoredAnswers(s.answers);
  const missed = missedKey ? answers.find((a) => a.key === missedKey) : undefined;
  return {
    ...serializeCallRow(s),
    agent: s.agent ? { id: s.agent.id, email: s.agent.email, name: s.agent.name } : null,
    fatalFailed: s.fatalFailed,
    needsReview: s.needsReview,
    reviewed: s.reviewedAt !== null,
    overridden: isOverridden(answers),
    repFlagged: s.repFlags.length > 0,
    credits: s.testSession.costCredits === null ? null : toDisplayCredits(s.testSession.costCredits),
    scorecardVersion: s.scorecardVersion,
    isLeadTest: s.isLeadTest,
    tooShortReason: s.tooShortReason,
    ...(missedKey ? { missed: missed ? { key: missed.key, question: missed.question } : null } : {}),
  };
}

/** Ids of SCORED calls in scope whose effective answer on persona+key was a miss (`no`, or a 0-10 under 7). */
async function missedIds(workspaceId: string, f: ReportFilters, missed: { personaId: string; key: string }) {
  const rows = await prisma.$queryRaw<Array<{ id: string }>>`
    SELECT s."id" FROM "PracticeSession" s CROSS JOIN LATERAL ${ANSWERS_SQL} e
    WHERE ${sqlWhere(workspaceId, f)} AND ${SCORED_SQL} AND s."personaId" = ${missed.personaId}
      AND jsonb_typeof(e) = 'object' AND (e->>'key') = ${missed.key} AND (${MISSED_SQL})
    ORDER BY s."startedAt" DESC
    LIMIT ${MISSED_CAP + 1}`;
  return { ids: rows.slice(0, MISSED_CAP).map((r) => r.id), truncated: rows.length > MISSED_CAP };
}

export async function callsWhere(
  workspaceId: string,
  f: ReportFilters,
  q: CallQuery,
): Promise<{ where: Prisma.PracticeSessionWhereInput; truncated: boolean }> {
  const and: Prisma.PracticeSessionWhereInput[] = [await whereOf(workspaceId, f)];
  let truncated = false;
  if (q.scoreStatus) and.push({ scoreStatus: q.scoreStatus });
  if (q.hideTooShort) and.push({ scoreStatus: { not: 'TOO_SHORT' } });
  if (q.result === 'passed') and.push({ passed: true });
  if (q.result === 'not_passed') and.push({ passed: false });
  if (q.result === 'must_pass_missed') and.push({ fatalFailed: true });
  if (q.minScore !== undefined) and.push({ score: { gte: q.minScore } });
  if (q.maxScore !== undefined) and.push({ score: { lte: q.maxScore } });
  if (q.minDurationSecs !== undefined) and.push({ durationSecs: { gte: q.minDurationSecs } });
  if (q.needsReview) and.push({ needsReview: true, reviewedAt: null });
  if (q.reviewed === true) and.push({ reviewedAt: { not: null } });
  if (q.reviewed === false) and.push({ reviewedAt: null });
  if (q.flagged) and.push({ repFlags: { isEmpty: false } });
  if (q.assignmentId) and.push({ assignmentId: q.assignmentId });
  if (q.missed) {
    const found = await missedIds(workspaceId, f, q.missed);
    truncated = found.truncated;
    and.push({ id: { in: found.ids } });
  }
  return { where: { AND: and }, truncated };
}

export function orderOf(sort: CallSort = '-startedAt'): Prisma.PracticeSessionOrderByWithRelationInput[] {
  const dir = sort.startsWith('-') ? 'desc' : 'asc';
  const field = sort.replace(/^-/, '');
  const tail: Prisma.PracticeSessionOrderByWithRelationInput[] = [{ startedAt: 'desc' }, { id: 'desc' }];
  if (field === 'score') return [{ score: { sort: dir, nulls: 'last' } }, ...tail];
  if (field === 'duration') return [{ durationSecs: { sort: dir, nulls: 'last' } }, ...tail];
  return [{ startedAt: dir }, { id: dir }];
}

export async function callsList(workspaceId: string, f: ReportFilters, q: CallQuery & { page: number; limit: number }) {
  const { where, truncated } = await callsWhere(workspaceId, f, q);
  const [rows, total] = await Promise.all([
    prisma.practiceSession.findMany({
      where,
      orderBy: orderOf(q.sort),
      skip: (q.page - 1) * q.limit,
      take: q.limit,
      select: CALL_ROW_SELECT,
    }),
    prisma.practiceSession.count({ where }),
  ]);
  return {
    items: rows.map((r) => callRowOut(r, q.missed?.key)),
    total,
    page: q.page,
    limit: q.limit,
    truncated: truncated || total > CALLS_PAGE_MAX * q.limit,
  };
}

/** The calls either side of one call under the same filters and sort (call view Previous/Next). */
export async function callNeighbors(workspaceId: string, f: ReportFilters, q: CallQuery, id: string) {
  const { where } = await callsWhere(workspaceId, f, q);
  const ids = await prisma.practiceSession.findMany({ where, orderBy: orderOf(q.sort), select: { id: true }, take: NEIGHBOR_CAP });
  const at = ids.findIndex((r) => r.id === id);
  if (at === -1) return { prevId: null, nextId: null };
  return { prevId: ids[at - 1]?.id ?? null, nextId: ids[at + 1]?.id ?? null };
}

/** S8: the snapshot `leadId`; a lead also sees their own test calls (which carry it). */
function callScopeWhere(workspaceId: string, scope: Pick<ManagerScope, 'leadId'>): Prisma.PracticeSessionWhereInput {
  return { workspaceId, ...(scope.leadId ? { leadId: scope.leadId } : {}) };
}

/** A cheap status read for the call view's polling (S23): no transcript, no JSON. */
export async function callStatus(workspaceId: string, id: string, scope: Pick<ManagerScope, 'leadId'>) {
  const s = await prisma.practiceSession.findFirst({
    where: { id, ...callScopeWhere(workspaceId, scope) },
    select: { id: true, status: true, scoreStatus: true, durationSecs: true, score: true, endedAt: true, updatedAt: true },
  });
  if (!s) return null;
  return {
    id: s.id,
    status: s.status,
    scoreStatus: s.scoreStatus,
    durationSecs: s.durationSecs,
    scored: s.score !== null,
    endedAt: s.endedAt?.toISOString() ?? null,
    updatedAt: s.updatedAt.toISOString(),
  };
}

/** The call view (C6): everything a lead may see about one call. */
export async function callDetail(workspaceId: string, id: string, scope: ManagerScope | Pick<ManagerScope, 'leadId'>) {
  const s = await prisma.practiceSession.findFirst({
    where: { id, ...callScopeWhere(workspaceId, scope) },
    include: {
      agent: { select: { id: true, email: true, name: true } },
      testSession: { select: { costCredits: true, upstreamSessionId: true } },
      notes: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
    },
  });
  if (!s) return null;
  const pruned = s.contentPrunedAt !== null;
  const answers: AnsweredCriterion[] = readStoredAnswers(s.answers);
  const viewer = 'kind' in scope ? scope : null;
  const canEditNote = (authorAccountId: string) =>
    viewer?.kind === 'super_admin' || (viewer?.kind === 'lead' && viewer.lead.accountId === authorAccountId);
  return {
    ...callRowOut(s),
    agent: s.agent,
    endedAt: s.endedAt,
    passScore: s.passScore,
    scorecardVersion: s.scorecardVersion,
    answers,
    scorecard: Array.isArray(s.scorecard) ? s.scorecard : [],
    extracted: pruned ? null : (s.extracted ?? null),
    transcript: !pruned && Array.isArray(s.transcript) ? s.transcript : null,
    coveragePct: s.coveragePct,
    aiScore: s.aiScore ?? s.score,
    aiPassed: s.aiPassed ?? s.passed,
    scoringRulesVersion: s.scoringRulesVersion,
    delivery: readDelivery(s.delivery),
    repFlag: s.repFlags.length ? { reasons: s.repFlags, note: s.repFlagNote, at: s.repFlaggedAt?.toISOString() ?? null } : null,
    notes: s.notes.map((n) => ({
      id: n.id,
      body: n.body,
      authorEmail: n.authorEmail,
      createdAt: n.createdAt.toISOString(),
      updatedAt: n.updatedAt.toISOString(),
      canEdit: canEditNote(n.authorAccountId),
    })),
    review: {
      needsReview: s.needsReview,
      reasons: s.reviewReasons,
      reviewedAt: s.reviewedAt?.toISOString() ?? null,
      reviewedByEmail: s.reviewedByEmail,
    },
    recording: {
      available: !pruned && s.status !== 'LIVE' && !!s.testSession.upstreamSessionId && (s.durationSecs ?? 0) > 0,
    },
    assignmentId: s.assignmentId,
    contentPruned: pruned,
  };
}

/** The call a lead may act on, or a 404 (rescore, backfill). */
export async function sessionForManager(workspaceId: string, id: string, scope: Pick<ManagerScope, 'leadId'>): Promise<PracticeSession> {
  const s = await prisma.practiceSession.findFirst({ where: { id, ...callScopeWhere(workspaceId, scope) } });
  if (!s) throw new ApiError(404, 'NOT_FOUND', 'Practice call not found.');
  return s;
}

// ---------------------------------------------------------------------------
// Learn from the best (lead-facing only)

export async function bestExamples(workspaceId: string, personaId: string, scope: Pick<ManagerScope, 'leadId'>) {
  const persona = await prisma.practicePersona.findFirst({
    where: { id: personaId, ...personaVisibleTo(workspaceId, scope.leadId) },
    select: { id: true, criteria: true, scorecardVersion: true },
  });
  if (!persona) throw new ApiError(404, 'NOT_FOUND', 'Persona not found.');
  const calls = await prisma.practiceSession.findMany({
    where: {
      ...callScopeWhere(workspaceId, scope),
      personaId,
      isLeadTest: false,
      status: 'ENDED',
      scoreStatus: 'SCORED',
      passed: true,
      scorecardVersion: persona.scorecardVersion,
      contentPrunedAt: null,
      practiceAgentId: { not: null },
    },
    select: { id: true, score: true, startedAt: true, answers: true, agent: { select: { id: true, email: true, name: true } } },
    orderBy: [{ score: 'desc' }, { startedAt: 'desc' }, { id: 'desc' }],
    take: 300,
  });
  const criteria = Array.isArray(persona.criteria) ? (persona.criteria as Array<Record<string, unknown>>) : [];
  return criteria
    .filter((c) => c && typeof c.key === 'string')
    .map((c) => {
      const key = c.key as string;
      const seen = new Set<string>();
      const examples: Array<{ callId: string; agent: { id: string; email: string; name: string | null }; quote: string; reason: string; score: number; startedAt: string }> = [];
      for (const call of calls) {
        if (examples.length >= 3) break;
        if (!call.agent || seen.has(call.agent.id)) continue;
        const answer = readStoredAnswers(call.answers).find((a) => a.key === key);
        if (!answer || answerPassed(answer.type, answer.answer) !== true || !answer.evidence?.quote) continue;
        seen.add(call.agent.id);
        examples.push({
          callId: call.id,
          agent: call.agent,
          quote: answer.evidence.quote,
          reason: answer.evidence.reason,
          score: call.score ?? 0,
          startedAt: call.startedAt.toISOString(),
        });
      }
      return {
        key,
        question: typeof c.question === 'string' ? c.question : key,
        modelAnswer: typeof c.modelAnswer === 'string' && c.modelAnswer.trim() ? c.modelAnswer : null,
        examples,
      };
    });
}

// ---------------------------------------------------------------------------
// CSV

function csvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  let text = value instanceof Date ? value.toISOString() : String(value);
  // Spreadsheets read a formula after leading spaces too, so look past them.
  if (/^[\s]*[=+\-@|]/.test(text) || /^[\t\r\n]/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(header: string[], rows: unknown[][]): string {
  return [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

export type ExportKind = 'leaderboard' | 'agents' | 'calls' | 'gaps' | 'agent';

function callUrl(workspaceId: string, id: string): string {
  const base = (env.dashboardUrl ?? '').replace(/\/+$/, '');
  const path = `/sales-practice/${encodeURIComponent(workspaceId)}/calls/${encodeURIComponent(id)}`;
  return base ? `${base}${path}` : path;
}

function answerCell(a: AnsweredCriterion | undefined): string | number {
  if (!a) return '';
  return a.answer;
}

/** Calls CSV (calls and agent kinds): every calls filter applies (B7), explicit select (S20). */
async function callsCsv(workspaceId: string, f: ReportFilters, q: CallQuery, perCriterion: boolean) {
  const { where, truncated: missedTruncated } = await callsWhere(workspaceId, f, q);
  const rows = await prisma.practiceSession.findMany({
    where,
    orderBy: orderOf(q.sort),
    select: CALL_ROW_SELECT,
    take: EXPORT_CAP + 1,
  });
  const truncated = missedTruncated || rows.length > EXPORT_CAP;
  const calls = rows.slice(0, EXPORT_CAP).map((r) => ({ r, answers: readStoredAnswers(r.answers) }));

  // One column per criterion: keyed persona + key; headed by the key alone when one persona is exported.
  const columns: Array<{ id: string; personaId: string; key: string; label: string }> = [];
  if (perCriterion) {
    const seen = new Set<string>();
    const personas = new Set(calls.map((c) => c.r.personaId));
    for (const c of calls) {
      for (const a of c.answers) {
        const id = `${c.r.personaId}:${a.key}`;
        if (seen.has(id) || columns.length >= 200) continue;
        seen.add(id);
        columns.push({ id, personaId: c.r.personaId, key: a.key, label: personas.size > 1 ? `${c.r.personaName}: ${a.key}` : a.key });
      }
    }
  }
  const header = [
    'started_at',
    'agent',
    'agent_name',
    'persona',
    'difficulty',
    'duration_secs',
    'status',
    'score_status',
    'score',
    'passed',
    'must_pass_missed',
    'missed_points',
    'credits',
    'call_url',
    ...columns.map((c) => c.label),
  ];
  const lines = calls.map(({ r, answers }) => {
    const byKey = new Map(answers.map((a) => [a.key, a]));
    const missed = r.scoreStatus === 'SCORED' ? answers.filter((a) => answerPassed(a.type, a.answer) === false).map((a) => a.question) : [];
    return [
      r.startedAt,
      r.agent?.email ?? '',
      r.agent?.name ?? '',
      r.personaName,
      r.difficulty,
      r.durationSecs,
      r.status,
      r.scoreStatus,
      r.score,
      r.passed,
      r.scoreStatus === 'SCORED' ? r.fatalFailed : '',
      missed.join('; '),
      r.testSession.costCredits === null ? '' : toDisplayCredits(r.testSession.costCredits),
      callUrl(workspaceId, r.id),
      ...columns.map((c) => (c.personaId === r.personaId ? answerCell(byKey.get(c.key)) : '')),
    ];
  });
  return { csv: toCsv(header, lines), truncated };
}

export async function exportCsv(
  workspaceId: string,
  kind: ExportKind,
  f: ReportFilters,
  q: CallQuery & { groupBy?: 'persona' | 'question' } = {},
): Promise<{ csv: string; truncated: boolean }> {
  if (kind === 'calls') return callsCsv(workspaceId, f, q, Boolean(f.personaId));
  if (kind === 'agent') {
    if (!f.agentId) throw new ApiError(400, 'VALIDATION_ERROR', 'Choose the agent to export.');
    return callsCsv(workspaceId, f, q, true);
  }
  if (kind === 'gaps') {
    const rows = await gapsReport(workspaceId, f, q.groupBy ?? 'persona');
    return {
      csv: toCsv(
        ['persona', 'key', 'question', 'type', 'applied', 'passed', 'pass_share', 'missed_most_by'],
        rows.map((r) => [
          r.personaName ?? '',
          r.key,
          r.question,
          r.type,
          r.applied,
          r.passed,
          r.passShare,
          r.agents.map((a) => `${a.agentName ?? a.agent} (${a.missed}/${a.applied})`).join('; '),
        ]),
      ),
      truncated: false,
    };
  }
  const header = ['calls', 'scored_calls', 'average_score', 'best_score', 'pass_rate', 'practice_minutes', 'credits', 'last_active_at'];
  const cells = (t: Totals) => [t.testCalls, t.scoredCalls, t.averageScore, t.bestScore, t.passRate, Math.round(t.practiceSecs / 60), t.credits, t.lastActiveAt];
  if (kind === 'leaderboard') {
    const board = await leaderboardReport(workspaceId, f);
    return {
      csv: toCsv(
        ['rank', 'email', 'name', 'lead', ...header],
        [...board.ranked, ...board.unranked].map((e) => [e.rank, e.agent.email, e.agent.name, e.agent.leadEmail, ...cells(e.totals)]),
      ),
      truncated: false,
    };
  }
  const agents = await agentsReport(workspaceId, f);
  return {
    csv: toCsv(['email', 'name', 'lead', 'status', ...header], agents.map((a) => [a.email, a.name, a.leadEmail, a.status, ...cells(a.totals)])),
    truncated: false,
  };
}
