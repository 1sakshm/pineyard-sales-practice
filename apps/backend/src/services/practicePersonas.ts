import { Prisma, type Agent, type PracticePersona, type PracticeSettings } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../lib/prisma.js';
import { ApiError } from '../lib/errors.js';
import { readBoolean, readString } from '../lib/upstream.js';
import { rowsOf } from '../lib/evals.js';
import { NOT_REMOVED } from '../lib/agentVisibility.js';
import { tiersForAccount } from '../lib/tierPricing.js';
import {
  BRIEF_LIMITS,
  buildPersonaPrompt,
  DIFFICULTY_LABEL,
  libraryPersona,
  type PersonaBrief,
  type PromptFields,
} from '../lib/practiceLibrary.js';
import { EVIDENCE_SUFFIX, extractionKeysFor, type Criterion } from '../lib/practiceScoring.js';
import { assignAgent, refreshAgent } from './agentSync.js';
import { actorFromScope, recordPracticeAudit } from './practiceAudit.js';
import type { ManagerScope } from './practiceAccess.js';
import {
  attachAgentExtractionSet,
  createAgent,
  createExtractionSet,
  deleteAgent,
  deleteExtractionSet,
  getAgent,
  listAgentExtractionSets,
  listVoices,
  updateAgent,
} from '../adapter/vocobase.js';

/**
 * Sales Practice personas (Combined PRD, A1-A10; v2 spec §5.2).
 *
 * A persona is a workspace agent built for practice: its prompt comes from
 * the five-field template (lib/practiceLibrary.ts), it is created on the voice
 * platform by this service, and it is never assignable to a campaign. Its
 * scorecard is one criterion per extraction key (plus an evidence key per
 * criterion, v2): an extraction set holding those keys is attached to the
 * agent, and Pineyard scores each call from the values the platform extracts
 * (lib/practiceScoring.ts). There is no other scoring engine.
 *
 * Rules this file holds (security findings in sales-practice-audit.md):
 * - S16: every write re-resolves the persona's Agent as still this
 *   workspace's and not retired; otherwise 409 PRACTICE_PERSONA_AGENT_MOVED and
 *   nothing upstream is touched.
 * - S17: a voice must be in the catalogue and on a tier the owner is entitled
 *   to; the local Agent mirror (which prices calls) is refreshed after every
 *   upstream write.
 * - S18: at most PERSONA_CAP personas per workspace; a create that fails after
 *   the platform agent exists deletes it again; delete removes the persona's
 *   extraction sets, its platform agent and its local Agent row.
 * - S25: a scorecard change never detaches the previous extraction set while
 *   calls on the older version may still be extracted; the set is queued in
 *   `pendingDetachSetIds` and `detachRetiredScorecards` (run by the sweep)
 *   deletes it once nothing waits on it.
 * - Every bump of `scorecardVersion` writes a PracticeScorecardVersion row in
 *   the same transaction.
 */

export const PERSONA_CAP = 50;
/** Every criterion key leaves room for its evidence key (`key__ev`) within 63 characters. */
const KEY_MAX = 63 - EVIDENCE_SUFFIX.length;
/** Generated keys stop here so a de-duplicating `_NN` suffix still fits. */
const KEY_BASE_MAX = 56;
const KEY_RE = /^[a-z][a-z0-9_]{0,63}$/;
const CAP_MIN_SECS = 120;
/** Upstream refuses max_call_duration_secs above an hour. */
const UPSTREAM_DURATION_MAX = 3600;
/** The platform's own cap sits a little above ours so the simulator ends the call first (S3). */
const UPSTREAM_CAP_SLACK_SECS = 30;

type Difficulty = 'EASY' | 'MEDIUM' | 'HARD';
type Audience = 'WORKSPACE' | 'TEAM';

/** What a persona write needs to know about who is asking. `practiceOf(req)` satisfies it. */
export interface PersonaActor {
  account: { id: string; email: string };
  workspaceId: string;
  scope: ManagerScope;
  settings: PracticeSettings;
}

// ---------------------------------------------------------------------------
// Schemas

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .optional()
    .transform((v) => (v === undefined ? undefined : v === null || v === '' ? null : v));

export const promptFieldsSchema = z.object({
  identity: z.string().trim().min(1).max(600),
  situation: z.string().trim().min(1).max(1000),
  objections: z.string().trim().min(1).max(1000),
  push: z.string().trim().min(1).max(400),
  agree: z.string().trim().min(1).max(600),
});

export const briefSchema = z.object({
  roleCompany: z.string().trim().min(1).max(BRIEF_LIMITS.roleCompany),
  scenario: z.string().trim().min(1).max(BRIEF_LIMITS.scenario),
  goal: z.string().trim().min(1).max(BRIEF_LIMITS.goal),
  opener: z.enum(['REP', 'CUSTOMER']),
});

export const criterionSchema = z.object({
  key: z.string().regex(KEY_RE).optional(),
  question: z.string().trim().min(1).max(300),
  type: z.enum(['yes_no', 'scale_0_10']).default('yes_no'),
  weight: z.number().int().min(1).max(5).default(1),
  fatal: z.boolean().default(false),
  appliesWhen: optionalText(200),
  guidance: optionalText(300),
  modelAnswer: optionalText(500),
});

const callCapSchema = z
  .number()
  .int()
  .min(CAP_MIN_SECS)
  .refine((n) => n % 60 === 0, 'must be a whole number of minutes');

