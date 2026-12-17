import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { Account, PracticeSettings } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { ApiError } from '../lib/errors.js';
import { accountOf, requireAuth } from './auth.js';
import { createRateLimiter } from './rateLimit.js';
import { recordSuperAdminAction } from './workspace.js';
import { managerScope, practiceOpenForLeads, practiceStatusOf, type ManagerScope } from '../services/practiceAccess.js';

/**
 * The one gate in front of every lead / super-admin Sales Practice route
 * (`/api/workspaces/:workspaceId/practice/*`). See
 * docs/plans/2026-11-24-sales-practice-v2.md §1.
 *
 * Order matters and is the fix for S12/S23: **authorization first, then a
 * limiter keyed on the caller's account AND the workspace.** The v1 limiters
 * ran before the gate and were keyed on the workspace alone, so any signed-in
 * Clerk user could spend a workspace's budget and lock its leads out — and one
 * lead's polling page could lock out every other lead.
 *
 * The gate also:
 * - records every super-admin non-GET in `SuperAdminAction` exactly as
 *   `requireMembership` does (S14), on `res.once('close')` plus the catch-up
 *   for a response already destroyed;
 * - stamps `SalesLead.lastSeenAt`, at most every 5 minutes;
 * - links the lead row to the account and stamps `linkedAt` (`managerScope`).
 */

export interface PracticeRequestContext {
  account: Account;
  workspaceId: string;
  scope: ManagerScope;
  settings: PracticeSettings;
  /** OFF never gets past the gate. */
  status: 'SETUP' | 'LIVE';
}

const LAST_SEEN_EVERY_MS = 5 * 60_000;

/** Attached to the request as `req.practice` by the gate; read with `practiceOf`. */
export function practiceOf(req: Request): PracticeRequestContext {
  const ctx = req.practice;
  if (!ctx) throw new Error('practiceGate must run before this handler');
  return ctx;
}

export interface PracticeGateOptions {
  /**
   * Admit a VIEWER (read-only SalesLead). Only the read gates set it, and even
   * then only for GET/HEAD: every practiceWrite/practiceHeavy route — and any
   * other method — answers a viewer 403 before its handler runs.
   */
  allowViewer?: boolean;
}

const READ_METHODS = new Set(['GET', 'HEAD']);

export function practiceGate(opts: PracticeGateOptions = {}): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    void (async () => {
      const account = accountOf(req);
      const workspaceId = String(req.params.workspaceId);
      const workspace = await prisma.workspace.findFirst({
        where: { id: workspaceId, deletedAt: null },
        include: { practiceSettings: true },
      });
      // The same refusal a non-member gets, so a deleted or unknown workspace
      // reveals nothing (the isolation sweep in workspace-delete.test.ts).
      if (!workspace) throw new ApiError(403, 'FORBIDDEN', 'You do not have access to this workspace.');
      const scope = await managerScope(account, workspaceId);
      if (!practiceOpenForLeads(workspace.practiceSettings)) {
        throw new ApiError(404, 'PRACTICE_NOT_ENABLED', "Sales Practice isn't turned on for this workspace.");
      }
      if (scope.kind === 'viewer' && !(opts.allowViewer && READ_METHODS.has(req.method))) {
        throw new ApiError(403, 'FORBIDDEN', 'You have view-only access to Sales Practice here.');
      }
      const settings = workspace.practiceSettings!;
      req.practice = {
        account,
        workspaceId,
        scope,
        settings,
        status: practiceStatusOf(settings) as 'SETUP' | 'LIVE',
      };

      if (scope.kind === 'super_admin') recordSuperAdminWrite(req, res, account.id, workspaceId);
      if (scope.kind === 'lead' || scope.kind === 'viewer') stampLastSeen(scope);
      next();
    })().catch(next);
  };
}

function stampLastSeen(scope: Extract<ManagerScope, { kind: 'lead' | 'viewer' }>): void {
  const now = new Date();
  const last = scope.lead.lastSeenAt;
  if (last && now.getTime() - last.getTime() < LAST_SEEN_EVERY_MS) return;
  void prisma.salesLead
    .updateMany({
      where: { id: scope.lead.id, OR: [{ lastSeenAt: null }, { lastSeenAt: { lt: new Date(now.getTime() - LAST_SEEN_EVERY_MS) } }] },
      data: { lastSeenAt: now },
    })
    .catch(() => undefined);
}

/** The same recorder `requireMembership` uses for the super-admin bypass (S14). */
function recordSuperAdminWrite(req: Request, res: Response, accountId: string, workspaceId: string): void {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return;
  const path = req.originalUrl.split('?')[0]!;
  let recorded = false;
  const record = () => {
    if (recorded) return;
    recorded = true;
    recordSuperAdminAction({
      accountId,
      workspaceId,
      method: req.method,
      path,
      status: res.writableFinished ? res.statusCode : 499,
    });
  };
  res.once('close', record);
  // The close we were too late for: everything above is awaited, and `once`
  // does not replay an event that already fired (see middleware/workspace.ts).
  if (res.destroyed) record();
}

/** Keyed on who is asking AND where, after the gate (S12/S23). */
function keyOf(kind: string) {
  return (req: Request) => `practice:${kind}:${req.account?.id ?? req.ip}:${String(req.params.workspaceId)}`;
}

const readLimiter = createRateLimiter({ limit: 240, windowMs: 60_000, keyOf: keyOf('read') });
const writeLimiter = createRateLimiter({ limit: 120, windowMs: 60_000, keyOf: keyOf('write') });
const heavyLimiter = createRateLimiter({ limit: 10, windowMs: 60_000, keyOf: keyOf('heavy') });

export const practiceRead: RequestHandler[] = [requireAuth, practiceGate({ allowViewer: true }), readLimiter];
export const practiceWrite: RequestHandler[] = [requireAuth, practiceGate(), writeLimiter];
export const practiceHeavy: RequestHandler[] = [requireAuth, practiceGate(), heavyLimiter];
