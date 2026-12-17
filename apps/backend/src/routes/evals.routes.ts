import { Router, type Request } from 'express';
import { z } from 'zod';
import {
  createEvalReport,
  createEvalScorecard,
  createEvalTestRun,
  createEvalTestSuite,
  deleteEvalReport,
  deleteEvalScorecard,
  deleteEvalTestSuite,
  getEvalReport,
  getEvalScorecard,
  getEvalTestRun,
  getEvalTestSuite,
  getEvaluation,
  getEvaluationSummary,
  getSession,
  listEvalReports,
  listEvalScorecards,
  listEvalTestRuns,
  listEvalTestSuites,
  listEvaluations,
  previewEvalReport,
  rerunEvaluation,
  sendEvalReportNow,
  updateEvalReport,
  updateEvalScorecard,
  updateEvalTestSuite,
  updateEvaluation,
  type EvaluationsQuery,
  type UpstreamRecord,
} from '../adapter/vocobase.js';
import { requireAuth, accountOf } from '../middleware/auth.js';
import { createRateLimiter } from '../middleware/rateLimit.js';
import { requireMembership, workspaceOf } from '../middleware/workspace.js';
import { ApiError, asyncHandler } from '../lib/errors.js';
import { parseBody } from '../lib/validate.js';
import { writeLimiter } from '../lib/writeLimiter.js';
import { readString, readStringArray } from '../lib/upstream.js';
import {
  compareEvaluationsNewestFirst,
  loadWorkspaceAgents,
  mapLimit,
  mergeSummaries,
  notFound,
  projectEvaluationDetail,
  projectEvaluationRow,
  projectReport,
  projectRun,
  projectScorecard,
  projectSuite,
  projectSummary,
  resolveAgent,
  rowInWorkspace,
  rowsOf,
  SCORECARD_NAME_MAX,
  scorecardVisible,
  upstreamScorecardName,
  type WorkspaceAgents,
} from '../lib/evals.js';

/**
 * Evals: call QA scorecards, evaluations of real calls, scripted test callers
 * and scheduled email reports — a workspace-scoped proxy over the voice
 * platform's evals API.
 *
 * Nothing is stored here. Every row is the platform's, scoped to this
 * workspace by the agent it belongs to (`src/lib/evals.ts` holds the rule and
 * the projections). A request with no agent filter is answered per agent and
 * merged, because an unfiltered upstream read is every workspace's data.
 *
 * Roles follow the campaigns surface: configuration — scorecards, test suites,
 * reports, and a reviewer's overrides of a score — is ADMIN. Reading, running
 * a suite and asking for a re-score are member acts, the way using a campaign
 * is.
 */
export const evalRoutes: Router = Router();

/**
 * Reads, per workspace. A summary or an unfiltered listing fans out to one
 * upstream read per agent, against a rate limit every workspace shares, so
 * the listing surfaces carry a ceiling like the calls listing does.
 */
const readLimiter = createRateLimiter({
  limit: 240,
  windowMs: 60_000,
  keyOf: (req) => workspaceOf(req).id,
});

/** Upstream reads in flight at once for one fanned-out request. */
const FAN_OUT = 4;

/** Upstream caps a page at 100. */
const UPSTREAM_PAGE = 100;

/**
 * How deep a merged listing may page. Each agent is read from its own top, so
 * page N costs N pages per agent. A page reaching past this is cut at it and
 * answered with `truncated: true`; the caller narrows by agent to go deeper.
 */
const MAX_MERGED_DEPTH = 500;

const base = '/:workspaceId/evals';

// ---------------------------------------------------------------------------
// Schemas
// ---------------------------------------------------------------------------

const criterionSchema = z
  .object({
    key: z.string().regex(/^[a-z][a-z0-9_]{0,63}$/, 'lowercase letters, digits and _'),
    question: z.string().trim().min(1).max(300),
    type: z.enum(['yes_no', 'scale_0_10']),
    weight: z.number().int().min(1).max(100),
    fatal: z.boolean().default(false),
  })
  .strict();

