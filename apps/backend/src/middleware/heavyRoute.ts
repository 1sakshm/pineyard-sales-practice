import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { env } from '../lib/env.js';
import { ApiError } from '../lib/errors.js';
import { createGate, GateTimeout, type Gate } from '../lib/requestGate.js';
import { useReportsPool } from '../lib/requestContext.js';

type Handler = (req: Request, res: Response, next: NextFunction) => Promise<unknown>;

export type HeavyRoute = ((handler: Handler) => RequestHandler) & { gate: Gate };

/**
 * Marks a route as a heavy read: its handler runs on the reports pool, behind
 * the gate. Used in place of `asyncHandler`, after the auth and membership
 * middleware (and any limiter), so an unauthenticated or rate-limited request
 * never takes a slot:
 *
 *     router.get(path, requireAuth, requireMembership(), heavyRoute(async (req, res) => { … }))
 *
 * Which routes: the ones that aggregate over `CallAttempt` or load a whole
 * workspace — the campaigns list and detail, stats, insights, the analytics
 * pages, leads, call-log — and, through `heavyExport`, the CSV exports. Not
 * the dialer's routes, not writes, not the notification badge. The list is
 * explicit in the route files, because a route becoming heavy is a decision,
 * not something to infer from its path.
 *
 * **A wrapper and not a middleware, because the slot belongs to the WORK.**
 * Released when the handler's promise settles — not when the response closes.
 * The dashboard abandons a request at 20 s and the slow routes run longer than
 * that, so a slot handed back on `close` was handed back while the handler
 * went on running its statements: the next poll was admitted on top of it, and
 * the gate bounded nothing at exactly the latencies it exists for. Every heavy
 * handler awaits its whole output, CSV streams included, so settling is the
 * end of the work.
 */
export function createHeavyRoute(options: { maxInFlight: number; queueMs: number }): HeavyRoute {
  const gate = createGate(options);

  const heavyRoute = (handler: Handler): RequestHandler =>
    function heavy(req, res, next): void {
      gate.acquire().then(
        async (release) => {
          // A caller who hung up while queued: nobody is left to answer, so
          // the statements are not worth running.
          if (res.closed || res.destroyed) {
            release();
            return;
          }
          try {
            await useReportsPool(() => handler(req, res, next));
          } catch (error) {
            next(error);
          } finally {
            release();
          }
        },
        (error: unknown) => {
          // Gone while queued, and nothing to say to them — a 503 written to a
          // closed response would only log as an error after the fact.
          if (res.closed || res.destroyed) return;
          if (error instanceof GateTimeout) {
            res.setHeader('Retry-After', '2');
            next(new ApiError(503, 'BUSY', 'The dashboard is busy. Try again in a moment.'));
            return;
          }
          next(error);
        },
      );
    };

  return Object.assign(heavyRoute, { gate });
}

/** The pages' gate. Env-sized; tests build their own. */
export const heavyRoute = createHeavyRoute({
  maxInFlight: env.heavyRouteMaxInFlight,
  queueMs: env.heavyRouteQueueMs,
});

/**
 * The CSV downloads' gate: same pool, same sizing, separate slots. A download
 * streams at the reader's pace and holds its slot for all of it — minutes, on
 * a big campaign over a slow link — while spending little of the pool between
 * pages. Sharing `heavyRoute`'s slots, three downloads would hold the campaign
 * list, stats and analytics at 503 for every user until they finished.
 */
export const heavyExport = createHeavyRoute({
  maxInFlight: env.heavyRouteMaxInFlight,
  queueMs: env.heavyRouteQueueMs,
});
