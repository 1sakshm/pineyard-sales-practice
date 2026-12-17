import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import type { Workspace } from '@prisma/client';
import { createApp } from '../src/app.js';
import { prisma } from '../src/lib/prisma.js';
import { generateApiKey } from '../src/lib/apiKeys.js';
import { truncateAll } from './setup.js';
import { makeAccount, makeWorkspace } from './helpers.js';

/**
 * Listing campaigns on the public API.
 *
 * Deliberately narrow: an integration needs a campaign's id and whether it is
 * live, not its dialing configuration.
 */

const app = createApp();

beforeEach(async () => {
  await truncateAll();
});

async function keyFor(workspace: Workspace): Promise<string> {
  const { key, keyHash, lastFour } = generateApiKey();
  await prisma.apiKey.create({
    data: {
      workspaceId: workspace.id,
      name: 'Integration',
      keyHash,
      lastFour,
      createdByAccountId: workspace.ownerAccountId,
    },
  });
  return key;
}

async function setup() {
  const alice = await makeAccount('alice');
  const ws = await makeWorkspace(alice, 'A Co');
  const other = await makeWorkspace(alice, 'B Co');
  return { ws, other, key: await keyFor(ws) };
}

function list(key: string, query = '') {
  return request(app).get(`/api/v1/campaigns${query}`).set('Authorization', `Bearer ${key}`);
}

describe('GET /api/v1/campaigns', () => {
  it("lists only the key's workspace's campaigns, newest first", async () => {
    const { ws, other, key } = await setup();
    const older = await prisma.campaign.create({
      data: { workspaceId: ws.id, name: 'Older', createdAt: new Date('2026-01-01T00:00:00Z') },
    });
    const newer = await prisma.campaign.create({
      data: { workspaceId: ws.id, name: 'Newer', createdAt: new Date('2026-02-01T00:00:00Z') },
    });
    await prisma.campaign.create({ data: { workspaceId: other.id, name: 'Theirs' } });

    const res = await list(key);

    expect(res.status).toBe(200);
    expect(res.body.data.campaigns.map((c: { id: string }) => c.id)).toEqual([newer.id, older.id]);
  });

  it('carries exactly id, name, status, type, totalContacts and createdAt', async () => {
    const { ws, key } = await setup();
    const campaign = await prisma.campaign.create({
      data: { workspaceId: ws.id, name: 'Outreach', status: 'RUNNING', type: 'BOTH', totalContacts: 7 },
    });

    const res = await list(key);

    const [item] = res.body.data.campaigns;
    expect(Object.keys(item).sort()).toEqual(
      ['createdAt', 'id', 'name', 'status', 'totalContacts', 'type'],
    );
    expect(item).toMatchObject({
      id: campaign.id,
      name: 'Outreach',
      status: 'RUNNING',
      type: 'BOTH',
      totalContacts: 7,
      createdAt: campaign.createdAt.toISOString(),
    });
  });

  it('filters by ?status=', async () => {
    const { ws, key } = await setup();
    const running = await prisma.campaign.create({
      data: { workspaceId: ws.id, name: 'Live', status: 'RUNNING' },
    });
    await prisma.campaign.create({ data: { workspaceId: ws.id, name: 'Draft' } });

    const res = await list(key, '?status=RUNNING');

    expect(res.status).toBe(200);
    expect(res.body.data.campaigns.map((c: { id: string }) => c.id)).toEqual([running.id]);
  });

  it('refuses an unknown ?status= with a 400', async () => {
    const { key } = await setup();

    const res = await list(key, '?status=BOGUS');

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });
});
