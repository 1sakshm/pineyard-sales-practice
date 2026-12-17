import type { UpstreamRecord } from '../adapter/vocobase.js';
import { prisma } from './prisma.js';
import { agentIsUsable } from './agentVisibility.js';
import { ApiError } from './errors.js';
import { readArray, readBoolean, readNumber, readString, readStringArray } from './upstream.js';

/**
 * Workspace scoping and projection for the evals surface.
 *
 * Every evals resource on the voice platform is partner-wide: a list returns
 * every workspace's scorecards, evaluations, suites and reports, and a detail
 * answers for any id on the account. What ties a row to a workspace is the
 * agent it belongs to, and agents are mirrored here keyed by `externalId` with
 * a nullable `workspaceId` — the same leg `services/callHistory.ts` uses to
 * decide who may see a call.
 *
 * So the rule, in one place:
 *
 * - An **evaluation**, a **test suite** (and its runs) and a **report** belong
 *   to the workspace that holds their agent. Anything else is absent: the same
 *   404 a nonexistent id gets, so a foreign id cannot be told from a made-up
 *   one.
 * - A **scorecard** carries a list of agents. It is visible when that list is
 *   non-empty and every one of them is this workspace's. A scorecard attached
 *   to no agent belongs to nobody here and is absent for every workspace: the
 *   platform has no owner field below the partner, so an agentless one would
 *   otherwise be readable, editable and deletable (evaluations cascade) by all
 *   of them. Create and update therefore insist on at least one agent.
 * - A scorecard **name** is unique across the whole partner account upstream,
 *   so it is sent as `<name> [ws:<last 8 of the workspace id>]` and the suffix
 *   is stripped on the way out when it is the caller's. A 409 then means this
 *   workspace already holds that name, and nothing about any other.
 * - A **report** must name an agent (refused on create otherwise). An
 *   agentless report summarises every evaluation on the partner account, and
 *   its preview and email would read another workspace's calls out.
 *
 * Every projection is an allow-list, never a passthrough, for the reason
 * `serialize.ts` gives: these rows come off an account every workspace shares.
 * Agent ids on the wire are LOCAL `Agent.id`s — the platform's ids stay inside
 * this backend, exactly as on the agents surface. A presigned recording URL is
 * never emitted (it names the supplier's storage and outlives membership); the
 * detail says `has_recording` and the call's own recording route plays it.
 */

export interface WorkspaceAgent {
  id: string;
  externalId: string;
  name: string;
  usable: boolean;
}

export interface WorkspaceAgents {
  workspaceId: string;
  byExternal: Map<string, WorkspaceAgent>;
  byLocal: Map<string, WorkspaceAgent>;
}

/**
 * Every agent this workspace holds, retired ones included.
 *
 * History deliberately ignores retirement, as call history does: a workspace
 * did evaluate that agent's calls, and that stays true after staff retire it.
 * `usable` is kept beside it for the routes that attach something new.
 */
export async function loadWorkspaceAgents(workspaceId: string): Promise<WorkspaceAgents> {
  const rows = await prisma.agent.findMany({
    where: { workspaceId },
    select: { id: true, externalId: true, name: true, status: true, workspaceId: true },
  });

  const byExternal = new Map<string, WorkspaceAgent>();
  const byLocal = new Map<string, WorkspaceAgent>();
  for (const row of rows) {
    const agent: WorkspaceAgent = {
      id: row.id,
      externalId: row.externalId,
      name: row.name,
      usable: agentIsUsable(row, workspaceId),
    };
    byExternal.set(row.externalId, agent);
    byLocal.set(row.id, agent);
  }

  return { workspaceId, byExternal, byLocal };
}

/**
 * A local agent id a caller named, resolved to this workspace's agent.
 *
 * One 404 for an id in another workspace, an unassigned one and a made-up one
 * — a separate answer would make the filter an existence oracle. `forAttach`
 * also refuses a retired agent, which may not take on anything new.
 */
