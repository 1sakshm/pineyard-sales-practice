import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/services/leadSummary/refresh.js', () => ({
  runLeadSummaryRefresh: vi.fn(),
}));

const { runLeadSummaryRefresh } = await import('../src/services/leadSummary/refresh.js');
const { env } = await import('../src/lib/env.js');
const { getRequestContext } = await import('../src/lib/requestContext.js');
const { dispatch } = await import('../src/lib/queue/workers/maintenance.worker.js');

const quiet = { changed: 0, campaignsRefreshed: 0, tiers: 0, swept: 0, rerolled: 0, inserted: 0, updated: 0, drift: 0, cycleComplete: false };

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

describe('the lead summary refresh', () => {
  it('runs with the configured sweep sizes, and stays quiet when nothing was written', async () => {
    vi.mocked(runLeadSummaryRefresh).mockResolvedValue({ ...quiet, swept: 300 });

    await dispatch('lead-summary-refresh');

    expect(runLeadSummaryRefresh).toHaveBeenCalledWith({
      sweepBatch: env.leadSummarySweepBatch,
      steadySweepBatch: env.leadSummarySteadySweepBatch,
    });
    expect(console.log).not.toHaveBeenCalled();
  });

  it('logs a line when it wrote something', async () => {
    vi.mocked(runLeadSummaryRefresh).mockResolvedValue({ ...quiet, changed: 4, rerolled: 4, updated: 3 });

    await dispatch('lead-summary-refresh');

    expect(console.log).toHaveBeenCalledWith(expect.stringContaining('updated=3'));
  });

  it("runs on the reports pool, so its heavy reads never queue the dialer's connections", async () => {
    let pool: string | undefined;
    vi.mocked(runLeadSummaryRefresh).mockImplementation(async () => {
      pool = getRequestContext()?.pool;
      return quiet;
    });

    await dispatch('lead-summary-refresh');

    expect(pool).toBe('reports');
  });
});