const personaFields = {
  name: z.string().trim().min(1).max(60),
  difficulty: z.enum(['EASY', 'MEDIUM', 'HARD']),
  voiceId: z.string().min(1).max(200),
  promptFields: promptFieldsSchema,
  criteria: z.array(criterionSchema).min(1).max(30),
  passScore: z.number().int().min(0).max(100),
  brief: briefSchema.nullable(),
  audience: z.enum(['WORKSPACE', 'TEAM']),
  teamLeadId: z.string().min(1).nullable(),
  callCapSecs: callCapSchema.nullable(),
};

export const createPersonaSchema = z.object({
  ...personaFields,
  difficulty: personaFields.difficulty.default('MEDIUM'),
  passScore: personaFields.passScore.optional(),
  brief: personaFields.brief.optional(),
  audience: personaFields.audience.optional(),
  teamLeadId: personaFields.teamLeadId.optional(),
  callCapSecs: personaFields.callCapSecs.optional(),
});

/** "Edit before copying": the library entry plus whatever the lead changed, in one create. */
export const fromLibrarySchema = z.object({
  key: z.string().min(1),
  voiceId: personaFields.voiceId,
  name: personaFields.name.optional(),
  difficulty: personaFields.difficulty.optional(),
  promptFields: personaFields.promptFields.optional(),
  criteria: personaFields.criteria.optional(),
  passScore: personaFields.passScore.optional(),
  brief: personaFields.brief.optional(),
  audience: personaFields.audience.optional(),
  teamLeadId: personaFields.teamLeadId.optional(),
  callCapSecs: personaFields.callCapSecs.optional(),
});

export const updatePersonaSchema = z
  .object({
    name: personaFields.name,
    difficulty: personaFields.difficulty,
    voiceId: personaFields.voiceId,
    promptFields: personaFields.promptFields,
    criteria: personaFields.criteria,
    passScore: personaFields.passScore,
    brief: personaFields.brief,
    audience: personaFields.audience,
    teamLeadId: personaFields.teamLeadId,
    callCapSecs: personaFields.callCapSecs,
  })
  .partial();

export const duplicateSchema = z.object({
  difficulty: personaFields.difficulty.optional(),
  name: personaFields.name.optional(),
});

export type CriterionInput = z.infer<typeof criterionSchema>;
export type CreatePersonaInput = z.infer<typeof createPersonaSchema>;
export type FromLibraryInput = z.infer<typeof fromLibrarySchema>;
export type UpdatePersonaInput = z.infer<typeof updatePersonaSchema>;

// ---------------------------------------------------------------------------
// Criteria and keys

function normQuestion(q: string): string {
  return q.trim().toLowerCase().replace(/\s+/g, ' ');
}

function slugOf(question: string, index: number): string {
  let base = question.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  if (!/^[a-z]/.test(base)) base = `c_${base}`;
  base = base.slice(0, KEY_BASE_MAX).replace(/_+$/, '');
  return base || `criterion_${index + 1}`;
}

function cleanText(v: string | null | undefined): string | null {
  const t = typeof v === 'string' ? v.trim() : '';
  return t ? t : null;
}

/**
 * Stable keys (scorecard builder: "keep a criterion's key when only its wording
 * changes"). A key the editor sends back is kept; a criterion with no key that
 * repeats an existing question takes that criterion's key; anything else is
 * slugged from its question. A kept key whose TYPE changed gets a new key: an
 * in-flight call on the old version still has the old set attached under the
 * old key (S25), and one key read under two types is how a scale "1" becomes
 * a "yes". Keys stay short enough for their evidence key, and never contain
 * "__" (the evidence suffix).
 */
export function withKeys(input: CriterionInput[], previous: Criterion[] = []): Criterion[] {
  const prevByKey = new Map(previous.map((c) => [c.key, c]));
  const prevByQuestion = new Map(previous.map((c) => [normQuestion(c.question), c]));
  const used = new Set<string>();
  const kept: Array<string | null> = input.map((c) => {
    if (c.key) {
      const prev = prevByKey.get(c.key);
      if (prev) return prev.type === c.type && !used.has(c.key) ? c.key : null;
      return null;
    }
    const prev = prevByQuestion.get(normQuestion(c.question));
    return prev && prev.type === c.type && !used.has(prev.key) ? prev.key : null;
  });
  // Keys carried over are claimed first, so a new criterion's slug can never take one.
  kept.forEach((k, i) => {
    if (k && used.has(k)) kept[i] = null;
    else if (k) used.add(k);
  });

  return input.map((c, i) => {
    let key = kept[i];
    if (!key) {
      const retyped = c.key !== undefined && prevByKey.has(c.key);
      let base = c.key && !c.key.includes('__') && c.key.length <= KEY_MAX ? c.key : slugOf(c.key ?? c.question, i);
      if (base.includes('__')) base = base.replace(/_+/g, '_');
      if (base.length > KEY_BASE_MAX) base = base.slice(0, KEY_BASE_MAX).replace(/_+$/, '');
      const avoid = (k: string) => used.has(k) || (retyped && prevByKey.has(k)) || (prevByKey.get(k)?.type ?? c.type) !== c.type;
      key = base;
      for (let n = 2; avoid(key); n++) key = `${base.slice(0, KEY_BASE_MAX)}_${n}`;
      used.add(key);
    }
    const type = c.type;
    return {
      key,
      question: c.question.trim(),
      type,
      weight: c.weight,
      fatal: type === 'yes_no' && c.fatal,
      appliesWhen: cleanText(c.appliesWhen),
      guidance: cleanText(c.guidance),
      modelAnswer: cleanText(c.modelAnswer),
    };
  });
}

export function readCriteria(raw: unknown): Criterion[] {
  return Array.isArray(raw) ? (raw as Criterion[]).filter((c) => c && typeof c === 'object' && typeof c.key === 'string') : [];
}

