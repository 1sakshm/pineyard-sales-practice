import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { ApiError, asyncHandler } from '../lib/errors.js';
import { parseBody } from '../lib/validate.js';
import { readString } from '../lib/upstream.js';
import { serializeVoices } from '../lib/serialize.js';
import { tiersForAccount } from '../lib/tierPricing.js';
import { PERSONA_LIBRARY, SCORECARD_TEMPLATES } from '../lib/practiceLibrary.js';
import { listVoices } from '../adapter/vocobase.js';
import { practiceOf, practiceRead, practiceWrite } from '../middleware/practiceGate.js';
import {
  copyFromLibrary,
  createPersona,
  createPersonaSchema,
  deletePersona,
  duplicatePersona,
  duplicateSchema,
  fromLibrarySchema,
  personaWhereForScope,
  serializePersona,
  serializePersonaBasic,
  setPublished,
  updatePersona,
  updatePersonaSchema,
  type PersonaActor,
} from '../services/practicePersonas.js';
import {
  audienceAgentCount,
  createdByEmails,
  personaListStats,
  personaPerformance,
  personasWithCalls,
  windowFor,
} from '../services/practicePersonaStats.js';
import { endLeadTestCall, listLeadTestCalls, startLeadTestCall } from '../services/practiceTestCalls.js';
import { leadSettingsSchema, updateLeadSettings } from '../services/practiceLeadSettings.js';
import { takeAccountStart } from '../services/practiceCalls.js';

/**
 * Sales Practice personas, scorecard templates, lead test calls and the lead's
 * settings (`/api/workspaces/:workspaceId/practice/*`, v2 spec §5.1-5.2).
 *
 * Every route runs `practiceRead`/`practiceWrite` (auth → gate → limiter keyed
 * on the account and workspace) and reads its context with `practiceOf`. A
 * persona outside the caller's scope — another workspace's, or a TEAM persona
 * of another lead — is 404, never 403.
 */
export const practicePersonaRoutes: Router = Router();

const base = '/:workspaceId/practice';
const MAX_WINDOW_DAYS = 366;

const windowSchema = z.object({
  from: z.string().datetime({ offset: true }).optional(),
  to: z.string().datetime({ offset: true }).optional(),
  leadId: z.string().min(1).optional(),
});

function windowOf(req: Parameters<typeof practiceOf>[0]) {
  const { scope } = practiceOf(req);
  const q = parseBody(windowSchema, { from: req.query.from, to: req.query.to, leadId: req.query.leadId });
  const w = windowFor(scope, { from: q.from ? new Date(q.from) : undefined, to: q.to ? new Date(q.to) : undefined, leadId: q.leadId });
  if (w.from >= w.to) throw new ApiError(400, 'VALIDATION_ERROR', 'from must be before to.');
  if (w.to.getTime() - w.from.getTime() > MAX_WINDOW_DAYS * 86_400_000) {
    throw new ApiError(400, 'VALIDATION_ERROR', `The date range may be at most ${MAX_WINDOW_DAYS} days.`);
  }
  return w;
}

const AGENT_SELECT = { select: { name: true, voiceId: true, voiceName: true, language: true } } as const;

async function personaInScope(actor: PersonaActor, personaId: string) {
  const persona = await prisma.practicePersona.findFirst({
    where: { AND: [{ id: personaId }, personaWhereForScope(actor.workspaceId, actor.scope)] },
    include: { agent: AGENT_SELECT },
  });
  if (!persona) throw new ApiError(404, 'NOT_FOUND', 'Persona not found.');
  return persona;
}

/** The full persona view, with lifetime "has calls" and the creator's email. */
async function personaView(actor: PersonaActor, personaId: string, opts: { detail?: boolean; stats?: boolean } = {}) {
  const persona = await personaInScope(actor, personaId);
  const [withCalls, emails, stats, audienceAgents] = await Promise.all([
    personasWithCalls([persona.id]),
    createdByEmails([persona.createdByAccountId]),
    opts.stats ? personaListStats(actor.workspaceId, windowFor(actor.scope, {})) : Promise.resolve(null),
    opts.detail ? audienceAgentCount(persona) : Promise.resolve(undefined),
  ]);
  return serializePersona(persona, {
    settings: actor.settings,
    stats: stats?.get(persona.id),
    hasCalls: withCalls.has(persona.id),
    createdByEmail: emails.get(persona.createdByAccountId) ?? null,
    audienceAgents,
  });
}

