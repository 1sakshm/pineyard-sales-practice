import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { prisma } from '../src/lib/prisma.js';
import { env } from '../src/lib/env.js';
import { hashApiKey } from '../src/lib/apiKeys.js';
import { truncateAll } from './setup.js';
import { addMember, as, makeAccount, makeWorkspace } from './helpers.js';

/**
 * Managing a workspace's API keys from the dashboard.
 *
 * The property everything here protects: the key itself is returned exactly
 * once, by the create call, and is never stored or echoed again — only its
 * hash is kept, and not even that ever leaves the server.
 */

const app = createApp();
const ALICE = as('user_alice', 'alice@pineyard.test');
const BOB = as('user_bob', 'bob@pineyard.test');

beforeEach(async () => {
  await truncateAll();
});

async function setup() {
  const alice = await makeAccount('alice');
  const ws = await makeWorkspace(alice, 'A Co');
  return { alice, ws };
}

async function create(workspaceId: string, name = 'Zapier') {
  return request(app)
    .post(`/api/workspaces/${workspaceId}/api-keys`)
    .set(...ALICE)
    .send({ name });
}

describe('workspace api keys', () => {
  it('creates a key, returns it once and stores only its hash', async () => {
    const { ws } = await setup();

    const res = await create(ws.id);

    expect(res.status).toBe(201);
    const key: string = res.body.data.key;
    expect(key.startsWith('pineyard_live_')).toBe(true);
    expect(res.body.data.name).toBe('Zapier');
    expect(res.body.data.lastFour).toBe(key.slice(-4));
    expect(res.body.data.keyHash).toBeUndefined();

    const row = await prisma.apiKey.findUniqueOrThrow({ where: { id: res.body.data.id } });
    expect(row.keyHash).toBe(hashApiKey(key));
    expect(row.workspaceId).toBe(ws.id);
    for (const value of Object.values(row)) {
      if (typeof value === 'string') expect(value).not.toContain(key);
    }
  });

  it('lists keys without the key or its hash', async () => {
    const { ws } = await setup();
    const created = await create(ws.id);
    const key: string = created.body.data.key;
    const row = await prisma.apiKey.findUniqueOrThrow({ where: { id: created.body.data.id } });

    const res = await request(app).get(`/api/workspaces/${ws.id}/api-keys`).set(...ALICE);

    expect(res.status).toBe(200);
    expect(res.body.data.keys).toHaveLength(1);
    const listed = res.body.data.keys[0];
    expect(listed).toMatchObject({
      id: row.id,
      name: 'Zapier',
      lastFour: key.slice(-4),
      createdBy: 'alice@pineyard.test',
      lastUsedAt: null,
      revokedAt: null,
    });
    expect(new Date(listed.createdAt).getTime()).toBe(row.createdAt.getTime());
    expect(listed).not.toHaveProperty('key');
    expect(listed).not.toHaveProperty('keyHash');
    const body = JSON.stringify(res.body);
    expect(body).not.toContain(key);
    expect(body).not.toContain(row.keyHash);
  });

  // The dashboard's own API base is a proxy path in production, so an example
  // built from it does nothing when pasted. The list carries the address an
  // integration actually calls — the one the secret URL is built on.
  it('answers the public API address with the list, or null when none is set', async () => {
    const { ws } = await setup();

    const saved = env.publicApiUrl;
    try {
      env.publicApiUrl = 'https://api.example.test';
      const res = await request(app).get(`/api/workspaces/${ws.id}/api-keys`).set(...ALICE);
      expect(res.body.data.publicApiUrl).toBe('https://api.example.test');

      env.publicApiUrl = '';
      const unset = await request(app).get(`/api/workspaces/${ws.id}/api-keys`).set(...ALICE);
      expect(unset.body.data.publicApiUrl).toBeNull();
    } finally {
      env.publicApiUrl = saved;
    }
  });

  it('lists newest first and only this workspace', async () => {
    const { alice, ws } = await setup();
    const other = await makeWorkspace(alice, 'B Co');
    await create(ws.id, 'first');
    await create(other.id, 'elsewhere');
    await create(ws.id, 'second');

    const res = await request(app).get(`/api/workspaces/${ws.id}/api-keys`).set(...ALICE);

    expect(res.body.data.keys.map((k: { name: string }) => k.name)).toEqual(['second', 'first']);
  });

  it('refuses a MEMBER on every route', async () => {
    const { ws } = await setup();
    const bob = await makeAccount('bob');
    await addMember(ws, bob, 'MEMBER');
    const created = await create(ws.id);

    const list = await request(app).get(`/api/workspaces/${ws.id}/api-keys`).set(...BOB);
    const post = await request(app)
      .post(`/api/workspaces/${ws.id}/api-keys`)
      .set(...BOB)
      .send({ name: 'Mine' });
    const del = await request(app)
      .delete(`/api/workspaces/${ws.id}/api-keys/${created.body.data.id}`)
      .set(...BOB);

    expect([list.status, post.status, del.status]).toEqual([403, 403, 403]);
    expect(await prisma.apiKey.count()).toBe(1);
    const row = await prisma.apiKey.findUniqueOrThrow({ where: { id: created.body.data.id } });
    expect(row.revokedAt).toBeNull();
  });

  it('revokes a key, and revoking again changes nothing', async () => {
    const { ws } = await setup();
    const created = await create(ws.id);
    const url = `/api/workspaces/${ws.id}/api-keys/${created.body.data.id}`;

    const first = await request(app).delete(url).set(...ALICE);
    expect(first.status).toBe(200);
    expect(first.body.data.revoked).toBe(true);
    const revoked = await prisma.apiKey.findUniqueOrThrow({ where: { id: created.body.data.id } });
    expect(revoked.revokedAt).not.toBeNull();

    const second = await request(app).delete(url).set(...ALICE);
    expect(second.status).toBe(200);
    const again = await prisma.apiKey.findUniqueOrThrow({ where: { id: created.body.data.id } });
    expect(again.revokedAt?.getTime()).toBe(revoked.revokedAt?.getTime());

    const list = await request(app).get(`/api/workspaces/${ws.id}/api-keys`).set(...ALICE);
    expect(list.body.data.keys[0].revokedAt).toBe(revoked.revokedAt?.toISOString());
  });

  it('cannot revoke another workspace’s key', async () => {
    const { alice, ws } = await setup();
    const other = await makeWorkspace(alice, 'B Co');
    const foreign = await create(other.id);

    const res = await request(app)
      .delete(`/api/workspaces/${ws.id}/api-keys/${foreign.body.data.id}`)
      .set(...ALICE);

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
    const row = await prisma.apiKey.findUniqueOrThrow({ where: { id: foreign.body.data.id } });
    expect(row.revokedAt).toBeNull();
  });

  it('rejects a blank or overlong name', async () => {
    const { ws } = await setup();

    const blank = await create(ws.id, '   ');
    const long = await create(ws.id, 'x'.repeat(101));

    expect(blank.status).toBe(400);
    expect(long.status).toBe(400);
    expect(await prisma.apiKey.count()).toBe(0);
  });
});
