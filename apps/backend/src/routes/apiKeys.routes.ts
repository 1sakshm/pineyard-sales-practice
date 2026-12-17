import { Router } from 'express';
import { z } from 'zod';
import { accountOf, requireAuth } from '../middleware/auth.js';
import { requireMembership, workspaceOf } from '../middleware/workspace.js';
import { ApiError, asyncHandler } from '../lib/errors.js';
import { env } from '../lib/env.js';
import { prisma } from '../lib/prisma.js';
import { parseBody } from '../lib/validate.js';
import { generateApiKey } from '../lib/apiKeys.js';
import { writeLimiter } from '../lib/writeLimiter.js';

/**
 * Workspace API keys, managed from the dashboard.
 *
 * ADMIN only on every route, reads included: a key is a credential that acts
 * for the whole workspace, and handing them out is management in the same
 * sense as members and billing. A MEMBER has no use for even the list.
 */
export const apiKeyRoutes: Router = Router();

const createSchema = z.object({ name: z.string().trim().min(1).max(100) });

const withCreator = { createdBy: { select: { email: true } } } as const;

/** An allow-list, like every other projection here — so `keyHash` can never leak. */
function serializeApiKey(row: {
  id: string;
  name: string;
  lastFour: string;
  createdAt: Date;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
  createdBy: { email: string };
}) {
  return {
    id: row.id,
    name: row.name,
    lastFour: row.lastFour,
    createdBy: row.createdBy.email,
    createdAt: row.createdAt,
    lastUsedAt: row.lastUsedAt,
    revokedAt: row.revokedAt,
  };
}

apiKeyRoutes.get(
  '/:workspaceId/api-keys',
  requireAuth,
  requireMembership('ADMIN'),
  asyncHandler(async (req, res) => {
    const workspace = workspaceOf(req);

    // Revoked keys stay listed: they are the record of what once had access.
    const keys = await prisma.apiKey.findMany({
      where: { workspaceId: workspace.id },
      include: withCreator,
      // `id` breaks ties between keys minted in the same millisecond.
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });

    // The address an integration calls, for the page's example: the
    // dashboard's own API base can be a proxy path that does nothing pasted
    // into a terminal. Null when this deployment has none configured.
    res.json({
      success: true,
      data: { keys: keys.map(serializeApiKey), publicApiUrl: env.publicApiUrl || null },
    });
  }),
);

apiKeyRoutes.post(
  '/:workspaceId/api-keys',
  requireAuth,
  requireMembership('ADMIN'),
  writeLimiter,
  asyncHandler(async (req, res) => {
    const workspace = workspaceOf(req);
    const account = accountOf(req);
    const { name } = parseBody(createSchema, req.body);

    const { key, keyHash, lastFour } = generateApiKey();
    const created = await prisma.apiKey.create({
      data: {
        workspaceId: workspace.id,
        name,
        keyHash,
        lastFour,
        createdByAccountId: account.id,
      },
      include: withCreator,
    });

    // The only response that ever carries the key. It is not stored, so a
    // caller who loses it mints another rather than asking for this one back.
    res.status(201).json({ success: true, data: { ...serializeApiKey(created), key } });
  }),
);

apiKeyRoutes.delete(
  '/:workspaceId/api-keys/:keyId',
  requireAuth,
  requireMembership('ADMIN'),
  writeLimiter,
  asyncHandler(async (req, res) => {
    const workspace = workspaceOf(req);

    // Scoped by workspace, so an id from elsewhere reads as missing, not forbidden.
    const apiKey = await prisma.apiKey.findFirst({
      where: { id: req.params.keyId, workspaceId: workspace.id },
    });

    if (!apiKey) {
      throw new ApiError(404, 'NOT_FOUND', 'API key not found.');
    }

    // Idempotent, and the first revocation's time is the one kept: a retried
    // request must not move the moment the key stopped working.
    if (!apiKey.revokedAt) {
      await prisma.apiKey.updateMany({
        where: { id: apiKey.id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }

    res.json({ success: true, data: { revoked: true } });
  }),
);