/** The fields that change what a call scores: a change to any of them is a new scorecard version. */
function scoringShape(c: Criterion) {
  return [c.key, c.question, c.type, c.weight, c.fatal, cleanText(c.appliesWhen), cleanText(c.guidance)];
}

export function sameScoring(a: Criterion[], b: Criterion[]): boolean {
  return a.length === b.length && a.every((c, i) => JSON.stringify(scoringShape(c)) === JSON.stringify(scoringShape(b[i]!)));
}

export function readFields(raw: unknown): PromptFields {
  const f = (raw && typeof raw === 'object' ? raw : {}) as Partial<PromptFields>;
  return {
    identity: f.identity ?? '',
    situation: f.situation ?? '',
    objections: f.objections ?? '',
    push: f.push ?? '',
    agree: f.agree ?? '',
  };
}

export function readBrief(raw: unknown): PersonaBrief | null {
  if (!raw || typeof raw !== 'object') return null;
  const b = raw as Partial<PersonaBrief>;
  if (typeof b.scenario !== 'string' || typeof b.goal !== 'string') return null;
  return {
    roleCompany: typeof b.roleCompany === 'string' ? b.roleCompany : '',
    scenario: b.scenario,
    goal: b.goal,
    opener: b.opener === 'CUSTOMER' ? 'CUSTOMER' : 'REP',
  };
}

// ---------------------------------------------------------------------------
// Caps, visibility

/** The call length a persona's calls get: its own cap, never above the workspace's. */
export function effectiveCallCapSecs(
  persona: Pick<PracticePersona, 'callCapSecs'>,
  settings: Pick<PracticeSettings, 'callCapSecs'>,
): number {
  return persona.callCapSecs ? Math.min(persona.callCapSecs, settings.callCapSecs) : settings.callCapSecs;
}

function upstreamCapFor(capSecs: number): number {
  return Math.min(UPSTREAM_DURATION_MAX, capSecs + UPSTREAM_CAP_SLACK_SECS);
}

/**
 * Personas a lead or super admin may see and edit. TEAM personas belong to one
 * lead's team: another lead never sees them (404, not 403).
 */
export function personaWhereForScope(workspaceId: string, scope: ManagerScope): Prisma.PracticePersonaWhereInput {
  // A viewer reads every persona, like a super admin; it can change none (the gate).
  if (scope.kind === 'super_admin' || scope.kind === 'viewer') return { workspaceId };
  return { workspaceId, OR: [{ audience: 'WORKSPACE' }, { audience: 'TEAM', teamLeadId: scope.leadId }] };
}

/** Personas a sales agent may see (published-ness is the caller's to add). */
export function personaWhereForAgent(agent: { workspaceId: string; leadId: string | null }): Prisma.PracticePersonaWhereInput {
  return {
    workspaceId: agent.workspaceId,
    OR: [{ audience: 'WORKSPACE' }, ...(agent.leadId ? [{ audience: 'TEAM' as const, teamLeadId: agent.leadId }] : [])],
  };
}

/** S16: the persona's Agent, only while it is still this workspace's and not retired. */
export async function personaAgent(persona: Pick<PracticePersona, 'agentId' | 'workspaceId'>): Promise<Agent> {
  const agent = await prisma.agent.findFirst({ where: { id: persona.agentId, workspaceId: persona.workspaceId, ...NOT_REMOVED } });
  if (!agent) {
    throw new ApiError(
      409,
      'PRACTICE_PERSONA_AGENT_MOVED',
      "This persona's voice agent is no longer available in this workspace. Ask Pineyard support to restore it, or delete the persona.",
    );
  }
  return agent;
}

/** S17: the voice must be in the catalogue and on a tier the workspace owner is entitled to. */
export async function assertVoiceEntitled(workspaceId: string, voiceId: string): Promise<void> {
  const workspace = await prisma.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: { ownerAccountId: true } });
  const [tiers, catalogue] = await Promise.all([tiersForAccount(workspace.ownerAccountId), listVoices()]);
  const entitled = new Set(tiers.map((t) => t.slug));
  const voice = (Array.isArray(catalogue.voices) ? catalogue.voices : []).find((v) => readString(v, ['id']) === voiceId);
  const tier = voice ? readString(voice, ['tier']) : null;
  if (!voice || (tier !== null && !entitled.has(tier))) {
    throw new ApiError(422, 'PRACTICE_VOICE_NOT_ENTITLED', "That voice isn't available on this workspace's plan. Pick another voice.");
  }
}

/** TEAM ⇒ the calling lead's team; a super admin names the lead. */
async function resolveAudience(
  actor: PersonaActor,
  audience: Audience | undefined,
  teamLeadId: string | null | undefined,
  current?: { audience: Audience; teamLeadId: string | null },
): Promise<{ audience: Audience; teamLeadId: string | null } | undefined> {
  if (audience === undefined && teamLeadId === undefined) return undefined;
  const next = audience ?? current?.audience ?? 'WORKSPACE';
  if (next === 'WORKSPACE') return { audience: 'WORKSPACE', teamLeadId: null };
  if (actor.scope.kind === 'lead') return { audience: 'TEAM', teamLeadId: actor.scope.leadId };
  const leadId = teamLeadId ?? current?.teamLeadId ?? null;
  if (!leadId) throw new ApiError(400, 'VALIDATION_ERROR', 'Choose the sales lead whose team sees this persona.');
  const lead = await prisma.salesLead.findFirst({ where: { id: leadId, workspaceId: actor.workspaceId, removedAt: null, role: 'LEAD' } });
  if (!lead) throw new ApiError(404, 'NOT_FOUND', 'Sales lead not found.');
  return { audience: 'TEAM', teamLeadId: lead.id };
}

