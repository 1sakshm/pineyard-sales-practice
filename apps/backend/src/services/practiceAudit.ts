import type { Account, Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import type { ManagerScope } from './practiceAccess.js';

/**
 * Who changed what in a workspace's Sales Practice (v2 spec §8).
 *
 * One row per change, written beside the change and never instead of it: a
 * failure here is logged and swallowed, because an audit row that could stop a
 * lead saving a persona would make the trail the thing customers notice. The
 * table has no foreign keys — a row outlives every lead, agent and persona it
 * names — so nothing here can fail on a referent that has gone.
 *
 * The staff console holds one shared token, so a staff row names no person:
 * the label "Pineyard staff console" is the whole of what the request knows, the
 * same reason `SuperAdminAction` records a null actor for a grant.
 */

export const STAFF_ACTOR_LABEL = 'Pineyard staff console';
const SYSTEM_ACTOR_LABEL = 'Pineyard';

export type PracticeActor =
  | { type: 'STAFF' }
  | { type: 'SYSTEM' }
  | { type: 'LEAD' | 'SUPER_ADMIN' | 'AGENT'; accountId: string; email: string };

/** Every action name the trail records (§8). A string column, so this is documentation plus a typo guard. */
export type PracticeAuditAction =
  | 'STATUS_CHANGED'
  | 'SETTINGS_UPDATED'
  | 'LEAD_ADDED'
  | 'LEAD_REMOVED'
  | 'LEAD_RESTORED'
  | 'LEAD_PURGED'
  | 'LEAD_EMAIL_CHANGED'
  | 'LEAD_UPDATED'
  | 'LEAD_INVITE_RESENT'
  | 'AGENTS_ADDED'
  | 'AGENT_REMOVED'
  | 'AGENT_RESTORED'
  | 'AGENTS_MOVED'
  | 'AGENT_ERASED'
  | 'AGENTS_NUDGED'
  | 'PERSONA_CREATED'
  | 'PERSONA_UPDATED'
  | 'PERSONA_PUBLISHED'
  | 'PERSONA_UNPUBLISHED'
  | 'PERSONA_DELETED'
  | 'SCORE_OVERRIDDEN'
  | 'OVERRIDE_REVERTED'
  | 'CALL_REVIEWED'
  | 'ASSIGNMENT_CREATED'
  | 'ASSIGNMENT_UPDATED'
  | 'ASSIGNMENT_CANCELLED'
  | 'RESCORE_BACKFILL'
  | 'RESCORE_UNSCORED'
  | 'START_REFUSED_CREDITS';

export const STAFF_ACTOR: PracticeActor = { type: 'STAFF' };
export const SYSTEM_ACTOR: PracticeActor = { type: 'SYSTEM' };

/** The actor a lead-route request records: the lead, or a super admin acting in someone's workspace. */
export function actorFromScope(account: Pick<Account, 'id' | 'email'>, scope: Pick<ManagerScope, 'kind'>): PracticeActor {
  return { type: scope.kind === 'lead' ? 'LEAD' : 'SUPER_ADMIN', accountId: account.id, email: account.email };
}

function labelOf(actor: PracticeActor): { actorType: string; actorAccountId: string | null; actorLabel: string } {
  switch (actor.type) {
    case 'STAFF':
      return { actorType: 'STAFF', actorAccountId: null, actorLabel: STAFF_ACTOR_LABEL };
    case 'SYSTEM':
      return { actorType: 'SYSTEM', actorAccountId: null, actorLabel: SYSTEM_ACTOR_LABEL };
    default:
      return { actorType: actor.type, actorAccountId: actor.accountId, actorLabel: actor.email };
  }
}

export interface PracticeAuditEntry {
  workspaceId: string;
  actor: PracticeActor;
  action: PracticeAuditAction | string;
  targetType?: string;
  targetId?: string;
  details?: Record<string, unknown>;
}

/** Never throws. Logs by action and workspace only — `details` may carry an address. */
export async function recordPracticeAudit(e: PracticeAuditEntry): Promise<void> {
  try {
    await prisma.practiceAuditLog.create({
      data: {
        workspaceId: e.workspaceId,
        ...labelOf(e.actor),
        action: e.action,
        targetType: e.targetType ?? null,
        targetId: e.targetId ?? null,
        ...(e.details ? { details: toJson(e.details) } : {}),
      },
    });
  } catch (err) {
    console.error('[practice] audit write failed', {
      action: e.action,
      workspaceId: e.workspaceId,
      code: err instanceof Error ? err.name : 'unknown',
    });
  }
}

/** JSON-safe: Dates to ISO strings, BigInts to strings, undefined dropped. */
function toJson(details: Record<string, unknown>): Prisma.InputJsonValue {
  return JSON.parse(
    JSON.stringify(details, (_key, value) => (typeof value === 'bigint' ? value.toString() : value)),
  ) as Prisma.InputJsonValue;
}

export const AUDIT_PAGE_MAX = 100;

/**
 * Newest first, keyset on (createdAt, id) so a page is stable while rows are
 * being written. The cursor is the last row's id; a cursor naming another
 * workspace's row (or nothing) starts from the top rather than leaking order.
 */
export async function listPracticeAudit(workspaceId: string, opts: { cursor?: string | null; limit: number }) {
  const limit = Math.min(Math.max(1, opts.limit), AUDIT_PAGE_MAX);
  const anchor = opts.cursor
    ? await prisma.practiceAuditLog.findFirst({ where: { id: opts.cursor, workspaceId }, select: { id: true, createdAt: true } })
    : null;
  const rows = await prisma.practiceAuditLog.findMany({
    where: {
      workspaceId,
      ...(anchor
        ? { OR: [{ createdAt: { lt: anchor.createdAt } }, { createdAt: anchor.createdAt, id: { lt: anchor.id } }] }
        : {}),
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: limit + 1,
  });
  const page = rows.slice(0, limit);
  return {
    items: page.map((r) => ({
      id: r.id,
      actor_type: r.actorType,
      actor_label: r.actorLabel,
      action: r.action,
      target_type: r.targetType,
      target_id: r.targetId,
      details: (r.details ?? null) as Record<string, unknown> | null,
      created_at: r.createdAt.toISOString(),
    })),
    next_cursor: rows.length > limit ? (page.at(-1)?.id ?? null) : null,
  };
}
