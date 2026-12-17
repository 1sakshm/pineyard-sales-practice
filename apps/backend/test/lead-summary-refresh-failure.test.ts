import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * A run that fails part-way must leave the watermark where it was, so the next
 * run sees the same changes again. The store is made to fail once, mid-run,
 * after the run has already read its changes.
 */

const failNextWrite = { armed: false };

vi.mock('../src/services/leadSummary/store.js', async (importActual) => {
  const actual = await importActual<typeof import('../src/services/leadSummary/store.js')>();
  return {
    ...actual,
    writeSummaries: vi.fn(async (...args: Parameters<typeof actual.writeSummaries>) => {
      if (failNextWrite.armed) {
        failNextWrite.armed = false;
        throw new Error('connection lost mid-run');
      }
      return actual.writeSummaries(...args);
    }),
  };
});

const { truncateAll } = await import('./setup.js');
const { dial, seedMessy } = await import('./fixtures/messyWorkspace.js');
const { prisma } = await import('../src/lib/prisma.js');
const { OVERLAP_MS, runLeadSummaryRefresh } = await import('../src/services/leadSummary/refresh.js');

const FULL = { sweepBatch: 10_000, steadySweepBatch: 0 };

beforeEach(async () => {
  await truncateAll();
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

describe('a failed run', () => {
  it('leaves the watermark where it was, and the next run picks the change up', async () => {
    const m = await seedMessy();
    await runLeadSummaryRefresh(FULL);
    const watermark = new Date(Date.now() + OVERLAP_MS);
    await prisma.leadSummaryState.update({ where: { id: 'singleton' }, data: { watermark } });
    await dial(m, { id: m.ids.neverDialled, campaignId: m.outbound.id }, 1, { answer: ['disposition', 'HOT'], durationSecs: 61 });

    failNextWrite.armed = true;
    await expect(runLeadSummaryRefresh(FULL)).rejects.toThrow('connection lost mid-run');

    const state = await prisma.leadSummaryState.findUniqueOrThrow({ where: { id: 'singleton' } });
    expect(state.watermark).toEqual(watermark);
    const retried = await runLeadSummaryRefresh(FULL);
    expect(retried.changed).toBe(1);
    expect((await prisma.campaignLeadSummary.findUniqueOrThrow({ where: { campaignContactId: m.ids.neverDialled } })).answers).toEqual(['hot']);
  });
});
