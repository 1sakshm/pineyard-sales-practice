import dotenv from 'dotenv';
import { count } from './envCount.js';

/**
 * The settings `prisma.ts` needs, kept out of `env.ts` on purpose.
 *
 * `prisma.ts` is imported by nearly every module, and by test files before
 * they set `process.env` for the app they are about to build. `env.ts` reads
 * every setting once, at import — so if `prisma.ts` imported it, the first
 * import of `prisma` would freeze `ADMIN_STAFF_TOKEN`, the dialer switch and
 * everything else at whatever the process held at that instant. These five
 * are the only ones `prisma.ts` needs, so they are read here and `env.ts`
 * spreads them back in: `env.reportsPoolSize` still works everywhere else.
 *
 * `dotenv.config()` for the reason `logger.ts` gives — this can be evaluated
 * before `env.ts` has loaded the file, and it never overwrites a real
 * environment variable.
 */
dotenv.config();

export const dbEnv = {
  /**
   * The reports pool: a second, smaller Prisma pool that the heavy read
   * routes draw from (`src/lib/prisma.ts`). Sized so that one analytics page
   * can exhaust only itself. The default pool keeps Prisma's own default,
   * which is `num_cpus * 2 + 1` — 17 on the production box — minus nothing:
   * the two pools are independent connection sets to the same database, so
   * the database's `max_connections` has to cover both.
   */
  reportsPoolSize: count('REPORTS_POOL_SIZE', 4, 1),
  /**
   * How long a heavy route's statement waits for one of those connections.
   * Long, because the gate already bounds who can be waiting: three requests
   * fanning out seven statements each queue here by design, on a database
   * whose heavy statements measured in seconds on 2026-10-02, and a statement
   * that gives up after five turns a slow page into a 500. Fifteen answers
   * before the dashboard abandons the request at twenty.
   */
  reportsPoolTimeoutSecs: count('REPORTS_POOL_TIMEOUT_SECS', 15, 1),
  /**
   * How long Postgres lets one statement on the reports pool run before it
   * cancels it (`statement_timeout`, set on the pool's URL). The dashboard
   * abandons a page request at twenty seconds and gives the lead-bucket
   * readout sixty, so a statement still running past this answers nobody;
   * what it would do is hold a reports connection — and the lead-bucket
   * computation's process-wide slot — until the process restarts. The
   * default pool carries no such bound: the dialer's statements are short,
   * and a migration or backfill there must not be cut.
   */
  reportsStatementTimeoutMs: count('REPORTS_STATEMENT_TIMEOUT_MS', 60_000, 1),
  /**
   * The heavy-route gate (`src/middleware/heavyRoute.ts`): how many heavy
   * requests may run at once, and how long one waits for a slot before it is
   * told to come back. The width is small — the point is that the queue forms
   * here, in memory, and not in the database. The wait is not: a request
   * waiting here holds nothing, the slow routes run 11-14 s at the median,
   * and the dashboard does not retry a 503, so a short wait shows "busy" on
   * an ordinary page load. Fifteen seconds, under the dashboard's own twenty.
   */
  heavyRouteMaxInFlight: count('HEAVY_ROUTE_MAX_IN_FLIGHT', 3, 1),
  heavyRouteQueueMs: count('HEAVY_ROUTE_QUEUE_MS', 15000, 0),
  /** A statement slower than this is logged on its own, with the pool that ran it. */
  slowQueryMs: count('SLOW_QUERY_MS', 500, 0),
};
