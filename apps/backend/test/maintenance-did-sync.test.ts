import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/services/didSync.js', () => ({
  syncPurchasedDids: vi.fn(),
}));

const { syncPurchasedDids } = await import('../src/services/didSync.js');
const { env } = await import('../src/lib/env.js');
const { dispatch } = await import('../src/lib/queue/workers/maintenance.worker.js');

const QUIET = {
  imported: 0,
  updated: 12,
  skipped: 0,
  conflicts: 0,
  failed: 0,
  truncated: false,
  provisioned: 0,
  provisionUnready: 0,
  provisionFailed: 0,
  unseenAssigned: [],
  releasedUpstream: 0,
  restoredUpstream: 0,
  haltedOnUpstreamReleaseCap: false,
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  env.didSyncEnabled = true;
  return () => {
    env.didSyncEnabled = false;
  };
});

describe('the hourly DID sync', () => {
  it('stays quiet when a pass only refreshed rows', async () => {
    vi.mocked(syncPurchasedDids).mockResolvedValue(QUIET);
    await dispatch('did-sync');

    expect(syncPurchasedDids).toHaveBeenCalledTimes(1);
    expect(console.log).not.toHaveBeenCalled();
    expect(console.error).not.toHaveBeenCalled();
  });

  it('logs a pass that released or imported something', async () => {
    vi.mocked(syncPurchasedDids).mockResolvedValue({ ...QUIET, imported: 1, releasedUpstream: 2 });
    await dispatch('did-sync');

    expect(console.log).toHaveBeenCalledWith(expect.stringContaining('releasedUpstream=2'));
  });

  it('logs a truncated or halted pass at error level', async () => {
    vi.mocked(syncPurchasedDids).mockResolvedValue({
      ...QUIET,
      truncated: true,
      haltedOnUpstreamReleaseCap: true,
    });
    await dispatch('did-sync');

    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('TRUNCATED'));
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('HALTED_ON_UPSTREAM_RELEASE_CAP'));
  });
});
