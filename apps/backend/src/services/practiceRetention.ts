import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { env } from '../lib/env.js';

/**
 * S21: how long Sales Practice keeps what was SAID on a call.
 *
 * A call's content — the transcript, the raw extraction values, the evidence
 * quotes in its answers and the agent's flag note — is personal data about the
 * agent (and whatever they said about real customers). Scores are not, and the
 * reports are built on them, so pruning keeps every verdict, override, score
 * and duration and wipes only the content. `contentPrunedAt` says it happened;
 * the recording route refuses a pruned call.
 *
 * Two callers: agent erasure (`eraseAgent`, immediately) and the daily
 * retention pass (`PracticeSettings.retentionDays`, per workspace).
 */

const PASS_BATCH = 500;

/** Answers with every evidence quote removed; verdicts and overrides kept. */
export function stripEvidence(answers: unknown): Prisma.InputJsonValue | typeof Prisma.DbNull {
  if (!Array.isArray(answers)) return answers === null || answers === undefined ? Prisma.DbNull : (answers as Prisma.InputJsonValue);
  return answers.map((a) => {
    if (!a || typeof a !== 'object' || Array.isArray(a)) return a;
    const rec = { ...(a as Record<string, unknown>) };
    if ('evidence' in rec) rec.evidence = null;
    return rec;
  }) as Prisma.InputJsonValue;
}

/** Wipes the content of these sessions. Idempotent. */
export async function pruneSessionContent(ids: string[], now: Date = new Date()): Promise<number> {
  let pruned = 0;
  for (let i = 0; i < ids.length; i += PASS_BATCH) {
    const chunk = ids.slice(i, i + PASS_BATCH);
    const rows = await prisma.practiceSession.findMany({ where: { id: { in: chunk } }, select: { id: true, answers: true } });
    for (const row of rows) {
      await prisma.practiceSession.update({
        where: { id: row.id },
        data: {
          transcript: Prisma.DbNull,
          extracted: Prisma.DbNull,
          answers: stripEvidence(row.answers),
          repFlagNote: null,
          contentPrunedAt: now,
        },
      });
      pruned += 1;
    }
  }
  return pruned;
}

/**
 * The daily pass: for every workspace with `retentionDays`, prune the content
 * of calls that started before the cut-off and are not pruned yet. Live and
 * still-scoring calls are never touched. Bounded per pass; the next day's pass
 * carries on.
 */
export async function runPracticeRetention(now: Date = new Date(), limit = 5_000): Promise<{ workspaces: number; pruned: number }> {
  if (!env.practiceRetentionEnabled) return { workspaces: 0, pruned: 0 };
  return pruneExpiredContent(now, limit);
}

/** The pass itself, without the switch (tests call it directly). */
export async function pruneExpiredContent(now: Date = new Date(), limit = 5_000): Promise<{ workspaces: number; pruned: number }> {
  const settings = await prisma.practiceSettings.findMany({ where: { retentionDays: { not: null } }, select: { workspaceId: true, retentionDays: true } });
  let pruned = 0;
  let workspaces = 0;
  for (const s of settings) {
    if (pruned >= limit) break;
    const cutoff = new Date(now.getTime() - s.retentionDays! * 86_400_000);
    const due = await prisma.practiceSession.findMany({
      where: {
        workspaceId: s.workspaceId,
        startedAt: { lt: cutoff },
        contentPrunedAt: null,
        status: { not: 'LIVE' },
        scoreStatus: { not: 'PENDING' },
      },
      select: { id: true },
      orderBy: { startedAt: 'asc' },
      take: limit - pruned,
    });
    if (!due.length) continue;
    workspaces += 1;
    pruned += await pruneSessionContent(due.map((d) => d.id), now);
  }
  return { workspaces, pruned };
}