export function resolveAgent(
  agents: WorkspaceAgents,
  localId: string,
  { forAttach = false }: { forAttach?: boolean } = {},
): WorkspaceAgent {
  const agent = agents.byLocal.get(localId);
  if (!agent || (forAttach && !agent.usable)) {
    throw new ApiError(404, 'NOT_FOUND', 'Agent not found.');
  }
  return agent;
}

/** The platform agent id on an upstream row, or null. */
export function upstreamAgentId(row: unknown): string | null {
  return readString(row, ['agent_id', 'agentId']);
}

/** True when the row's agent is one this workspace holds. */
export function rowInWorkspace(row: unknown, agents: WorkspaceAgents): boolean {
  const agentId = upstreamAgentId(row);
  return agentId !== null && agents.byExternal.has(agentId);
}

/**
 * Scorecard visibility: at least one agent is attached, and every attached
 * agent is ours. An agentless scorecard is nobody's — see the module comment.
 */
export function scorecardVisible(row: unknown, agents: WorkspaceAgents): boolean {
  const ids = readStringArray(row, ['agent_ids', 'agentIds']);
  return ids.length > 0 && ids.every((id) => agents.byExternal.has(id));
}

/**
 * The workspace's mark on a scorecard name upstream: ` [ws:xxxxxxxx]`.
 *
 * The LAST eight characters of the id, not the first: a cuid opens with its
 * timestamp, so two workspaces made in the same instant would share a prefix.
 * Plain ASCII on purpose — nothing invisible that a copy-paste could carry.
 */
export function scorecardNameSuffix(workspaceId: string): string {
  return ` [ws:${workspaceId.slice(-8)}]`;
}

/** Room left for the caller's name inside the platform's 100-character cap. */
export const SCORECARD_NAME_MAX = 100 - ' [ws:xxxxxxxx]'.length;

/** A caller's scorecard name as it is stored upstream. */
export function upstreamScorecardName(name: string, workspaceId: string): string {
  return `${name}${scorecardNameSuffix(workspaceId)}`;
}

/**
 * A stored scorecard name as this workspace reads it: exactly one suffix
 * stripped, and only the caller's own. A name made elsewhere is left as is.
 */
export function localScorecardName(name: string | null, workspaceId: string): string | null {
  if (name === null) return null;
  const suffix = scorecardNameSuffix(workspaceId);
  return name.endsWith(suffix) ? name.slice(0, -suffix.length) : name;
}

export function notFound(what: string): ApiError {
  return new ApiError(404, 'NOT_FOUND', `${what} not found.`);
}

/** A list endpoint's rows, whether upstream sent a bare array or wrapped it. */
export function rowsOf(data: unknown, keys: string[] = ['items']): UpstreamRecord[] {
  const rows = Array.isArray(data) ? data : readArray(data, keys);
  return (rows ?? []).filter(
    (row): row is UpstreamRecord => typeof row === 'object' && row !== null && !Array.isArray(row),
  );
}

// ---------------------------------------------------------------------------
// Projections
// ---------------------------------------------------------------------------

function str(row: unknown, ...keys: string[]): string | null {
  return readString(row, keys);
}

function num(row: unknown, ...keys: string[]): number | null {
  return readNumber(row, keys);
}

function bool(row: unknown, ...keys: string[]): boolean | null {
  return readBoolean(row, keys);
}

function records(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value)
    ? value.filter(
        (entry): entry is Record<string, unknown> =>
          typeof entry === 'object' && entry !== null && !Array.isArray(entry),
      )
    : [];
}

function localAgent(row: unknown, agents: WorkspaceAgents) {
  const externalId = upstreamAgentId(row);
  const agent = externalId ? agents.byExternal.get(externalId) : undefined;
  return {
    agent_id: agent?.id ?? null,
    agent_name: agent?.name ?? null,
  };
}