// ---------------------------------------------------------------------------
// Listing and reference data

practicePersonaRoutes.get(
  `${base}/personas`,
  ...practiceRead,
  asyncHandler(async (req, res) => {
    const actor = practiceOf(req);
    const where = personaWhereForScope(actor.workspaceId, actor.scope);
    if (req.query.fields === 'basic') {
      const rows = await prisma.practicePersona.findMany({
        where,
        select: { id: true, name: true, difficulty: true, published: true, audience: true },
        orderBy: [{ published: 'desc' }, { name: 'asc' }],
      });
      res.json({ success: true, data: rows.map(serializePersonaBasic) });
      return;
    }
    const w = windowOf(req);
    const personas = await prisma.practicePersona.findMany({ where, include: { agent: AGENT_SELECT }, orderBy: [{ published: 'desc' }, { name: 'asc' }] });
    const [stats, withCalls, emails] = await Promise.all([
      personaListStats(actor.workspaceId, w),
      personasWithCalls(personas.map((p) => p.id)),
      createdByEmails(personas.map((p) => p.createdByAccountId)),
    ]);
    res.json({
      success: true,
      data: personas.map((p) =>
        serializePersona(p, {
          settings: actor.settings,
          stats: stats.get(p.id),
          hasCalls: withCalls.has(p.id),
          createdByEmail: emails.get(p.createdByAccountId) ?? null,
        }),
      ),
    });
  }),
);

/**
 * The voices a persona may use: the same catalogue and tier filter as
 * `GET /:workspaceId/voices`, which sits behind workspace membership a sales
 * lead usually does not have. Writes check the same rule (S17).
 */
practicePersonaRoutes.get(
  `${base}/voices`,
  ...practiceRead,
  asyncHandler(async (req, res) => {
    const { workspaceId } = practiceOf(req);
    const workspace = await prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: { ownerAccountId: true } });
    const [tiers, catalogue] = await Promise.all([tiersForAccount(workspace.ownerAccountId), listVoices()]);
    const entitled = new Set(tiers.map((tier) => tier.slug));
    const names = new Map(tiers.map((tier) => [tier.slug, tier.name]));
    const rows = (Array.isArray(catalogue.voices) ? catalogue.voices : []).filter((voice) => {
      const slug = readString(voice, ['tier']);
      return slug === null || entitled.has(slug);
    });
    res.json({ success: true, data: serializeVoices(rows, names) });
  }),
);

practicePersonaRoutes.get(
  `${base}/persona-library`,
  ...practiceRead,
  asyncHandler(async (req, res) => {
    const { workspaceId } = practiceOf(req);
    const used = await prisma.practicePersona.findMany({
      where: { workspaceId, premadeKey: { not: null } },
      select: { premadeKey: true },
      distinct: ['premadeKey'],
    });
    const inUse = new Set(used.map((u) => u.premadeKey));
    res.json({
      success: true,
      data: PERSONA_LIBRARY.map((p) => ({
        key: p.key,
        name: p.name,
        difficulty: p.difficulty,
        summary: p.summary,
        promptFields: p.promptFields,
        criteria: p.criteria,
        passScore: p.passScore,
        brief: p.brief,
        inUse: inUse.has(p.key),
      })),
    });
  }),
);

practicePersonaRoutes.get(
  `${base}/scorecard-templates`,
  ...practiceRead,
  asyncHandler(async (_req, res) => {
    res.json({ success: true, data: SCORECARD_TEMPLATES });
  }),
);

// ---------------------------------------------------------------------------
// One persona

practicePersonaRoutes.get(
  `${base}/personas/:personaId`,
  ...practiceRead,
  asyncHandler(async (req, res) => {
    res.json({ success: true, data: await personaView(practiceOf(req), String(req.params.personaId), { detail: true, stats: true }) });
  }),
);

practicePersonaRoutes.post(
  `${base}/personas`,
  ...practiceWrite,
  asyncHandler(async (req, res) => {
    const actor = practiceOf(req);
    const persona = await createPersona(actor, parseBody(createPersonaSchema, req.body));
    res.status(201).json({ success: true, data: await personaView(actor, persona.id) });
  }),
);

