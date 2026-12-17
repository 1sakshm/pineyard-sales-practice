import { beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';

// A short queue so a held gate answers 503 in milliseconds, not two seconds
// per route. Set before anything reads the environment.
process.env.HEAVY_ROUTE_QUEUE_MS = '20';

const { createApp } = await import('../src/app.js');
const { truncateAll } = await import('./setup.js');
const { as, makeAccount, makeWorkspace } = await import('./helpers.js');
const { heavyExport, heavyRoute } = await import('../src/middleware/heavyRoute.js');
const { env } = await import('../src/lib/env.js');
const { leadBucketsComputeGate } = await import('../src/lib/campaignListBuckets.js');

async function waitUntil(condition: () => boolean, timeoutMs = 2_000) {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > timeoutMs) throw new Error('condition never held');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

const app = createApp();

/**
 * Every route the guardrails PR marks heavy. A route on this list that does
 * NOT answer 503 while the gate is full is a mount that was never made — or
 * one that was lost in a later edit — and is exactly the route that can take
 * the default pool down again.
 */
const HEAVY = [
  '/campaigns',
  '/campaigns?include=all',
  '/campaigns?include=outcomes',
  '/campaigns/c1',
  '/campaigns/c1/stats',
  '/campaigns/c1/inbound-activity',
  '/analytics/overview',
  '/analytics/leads/outcome',
  '/analytics/leads/activity',
  '/analytics/leads/spend',
  '/campaigns/c1/analytics',
  '/campaigns/c1/analytics/buckets',
  '/campaigns/c1/insights',
  '/leads',
  '/leads/cc1',
  '/call-log',
  '/call-log/call1',
];

/** The CSV downloads, behind a gate of their own (see `heavyExport`). */
const EXPORTS = [
  '/campaigns/c1/export/leads',
  '/campaigns/c1/export/calls',
  '/campaigns/c1/export/custom',
  '/leads/export',
  '/analytics/export',
];

async function holdEverySlot(gate = heavyRoute.gate) {
  return Promise.all(Array.from({ length: env.heavyRouteMaxInFlight }, () => gate.acquire()));
}

describe('heavy routes run behind the gate', () => {
  beforeEach(truncateAll);

  it.each(HEAVY)('GET …%s answers 503 BUSY while the gate is full', async (path) => {
    const owner = await makeAccount('owner');
    const ws = await makeWorkspace(owner, 'WS');
    const holds = await holdEverySlot();
    try {
      const res = await request(app)
        .get(`/api/workspaces/${ws.id}${path}`)
        .set(...as(owner.clerkUserId, owner.email));
      expect(res.status).toBe(503);
      expect(res.headers['retry-after']).toBe('2');
      expect(res.body.error.code).toBe('BUSY');
    } finally {
      holds.forEach((release) => release());
    }
  });

  it.each(EXPORTS)('GET …%s answers 503 BUSY while the export gate is full', async (path) => {
    const owner = await makeAccount('owner');
    const ws = await makeWorkspace(owner, 'WS');
    const holds = await holdEverySlot(heavyExport.gate);
    try {
      const res = await request(app)
        .get(`/api/workspaces/${ws.id}${path}`)
        .set(...as(owner.clerkUserId, owner.email));
      expect(res.status).toBe(503);
      expect(res.body.error.code).toBe('BUSY');
    } finally {
      holds.forEach((release) => release());
    }
  });

  // A download holds its slot at the client's pace, for minutes on a big
  // file. Sharing the page gate, three of them would 503 the landing page for
  // every user until they finished.
  it('downloads in progress do not hold up the pages', async () => {
    const owner = await makeAccount('owner');
    const ws = await makeWorkspace(owner, 'WS');
    const holds = await holdEverySlot(heavyExport.gate);
    try {
      const res = await request(app)
        .get(`/api/workspaces/${ws.id}/campaigns`)
        .set(...as(owner.clerkUserId, owner.email));
      expect(res.status).toBe(200);
    } finally {
      holds.forEach((release) => release());
    }
  });

  it('an unauthenticated request is refused before it can take a slot', async () => {
    const owner = await makeAccount('owner');
    const ws = await makeWorkspace(owner, 'WS');
    const holds = await holdEverySlot();
    try {
      const res = await request(app).get(`/api/workspaces/${ws.id}/campaigns`);
      expect(res.status).toBe(401);
    } finally {
      holds.forEach((release) => release());
    }
  });

  it('answers normally once the gate has room, and gives the slot back', async () => {
    const owner = await makeAccount('owner');
    const ws = await makeWorkspace(owner, 'WS');
    const res = await request(app)
      .get(`/api/workspaces/${ws.id}/campaigns`)
      .set(...as(owner.clerkUserId, owner.email));
    expect(res.status).toBe(200);
    expect(heavyRoute.gate.inFlight()).toBe(0);
  });

  /**
   * The picker list and the shared lead-bucket readout stay answerable while
   * every page slot is taken: a picker is a cheap read, and the readout's
   * waiters hold no connection — its one computation is limited by a slot of
   * its own (see the next case).
   */
  it.each(['/campaigns?include=none', '/campaigns/lead-buckets'])(
    'GET …%s is not gated',
    async (path) => {
      const owner = await makeAccount('owner');
      const ws = await makeWorkspace(owner, 'WS');
      const holds = await holdEverySlot();
      try {
        const res = await request(app)
          .get(`/api/workspaces/${ws.id}${path}`)
          .set(...as(owner.clerkUserId, owner.email));
        expect(res.status).toBe(200);
      } finally {
        holds.forEach((release) => release());
      }
    },
  );

  /**
   * Out from behind the page gate, the lead-bucket computation is limited by
   * a process-wide slot of its own. Without it, every busy workspace with a
   * cold readout would hold a reports connection for half a minute at once,
   * and the four-connection pool every report shares would run dry.
   */
  it('runs the lead-bucket computation one at a time across workspaces', async () => {
    const owner = await makeAccount('owner');
    const ws = await makeWorkspace(owner, 'WS');
    const hold = await leadBucketsComputeGate.acquire();
    let settled = false;
    const pending = request(app)
      .get(`/api/workspaces/${ws.id}/campaigns/lead-buckets`)
      .set(...as(owner.clerkUserId, owner.email))
      .then((res) => {
        settled = true;
        return res;
      });
    try {
      await waitUntil(() => leadBucketsComputeGate.queued() === 1);
      expect(settled).toBe(false);
    } finally {
      hold();
    }
    expect((await pending).status).toBe(200);
  });

  it('a light route is not gated', async () => {
    const owner = await makeAccount('owner');
    const ws = await makeWorkspace(owner, 'WS');
    const holds = await holdEverySlot();
    try {
      const res = await request(app)
        .get(`/api/workspaces/${ws.id}/notifications/unread-count`)
        .set(...as(owner.clerkUserId, owner.email));
      expect(res.status).toBe(200);
    } finally {
      holds.forEach((release) => release());
    }
  });
});