const ANSWER_WORDS = new Set(['yes', 'no', 'na']);

function answerOf(value: unknown): 'yes' | 'no' | 'na' | number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && ANSWER_WORDS.has(value)) {
    return value as 'yes' | 'no' | 'na';
  }
  return null;
}

function roleOf(value: unknown): 'agent' | 'user' | null {
  return value === 'agent' || value === 'user' ? value : null;
}

/**
 * A conversation, turn by turn, or `[]`.
 *
 * Only an array is a transcript. A call that never connected sends an object
 * naming the carrier and its error; that is diagnostics, not speech, and it is
 * the one shape here that would carry a provider's name.
 */
function projectTranscript(value: unknown) {
  return records(value)
    .map((turn) => ({
      role: roleOf(turn.role),
      content: typeof turn.content === 'string' ? turn.content : null,
      timestamp: typeof turn.timestamp === 'string' ? turn.timestamp : null,
      // "mm:ss" from call start; evidence timestamps use the same format.
      offset: typeof turn.offset === 'string' ? turn.offset : null,
    }))
    .filter((turn) => turn.role !== null && turn.content !== null);
}

function projectSections(value: unknown) {
  return records(value).map((section) => ({
    name: str(section, 'name'),
    criteria: records(section.criteria).map((criterion) => ({
      key: str(criterion, 'key'),
      question: str(criterion, 'question'),
      type: str(criterion, 'type'),
      weight: num(criterion, 'weight'),
      fatal: bool(criterion, 'fatal') ?? false,
    })),
  }));
}

export function projectScorecard(row: UpstreamRecord, agents: WorkspaceAgents) {
  const sections = projectSections(row.sections);
  return {
    id: str(row, 'id'),
    name: localScorecardName(str(row, 'name'), agents.workspaceId),
    description: str(row, 'description'),
    pass_score: num(row, 'pass_score', 'passScore'),
    sections,
    agent_ids: readStringArray(row, ['agent_ids', 'agentIds'])
      .map((id) => agents.byExternal.get(id)?.id)
      .filter((id): id is string => typeof id === 'string'),
    criteria_count:
      num(row, 'criteria_count', 'criteriaCount') ??
      sections.reduce((total, section) => total + section.criteria.length, 0),
    evaluation_count: num(row, 'evaluation_count', 'evaluationCount'),
    created_at: str(row, 'created_at', 'createdAt'),
    updated_at: str(row, 'updated_at', 'updatedAt'),
  };
}

export function projectEvaluationRow(row: UpstreamRecord, agents: WorkspaceAgents) {
  return {
    session_id: str(row, 'session_id', 'sessionId'),
    call_id: str(row, 'call_id', 'callId'),
    ...localAgent(row, agents),
    scorecard_id: str(row, 'scorecard_id', 'scorecardId'),
    scorecard_name: localScorecardName(
      str(row, 'scorecard_name', 'scorecardName'),
      agents.workspaceId,
    ),
    status: str(row, 'status'),
    score: num(row, 'score'),
    passed: bool(row, 'passed'),
    fatal_failed: bool(row, 'fatal_failed', 'fatalFailed') ?? false,
    failed_criteria: readStringArray(row, ['failed_criteria', 'failedCriteria']),
    reviewed: bool(row, 'reviewed') ?? false,
    started_at: str(row, 'started_at', 'startedAt'),
    duration_seconds: num(row, 'duration_seconds', 'durationSeconds'),
    created_at: str(row, 'created_at', 'createdAt'),
  };
}

