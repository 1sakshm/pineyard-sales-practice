import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import express from 'express';
import request from 'supertest';
import { createHeavyRoute } from '../src/middleware/heavyRoute.js';
import { errorHandler } from '../src/lib/errors.js';
import { getRequestContext, recordQuery, runWithRequestContext } from '../src/lib/requestContext.js';

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => { resolve = r; });
  return { promise, resolve };
}

const tick = (ms = 2) => new Promise((r) => setTimeout(r, ms));

function appWith(maxInFlight: number, queueMs: number) {
  const app = express();
  const heavy = createHeavyRoute({ maxInFlight, queueMs });
  const slowDone = deferred();
  app.get('/slow', heavy(async (_req, res) => {
    await slowDone.promise;
    res.json({ pool: getRequestContext()?.pool ?? null });
  }));
  app.get('/fast', heavy(async (_req, res) => {
    res.json({ pool: getRequestContext()?.pool ?? null });
  }));
  app.use(errorHandler);
  return { app, heavy, finishSlow: slowDone.resolve };
}

/**
 * A real socket, so a test can hang up. `setup.ts` memoises one server per
 * app and starts it listening; listen here only if it has not.
 */
async function listening(app: express.Express) {
  const server = http.createServer(app);
  if (!server.address()) await new Promise<void>((r) => server.listen(0, () => r()));
  return { server, port: (server.address() as AddressInfo).port };
}

describe('heavyRoute', () => {
  it('runs the handler on the reports pool', async () => {
    const { app } = appWith(1, 10);
    const res = await request(app).get('/fast');
    expect(res.status).toBe(200);
    expect(res.body.pool).toBe('reports');
  });

  it('answers 503 with Retry-After once the gate is full and the queue times out', async () => {
    const { app, heavy, finishSlow } = appWith(1, 10);
    const slow = request(app).get('/slow').then((r) => r);
    while (heavy.gate.inFlight() < 1) await tick();
    const busy = await request(app).get('/fast');
    expect(busy.status).toBe(503);
    expect(busy.headers['retry-after']).toBe('2');
    expect(busy.body).toMatchObject({ success: false, error: { code: 'BUSY' } });
    finishSlow();
    expect((await slow).status).toBe(200);
    expect(heavy.gate.inFlight()).toBe(0);
  });

  it('frees the slot when the handler throws, and the error reaches the error handler', async () => {
    const app = express();
    const heavy = createHeavyRoute({ maxInFlight: 1, queueMs: 10 });
    app.get('/boom', heavy(async () => { throw new Error('boom'); }));
    app.get('/ok', heavy(async (_req, res) => { res.json({ ok: true }); }));
    app.use(errorHandler);
    expect((await request(app).get('/boom')).status).toBe(500);
    expect((await request(app).get('/ok')).status).toBe(200);
    expect(heavy.gate.inFlight()).toBe(0);
  });

  it('switches an enclosing request context to the reports pool rather than opening a second one', async () => {
    const app = express();
    const heavy = createHeavyRoute({ maxInFlight: 1, queueMs: 10 });
    let outer: ReturnType<typeof getRequestContext>;
    app.use((_req, _res, next) => {
      runWithRequestContext({ pool: 'default' }, () => {
        outer = getRequestContext();
        recordQuery(7); // what an auth middleware's lookup would have cost
        next();
      });
    });
    app.get('/x', heavy(async (_req, res) => {
      recordQuery(5);
      res.json({ same: getRequestContext() === outer });
    }));
    const res = await request(app).get('/x');
    expect(res.body.same).toBe(true);
    expect(outer).toMatchObject({ pool: 'reports', dbQueries: 2, dbMs: 12 });
  });

  // The dashboard gives up at 20 s and the slow routes run longer. A slot
  // handed back on `close` let the next poll in while this handler was still
  // running its statements, so the gate bounded nothing when it mattered.
  it('holds the slot until the handler settles, even after the caller hung up', async () => {
    const app = express();
    const heavy = createHeavyRoute({ maxInFlight: 1, queueMs: 2000 });
    const work = deferred();
    let started = false;
    app.get('/x', heavy(async (_req, res) => {
      started = true;
      await work.promise;
      res.json({ ok: true });
    }));
    const { server, port } = await listening(app);
    try {
      const req = http.get({ port, path: '/x' });
      req.on('error', () => {});
      while (!started) await tick();
      req.destroy();
      await tick(30);
      expect(heavy.gate.inFlight()).toBe(1);
      work.resolve();
      await tick(30);
      expect(heavy.gate.inFlight()).toBe(0);
    } finally {
      server.close();
    }
  });

  // `once('close')` does not replay an event that already fired, and a caller
  // who hung up while queued is owed nothing.
  it('gives the slot straight back when the caller hung up while queued, and never runs the handler', async () => {
    const app = express();
    const heavy = createHeavyRoute({ maxInFlight: 1, queueMs: 2000 });
    let ran = 0;
    app.get('/x', heavy(async (_req, res) => {
      ran += 1;
      res.json({ ok: true });
    }));
    const { server, port } = await listening(app);
    try {
      const hold = await heavy.gate.acquire();
      const req = http.get({ port, path: '/x' });
      req.on('error', () => {});
      while (heavy.gate.queued() < 1) await tick();
      req.destroy();
      await tick(30);
      hold();
      await tick(30);
      expect(heavy.gate.inFlight()).toBe(0);
      expect(ran).toBe(0);
    } finally {
      server.close();
    }
  });
});
