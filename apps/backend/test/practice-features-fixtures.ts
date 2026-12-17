import type { Account, PracticeAgent, PracticePersona, PracticeSession, SalesLead, Workspace } from '@prisma/client';
import { prisma } from '../src/lib/prisma.js';
import { makeWorkspace } from './helpers.js';

/**
 * Database fixtures for the be-features practice suites (review, assignments,
 * nudges, recording, staff). Rows are written directly rather than through the
 * persona and call APIs, so these suites test their own routes and nothing
 * upstream of them.
 */

let seq = 0;
const next = () => `${Date.now().toString(36)}${(++seq).toString(36)}`;

export async function practiceWorkspace(name = 'Acme Sales', status: 'OFF' | 'SETUP' | 'LIVE' = 'LIVE') {
  const owner = await prisma.account.create({
    data: { clerkUserId: `user_owner_${next()}`, email: `owner-${next()}@pineyard.test`, name: 'owner', credits: 1_000_000n },
  });
  const workspace = await makeWorkspace(owner, name);
  if (status !== 'OFF') {
    await prisma.practiceSettings.create({ data: { workspaceId: workspace.id, status, enabled: true } });
  }
  return { owner, workspace };
}

export async function lead(workspace: Workspace, email: string, data: Partial<SalesLead> = {}): Promise<SalesLead> {
  return prisma.salesLead.create({ data: { workspaceId: workspace.id, email, createdBy: 'test', ...data } });
}

export async function rep(
  workspace: Workspace,
  email: string,
  leadId: string | null,
  data: Partial<PracticeAgent> = {},
): Promise<PracticeAgent> {
  return prisma.practiceAgent.create({
    data: {
      workspaceId: workspace.id,
      email,
      leadId,
      status: 'ACTIVE',
      joinedAt: new Date(),
      addedByAccountId: 'test',
      ...data,
    },
  });
}

export const CRITERIA = [
  { key: 'budget', question: 'Did the agent ask about budget?', type: 'yes_no', weight: 2, fatal: false },
  { key: 'objection', question: 'How well was the price objection handled?', type: 'scale_0_10', weight: 2, fatal: false },
  {
    key: 'referral',
    question: 'Did the agent ask for a referral?',
    type: 'yes_no',
    weight: 1,
    fatal: false,
    appliesWhen: 'the customer agreed to buy',
  },
];

export async function persona(workspace: Workspace, owner: Account, data: Partial<PracticePersona> = {}): Promise<PracticePersona> {
  const agent = await prisma.agent.create({
    data: { externalId: `ext_persona_${next()}`, workspaceId: workspace.id, name: 'Manoj', status: 'active' },
  });
  return prisma.practicePersona.create({
    data: {
      workspaceId: workspace.id,
      agentId: agent.id,
      name: 'Manoj',
      difficulty: 'HARD',
      criteria: CRITERIA,
      passScore: 70,
      published: true,
      createdByAccountId: owner.id,
      ...(data as object),
    },
  });
}

/** Stored v2 answers: budget yes, objection 8, referral n/a. Scores 90: (2 + 0.8 x 2) / 4 applicable weight. */
export function answers(over: Partial<Record<'budget' | 'objection' | 'referral', 'yes' | 'no' | 'na' | number>> = {}) {
  const values = { budget: 'yes', objection: 8, referral: 'na', ...over } as const;
  return CRITERIA.map((c) => {
    const v = values[c.key as keyof typeof values];
    return {
      key: c.key,
      question: c.question,
      type: c.type,
      weight: c.weight,
      fatal: c.fatal,
      appliesWhen: c.appliesWhen ?? null,
      guidance: null,
      raw: v,
      aiAnswer: v,
      answer: v,
      evidence: { quote: 'What budget did you have in mind?', reason: 'Asked directly.' },
      override: null,
    };
  });
}

export interface CallInput {
  agent?: PracticeAgent | null;
  leadId?: string | null;
  status?: 'LIVE' | 'ENDED' | 'FAILED';
  scoreStatus?: 'PENDING' | 'SCORED' | 'TOO_SHORT' | 'FAILED';
  score?: number | null;
  passed?: boolean | null;
  startedAt?: Date;
  endedAt?: Date | null;
  durationSecs?: number | null;
  isLeadTest?: boolean;
  upstreamSessionId?: string | null;
  needsReview?: boolean;
  reviewReasons?: string[];
  answersJson?: unknown;
  contentPrunedAt?: Date | null;
  endReason?: string | null;
  scoredAt?: Date | null;
}

export async function call(workspace: Workspace, p: PracticePersona, input: CallInput = {}): Promise<PracticeSession> {
  const startedAt = input.startedAt ?? new Date(Date.now() - 10 * 60_000);
  const status = input.status ?? 'ENDED';
  const scoreStatus = input.scoreStatus ?? 'SCORED';
  const scored = scoreStatus === 'SCORED';
  const ts = await prisma.testSession.create({
    data: {
      workspaceId: workspace.id,
      accountId: workspace.ownerAccountId,
      agentId: p.agentId,
      startedByAccountId: workspace.ownerAccountId,
      source: 'PRACTICE',
      status: status === 'LIVE' ? 'ACTIVE' : 'COMPLETED',
      upstreamSessionId: input.upstreamSessionId === undefined ? `sess_${next()}` : input.upstreamSessionId,
      startedAt,
      ...(status === 'LIVE' ? {} : { durationSecs: input.durationSecs ?? 300, billedSecs: input.durationSecs ?? 300, costCredits: 100_000n, chargedAt: new Date() }),
    },
  });
  return prisma.practiceSession.create({
    data: {
      workspaceId: workspace.id,
      practiceAgentId: input.isLeadTest ? null : (input.agent?.id ?? null),
      leadId: input.leadId === undefined ? (input.agent?.leadId ?? null) : input.leadId,
      personaId: p.id,
      personaName: p.name,
      difficulty: p.difficulty,
      testSessionId: ts.id,
      status,
      startedAt,
      endedAt: input.endedAt === undefined ? (status === 'LIVE' ? null : new Date(startedAt.getTime() + 300_000)) : input.endedAt,
      endReason: input.endReason ?? (status === 'LIVE' ? null : 'REP'),
      durationSecs: status === 'LIVE' ? null : input.durationSecs === undefined ? 300 : input.durationSecs,
      scoreStatus,
      score: input.score === undefined ? (scored ? 90 : null) : input.score,
      passed: input.passed === undefined ? (scored ? true : null) : input.passed,
      aiScore: scored ? (input.score ?? 90) : null,
      aiPassed: scored ? (input.passed ?? true) : null,
      answers: (input.answersJson ?? (scored ? answers() : undefined)) as never,
      scorecard: { criteria: CRITERIA, passScore: p.passScore },
      scorecardVersion: p.scorecardVersion,
      passScore: p.passScore,
      scoredAt: input.scoredAt === undefined ? (scored ? new Date(startedAt.getTime() + 360_000) : null) : input.scoredAt,
      isLeadTest: input.isLeadTest ?? false,
      scoringRulesVersion: 2,
      needsReview: input.needsReview ?? false,
      reviewReasons: input.reviewReasons ?? [],
      contentPrunedAt: input.contentPrunedAt ?? null,
    },
  });
}