export function projectEvaluationDetail(row: UpstreamRecord, agents: WorkspaceAgents) {
  return {
    ...projectEvaluationRow(row, agents),
    summary: str(row, 'summary'),
    results: records(row.results).map((result) => ({
      key: str(result, 'key'),
      section: str(result, 'section'),
      question: str(result, 'question'),
      type: str(result, 'type'),
      weight: num(result, 'weight'),
      fatal: bool(result, 'fatal') ?? false,
      answer: answerOf(result.answer),
      ai_answer: answerOf(result.ai_answer ?? result.aiAnswer),
      overridden: bool(result, 'overridden') ?? false,
      reason: str(result, 'reason'),
      evidence: records(result.evidence).map((quote) => ({
        role: roleOf(quote.role),
        quote: str(quote, 'quote'),
        timestamp: str(quote, 'timestamp'),
      })),
      ...(typeof result.reviewer_note === 'string' ? { reviewer_note: result.reviewer_note } : {}),
    })),
    transcript: projectTranscript(row.transcript),
    // The flag, never the URL. Play it through `.../calls/:call_id/recording-token`.
    has_recording: str(row, 'recording_url', 'recordingUrl') !== null,
    reviewed_by: str(row, 'reviewed_by', 'reviewedBy'),
    reviewed_at: str(row, 'reviewed_at', 'reviewedAt'),
  };
}

function projectScenario(scenario: Record<string, unknown>) {
  return {
    id: str(scenario, 'id'),
    name: str(scenario, 'name'),
    persona: str(scenario, 'persona'),
    goal: str(scenario, 'goal'),
    success_criteria: readStringArray(scenario, ['success_criteria', 'successCriteria']),
  };
}

export function projectSuite(row: UpstreamRecord, agents: WorkspaceAgents) {
  const scenarios = records(row.scenarios).map(projectScenario);
  const lastRun =
    typeof row.last_run === 'object' && row.last_run !== null ? row.last_run : null;
  return {
    id: str(row, 'id'),
    ...localAgent(row, agents),
    name: str(row, 'name'),
    scenarios,
    scenario_count: num(row, 'scenario_count', 'scenarioCount') ?? scenarios.length,
    last_run: lastRun
      ? {
          id: str(lastRun, 'id'),
          status: str(lastRun, 'status'),
          passed: num(lastRun, 'passed'),
          failed: num(lastRun, 'failed'),
          created_at: str(lastRun, 'created_at', 'createdAt'),
        }
      : null,
    created_at: str(row, 'created_at', 'createdAt'),
    updated_at: str(row, 'updated_at', 'updatedAt'),
  };
}

export function projectRun(row: UpstreamRecord) {
  const progress =
    typeof row.progress === 'object' && row.progress !== null ? row.progress : null;
  return {
    id: str(row, 'id'),
    suite_id: str(row, 'suite_id', 'suiteId'),
    status: str(row, 'status'),
    progress: { done: num(progress, 'done') ?? 0, total: num(progress, 'total') ?? 0 },
    passed: num(row, 'passed') ?? 0,
    failed: num(row, 'failed') ?? 0,
    not_run: num(row, 'not_run', 'notRun') ?? 0,
    results: records(row.results).map((result) => ({
      scenario_id: str(result, 'scenario_id', 'scenarioId'),
      scenario_name: str(result, 'scenario_name', 'scenarioName'),
      status: str(result, 'status'),
      checks: records(result.checks).map((check) => ({
        criterion: str(check, 'criterion'),
        passed: bool(check, 'passed') ?? false,
        reason: str(check, 'reason'),
      })),
      transcript: projectTranscript(result.transcript),
      duration_seconds: num(result, 'duration_seconds', 'durationSeconds'),
      ...(typeof result.note === 'string' ? { note: result.note } : {}),
    })),
    created_at: str(row, 'created_at', 'createdAt'),
    completed_at: str(row, 'completed_at', 'completedAt'),
  };
}