practicePersonaRoutes.post(
  `${base}/personas/from-library`,
  ...practiceWrite,
  asyncHandler(async (req, res) => {
    const actor = practiceOf(req);
    const persona = await copyFromLibrary(actor, parseBody(fromLibrarySchema, req.body));
    res.status(201).json({ success: true, data: await personaView(actor, persona.id) });
  }),
);

practicePersonaRoutes.patch(
  `${base}/personas/:personaId`,
  ...practiceWrite,
  asyncHandler(async (req, res) => {
    const actor = practiceOf(req);
    const body = parseBody(updatePersonaSchema, req.body);
    const persona = await personaInScope(actor, String(req.params.personaId));
    await updatePersona(actor, persona, body);
    res.json({ success: true, data: await personaView(actor, persona.id, { detail: true, stats: true }) });
  }),
);

practicePersonaRoutes.post(
  `${base}/personas/:personaId/:action(publish|unpublish)`,
  ...practiceWrite,
  asyncHandler(async (req, res) => {
    const actor = practiceOf(req);
    const persona = await personaInScope(actor, String(req.params.personaId));
    await setPublished(actor, persona, req.params.action === 'publish');
    res.json({ success: true, data: await personaView(actor, persona.id, { detail: true, stats: true }) });
  }),
);

practicePersonaRoutes.post(
  `${base}/personas/:personaId/duplicate`,
  ...practiceWrite,
  asyncHandler(async (req, res) => {
    const actor = practiceOf(req);
    const body = parseBody(duplicateSchema, req.body ?? {});
    const persona = await personaInScope(actor, String(req.params.personaId));
    const copy = await duplicatePersona(actor, persona, body);
    res.status(201).json({ success: true, data: await personaView(actor, copy.id) });
  }),
);

practicePersonaRoutes.delete(
  `${base}/personas/:personaId`,
  ...practiceWrite,
  asyncHandler(async (req, res) => {
    const actor = practiceOf(req);
    await deletePersona(actor, await personaInScope(actor, String(req.params.personaId)));
    res.status(204).end();
  }),
);

practicePersonaRoutes.get(
  `${base}/personas/:personaId/performance`,
  ...practiceRead,
  asyncHandler(async (req, res) => {
    const actor = practiceOf(req);
    const persona = await personaInScope(actor, String(req.params.personaId));
    res.json({ success: true, data: await personaPerformance(persona, windowOf(req)) });
  }),
);

// ---------------------------------------------------------------------------
// Lead test calls (Top-10 #9)

practicePersonaRoutes.post(
  `${base}/personas/:personaId/test-call`,
  ...practiceWrite,
  asyncHandler(async (req, res) => {
    const actor = practiceOf(req);
    const persona = await personaInScope(actor, String(req.params.personaId));
    // S4: the per-account start limiter, as on the rep start. Every test call
    // takes a slot of the platform-wide practice throttle, so without it one
    // lead clicking "Test call" could throttle every rep on the platform.
    takeAccountStart(actor.account.id);
    res.status(201).json({ success: true, data: await startLeadTestCall(actor, persona) });
  }),
);

practicePersonaRoutes.get(
  `${base}/personas/:personaId/test-calls`,
  ...practiceRead,
  asyncHandler(async (req, res) => {
    const actor = practiceOf(req);
    const persona = await personaInScope(actor, String(req.params.personaId));
    res.json({ success: true, data: await listLeadTestCalls(actor, persona) });
  }),
);

const endSchema = z.object({ reason: z.enum(['REP', 'TIME_CAP', 'ERROR', 'CONNECT_FAILED']).default('REP') });

practicePersonaRoutes.post(
  `${base}/test-calls/:callId/end`,
  ...practiceWrite,
  asyncHandler(async (req, res) => {
    const actor = practiceOf(req);
    const { reason } = parseBody(endSchema, req.body ?? {});
    await endLeadTestCall(actor, String(req.params.callId), reason);
    res.status(204).end();
  }),
);

// ---------------------------------------------------------------------------
// The lead's settings

practicePersonaRoutes.patch(
  `${base}/settings`,
  ...practiceWrite,
  asyncHandler(async (req, res) => {
    const actor = practiceOf(req);
    res.json({ success: true, data: await updateLeadSettings(actor, parseBody(leadSettingsSchema, req.body)) });
  }),
);
