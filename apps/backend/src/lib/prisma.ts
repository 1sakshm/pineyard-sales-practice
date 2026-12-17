import { Prisma, PrismaClient } from '@prisma/client';
import { dbEnv } from './dbEnv.js';
import { reportsPoolUrl } from './reportsPoolUrl.js';
import { getRequestContext, recordQuery, type PoolName } from './requestContext.js';

/**
 * Two pools to one database.
 *
 * The 2026-10-02 incident: one analytics page view fired fifteen aggregate
 * statements at once, took every connection of the single pool, and the
 * dialer tick, the reaper and the webhook worker all failed with
 * `Timed out fetching a new connection`. Splitting the pool is what makes
 * that impossible — a heavy route can now exhaust only `reportsPoolSize`
 * connections, and the dialer never queues behind a dashboard.
 *
 * Routes keep importing `prisma`. Which client that name resolves to is
 * decided per request by the context `heavyRoute` sets, so a service used from
 * both a heavy route and a worker needs no second code path.
 *
 * Settings come from `dbEnv.ts`, not `env.ts`, and the slow-query line goes
 * through `console` (which `logger.ts` routes into pino) rather than an import
 * of the logger: this module is imported almost everywhere, often before a
 * test has set the environment the rest of the app reads.
 */

const nodeEnv = process.env.NODE_ENV ?? 'development';
const log: Prisma.LogLevel[] = nodeEnv === 'development' ? ['warn', 'error'] : ['error'];

/**
 * Query-time accounting as a client extension and NOT `$on('query')`: the
 * event fires from the engine's own async context and cannot see the request
 * (verified 2026-10-02), where an extension's `query()` wrapper runs in the
 * caller's. Raw statements and both transaction forms go through it.
 *
 * Counts Prisma operations, not SQL statements: an `include` is one operation
 * and several statements, and the time includes any wait for a connection —
 * which on the reports pool is the part worth seeing. Built per pool so a
 * slow-query line names the client that actually ran the statement.
 */
function accounting(pool: PoolName) {
  return Prisma.defineExtension({
    name: 'query-accounting',
    query: {
      $allOperations({ model, operation, args, query }) {
        const startedAt = performance.now();
        return query(args).finally(() => {
          const ms = performance.now() - startedAt;
          recordQuery(ms);
          if (ms >= dbEnv.slowQueryMs) {
            console.warn('[db] slow query', { model: model ?? null, operation, ms: Math.round(ms), pool });
          }
        });
      },
    },
  });
}

const POOL_OF = new WeakMap<object, PoolName>();

function makeClient(pool: PoolName): PrismaClient {
  const databaseUrl = process.env.DATABASE_URL;
  if (pool === 'reports' && !databaseUrl) {
    throw new Error('DATABASE_URL is required to size the reports pool.');
  }
  const base =
    pool === 'reports'
      ? new PrismaClient({
          log,
          datasourceUrl: reportsPoolUrl(databaseUrl!, {
            connectionLimit: dbEnv.reportsPoolSize,
            poolTimeoutSecs: dbEnv.reportsPoolTimeoutSecs,
            statementTimeoutMs: dbEnv.reportsStatementTimeoutMs,
          }),
        })
      : new PrismaClient({ log });
  // The extended client is structurally a PrismaClient for everything this
  // codebase calls; the cast keeps every `PrismaClient`-typed parameter as it is.
  const extended = base.$extends(accounting(pool)) as unknown as PrismaClient;
  POOL_OF.set(extended, pool);
  return extended;
}

const globalForPrisma = globalThis as unknown as {
  prismaDefault?: PrismaClient;
  prismaReports?: PrismaClient;
};

export const prismaDefault = globalForPrisma.prismaDefault ?? makeClient('default');
export const prismaReports = globalForPrisma.prismaReports ?? makeClient('reports');

if (nodeEnv !== 'production') {
  globalForPrisma.prismaDefault = prismaDefault;
  globalForPrisma.prismaReports = prismaReports;
}

function current(): PrismaClient {
  return getRequestContext()?.pool === 'reports' ? prismaReports : prismaDefault;
}

/**
 * The name every module imports. A proxy, so that `prisma.campaign.findMany`
 * and `prisma.$transaction` both land on whichever client the request
 * context names — and on the default client for workers, boot and tests.
 * Methods are bound to the real client because Prisma's use `this`. The
 * target stays the default client so a test's `vi.spyOn(prisma, …)` still
 * lands somewhere the default context reads.
 *
 * A function somebody installed on the client — a test's `vi.spyOn(prisma,
 * '$transaction')` — is handed back as itself, not as a bound copy: the copy
 * has none of the spy's methods, so `vi.mocked(prisma.$transaction)
 * .mockRestore()` would throw and leave the spy in place for every later
 * test. Called as `prisma.$transaction(…)`, it still receives the proxy as
 * `this`, which resolves to the same client.
 */
export const prisma: PrismaClient = new Proxy(prismaDefault, {
  get(target, prop) {
    // A proxy must report a read-only, non-configurable own property of its
    // target exactly as the target holds it, or JavaScript throws. Prisma
    // gives the client two (`_extensions`, `$on`); handing back the reports
    // client's value for them threw inside a heavy request on anything that
    // walks the object — `util.inspect`, a logger, a test spy calling through.
    const own = Reflect.getOwnPropertyDescriptor(target, prop);
    if (own && !own.configurable && !own.writable && 'value' in own) return own.value;
    const client = current();
    const value = Reflect.get(client, prop, client) as unknown;
    if (typeof value !== 'function' || 'mock' in value) return value;
    return (value as (...a: unknown[]) => unknown).bind(client);
  },
});

/** Which pool a client — or the proxy, as of now — resolves to. For tests and the gauge. */
export function poolOf(client: PrismaClient): PoolName {
  return POOL_OF.get(client) ?? POOL_OF.get(current()) ?? 'default';
}
