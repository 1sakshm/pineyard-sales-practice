import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { Workspace } from '@prisma/client';
import { createApp } from '../src/app.js';
import { prisma } from '../src/lib/prisma.js';
import { generateApiKey } from '../src/lib/apiKeys.js';
import { truncateAll } from './setup.js';
import { makeAccount, makeWorkspace } from './helpers.js';

/**
 * API-key authentication on the public API.
 *
 * The property everything here protects: every way a key can be wrong — absent,
 * malformed, unknown, revoked, or belonging to a deleted workspace — gets the
 * same answer, so a caller learns nothing about which keys once existed.
 */

const app = createApp();

beforeEach(async () => {
  await truncateAll();
});

async function keyFor(workspace: Workspace, extra: { revokedAt?: Date } = {}) {
  const { key, keyHash, lastFour } = generateApiKey();
  const row = await prisma.apiKey.create({
    data: {
      workspaceId: workspace.id,
      name: 'Integration',
      keyHash,
      lastFour,
      createdByAccountId: workspace.ownerAccountId,
      ...extra,
    },
  });
  return { key, row };
}

async function setup() {
  const alice = await makeAccount('alice');
  const ws = await makeWorkspace(alice, 'A Co');
  return { alice, ws };
}

function list(authorization?: string) {
  const req = request(app).get('/api/v1/campaigns');
  return authorization === undefined ? req : req.set('Authorization', authorization);
}

const INVALID = {
  success: false,
  error: { code: 'INVALID_API_KEY', message: 'Missing or invalid API key.' },
};

describe('public api key auth', () => {
  it('rejects a request with no Authorization header', async () => {
    const res = await list();

    expect(res.status).toBe(401);
    expect(res.body).toEqual(INVALID);
  });

  it('rejects a bearer value that is not shaped like a key, identically', async () => {
    const res = await list('Bearer not-a-key');

    expect(res.status).toBe(401);
    expect(res.body).toEqual(INVALID);
  });

  it('rejects a well-shaped key that does not exist, identically', async () => {
    const res = await list(`Bearer ${generateApiKey().key}`);

    expect(res.status).toBe(401);
    expect(res.body).toEqual(INVALID);
  });

  it('rejects a revoked key, identically', async () => {
    const { ws } = await setup();
    const { key } = await keyFor(ws, { revokedAt: new Date() });

    const res = await list(`Bearer ${key}`);

    expect(res.status).toBe(401);
    expect(res.body).toEqual(INVALID);
  });

  it("rejects a key whose workspace has been deleted, identically", async () => {
    const { ws } = await setup();
    const { key } = await keyFor(ws);
    await prisma.workspace.update({ where: { id: ws.id }, data: { deletedAt: new Date() } });

    const res = await list(`Bearer ${key}`);

    expect(res.status).toBe(401);
    expect(res.body).toEqual(INVALID);
  });

  it('accepts a good key with no Clerk session, scoped to its workspace', async () => {
    const { alice, ws } = await setup();
    const other = await makeWorkspace(alice, 'B Co');
    const { key } = await keyFor(ws);
    const mine = await prisma.campaign.create({ data: { workspaceId: ws.id, name: 'Mine' } });
    await prisma.campaign.create({ data: { workspaceId: other.id, name: 'Theirs' } });

    // Only the Bearer key — no X-Test-Clerk-User identity header.
    const res = await list(`Bearer ${key}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.campaigns.map((c: { id: string }) => c.id)).toEqual([mine.id]);
  });

  it("answers a path it does not serve with the API's own 404, not the session side's", async () => {
    const { ws } = await setup();
    const { key } = await keyFor(ws);

    const res = await request(app).get('/api/v1/no-such-thing').set('Authorization', `Bearer ${key}`);

    // A key-authenticated request that no public route claims must stop at
    // the public router. Falling through would carry a request with a
    // workspace and no account into the Clerk-side mounts, and end in
    // Express's HTML page — which an integration cannot even parse.
    expect(res.status).toBe(404);
    expect(res.headers['content-type']).toMatch(/application\/json/);
    expect(res.body).toEqual({
      success: false,
      error: { code: 'NOT_FOUND', message: 'No such endpoint.' },
    });
  });

  it('reads the Bearer scheme case-insensitively, as RFC 7235 says', async () => {
    const { ws } = await setup();
    const { key } = await keyFor(ws);

    expect((await list(`bearer ${key}`)).status).toBe(200);
    expect((await list(`BEARER ${key}`)).status).toBe(200);
    // The scheme still has to be the scheme: not a prefix of another word.
    expect((await list(`Bearerx ${key}`)).status).toBe(401);
    expect((await list(`Basic ${key}`)).status).toBe(401);
  });

  it('stamps lastUsedAt on first use, and not again within a minute', async () => {
    const { ws } = await setup();
    const { key, row } = await keyFor(ws);
    expect(row.lastUsedAt).toBeNull();

    expect((await list(`Bearer ${key}`)).status).toBe(200);

    // Fire-and-forget in the middleware, so the stamp may land after the response.
    const first = await vi.waitFor(async () => {
      const r = await prisma.apiKey.findUniqueOrThrow({ where: { id: row.id } });
      expect(r.lastUsedAt).not.toBeNull();
      return r.lastUsedAt!;
    });

    expect((await list(`Bearer ${key}`)).status).toBe(200);
    // Give a second stamp, were there to be one, the time to land.
    await new Promise((resolve) => setTimeout(resolve, 100));

    const after = await prisma.apiKey.findUniqueOrThrow({ where: { id: row.id } });
    expect(after.lastUsedAt!.getTime()).toBe(first.getTime());
  });
});

/**
 * The per-address cap in front of the key check is two budgets, and only the
 * failure budget is tight: one integration platform's egress address carries
 * many customers' traffic, and a cap that counted their accepted requests
 * let any one of them 429 the rest.
 */
describe('public api rate limit', () => {
  it('turns one address away after too many rejected keys, ahead of the key check', async () => {
    // A fresh app, so the window is this case's own.
    const fresh = createApp();
    // Sixty rejections are spent; the limiter learns each on the way out, so
    // the sixty-first request is the first it can refuse.
    for (let i = 0; i < 60; i += 1) {
      const res = await request(fresh).get('/api/v1/campaigns').set('Authorization', 'Bearer x');
      expect(res.status).toBe(401);
    }

    const blocked = await request(fresh).get('/api/v1/campaigns').set('Authorization', 'Bearer x');

    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('RATE_LIMITED');
  });

  it('does not spend the failure budget on requests a key gets accepted', async () => {
    const fresh = createApp();
    const { ws } = await setup();
    const { key } = await keyFor(ws);

    // More accepted requests from one address than the failure budget allows
    // failures, and none of them may count against it.
    for (let i = 0; i < 70; i += 1) {
      const res = await request(fresh).get('/api/v1/campaigns').set('Authorization', `Bearer ${key}`);
      expect(res.status).toBe(200);
    }
  });
});
