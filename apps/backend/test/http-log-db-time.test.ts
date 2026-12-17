import { afterEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { httpLogger, logger, requestContextMiddleware } from '../src/lib/logger.js';
import { prisma } from '../src/lib/prisma.js';
import { createHeavyRoute } from '../src/middleware/heavyRoute.js';

/**
 * The logger is silent under test, so the line itself is never written. What
 * pino-http does write is the bindings it hands `child()` — once when the
 * request arrives and once when the response finishes — and those are exactly
 * the fields the line carries.
 */
function captureBindings() {
  const seen: Record<string, unknown>[] = [];
  const original = logger.child;
  vi.spyOn(logger, 'child').mockImplementation(function (this: typeof logger, ...args: Parameters<typeof original>) {
    seen.push(args[0] as Record<string, unknown>);
    return original.apply(this, args);
  } as typeof original);
  return seen;
}

async function countTwo(_req: express.Request, res: express.Response) {
  await prisma.workspace.count();
  await prisma.account.count();
  res.json({ ok: true });
}

function appWith(...route: express.RequestHandler[]) {
  const app = express();
  app.use(requestContextMiddleware);
  app.use(httpLogger);
  app.get('/count', ...(route.length ? route : [countTwo as express.RequestHandler]));
  return app;
}

/** The request line's own bindings: the ones carrying the db fields. */
function dbBindings(seen: Record<string, unknown>[]) {
  return seen.filter((bindings) => 'dbQueries' in bindings);
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('request log carries db time', () => {
  it('logs dbQueries, dbMs and the pool for a request that ran statements', async () => {
    const seen = captureBindings();
    const res = await request(appWith()).get('/count');
    expect(res.status).toBe(200);

    const lines = dbBindings(seen);
    // Once, at finish — not also at arrival, where the counts would be zero
    // and the line would carry every field twice.
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ dbQueries: 2, pool: 'default' });
    expect(lines[0]!.dbMs).toBeGreaterThanOrEqual(0);
    expect(Number.isInteger(lines[0]!.dbMs)).toBe(true);
  });

  it('a heavy route reports the reports pool, counting the statements before the gate too', async () => {
    const seen = captureBindings();
    const heavy = createHeavyRoute({ maxInFlight: 1, queueMs: 10 });
    // What requireMembership's lookup costs, before the request reaches the gate.
    const lookup: express.RequestHandler = async (_req, _res, next) => {
      await prisma.workspace.findFirst();
      next();
    };
    const res = await request(appWith(lookup, heavy(countTwo))).get('/count');
    expect(res.status).toBe(200);
    expect(dbBindings(seen)[0]).toMatchObject({ dbQueries: 3, pool: 'reports' });
  });

  it('a request that ran nothing logs zero, not an absent field', async () => {
    const seen = captureBindings();
    const app = express();
    app.use(requestContextMiddleware);
    app.use(httpLogger);
    app.get('/none', (_req, res) => res.json({ ok: true }));
    await request(app).get('/none');
    expect(dbBindings(seen)).toEqual([expect.objectContaining({ dbQueries: 0, dbMs: 0, pool: 'default' })]);
  });
});
