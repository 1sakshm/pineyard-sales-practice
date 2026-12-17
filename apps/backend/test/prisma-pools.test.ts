import { inspect } from 'node:util';
import { describe, expect, it } from 'vitest';
import { prisma, prismaDefault, prismaReports, poolOf } from '../src/lib/prisma.js';
import { getRequestContext, runWithRequestContext } from '../src/lib/requestContext.js';

describe('prisma pools', () => {
  it('resolves to the default client outside a request', () => {
    expect(poolOf(prisma)).toBe('default');
  });

  it('resolves to the reports client inside a reports request', async () => {
    await runWithRequestContext({ pool: 'reports' }, async () => {
      expect(poolOf(prisma)).toBe('reports');
    });
  });

  // The reason this is an extension and not `$on('query')`: the event fires
  // outside the caller's async context and could never be attributed to a
  // request. If this ever reads 0, the accounting has gone back to the event.
  it('counts statements on the request that ran them, including raw and transactions', async () => {
    await runWithRequestContext({ pool: 'default' }, async () => {
      await prisma.$queryRaw`SELECT 1 AS one`;
      await prisma.workspace.count();
      await prisma.$transaction(async (tx) => tx.account.count());
      await prisma.$transaction([prisma.workspace.count(), prisma.account.count()]);
      const context = getRequestContext()!;
      expect(context.dbQueries).toBe(5);
      expect(context.dbMs).toBeGreaterThanOrEqual(0);
    });
  });

  it('counts statements run on the reports client too', async () => {
    await runWithRequestContext({ pool: 'reports' }, async () => {
      await prisma.workspace.count();
      expect(getRequestContext()!.dbQueries).toBe(1);
    });
  });

  // The bound is on the pool's URL, not in any statement, so this is the only
  // place it can be seen to hold: a wedged statement on the reports pool is
  // cancelled by the server, and the default pool's are not.
  it('bounds a reports statement with the server-side timeout, and a default one not', async () => {
    const [reports] = await prismaReports.$queryRaw<[{ statement_timeout: string }]>`SHOW statement_timeout`;
    const [fallback] = await prismaDefault.$queryRaw<[{ statement_timeout: string }]>`SHOW statement_timeout`;
    expect(reports.statement_timeout).toBe('1min');
    expect(fallback.statement_timeout).toBe('0');
  });

  it('both clients reach the same database', async () => {
    const [a, b] = await Promise.all([prismaDefault.workspace.count(), prismaReports.workspace.count()]);
    expect(a).toBe(b);
  });

  // The proxy's target is the default client, and Prisma gives it read-only,
  // non-configurable own properties. JavaScript requires a proxy to report
  // those exactly as the target holds them, so handing back the reports
  // client's value threw a TypeError in a reports context.
  it('can be inspected and reflected on inside a reports request', async () => {
    await runWithRequestContext({ pool: 'reports' }, async () => {
      expect(() => inspect(prisma)).not.toThrow();
      for (const key of Reflect.ownKeys(prismaDefault)) {
        expect(() => Reflect.get(prisma, key)).not.toThrow();
      }
      expect(poolOf(prisma)).toBe('reports');
      expect(await prisma.workspace.count()).toBeGreaterThanOrEqual(0);
    });
  });
});
