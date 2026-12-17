import { Prisma } from '@prisma/client';
import { prisma } from './prisma.js';
import { ApiError } from './errors.js';
import { logger } from './logger.js';
import { createReadoutCache } from './readoutCache.js';
import { createGate, GateTimeout } from './requestGate.js';
import { runWithRequestContext } from './requestContext.js';
import { campaignLeadBuckets, nothing, type CampaignLeadBuckets } from './campaignBuckets.js';

/**
 * The campaigns list's lead buckets, as one readout shared by everyone in the
 * workspace — what `GET /campaigns/lead-buckets` serves.
 *
 * Computed per request, this readout re-read the extraction of every reached
 * call in every sorting campaign, ran past the dashboard's 20 s timeout on a
 * busy workspace, and was started again by every refresh. Here:
 *
 * - **One computation per workspace at a time, reused for a minute.** For ten
 *   minutes after that a viewer gets the last result at once, marked
 *   `refreshing`, while one refresh runs behind it (see `readoutCache.ts`).
 * - **The version is every sorting campaign with what it sorts by and what it
 *   counts as won**, so changing a key or the won buckets, or adding a sorting
 *   campaign, recomputes at once instead of serving an answer to a question
 *   nobody is asking any more. A new campaign that does not sort is answered
 *   as empty without asking the database.
 * - **One computation at a time across the whole process** (`leadBucketsComputeGate`).
 *   The route is not behind the page gate — its waiters hold no connection,
 *   and a page slot held for a half-minute statement would queue every other
 *   report behind it — so this slot is what stops several cold workspaces from
 *   holding the four-connection reports pool at once. A computation that waits
 *   too long for it fails as `BUSY`, and the failure is handed back for a
 *   while rather than retried by the next viewer.
 * - **The statement itself is bounded by the server.** The slot is released
 *   only when the statement settles, so a wedged one would hold it for every
 *   workspace until the process restarted. The reports pool's
 *   `statement_timeout` (`REPORTS_STATEMENT_TIMEOUT_MS`, `dbEnv.ts`) ends it,
 *   and that cancellation is answered as `BUSY` too: it says the database is
 *   too busy to count right now, not that the code is broken.
 * - **Its own request context on the reports pool**, so its database time is
 *   logged as its own line rather than charged to whichever request happened
 *   to start it, possibly after that request's line was written.
 */

const FRESH_MS = 60_000;
const MAX_STALE_MS = 10 * 60_000;
const COMPUTE_QUEUE_MS = 45_000;

export const leadBucketsComputeGate = createGate({ maxInFlight: 1, queueMs: COMPUTE_QUEUE_MS });

const readouts = createReadoutCache<Record<string, CampaignLeadBuckets>>({
  freshMs: FRESH_MS,
  maxStaleMs: MAX_STALE_MS,
  onBackgroundError: (error) =>
    logger.error({ err: error }, 'campaign lead buckets: background refresh failed'),
});

interface SortingCampaign {
  id: string;
  leadBucketKey: string | null;
  wonBuckets: string[];
}

/** Postgres cancelled the statement for running past `statement_timeout` (SQLSTATE 57014). */
export function statementTimedOut(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2010' &&
    (error.meta as { code?: unknown } | undefined)?.code === '57014'
  );
}

async function compute(workspaceId: string, sorting: SortingCampaign[]) {
  let release: () => void;
  try {
    release = await leadBucketsComputeGate.acquire();
  } catch (error) {
    if (error instanceof GateTimeout) {
      throw new ApiError(503, 'BUSY', 'Lead buckets are being counted. Try again in a moment.');
    }
    throw error;
  }

  const started = Date.now();
  try {
    return await runWithRequestContext({ pool: 'reports' }, () => campaignLeadBuckets(sorting));
  } catch (error) {
    if (statementTimedOut(error)) {
      throw new ApiError(503, 'BUSY', 'Lead buckets took too long to count. Try again in a moment.');
    }
    throw error;
  } finally {
    release();
    logger.info(
      { workspaceId, campaigns: sorting.length, ms: Date.now() - started },
      'campaign lead buckets: computed',
    );
  }
}

export async function workspaceLeadBuckets(workspaceId: string) {
  const campaigns = await prisma.campaign.findMany({
    where: { workspaceId },
    select: { id: true, leadBucketKey: true, wonBuckets: true },
    orderBy: { id: 'asc' },
  });
  const sorting = campaigns.filter((c) => c.leadBucketKey !== null);
  const version = JSON.stringify(sorting.map((c) => [c.id, c.leadBucketKey, c.wonBuckets]));

  const readout = await readouts.get(workspaceId, version, () => compute(workspaceId, sorting));

  return {
    leadBuckets: Object.fromEntries(
      campaigns.map((c) => [c.id, readout.value[c.id] ?? nothing(c.leadBucketKey)]),
    ),
    computedAt: new Date(readout.computedAt).toISOString(),
    refreshing: readout.refreshing,
  };
}