const sectionSchema = z
  .object({
    name: z.string().trim().min(1).max(100),
    criteria: z.array(criterionSchema).min(1).max(50),
  })
  .strict();

const scorecardFields = {
  // The platform caps a name at 100; the workspace suffix takes the rest.
  name: z.string().trim().min(1).max(SCORECARD_NAME_MAX),
  description: z.string().trim().max(500).nullable().optional(),
  pass_score: z.number().int().min(0).max(100).optional(),
  sections: z.array(sectionSchema).min(1).max(20),
  // At least one: an agentless scorecard belongs to no workspace (see evals.ts).
  agent_ids: z.array(z.string().min(1)).min(1, 'Attach at least one agent.').max(50),
};

const createScorecardSchema = z.object(scorecardFields).strict();

const updateScorecardSchema = z
  .object({
    name: scorecardFields.name.optional(),
    description: scorecardFields.description,
    pass_score: scorecardFields.pass_score,
    sections: scorecardFields.sections.optional(),
    agent_ids: scorecardFields.agent_ids.optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, {
    message: 'Provide at least one field to update.',
  });

const isoDate = z
  .string()
  .refine((value) => !Number.isNaN(Date.parse(value)), 'must be an ISO date or datetime');

const listEvaluationsQuery = z.object({
  agent_id: z.string().min(1).optional(),
  scorecard_id: z.string().min(1).optional(),
  passed: z.enum(['true', 'false']).optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

const summaryQuery = listEvaluationsQuery.pick({
  agent_id: true,
  scorecard_id: true,
  from: true,
  to: true,
});

// A scale criterion takes a whole number, as the platform requires.
const answerSchema = z.union([z.enum(['yes', 'no', 'na']), z.number().int().min(0).max(10)]);

const overridesSchema = z
  .object({
    // Accepted and ignored: the reviewer is the caller, never what a body says.
    reviewed_by: z.string().optional(),
    overrides: z
      .array(
        z
          .object({
            key: z.string().min(1).max(64),
            answer: answerSchema,
            note: z.string().trim().max(500).optional(),
          })
          .strict(),
      )
      .min(1)
      .max(100),
  })
  .strict();

const scenarioSchema = z
  .object({
    id: z.string().min(1).optional(),
    name: z.string().trim().min(1).max(100),
    persona: z.string().trim().min(1).max(2000),
    goal: z.string().trim().min(1).max(2000),
    success_criteria: z.array(z.string().trim().min(1).max(300)).min(1).max(20),
  })
  .strict();

const createSuiteSchema = z
  .object({
    agent_id: z.string().min(1),
    name: z.string().trim().min(1).max(100),
    scenarios: z.array(scenarioSchema.omit({ id: true })).max(50),
  })
  .strict();

const updateSuiteSchema = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    scenarios: z.array(scenarioSchema).max(50).optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, {
    message: 'Provide at least one field to update.',
  });

const reportFields = {
  name: z.string().trim().min(1).max(100),
  frequency: z.enum(['daily', 'weekly']),
  day_of_week: z.number().int().min(0).max(6).nullable().optional(),
  hour: z.number().int().min(0).max(23),
  timezone: z.string().trim().min(1).max(64).optional(),
  recipients: z.array(z.string().trim().email()).min(1).max(10),
  agent_id: z.string().min(1),
  scorecard_id: z.string().min(1).nullable().optional(),
  enabled: z.boolean().optional(),
};

const createReportSchema = z
  .object(reportFields)
  .strict()
  .refine((value) => value.frequency !== 'weekly' || typeof value.day_of_week === 'number', {
    message: 'A weekly report needs day_of_week (0 = Sunday … 6 = Saturday).',
    path: ['day_of_week'],
  });

const updateReportSchema = z
  .object({
    name: reportFields.name.optional(),
    frequency: reportFields.frequency.optional(),
    day_of_week: reportFields.day_of_week,
    hour: reportFields.hour.optional(),
    timezone: reportFields.timezone,
    recipients: reportFields.recipients.optional(),
    agent_id: reportFields.agent_id.optional(),
    scorecard_id: reportFields.scorecard_id,
    enabled: reportFields.enabled,
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, {
    message: 'Provide at least one field to update.',
  });

function parseQuery<T>(schema: z.ZodType<T>, query: unknown): T {
  // Same envelope as a body failure; a query is a body that arrived in the URL.
  return parseBody(schema, query);
}

// ---------------------------------------------------------------------------
// Scoping helpers
// ---------------------------------------------------------------------------

function agentsOf(req: Request): Promise<WorkspaceAgents> {
  return loadWorkspaceAgents(workspaceOf(req).id);
}

/**
 * Local agent ids → platform ids, every one this workspace's.
 *
 * A NEW attachment must be a usable agent; one the scorecard already carries
 * may stay even after staff retire it, or re-saving the scorecard as it was
 * shown would be refused over an agent the reader did not touch.
 */
function toExternalAgentIds(
  agents: WorkspaceAgents,
  localIds: string[],
  alreadyAttached: ReadonlySet<string> = new Set(),
): string[] {
  const seen = new Set<string>();
  for (const id of localIds) {
    const agent = resolveAgent(agents, id);
    if (!agent.usable && !alreadyAttached.has(agent.externalId)) {
      throw new ApiError(404, 'NOT_FOUND', 'Agent not found.');
    }
    seen.add(agent.externalId);
  }
  return [...seen];
}

async function scorecardInWorkspace(
  id: string,
  agents: WorkspaceAgents,
): Promise<UpstreamRecord> {
  const scorecard = await getEvalScorecard(id).catch(rethrowAsNotFound('Scorecard'));
  if (!scorecardVisible(scorecard, agents)) throw notFound('Scorecard');
  return scorecard;
}

async function suiteInWorkspace(id: string, agents: WorkspaceAgents): Promise<UpstreamRecord> {
  const suite = await getEvalTestSuite(id).catch(rethrowAsNotFound('Test suite'));
  if (!rowInWorkspace(suite, agents)) throw notFound('Test suite');
  return suite;
}

async function reportInWorkspace(id: string, agents: WorkspaceAgents): Promise<UpstreamRecord> {
  const report = await getEvalReport(id).catch(rethrowAsNotFound('Report'));
  if (!rowInWorkspace(report, agents)) throw notFound('Report');
  return report;
}

async function evaluationInWorkspace(
  sessionId: string,
  agents: WorkspaceAgents,
): Promise<UpstreamRecord> {
  const evaluation = await getEvaluation(sessionId).catch(rethrowAsNotFound('Evaluation'));
  if (!rowInWorkspace(evaluation, agents)) throw notFound('Evaluation');
  return evaluation;
}

/**
 * An upstream 404 answered in this surface's own words, so a foreign id, a
 * made-up one and one the platform has never heard of read identically.
 * Everything else — an outage, the release not being live — passes through.
 */
function rethrowAsNotFound(what: string) {
  return (err: unknown): never => {
    if (err instanceof ApiError && err.status === 404 && err.code !== 'EVALS_UNAVAILABLE') {
      throw notFound(what);
    }
    throw err;
  };
}

/** Who reviewed, as the platform stores it: free text naming the caller. */
function reviewerOf(req: Request): string {
  const account = accountOf(req);
  const full = account.name?.trim() ? `${account.name.trim()} <${account.email}>` : account.email;
  // The platform refuses a reviewer over 200 chars; the email alone is still who.
  return full.length <= 200 ? full : account.email.slice(0, 200);
}

// ---------------------------------------------------------------------------
// Scorecards
// ---------------------------------------------------------------------------

evalRoutes.get(
  `${base}/scorecards`,
  requireAuth,
  requireMembership(),
  readLimiter,
  asyncHandler(async (req, res) => {
    const [agents, data] = await Promise.all([agentsOf(req), listEvalScorecards()]);
    const rows = rowsOf(data, ['items', 'scorecards'])
      .filter((row) => scorecardVisible(row, agents))
      .map((row) => projectScorecard(row, agents));
    res.json({ success: true, data: rows });
  }),
);

evalRoutes.post(
  `${base}/scorecards`,
  requireAuth,
  requireMembership('ADMIN'),
  writeLimiter,
  asyncHandler(async (req, res) => {
    const body = parseBody(createScorecardSchema, req.body);
    const agents = await agentsOf(req);
    const created = await createEvalScorecard({
      ...body,
      name: upstreamScorecardName(body.name, agents.workspaceId),
      agent_ids: toExternalAgentIds(agents, body.agent_ids),
    });
    res.status(201).json({ success: true, data: projectScorecard(created, agents) });
  }),
);

evalRoutes.get(
  `${base}/scorecards/:scorecardId`,
  requireAuth,
  requireMembership(),
  readLimiter,
  asyncHandler(async (req, res) => {
    const agents = await agentsOf(req);
    const scorecard = await scorecardInWorkspace(req.params.scorecardId, agents);
    res.json({ success: true, data: projectScorecard(scorecard, agents) });
  }),
);

evalRoutes.put(
  `${base}/scorecards/:scorecardId`,
  requireAuth,
  requireMembership('ADMIN'),
  writeLimiter,
  asyncHandler(async (req, res) => {
    const body = parseBody(updateScorecardSchema, req.body);
    const agents = await agentsOf(req);
    const current = await scorecardInWorkspace(req.params.scorecardId, agents);
    const attached = new Set(readStringArray(current, ['agent_ids', 'agentIds']));
    const { agent_ids: agentIds, name, ...rest } = body;
    const updated = await updateEvalScorecard(req.params.scorecardId, {
      ...rest,
      ...(name === undefined ? {} : { name: upstreamScorecardName(name, agents.workspaceId) }),
      ...(agentIds === undefined
        ? {}
        : { agent_ids: toExternalAgentIds(agents, agentIds, attached) }),
    });
    res.json({ success: true, data: projectScorecard(updated, agents) });
  }),
);

evalRoutes.delete(
  `${base}/scorecards/:scorecardId`,
  requireAuth,
  requireMembership('ADMIN'),
  writeLimiter,
  asyncHandler(async (req, res) => {
    const agents = await agentsOf(req);
    await scorecardInWorkspace(req.params.scorecardId, agents);
    await deleteEvalScorecard(req.params.scorecardId);
    res.json({ success: true, data: { deleted: true } });
  }),
);

// ---------------------------------------------------------------------------
// Evaluations
// ---------------------------------------------------------------------------

/**
 * One merged page of every agent's evaluations.
 *
 * Each agent is read from its own top far enough to cover `offset + limit`,
 * the streams are merged newest first, and the page is cut out of the merge.
 * `total` is the sum of each agent's own total, so it is exact — unlike a walk
 * over the partner-wide listing, which could only count what it had scanned.
 *
 * A page reaching past `MAX_MERGED_DEPTH` is not refused: it carries the rows
 * that fall inside the depth (none, when `offset` is already past it) and,
 * when the merged total does run past the depth, `truncated: true` — so the
 * dashboard can say "filter by agent to see more" instead of showing an error.
 */
interface EvaluationsPage {
  items: UpstreamRecord[];
  total: number;
  truncated: boolean;
}

async function mergedEvaluations(
  externalIds: string[],
  query: Omit<EvaluationsQuery, 'agent_id' | 'limit' | 'offset'>,
  limit: number,
  offset: number,
): Promise<EvaluationsPage> {
  const cut = offset + limit > MAX_MERGED_DEPTH;
  const end = Math.min(offset + limit, MAX_MERGED_DEPTH);
  // Cut at the depth AND something lies past it: a short list is never truncated.
  const truncatedAt = (total: number) => cut && total > MAX_MERGED_DEPTH;
  if (offset >= end) {
    // Nothing of this page lies inside the depth; still answer the total.
    const totals = await mapLimit(externalIds, FAN_OUT, async (agentId) => {
      const page = await listEvaluations({ ...query, agent_id: agentId, limit: 1, offset: 0 });
      return typeof page?.total === 'number' ? page.total : rowsOf(page).length;
    });
    const total = totals.reduce((sum, n) => sum + n, 0);
    return { items: [], total, truncated: truncatedAt(total) };
  }

  const perAgent = await mapLimit(externalIds, FAN_OUT, async (agentId) => {
    const rows: UpstreamRecord[] = [];
    let total: number | null = null;
    for (let pageOffset = 0; rows.length < end; pageOffset += UPSTREAM_PAGE) {
      const pageLimit = Math.min(UPSTREAM_PAGE, end - rows.length);
      const page = await listEvaluations({
        ...query,
        agent_id: agentId,
        limit: pageLimit,
        offset: pageOffset,
      });
      const items = rowsOf(page);
      if (typeof page?.total === 'number') total = page.total;
      rows.push(...items);
      if (items.length < pageLimit || (total !== null && rows.length >= total)) break;
    }
    return { rows, total: total ?? rows.length };
  });

  const merged = perAgent.flatMap((part) => part.rows).sort(compareEvaluationsNewestFirst);
  const total = perAgent.reduce((sum, part) => sum + part.total, 0);
  return { items: merged.slice(offset, end), total, truncated: truncatedAt(total) };
}

evalRoutes.get(
  `${base}/evaluations`,
  requireAuth,
  requireMembership(),
  readLimiter,
  asyncHandler(async (req, res) => {
    const query = parseQuery(listEvaluationsQuery, req.query);
    const agents = await agentsOf(req);

    const filters = {
      scorecard_id: query.scorecard_id,
      passed: query.passed === undefined ? undefined : query.passed === 'true',
      from: query.from,
      to: query.to,
    };

    const targets = query.agent_id
      ? [resolveAgent(agents, query.agent_id).externalId]
      : [...agents.byExternal.keys()];

    let page: EvaluationsPage;
    if (targets.length === 0) {
      page = { items: [], total: 0, truncated: false };
    } else if (targets.length === 1) {
      const upstream = await listEvaluations({
        ...filters,
        agent_id: targets[0],
        limit: query.limit,
        offset: query.offset,
      });
      page = {
        items: rowsOf(upstream),
        total: typeof upstream?.total === 'number' ? upstream.total : 0,
        truncated: false,
      };
    } else {
      page = await mergedEvaluations(targets, filters, query.limit, query.offset);
    }

    res.json({
      success: true,
      data: {
        // Filtered again on the way out: one agent was asked for, and a row
        // naming another is not this workspace's to show.
        items: page.items
          .filter((row) => rowInWorkspace(row, agents))
          .map((row) => projectEvaluationRow(row, agents)),
        total: page.total,
        // True only on a merged page cut at MAX_MERGED_DEPTH; filter by agent.
        truncated: page.truncated,
      },
    });
  }),
);

// Before `/:sessionId`, or Express reads "summary" as a session id.
evalRoutes.get(
  `${base}/evaluations/summary`,
  requireAuth,
  requireMembership(),
  readLimiter,
  asyncHandler(async (req, res) => {
    const query = parseQuery(summaryQuery, req.query);
    const agents = await agentsOf(req);

    const filters = { scorecard_id: query.scorecard_id, from: query.from, to: query.to };
    const targets = query.agent_id
      ? [resolveAgent(agents, query.agent_id).externalId]
      : [...agents.byExternal.keys()];

    let summary: UpstreamRecord;
    if (targets.length === 0) {
      // Nothing to evaluate. The window is still worth echoing: the platform's
      // default is the last seven days, so say so rather than inventing nulls.
      const to = query.to ?? new Date().toISOString();
      const from =
        query.from ?? new Date(Date.parse(to) - 7 * 24 * 60 * 60 * 1000).toISOString();
      summary = mergeSummaries([{ from, to }]);
    } else if (targets.length === 1) {
      summary = await getEvaluationSummary({ ...filters, agent_id: targets[0] });
    } else {
      const parts = await mapLimit(targets, FAN_OUT, (agentId) =>
        getEvaluationSummary({ ...filters, agent_id: agentId }),
      );
      summary = mergeSummaries(parts);
    }

    res.json({ success: true, data: projectSummary(summary, agents) });
  }),
);

evalRoutes.get(
  `${base}/evaluations/:sessionId`,
  requireAuth,
  requireMembership(),
  readLimiter,
  asyncHandler(async (req, res) => {
    const agents = await agentsOf(req);
    const evaluation = await evaluationInWorkspace(req.params.sessionId, agents);
    res.json({ success: true, data: projectEvaluationDetail(evaluation, agents) });
  }),
);

/**
 * A reviewer's overrides. The platform recomputes the score.
 *
 * `reviewed_by` is the caller, always: a body naming somebody else is ignored,
 * because the field is the record of who changed a score and is worth nothing
 * if the person changing it can write any name into it.
 */
evalRoutes.patch(
  `${base}/evaluations/:sessionId`,
  requireAuth,
  requireMembership('ADMIN'),
  writeLimiter,
  asyncHandler(async (req, res) => {
    const body = parseBody(overridesSchema, req.body);
    const agents = await agentsOf(req);
    await evaluationInWorkspace(req.params.sessionId, agents);
    const updated = await updateEvaluation(req.params.sessionId, {
      reviewed_by: reviewerOf(req),
      overrides: body.overrides,
    });
    res.json({ success: true, data: projectEvaluationDetail(updated, agents) });
  }),
);

/**
 * Asks for a (re-)score. A call with no evaluation yet has nothing to read the
 * agent from, so ownership is decided from the session itself — the one place
 * a never-scored call names its agent.
 */
evalRoutes.post(
  `${base}/evaluations/:sessionId/rerun`,
  requireAuth,
  requireMembership(),
  writeLimiter,
  asyncHandler(async (req, res) => {
    const { sessionId } = req.params;
    const agents = await agentsOf(req);

    const existing = await getEvaluation(sessionId).catch((err: unknown) => {
      if (err instanceof ApiError && err.status === 404 && err.code !== 'EVALS_UNAVAILABLE') {
        return null;
      }
      throw err;
    });

    const owner = existing ?? (await getSession(sessionId));
    if (!owner || !rowInWorkspace(owner, agents)) throw notFound('Call');

    const rerun = await rerunEvaluation(sessionId);
    if (!rowInWorkspace(rerun, agents)) throw notFound('Call');
    res.status(202).json({ success: true, data: projectEvaluationDetail(rerun, agents) });
  }),
);

// ---------------------------------------------------------------------------
// Test callers
// ---------------------------------------------------------------------------

evalRoutes.get(
  `${base}/test-suites`,
  requireAuth,
  requireMembership(),
  readLimiter,
  asyncHandler(async (req, res) => {
    const agentId = typeof req.query.agent_id === 'string' ? req.query.agent_id : undefined;
    const agents = await agentsOf(req);
    const filter = agentId ? resolveAgent(agents, agentId).externalId : undefined;

    if (!filter && agents.byExternal.size === 0) {
      res.json({ success: true, data: [] });
      return;
    }

    const data = await listEvalTestSuites({ agent_id: filter });
    const rows = rowsOf(data, ['items', 'suites'])
      .filter((row) => rowInWorkspace(row, agents))
      .map((row) => projectSuite(row, agents));
    res.json({ success: true, data: rows });
  }),
);

evalRoutes.post(
  `${base}/test-suites`,
  requireAuth,
  requireMembership('ADMIN'),
  writeLimiter,
  asyncHandler(async (req, res) => {
    const body = parseBody(createSuiteSchema, req.body);
    const agents = await agentsOf(req);
    const agent = resolveAgent(agents, body.agent_id, { forAttach: true });
    const created = await createEvalTestSuite({ ...body, agent_id: agent.externalId });
    res.status(201).json({ success: true, data: projectSuite(created, agents) });
  }),
);

evalRoutes.get(
  `${base}/test-suites/:suiteId`,
  requireAuth,
  requireMembership(),
  readLimiter,
  asyncHandler(async (req, res) => {
    const agents = await agentsOf(req);
    const suite = await suiteInWorkspace(req.params.suiteId, agents);
    res.json({ success: true, data: projectSuite(suite, agents) });
  }),
);

evalRoutes.put(
  `${base}/test-suites/:suiteId`,
  requireAuth,
  requireMembership('ADMIN'),
  writeLimiter,
  asyncHandler(async (req, res) => {
    const body = parseBody(updateSuiteSchema, req.body);
    const agents = await agentsOf(req);
    await suiteInWorkspace(req.params.suiteId, agents);
    const updated = await updateEvalTestSuite(req.params.suiteId, body);
    res.json({ success: true, data: projectSuite(updated, agents) });
  }),
);

evalRoutes.delete(
  `${base}/test-suites/:suiteId`,
  requireAuth,
  requireMembership('ADMIN'),
  writeLimiter,
  asyncHandler(async (req, res) => {
    const agents = await agentsOf(req);
    await suiteInWorkspace(req.params.suiteId, agents);
    await deleteEvalTestSuite(req.params.suiteId);
    res.json({ success: true, data: { deleted: true } });
  }),
);

evalRoutes.post(
  `${base}/test-suites/:suiteId/runs`,
  requireAuth,
  requireMembership(),
  writeLimiter,
  asyncHandler(async (req, res) => {
    const agents = await agentsOf(req);
    await suiteInWorkspace(req.params.suiteId, agents);
    const run = await createEvalTestRun(req.params.suiteId);
    res.status(201).json({ success: true, data: projectRun(run) });
  }),
);

evalRoutes.get(
  `${base}/test-suites/:suiteId/runs`,
  requireAuth,
  requireMembership(),
  readLimiter,
  asyncHandler(async (req, res) => {
    const agents = await agentsOf(req);
    await suiteInWorkspace(req.params.suiteId, agents);
    const data = await listEvalTestRuns(req.params.suiteId);
    res.json({ success: true, data: rowsOf(data, ['items', 'runs']).map(projectRun) });
  }),
);

/** A run names its suite, and the suite names the agent that decides. */
evalRoutes.get(
  `${base}/test-runs/:runId`,
  requireAuth,
  requireMembership(),
  readLimiter,
  asyncHandler(async (req, res) => {
    const agents = await agentsOf(req);
    const run = await getEvalTestRun(req.params.runId).catch(rethrowAsNotFound('Test run'));
    const suiteId = readString(run, ['suite_id', 'suiteId']);
    if (!suiteId) throw notFound('Test run');
    await suiteInWorkspace(suiteId, agents).catch(rethrowAsNotFound('Test run'));
    res.json({ success: true, data: projectRun(run) });
  }),
);

// ---------------------------------------------------------------------------
// Reports
// ---------------------------------------------------------------------------

/** A report's scorecard must be one this workspace can see. */
async function checkReportScorecard(
  scorecardId: string | null | undefined,
  agents: WorkspaceAgents,
): Promise<void> {
  if (!scorecardId) return;
  await scorecardInWorkspace(scorecardId, agents);
}

evalRoutes.get(
  `${base}/reports`,
  requireAuth,
  requireMembership(),
  readLimiter,
  asyncHandler(async (req, res) => {
    const agents = await agentsOf(req);
    if (agents.byExternal.size === 0) {
      res.json({ success: true, data: [] });
      return;
    }
    const data = await listEvalReports();
    const rows = rowsOf(data, ['items', 'reports'])
      .filter((row) => rowInWorkspace(row, agents))
      .map((row) => projectReport(row, agents));
    res.json({ success: true, data: rows });
  }),
);

evalRoutes.post(
  `${base}/reports`,
  requireAuth,
  requireMembership('ADMIN'),
  writeLimiter,
  asyncHandler(async (req, res) => {
    const body = parseBody(createReportSchema, req.body);
    const agents = await agentsOf(req);
    const agent = resolveAgent(agents, body.agent_id, { forAttach: true });
    await checkReportScorecard(body.scorecard_id, agents);
    const created = await createEvalReport({ ...body, agent_id: agent.externalId });
    res.status(201).json({ success: true, data: projectReport(created, agents) });
  }),
);

evalRoutes.get(
  `${base}/reports/:reportId`,
  requireAuth,
  requireMembership(),
  readLimiter,
  asyncHandler(async (req, res) => {
    const agents = await agentsOf(req);
    const report = await reportInWorkspace(req.params.reportId, agents);
    res.json({ success: true, data: projectReport(report, agents) });
  }),
);

evalRoutes.put(
  `${base}/reports/:reportId`,
  requireAuth,
  requireMembership('ADMIN'),
  writeLimiter,
  asyncHandler(async (req, res) => {
    const body = parseBody(updateReportSchema, req.body);
    const agents = await agentsOf(req);
    await reportInWorkspace(req.params.reportId, agents);
    const { agent_id: agentId, ...rest } = body;
    await checkReportScorecard(body.scorecard_id, agents);
    const updated = await updateEvalReport(req.params.reportId, {
      ...rest,
      ...(agentId === undefined
        ? {}
        : { agent_id: resolveAgent(agents, agentId, { forAttach: true }).externalId }),
    });
    res.json({ success: true, data: projectReport(updated, agents) });
  }),
);

evalRoutes.delete(
  `${base}/reports/:reportId`,
  requireAuth,
  requireMembership('ADMIN'),
  writeLimiter,
  asyncHandler(async (req, res) => {
    const agents = await agentsOf(req);
    await reportInWorkspace(req.params.reportId, agents);
    await deleteEvalReport(req.params.reportId);
    res.json({ success: true, data: { deleted: true } });
  }),
);

/** Sends now. ADMIN: it emails people, which is not a read. */
evalRoutes.post(
  `${base}/reports/:reportId/send-now`,
  requireAuth,
  requireMembership('ADMIN'),
  writeLimiter,
  asyncHandler(async (req, res) => {
    const agents = await agentsOf(req);
    await reportInWorkspace(req.params.reportId, agents);
    const result = await sendEvalReportNow(req.params.reportId);
    res.json({
      success: true,
      data: {
        sent: result?.sent === true,
        ...(result?.reason === 'not_configured' ? { reason: 'not_configured' } : {}),
        recipients: Array.isArray(result?.recipients)
          ? result.recipients.filter((r): r is string => typeof r === 'string')
          : [],
      },
    });
  }),
);

evalRoutes.get(
  `${base}/reports/:reportId/preview`,
  requireAuth,
  requireMembership(),
  readLimiter,
  asyncHandler(async (req, res) => {
    const agents = await agentsOf(req);
    await reportInWorkspace(req.params.reportId, agents);
    const preview = await previewEvalReport(req.params.reportId);
    res.json({
      success: true,
      data: {
        subject: typeof preview?.subject === 'string' ? preview.subject : '',
        html: typeof preview?.html === 'string' ? preview.html : '',
      },
    });
  }),
);
