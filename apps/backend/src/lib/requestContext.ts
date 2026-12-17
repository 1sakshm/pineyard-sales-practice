import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * Per-request state that has to reach code no request object is passed to:
 * which Prisma pool `prisma` resolves to, and how much database time the
 * request has spent so far.
 *
 * No imports beyond `node:async_hooks`, so `prisma.ts` and `logger.ts` can both
 * depend on it without a cycle.
 */

export type PoolName = 'default' | 'reports';

export interface RequestContext {
  /** Which Prisma pool `prisma` resolves to for this request. */
  pool: PoolName;
  /** Statements run so far, and their summed wall time in ms. */
  dbQueries: number;
  dbMs: number;
}

const storage = new AsyncLocalStorage<RequestContext>();

/**
 * Runs `fn` with a fresh context. The pool choice is the caller's; the counters
 * start at zero. Express propagates this through `next()` and the handler's
 * promise chain, which is what lets `prisma` pick a pool without every route
 * being told which one.
 */
export function runWithRequestContext<T>(init: { pool: PoolName }, fn: () => T): T {
  return storage.run({ pool: init.pool, dbQueries: 0, dbMs: 0 }, fn);
}

export function getRequestContext(): RequestContext | undefined {
  return storage.getStore();
}

/** Called by the Prisma extension after every statement. A no-op off-request (workers, boot). */
export function recordQuery(ms: number): void {
  const context = storage.getStore();
  if (!context) return;
  context.dbQueries += 1;
  context.dbMs += ms;
}

/**
 * Moves the current request onto the reports pool and runs `fn`.
 *
 * Switches the context already open rather than nesting a second one, so the
 * statements an auth middleware ran before the switch and the ones the handler
 * runs after it land on the same counters — the request's log line reports
 * the whole request, not the half after the gate. Outside any context (a
 * router mounted without `requestContextMiddleware`) it opens one.
 */
export function useReportsPool<T>(fn: () => T): T {
  const context = storage.getStore();
  if (!context) return runWithRequestContext({ pool: 'reports' }, fn);
  context.pool = 'reports';
  return fn();
}