function assertCallCap(cap: number | null | undefined, settings: PracticeSettings): void {
  if (cap === undefined || cap === null) return;
  if (cap > settings.callCapSecs) {
    throw new ApiError(
      400,
      'VALIDATION_ERROR',
      `callCapSecs: a persona's calls can be at most ${Math.floor(settings.callCapSecs / 60)} minutes, the workspace's call length.`,
    );
  }
}

// ---------------------------------------------------------------------------
// Extraction sets

/** A fresh extraction set holding the answer and evidence key per criterion, attached, extraction on. */
async function attachScorecard(agentExternalId: string, personaKey: string, criteria: Criterion[]): Promise<string> {
  const created = await createExtractionSet({
    name: `pineyard-practice-${personaKey}-${Date.now().toString(36)}`,
    description: 'Sales Practice scorecard: one key per criterion, about the sales agent, plus the quote that decided it.',
    keys: criteria.flatMap((c) => extractionKeysFor(c)),
  });
  const setId = readString(created, ['id', 'set_id', 'extraction_set_id']);
  if (!setId) throw new ApiError(502, 'UPSTREAM_ERROR', 'The voice platform did not return the scorecard set.');
  try {
    await attachAgentExtractionSet(agentExternalId, setId);
    if (readBoolean(await getAgent(agentExternalId), ['extraction_enabled']) !== true) {
      await updateAgent(agentExternalId, { extraction_enabled: true });
    }
  } catch (err) {
    await dropSet(setId);
    throw err;
  }
  return setId;
}

function isGone(err: unknown): boolean {
  return err instanceof ApiError && err.status === 404;
}

/** Best effort: true when the set no longer exists upstream. */
async function dropSet(setId: string): Promise<boolean> {
  try {
    await deleteExtractionSet(setId);
    return true;
  } catch (err) {
    if (isGone(err)) return true;
    console.warn('[practice] could not delete an extraction set', { code: err instanceof ApiError ? err.code : 'unknown' });
    return false;
  }
}

/** S18: a platform agent we created and no persona holds. Upstream first; the local row follows only once it is gone. */
async function discardAgent(agent: Pick<Agent, 'id' | 'externalId'> | null, externalId: string): Promise<void> {
  let goneUpstream = false;
  try {
    await deleteAgent(externalId);
    goneUpstream = true;
  } catch (err) {
    goneUpstream = isGone(err);
    if (!goneUpstream) console.warn('[practice] could not delete a persona agent upstream', { code: err instanceof ApiError ? err.code : 'unknown' });
  }
  if (!agent) return;
  if (goneUpstream) {
    await prisma.agent.delete({ where: { id: agent.id } }).catch(() => undefined);
  } else {
    // Back to the staff pool: invisible to every workspace and to every campaign picker.
    await prisma.agent.update({ where: { id: agent.id }, data: { workspaceId: null } }).catch(() => undefined);
  }
}

/**
 * S17: re-read the agent into the local mirror after an upstream write. The
 * write already happened, so a failed read is logged rather than failing the
 * request; the next sync catches the mirror up.
 */
async function refreshMirror(externalId: string): Promise<void> {
  try {
    await refreshAgent(externalId);
  } catch (err) {
    console.warn('[practice] could not refresh a persona agent mirror', { code: err instanceof ApiError ? err.code : 'unknown' });
  }
}

// ---------------------------------------------------------------------------
// Create

interface NewPersona {
  name: string;
  difficulty: Difficulty;
  voiceId: string;
  promptFields: PromptFields;
  criteria: Criterion[];
  passScore: number;
  premadeKey: string | null;
  brief: PersonaBrief | null;
  audience: Audience;
  teamLeadId: string | null;
  callCapSecs: number | null;
}

function capRefusal(): ApiError {
  return new ApiError(
    409,
    'PRACTICE_PERSONA_CAP',
    `A workspace can have at most ${PERSONA_CAP} personas. Delete one you no longer use first.`,
    { limit: PERSONA_CAP },
  );
}

