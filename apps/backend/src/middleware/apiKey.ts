import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { prisma } from '../lib/prisma.js';
import { ApiError } from '../lib/errors.js';
import { hashApiKey, looksLikeApiKey } from '../lib/apiKeys.js';

const LAST_USED_RESOLUTION_MS = 60_000;

/**
 * Resolves `Authorization: Bearer pineyard_live_…` to one workspace and sets
 * `req.workspace`, so every workspace-scoped helper downstream — the campaign
 * lookup, the write limiter — works exactly as it does for a member.
 *
 * It sets no `req.account` and no `req.role`: nobody signed in, so anything
 * reaching for `accountOf` or `roleOf` behind this throws rather than acting
 * as some person. Keep public routes to workspace-scoped helpers.
 *
 * Missing, malformed, unknown, revoked, and a deleted workspace are one
 * answer: telling them apart would tell a guesser which keys once existed.
 */
export function requireApiKey(): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction) => {
    void (async () => {
      const header = req.header('authorization') ?? '';
      // The scheme is case-insensitive (RFC 7235), and HTTP clients and
      // integration tools do send `bearer`; the key itself is not.
      const match = /^bearer +(.*)$/i.exec(header);
      const key = match ? match[1]!.trim() : '';
      if (!looksLikeApiKey(key)) throw invalid();

      const row = await prisma.apiKey.findUnique({
        where: { keyHash: hashApiKey(key) },
        include: { workspace: true },
      });
      if (!row || row.revokedAt || row.workspace.deletedAt) throw invalid();

      // At most one write a minute per key; fire-and-forget, a missed stamp is cosmetic.
      const stale = new Date(Date.now() - LAST_USED_RESOLUTION_MS);
      void prisma.apiKey
        .updateMany({
          where: { id: row.id, OR: [{ lastUsedAt: null }, { lastUsedAt: { lt: stale } }] },
          data: { lastUsedAt: new Date() },
        })
        .catch(() => undefined);

      req.workspace = row.workspace;
      req.apiKeyId = row.id;
      next();
    })().catch(next);
  };
}

function invalid(): ApiError {
  return new ApiError(401, 'INVALID_API_KEY', 'Missing or invalid API key.');
}