export function projectReport(row: UpstreamRecord, agents: WorkspaceAgents) {
  const externalId = upstreamAgentId(row);
  return {
    id: str(row, 'id'),
    name: str(row, 'name'),
    frequency: str(row, 'frequency'),
    day_of_week: num(row, 'day_of_week', 'dayOfWeek'),
    hour: num(row, 'hour'),
    timezone: str(row, 'timezone'),
    recipients: readStringArray(row, ['recipients']),
    agent_id: externalId ? (agents.byExternal.get(externalId)?.id ?? null) : null,
    scorecard_id: str(row, 'scorecard_id', 'scorecardId'),
    enabled: bool(row, 'enabled') ?? false,
    last_sent_at: str(row, 'last_sent_at', 'lastSentAt'),
    next_run_at: str(row, 'next_run_at', 'nextRunAt'),
    created_at: str(row, 'created_at', 'createdAt'),
    updated_at: str(row, 'updated_at', 'updatedAt'),
  };
}

// ---------------------------------------------------------------------------
// Merging across a workspace's agents
//
// The platform filters evaluations by ONE agent. A workspace usually holds
// several, and an unfiltered read would aggregate every workspace's calls. So
// a request with no agent filter is answered per agent and merged here.
// ---------------------------------------------------------------------------

/** Runs `fn` over `items`, at most `limit` at a time, keeping order. */
export async function mapLimit<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  async function worker(): Promise<void> {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

/** Newest first by `created_at`, then by session id so a tie is stable. */
export function compareEvaluationsNewestFirst(a: UpstreamRecord, b: UpstreamRecord): number {
  const at = Date.parse(str(a, 'created_at', 'createdAt') ?? '') || 0;
  const bt = Date.parse(str(b, 'created_at', 'createdAt') ?? '') || 0;
  if (at !== bt) return bt - at;
  const as = str(a, 'session_id', 'sessionId') ?? '';
  const bs = str(b, 'session_id', 'sessionId') ?? '';
  return as < bs ? -1 : as > bs ? 1 : 0;
}

function weighted(
  parts: { value: number | null; weight: number }[],
): number | null {
  let sum = 0;
  let weight = 0;
  for (const part of parts) {
    if (part.value === null || part.weight <= 0) continue;
    sum += part.value * part.weight;
    weight += part.weight;
  }
  return weight > 0 ? sum / weight : null;
}

function round(value: number | null, places: number): number | null {
  if (value === null) return null;
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
}

/**
 * The workspace's summary from one per-agent summary each.
 *
 * Counts add; averages and rates are re-weighted by the population each was
 * taken over — `total_evaluated` for score and pass rate, `reviewed_count`
 * for agreement, and each day's or criterion's own `evaluated`. Agreement is
 * the one approximation: the platform does not report how many criteria were
 * reviewed per agent, so it is weighted by reviewed calls instead.
 */
export function mergeSummaries(summaries: UpstreamRecord[]): UpstreamRecord {
  const first = summaries[0] ?? {};

  const total = (key: string) =>
    summaries.reduce((sum, summary) => sum + (num(summary, key) ?? 0), 0);

  const byDay = new Map<string, { date: string; parts: UpstreamRecord[] }>();
  const byCriterion = new Map<string, UpstreamRecord[]>();
  const byAgent: UpstreamRecord[] = [];
  const worst: UpstreamRecord[] = [];

  for (const summary of summaries) {
    for (const day of records(summary.by_day)) {
      const date = str(day, 'date');
      if (!date) continue;
      const entry = byDay.get(date) ?? { date, parts: [] };
      entry.parts.push(day);
      byDay.set(date, entry);
    }
    for (const criterion of records(summary.by_criterion)) {
      const id = [str(criterion, 'key'), str(criterion, 'question'), str(criterion, 'section')].join(
        '\u0000',
      );
      byCriterion.set(id, [...(byCriterion.get(id) ?? []), criterion]);
    }
    byAgent.push(...records(summary.by_agent));
    worst.push(...records(summary.worst_calls));
  }

  const scoreOf = (row: UpstreamRecord) => num(row, 'score');

  return {
    from: str(first, 'from'),
    to: str(first, 'to'),
    total_evaluated: total('total_evaluated'),
    avg_score: round(
      weighted(
        summaries.map((s) => ({ value: num(s, 'avg_score'), weight: num(s, 'total_evaluated') ?? 0 })),
      ),
      1,
    ),
    pass_rate: round(
      weighted(
        summaries.map((s) => ({ value: num(s, 'pass_rate'), weight: num(s, 'total_evaluated') ?? 0 })),
      ),
      4,
    ),
    fatal_count: total('fatal_count'),
    reviewed_count: total('reviewed_count'),
    ai_human_agreement: round(
      weighted(
        summaries.map((s) => ({
          value: num(s, 'ai_human_agreement'),
          weight: num(s, 'reviewed_count') ?? 0,
        })),
      ),
      4,
    ),
    by_day: [...byDay.values()]
      .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
      .map(({ date, parts }) => {
        const parted = parts.map((p) => ({ row: p, weight: num(p, 'evaluated') ?? 0 }));
        return {
          date,
          evaluated: parted.reduce((sum, p) => sum + p.weight, 0),
          avg_score: round(
            weighted(parted.map((p) => ({ value: num(p.row, 'avg_score'), weight: p.weight }))),
            1,
          ),
          pass_rate: round(
            weighted(parted.map((p) => ({ value: num(p.row, 'pass_rate'), weight: p.weight }))),
            4,
          ),
        };
      }),
    by_criterion: [...byCriterion.values()]
      .map((parts) => {
        const evaluated = parts.reduce((sum, p) => sum + (num(p, 'evaluated') ?? 0), 0);
        return {
          key: str(parts[0], 'key'),
          question: str(parts[0], 'question'),
          section: str(parts[0], 'section'),
          fail_rate: round(
            weighted(
              parts.map((p) => ({ value: num(p, 'fail_rate'), weight: num(p, 'evaluated') ?? 0 })),
            ),
            4,
          ),
          evaluated,
        };
      })
      .sort((a, b) => (b.fail_rate ?? -1) - (a.fail_rate ?? -1) || b.evaluated - a.evaluated),
    by_agent: byAgent,
    worst_calls: worst
      .sort((a, b) => (scoreOf(a) ?? Infinity) - (scoreOf(b) ?? Infinity))
      .slice(0, 5),
  };
}

/** A summary, single-agent or merged, projected and scoped to the workspace. */
export function projectSummary(summary: UpstreamRecord, agents: WorkspaceAgents) {
  return {
    from: str(summary, 'from'),
    to: str(summary, 'to'),
    total_evaluated: num(summary, 'total_evaluated') ?? 0,
    avg_score: num(summary, 'avg_score'),
    pass_rate: num(summary, 'pass_rate'),
    fatal_count: num(summary, 'fatal_count') ?? 0,
    reviewed_count: num(summary, 'reviewed_count') ?? 0,
    ai_human_agreement: num(summary, 'ai_human_agreement'),
    by_day: records(summary.by_day).map((day) => ({
      date: str(day, 'date'),
      evaluated: num(day, 'evaluated') ?? 0,
      avg_score: num(day, 'avg_score'),
      pass_rate: num(day, 'pass_rate'),
    })),
    by_criterion: records(summary.by_criterion).map((criterion) => ({
      key: str(criterion, 'key'),
      question: str(criterion, 'question'),
      section: str(criterion, 'section'),
      fail_rate: num(criterion, 'fail_rate'),
      evaluated: num(criterion, 'evaluated') ?? 0,
    })),
    by_agent: records(summary.by_agent)
      .filter((row) => rowInWorkspace(row, agents))
      .map((row) => ({
        ...localAgent(row, agents),
        evaluated: num(row, 'evaluated') ?? 0,
        avg_score: num(row, 'avg_score'),
        pass_rate: num(row, 'pass_rate'),
      })),
    worst_calls: records(summary.worst_calls)
      .filter((row) => rowInWorkspace(row, agents))
      .map((row) => projectEvaluationRow(row, agents)),
  };
}
