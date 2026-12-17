import { z } from 'zod';
import type { PracticeSettings } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { ApiError } from '../lib/errors.js';
import { actorFromScope, recordPracticeAudit } from './practiceAudit.js';
import { syncPersonaCallCaps, type PersonaActor } from './practicePersonas.js';

/**
 * The lead's Settings tab ("Lead Settings tab", PRD B7/C15; v2 §5.1).
 *
 * A lead or super admin may set the call length agents get (within the
 * maximum Pineyard staff set), the default pass score new personas start with, and
 * a weekly call goal agents see as motivation (score-free). Everything else —
 * status, live lines, daily limit, seats, retention — stays with Pineyard staff.
 */

const CAP_MIN_SECS = 120;

export const leadSettingsSchema = z
  .object({
    callCapSecs: z
      .number()
      .int()
      .min(CAP_MIN_SECS)
      .refine((n) => n % 60 === 0, 'must be a whole number of minutes'),
    defaultPassScore: z.number().int().min(0).max(100),
    weeklyGoalCalls: z.number().int().min(1).max(100).nullable(),
  })
  .partial()
  .strict();

export type LeadSettingsInput = z.infer<typeof leadSettingsSchema>;

/** `PracticeSettingsView` (v2 §5.1): camelCase, what /context also carries. */
export function serializeSettingsView(s: PracticeSettings) {
  return {
    liveCallCap: s.liveCallCap,
    dailyLimit: s.dailyLimit,
    callCapSecs: s.callCapSecs,
    maxCallCapSecs: s.maxCallCapSecs,
    defaultPassScore: s.defaultPassScore,
    seatLimit: s.seatLimit,
    weeklyGoalCalls: s.weeklyGoalCalls,
    retentionDays: s.retentionDays,
  };
}

const minutes = (secs: number) => `${Math.floor(secs / 60)} minute${secs === 60 ? '' : 's'}`;

export async function updateLeadSettings(actor: PersonaActor, body: LeadSettingsInput) {
  const { workspaceId } = actor;
  const { before, after } = await prisma.$transaction(async (tx) => {
    // The staff PATCH writes the same row; lock it so the ceiling we check is the one we write under.
    await tx.$queryRaw`SELECT "workspaceId" FROM "PracticeSettings" WHERE "workspaceId" = ${workspaceId} FOR UPDATE`;
    const current = await tx.practiceSettings.findUniqueOrThrow({ where: { workspaceId } });
    if (body.callCapSecs !== undefined && body.callCapSecs > current.maxCallCapSecs) {
      throw new ApiError(
        400,
        'VALIDATION_ERROR',
        `callCapSecs: calls can be at most ${minutes(current.maxCallCapSecs)} on this workspace. Ask Pineyard to raise the maximum.`,
      );
    }
    const next = await tx.practiceSettings.update({
      where: { workspaceId },
      data: {
        ...(body.callCapSecs !== undefined ? { callCapSecs: body.callCapSecs } : {}),
        ...(body.defaultPassScore !== undefined ? { defaultPassScore: body.defaultPassScore } : {}),
        ...(body.weeklyGoalCalls !== undefined ? { weeklyGoalCalls: body.weeklyGoalCalls } : {}),
      },
    });
    return { before: current, after: next };
  });

  const changed = (['callCapSecs', 'defaultPassScore', 'weeklyGoalCalls'] as const).filter((k) => before[k] !== after[k]);
  if (changed.length) {
    await recordPracticeAudit({
      workspaceId,
      actor: actorFromScope(actor.account, actor.scope),
      action: 'SETTINGS_UPDATED',
      targetType: 'SETTINGS',
      targetId: workspaceId,
      details: {
        before: Object.fromEntries(changed.map((k) => [k, before[k]])),
        after: Object.fromEntries(changed.map((k) => [k, after[k]])),
      },
    });
  }
  // S3: persona agents carry the cap on the platform too.
  if (before.callCapSecs !== after.callCapSecs) await syncPersonaCallCaps(workspaceId);
  return serializeSettingsView(after);
}