async function createPersonaRow(actor: PersonaActor, input: NewPersona): Promise<PracticePersona> {
  const { workspaceId, settings } = actor;
  if ((await prisma.practicePersona.count({ where: { workspaceId } })) >= PERSONA_CAP) throw capRefusal();
  assertCallCap(input.callCapSecs, settings);
  await assertVoiceEntitled(workspaceId, input.voiceId);

  const cap = effectiveCallCapSecs({ callCapSecs: input.callCapSecs }, settings);
  const upstream = await createAgent({
    agent_name: `${input.name} (${DIFFICULTY_LABEL[input.difficulty]}) · Practice`,
    prompt: buildPersonaPrompt(input.name, input.difficulty, input.promptFields, input.brief),
    voice_id: input.voiceId,
    agent_type: 'inbound',
    enable_recording: true,
    extraction_enabled: true,
    max_call_duration_secs: upstreamCapFor(cap),
  });
  const externalId = readString(upstream, ['id', 'agent_id', 'agentId']);
  if (!externalId) throw new ApiError(502, 'AGENT_CREATED_UNASSIGNED', 'The practice customer could not be created. Contact support rather than retrying.');

  let agent: Agent | null = null;
  let setId: string | null = null;
  try {
    agent = await assignAgent(externalId, workspaceId, upstream);
    setId = await attachScorecard(externalId, agent.id, input.criteria);
    const agentId = agent.id;
    const attachedSet = setId;
    const created = await prisma.$transaction(async (tx) => {
      // The count above is a fast refusal; this one, serialised per workspace, is the cap (S18).
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`practice-persona-cap:${workspaceId}`}))`;
      if ((await tx.practicePersona.count({ where: { workspaceId } })) >= PERSONA_CAP) throw capRefusal();
      const persona = await tx.practicePersona.create({
        data: {
          workspaceId,
          agentId,
          name: input.name,
          difficulty: input.difficulty,
          promptFields: input.promptFields as unknown as Prisma.InputJsonValue,
          criteria: input.criteria as unknown as Prisma.InputJsonValue,
          passScore: input.passScore,
          premadeKey: input.premadeKey,
          extractionSetExternalId: attachedSet,
          createdByAccountId: actor.account.id,
          brief: input.brief === null ? Prisma.DbNull : (input.brief as unknown as Prisma.InputJsonValue),
          audience: input.audience,
          teamLeadId: input.teamLeadId,
          callCapSecs: input.callCapSecs,
          extractionRulesVersion: 2,
        },
      });
      await tx.practiceScorecardVersion.create({
        data: {
          personaId: persona.id,
          version: persona.scorecardVersion,
          criteria: input.criteria as unknown as Prisma.InputJsonValue,
          passScore: input.passScore,
          createdByAccountId: actor.account.id,
        },
      });
      return persona;
    });
    await refreshMirror(externalId);
    return created;
  } catch (err) {
    // S18: nothing may outlive a failed create — no set, no agent a campaign could pick up.
    if (setId) await dropSet(setId);
    await discardAgent(agent, externalId);
    throw err;
  }
}

async function audit(actor: PersonaActor, action: string, persona: Pick<PracticePersona, 'id' | 'name'>, details?: Record<string, unknown>) {
  await recordPracticeAudit({
    workspaceId: actor.workspaceId,
    actor: actorFromScope(actor.account, actor.scope),
    action,
    targetType: 'PERSONA',
    targetId: persona.id,
    details: { name: persona.name, ...details },
  });
}

/** A6: build from scratch. Starts unpublished. */
export async function createPersona(actor: PersonaActor, body: CreatePersonaInput): Promise<PracticePersona> {
  const audience = (await resolveAudience(actor, body.audience, body.teamLeadId)) ?? { audience: 'WORKSPACE' as const, teamLeadId: null };
  const persona = await createPersonaRow(actor, {
    name: body.name,
    difficulty: body.difficulty,
    voiceId: body.voiceId,
    promptFields: body.promptFields,
    criteria: withKeys(body.criteria),
    passScore: body.passScore ?? actor.settings.defaultPassScore,
    premadeKey: null,
    brief: body.brief ?? null,
    ...audience,
    callCapSecs: body.callCapSecs ?? null,
  });
  await audit(actor, 'PERSONA_CREATED', persona);
  return persona;
}

/** A5: copy a pre-made persona, with the lead's edits if they edited before copying. Starts unpublished. */
export async function copyFromLibrary(actor: PersonaActor, body: FromLibraryInput): Promise<PracticePersona> {
  const entry = libraryPersona(body.key);
  if (!entry) throw new ApiError(404, 'NOT_FOUND', 'That ready-made persona does not exist.');
  const audience = (await resolveAudience(actor, body.audience, body.teamLeadId)) ?? { audience: 'WORKSPACE' as const, teamLeadId: null };
  const persona = await createPersonaRow(actor, {
    name: body.name ?? entry.name,
    difficulty: body.difficulty ?? entry.difficulty,
    voiceId: body.voiceId,
    promptFields: body.promptFields ?? entry.promptFields,
    criteria: body.criteria ? withKeys(body.criteria, entry.criteria) : entry.criteria,
    passScore: body.passScore ?? entry.passScore,
    premadeKey: entry.key,
    brief: body.brief === undefined ? entry.brief : body.brief,
    ...audience,
    callCapSecs: body.callCapSecs ?? null,
  });
  await audit(actor, 'PERSONA_CREATED', persona, { premadeKey: entry.key });
  return persona;
}

/** A10: a copy to make an easier or harder version. Starts unpublished, keeps the audience. */
export async function duplicatePersona(
  actor: PersonaActor,
  persona: PracticePersona,
  body: z.infer<typeof duplicateSchema> = {},
): Promise<PracticePersona> {
  const agent = await personaAgent(persona);
  if (!agent.voiceId) throw new ApiError(409, 'PRACTICE_PERSONA_NOT_READY', 'Pick a voice for this persona first.');
  const copy = await createPersonaRow(actor, {
    name: body.name ?? persona.name,
    difficulty: body.difficulty ?? persona.difficulty,
    voiceId: agent.voiceId,
    promptFields: readFields(persona.promptFields),
    criteria: readCriteria(persona.criteria),
    passScore: persona.passScore,
    premadeKey: persona.premadeKey,
    brief: readBrief(persona.brief),
    audience: persona.audience,
    // A lead copying a TEAM persona owns the copy; a super admin's copy keeps the team.
    teamLeadId: persona.audience === 'TEAM' ? (actor.scope.kind === 'lead' ? actor.scope.leadId : persona.teamLeadId) : null,
    callCapSecs: persona.callCapSecs,
  });
  await audit(actor, 'PERSONA_CREATED', copy, { duplicatedFrom: persona.id });
  return copy;
}

// ---------------------------------------------------------------------------
// Update

/**
 * Re-points the persona at a fresh extraction set and records a new scorecard
 * version, inside the caller's transaction. The superseded set is queued for
 * `detachRetiredScorecards` (S25), never detached here.
 */
async function bumpVersion(
  tx: Prisma.TransactionClient,
  personaId: string,
  data: Prisma.PracticePersonaUpdateInput,
  opts: { newSetId: string | null; criteria: Criterion[]; passScore: number; accountId: string | null },
): Promise<PracticePersona> {
  const [locked] = await tx.$queryRaw<Array<{ scorecardVersion: number; extractionSetExternalId: string | null }>>`
    SELECT "scorecardVersion", "extractionSetExternalId" FROM "PracticePersona" WHERE id = ${personaId} FOR UPDATE`;
  if (!locked) throw new ApiError(404, 'NOT_FOUND', 'Persona not found.');
  const version = locked.scorecardVersion + 1;
  const retired = opts.newSetId && locked.extractionSetExternalId && locked.extractionSetExternalId !== opts.newSetId ? [locked.extractionSetExternalId] : [];
  const updated = await tx.practicePersona.update({
    where: { id: personaId },
    data: {
      ...data,
      scorecardVersion: version,
      ...(opts.newSetId ? { extractionSetExternalId: opts.newSetId, extractionRulesVersion: 2 } : {}),
      ...(retired.length ? { pendingDetachSetIds: { push: retired } } : {}),
    },
  });
  await tx.practiceScorecardVersion.create({
    data: {
      personaId,
      version,
      criteria: opts.criteria as unknown as Prisma.InputJsonValue,
      passScore: opts.passScore,
      createdByAccountId: opts.accountId,
    },
  });
  return updated;
}

export async function updatePersona(actor: PersonaActor, persona: PracticePersona, patch: UpdatePersonaInput): Promise<PracticePersona> {
  const agent = await personaAgent(persona);
  const settings = actor.settings;

  const name = patch.name ?? persona.name;
  const difficulty = patch.difficulty ?? persona.difficulty;
  const fields = patch.promptFields ?? readFields(persona.promptFields);
  const oldBrief = readBrief(persona.brief);
  const brief = patch.brief === undefined ? oldBrief : patch.brief;
  const callCapSecs = patch.callCapSecs === undefined ? persona.callCapSecs : patch.callCapSecs;
  assertCallCap(patch.callCapSecs, settings);
  const audience = await resolveAudience(actor, patch.audience, patch.teamLeadId, persona);

  const voiceChanged = patch.voiceId !== undefined && patch.voiceId !== agent.voiceId;
  if (voiceChanged) await assertVoiceEntitled(persona.workspaceId, patch.voiceId!);

  const oldPrompt = buildPersonaPrompt(persona.name, persona.difficulty, readFields(persona.promptFields), oldBrief);
  const prompt = buildPersonaPrompt(name, difficulty, fields, brief);
  const promptChanged = prompt !== oldPrompt || name !== persona.name || difficulty !== persona.difficulty;
  const oldCap = effectiveCallCapSecs(persona, settings);
  const cap = effectiveCallCapSecs({ callCapSecs }, settings);

  const oldCriteria = readCriteria(persona.criteria);
  const criteria = patch.criteria ? withKeys(patch.criteria, oldCriteria) : oldCriteria;
  const passScore = patch.passScore ?? persona.passScore;
  const extractionChanged = !sameScoring(oldCriteria, criteria) || persona.extractionRulesVersion < 2;
  const versionChanged = extractionChanged || passScore !== persona.passScore;

  // Upstream first: a set we attach and then fail to record is deleted again.
  let newSetId: string | null = null;
  if (extractionChanged) newSetId = await attachScorecard(agent.externalId, agent.id, criteria);
  const agentPatch: Record<string, unknown> = {
    ...(promptChanged ? { agent_name: `${name} (${DIFFICULTY_LABEL[difficulty]}) · Practice`, prompt } : {}),
    ...(voiceChanged ? { voice_id: patch.voiceId } : {}),
    ...(cap !== oldCap ? { max_call_duration_secs: upstreamCapFor(cap) } : {}),
  };
  let updated: PracticePersona;
  try {
    if (Object.keys(agentPatch).length) await updateAgent(agent.externalId, agentPatch);
    const data: Prisma.PracticePersonaUpdateInput = {
      name,
      difficulty,
      promptFields: fields as unknown as Prisma.InputJsonValue,
      criteria: criteria as unknown as Prisma.InputJsonValue,
      passScore,
      callCapSecs,
      ...(patch.brief !== undefined ? { brief: brief === null ? Prisma.DbNull : (brief as unknown as Prisma.InputJsonValue) } : {}),
      ...(audience ? { audience: audience.audience, teamLead: audience.teamLeadId ? { connect: { id: audience.teamLeadId } } : { disconnect: true } } : {}),
      // A test call proved the persona as it was; a change to what a call sounds like or scores unproves it.
      ...(promptChanged || voiceChanged || versionChanged ? { testedAt: null } : {}),
    };
    updated = versionChanged
      ? await prisma.$transaction((tx) => bumpVersion(tx, persona.id, data, { newSetId, criteria, passScore, accountId: actor.account.id }))
      : await prisma.practicePersona.update({ where: { id: persona.id }, data });
  } catch (err) {
    if (newSetId) await dropSet(newSetId);
    throw err;
  }

  // S17: the mirror prices calls from its voice tier; it must not lag any upstream write.
  if (Object.keys(agentPatch).length || newSetId) await refreshMirror(agent.externalId);

  await audit(actor, 'PERSONA_UPDATED', updated, {
    fields: Object.keys(patch),
    ...(versionChanged ? { scorecardVersion: updated.scorecardVersion } : {}),
  });
  return updated;
}

/**
 * v1 personas carry the original extraction wording ("use null if it never
 * came up") and no evidence keys. This attaches a v2 set, queues the old one,
 * bumps the version and writes its row (v2 §3.6). Idempotent: a v2 persona is
 * returned untouched. Used by the re-score backfill and by publish.
 */
export async function upgradePersonaExtraction(persona: PracticePersona): Promise<PracticePersona> {
  if (persona.extractionRulesVersion >= 2) return persona;
  const agent = await personaAgent(persona);
  const criteria = readCriteria(persona.criteria);
  if (criteria.length === 0) return persona;
  const newSetId = await attachScorecard(agent.externalId, agent.id, criteria);
  try {
    return await prisma.$transaction((tx) =>
      bumpVersion(tx, persona.id, {}, { newSetId, criteria, passScore: persona.passScore, accountId: null }),
    );
  } catch (err) {
    await dropSet(newSetId);
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Publish, delete

/**
 * Publishing requires extraction on and every scorecard key attached on the
 * platform — without them a call could never be scored. A missing set is
 * attached again once before refusing; a v1 persona is upgraded first.
 */
export async function setPublished(actor: PersonaActor, persona: PracticePersona, published: boolean): Promise<PracticePersona> {
  if (published) {
    const agent = await personaAgent(persona);
    const criteria = readCriteria(persona.criteria);
    if (criteria.length === 0) throw new ApiError(409, 'PRACTICE_PERSONA_NOT_READY', 'Add at least one scorecard point first.');
    persona = await upgradePersonaExtraction(persona);
    let setId = persona.extractionSetExternalId;
    const sets = rowsOf(await listAgentExtractionSets(agent.externalId), ['extraction_sets', 'data', 'items']);
    const ids = new Set(sets.map((s) => readString(s, ['id', 'set_id'])).filter(Boolean));
    if (setId === null || !ids.has(setId)) {
      setId = await attachScorecard(agent.externalId, agent.id, criteria);
      const previous = persona.extractionSetExternalId;
      await prisma.practicePersona.update({
        where: { id: persona.id },
        data: { extractionSetExternalId: setId, ...(previous ? { pendingDetachSetIds: { push: previous } } : {}) },
      });
    }
    if (readBoolean(await getAgent(agent.externalId), ['extraction_enabled']) !== true) {
      throw new ApiError(409, 'PRACTICE_PERSONA_NOT_READY', 'Extraction is off for this persona, so its calls cannot be scored. Try again.');
    }
  }
  const updated = await prisma.practicePersona.update({ where: { id: persona.id }, data: { published } });
  if (updated.published !== persona.published) await audit(actor, published ? 'PERSONA_PUBLISHED' : 'PERSONA_UNPUBLISHED', updated);
  return updated;
}

/**
 * A persona with agents' calls cannot be deleted: past calls name it. Unpublish
 * it instead. Lead test calls do not count (they are in no report) and go with
 * it. Once the row is gone, its scorecard sets, its platform agent and its
 * local Agent row go too (S18) — unless staff moved the agent to another
 * workspace, which is then not ours to delete (S16).
 */
export async function deletePersona(actor: PersonaActor, persona: PracticePersona): Promise<void> {
  const [live, calls] = await Promise.all([
    prisma.practiceSession.count({ where: { personaId: persona.id, status: 'LIVE' } }),
    prisma.practiceSession.count({ where: { personaId: persona.id, isLeadTest: false } }),
  ]);
  // The reason rides in `details` so the dashboard can say why, and offer Unpublish (B10).
  if (live > 0) {
    throw new ApiError(409, 'PRACTICE_AGENT_IN_USE', 'A call with this persona is in progress. Try again when it ends.', {
      reason: 'CALL_IN_PROGRESS',
    });
  }
  if (calls > 0) {
    throw new ApiError(409, 'PRACTICE_AGENT_IN_USE', 'This persona has practice calls. Unpublish it instead, so past scores stay.', {
      reason: 'HAS_CALLS',
      calls,
    });
  }
  const agent = await prisma.agent.findFirst({ where: { id: persona.agentId, workspaceId: persona.workspaceId } });

  try {
    await prisma.$transaction(async (tx) => {
      await tx.practiceSession.deleteMany({ where: { personaId: persona.id, isLeadTest: true } });
      await tx.practicePersona.delete({ where: { id: persona.id } });
    });
  } catch (err) {
    // A start racing the delete holds the persona through the session FK.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2003') {
      throw new ApiError(409, 'PRACTICE_AGENT_IN_USE', 'A call with this persona just started. Try again when it ends.', {
        reason: 'CALL_IN_PROGRESS',
      });
    }
    throw err;
  }
  await audit(actor, 'PERSONA_DELETED', persona);

  if (!agent) return; // moved to another workspace by staff: leave it alone
  const sets = [persona.extractionSetExternalId, ...persona.pendingDetachSetIds].filter((s): s is string => Boolean(s));
  for (const setId of new Set(sets)) await dropSet(setId);
  await discardAgent(agent, agent.externalId);
}

// ---------------------------------------------------------------------------
// Background: retired scorecards (S25) and call caps (S3)

/**
 * Deletes superseded extraction sets once no call on an older scorecard
 * version can still be extracted against them: nothing LIVE, nothing ENDED and
 * waiting for a score. Run by the practice sweep. Returns how many sets went.
 */
export async function detachRetiredScorecards(limit = 50): Promise<number> {
  const personas = await prisma.practicePersona.findMany({
    where: { pendingDetachSetIds: { isEmpty: false } },
    select: { id: true, workspaceId: true, agentId: true, scorecardVersion: true, pendingDetachSetIds: true },
    take: limit,
  });
  let detached = 0;
  for (const p of personas) {
    try {
      const waiting = await prisma.practiceSession.count({
        where: {
          personaId: p.id,
          scorecardVersion: { lt: p.scorecardVersion },
          OR: [{ status: 'LIVE' }, { status: 'ENDED', scoreStatus: 'PENDING' }],
        },
      });
      if (waiting > 0) continue;
      const owned = await prisma.agent.count({ where: { id: p.agentId, workspaceId: p.workspaceId } });
      const done: string[] = [];
      for (const setId of p.pendingDetachSetIds) {
        // An agent staff moved away is not ours to edit: forget the set rather than touch it.
        if (!owned || (await dropSet(setId))) done.push(setId);
      }
      if (!done.length) continue;
      await prisma.$transaction(async (tx) => {
        const [row] = await tx.$queryRaw<Array<{ pendingDetachSetIds: string[] }>>`
          SELECT "pendingDetachSetIds" FROM "PracticePersona" WHERE id = ${p.id} FOR UPDATE`;
        if (!row) return;
        await tx.practicePersona.update({
          where: { id: p.id },
          data: { pendingDetachSetIds: row.pendingDetachSetIds.filter((s) => !done.includes(s)) },
        });
      });
      detached += owned ? done.length : 0;
    } catch (err) {
      console.error('[practice] retiring scorecards failed', { personaId: p.id, code: err instanceof ApiError ? err.code : 'unknown' });
    }
  }
  return detached;
}

/**
 * Keeps every persona agent's platform-side cap at its effective call cap plus
 * slack (S3), after the workspace's cap changed. Best effort per persona.
 */
export async function syncPersonaCallCaps(workspaceId: string): Promise<void> {
  const settings = await prisma.practiceSettings.findUnique({ where: { workspaceId } });
  if (!settings) return;
  const personas = await prisma.practicePersona.findMany({
    where: { workspaceId, agent: { workspaceId, ...NOT_REMOVED } },
    select: { id: true, callCapSecs: true, agent: { select: { externalId: true } } },
  });
  for (const p of personas) {
    try {
      await updateAgent(p.agent.externalId, { max_call_duration_secs: upstreamCapFor(effectiveCallCapSecs(p, settings)) });
    } catch (err) {
      console.warn('[practice] could not sync a persona call cap', { personaId: p.id, code: err instanceof ApiError ? err.code : 'unknown' });
    }
  }
}

// ---------------------------------------------------------------------------
// Serialisation

export interface PersonaStats {
  calls: number;
  averageScore: number | null;
  passRate: number | null;
  lastCallAt: Date | null;
}

type PersonaWithAgent = PracticePersona & {
  agent?: { name: string; voiceId: string | null; voiceName: string | null; language: string | null } | null;
};

export function serializePersona(
  persona: PersonaWithAgent,
  extras: {
    settings: Pick<PracticeSettings, 'callCapSecs'>;
    stats?: PersonaStats;
    hasCalls?: boolean;
    createdByEmail?: string | null;
    audienceAgents?: number;
  },
) {
  return {
    id: persona.id,
    agentId: persona.agentId,
    name: persona.name,
    label: `${persona.name} (${DIFFICULTY_LABEL[persona.difficulty]})`,
    difficulty: persona.difficulty,
    promptFields: readFields(persona.promptFields),
    criteria: readCriteria(persona.criteria),
    passScore: persona.passScore,
    scorecardVersion: persona.scorecardVersion,
    published: persona.published,
    premadeKey: persona.premadeKey,
    voiceId: persona.agent?.voiceId ?? null,
    voiceName: persona.agent?.voiceName ?? null,
    language: persona.agent?.language ?? null,
    calls: extras.stats?.calls ?? 0,
    averageScore: extras.stats?.averageScore ?? null,
    passRate: extras.stats?.passRate ?? null,
    lastCallAt: extras.stats?.lastCallAt?.toISOString() ?? null,
    hasCalls: extras.hasCalls ?? false,
    brief: readBrief(persona.brief),
    audience: persona.audience,
    teamLeadId: persona.teamLeadId,
    createdBy: { accountId: persona.createdByAccountId, email: extras.createdByEmail ?? null },
    callCapSecs: persona.callCapSecs,
    effectiveCallCapSecs: effectiveCallCapSecs(persona, extras.settings),
    testedAt: persona.testedAt?.toISOString() ?? null,
    extractionRulesVersion: persona.extractionRulesVersion,
    // Every persona a caller can load is one they can edit (personaWhereForScope).
    canEdit: true,
    ...(extras.audienceAgents !== undefined ? { audienceAgents: extras.audienceAgents } : {}),
    createdAt: persona.createdAt.toISOString(),
    updatedAt: persona.updatedAt.toISOString(),
  };
}

/** For pickers (B16): no stats, no prompt. */
export function serializePersonaBasic(persona: Pick<PracticePersona, 'id' | 'name' | 'difficulty' | 'published' | 'audience'>) {
  return { id: persona.id, name: persona.name, difficulty: persona.difficulty, published: persona.published, audience: persona.audience };
}

/**
 * What a sales agent sees (v2 §4.1): name, difficulty, the brief and the call
 * length. Never the scorecard, pass score or anything derived from a score.
 * Tolerates being passed straight to `Array.map` (a numeric second argument).
 */
export function serializePersonaForAgent(
  persona: Pick<PracticePersona, 'id' | 'name' | 'difficulty' | 'brief' | 'callCapSecs'>,
  opts?: { settings?: Pick<PracticeSettings, 'callCapSecs'>; practisedCount?: number; lastPractisedAt?: Date | string | null } | number,
) {
  const o = typeof opts === 'object' && opts !== null ? opts : {};
  const last = o.lastPractisedAt instanceof Date ? o.lastPractisedAt.toISOString() : (o.lastPractisedAt ?? null);
  return {
    id: persona.id,
    name: persona.name,
    difficulty: persona.difficulty,
    label: `${persona.name} (${DIFFICULTY_LABEL[persona.difficulty]})`,
    brief: readBrief(persona.brief),
    callCapSecs: o.settings ? effectiveCallCapSecs(persona, o.settings) : persona.callCapSecs,
    practisedCount: o.practisedCount ?? 0,
    lastPractisedAt: last,
  };
}
