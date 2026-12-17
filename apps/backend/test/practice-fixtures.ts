import type { Account, PracticeAgent, PracticePersona, PracticeSession, Prisma, SalesLead, Workspace } from '@prisma/client';
import { prisma } from '../src/lib/prisma.js';
import { toInternalCredits } from '../src/lib/credits.js';
import { makeWorkspace } from './helpers.js';

/**
 * Sales Practice fixtures written straight to the database, so the be-security
 * suites (rep API, calls, team, isolation) do not depend on the persona editor
 * or the staff console routes another owner maintains.
 */

export const credits = (display: string) => toInternalCredits(display);

let seq = 0;
const next = () => `${Date.now().toString(36)}${(++seq).toString(36)}`;

/** The default tier a persona agent bills at: 2.00 credits a minute, 60 s pulses. */
export async function seedTier(): Promise<void> {
  await prisma.tier.create({
    data: { slug: 'va-pro', name: 'VA-PRO', defaultPriceCreditsPerMin: credits('2.00'), billingIncrementSecs: 60, isDefault: true },
  });
}

export async function seedOwner(handle = 'owner', balance = '100.00'): Promise<Account> {
  return prisma.account.create({
    data: { clerkUserId: `user_${handle}`, email: `${handle}@pineyard.test`, name: handle, credits: credits(balance) },
  });
}

export async function seedPracticeWorkspace(
  owner: Account,
  name: string,
  settings: Partial<Prisma.PracticeSettingsUncheckedCreateInput> = {},
): Promise<Workspace> {
  const workspace = await makeWorkspace(owner, name);
  const status = settings.status ?? 'LIVE';
  await prisma.practiceSettings.create({
    data: { workspaceId: workspace.id, enabled: status !== 'OFF', ...settings, status },
  });
  return workspace;
}

export async function seedLead(workspaceId: string, email: string, extra: Partial<Prisma.SalesLeadUncheckedCreateInput> = {}): Promise<SalesLead> {
  return prisma.salesLead.create({ data: { workspaceId, email, createdBy: 'Pineyard staff console', ...extra } });
}

export async function seedAgent(
  workspaceId: string,
  email: string,
  leadId: string | null,
  extra: Partial<Prisma.PracticeAgentUncheckedCreateInput> = {},
): Promise<PracticeAgent> {
  return prisma.practiceAgent.create({
    data: { workspaceId, email, leadId, addedByAccountId: 'seed', ...extra },
  });
}

export const CRITERIA = [
  { key: 'asked_budget', question: 'Did the agent ask about budget?', type: 'yes_no', weight: 2, fatal: false },
];

export async function seedPersona(
  workspaceId: string,
  createdByAccountId: string,
  opts: Partial<Prisma.PracticePersonaUncheckedCreateInput> = {},
): Promise<PracticePersona> {
  const agent = await prisma.agent.create({
    data: { externalId: `ext_persona_${next()}`, workspaceId, name: String(opts.name ?? 'Manoj'), status: 'active', voiceTierSlug: 'va-pro' },
  });
  return prisma.practicePersona.create({
    data: {
      workspaceId,
      agentId: agent.id,
      name: 'Manoj',
      difficulty: 'MEDIUM',
      criteria: CRITERIA,
      passScore: 70,
      published: true,
      createdByAccountId,
      extractionSetExternalId: `set_${next()}`,
      brief: { roleCompany: 'Ops manager, Acme', scenario: 'Uses spreadsheets', goal: 'Book a demo', opener: 'REP' },
      ...opts,
    },
  });
}

/** A finished (or live) practice call with its billing TestSession, written directly. */
export async function seedCall(
  persona: PracticePersona,
  agent: PracticeAgent | null,
  ownerAccountId: string,
  data: Partial<Prisma.PracticeSessionUncheckedCreateInput> = {},
  testSession: Partial<Prisma.TestSessionUncheckedCreateInput> = {},
): Promise<PracticeSession> {
  const ts = await prisma.testSession.create({
    data: {
      workspaceId: persona.workspaceId,
      accountId: ownerAccountId,
      agentId: persona.agentId,
      startedByAccountId: ownerAccountId,
      status: data.status === 'LIVE' ? 'ACTIVE' : 'COMPLETED',
      source: 'PRACTICE',
      upstreamSessionId: `sess_seed_${next()}`,
      ...(data.status === 'LIVE' ? {} : { chargedAt: new Date() }),
      ...testSession,
    },
  });
  return prisma.practiceSession.create({
    data: {
      workspaceId: persona.workspaceId,
      practiceAgentId: agent?.id ?? null,
      isLeadTest: agent === null,
      leadId: agent?.leadId ?? null,
      personaId: persona.id,
      personaName: persona.name,
      difficulty: persona.difficulty,
      testSessionId: ts.id,
      scorecard: CRITERIA,
      scorecardVersion: 1,
      passScore: 70,
      status: 'ENDED',
      endedAt: new Date(),
      durationSecs: 150,
      scoreStatus: 'SCORED',
      score: 80,
      passed: true,
      callCapSecs: 600,
      ...data,
    },
  });
}

/** Every key at any depth of a JSON value. */
export function deepKeys(value: unknown, into: Set<string> = new Set()): Set<string> {
  if (Array.isArray(value)) value.forEach((v) => deepKeys(v, into));
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      into.add(k);
      deepKeys(v, into);
    }
  }
  return into;
}

/** Keys that would leak a score, a verdict, or what was said to a rep (simulator rule 1). */
export const SCORE_KEYS = [
  'score',
  'passed',
  'passScore',
  'answers',
  'scorecard',
  'criteria',
  'transcript',
  'extracted',
  'feedback',
  'needsReview',
  'reviewReasons',
  'aiScore',
  'aiPassed',
  'coveragePct',
  'fatalFailed',
  'targetPasses',
  'targetScore',
  'completedAt',
  'evidence',
  'delivery',
];
