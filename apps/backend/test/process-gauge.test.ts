import { afterEach, describe, expect, it, vi } from 'vitest';
import { readGauge, startProcessGauge } from '../src/lib/processGauge.js';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('process gauge', () => {
  it('reports heap, rss and the gate', () => {
    const g = readGauge({ gate: { inFlight: () => 2, queued: () => 1 } });
    expect(g.heapUsedMb).toBeGreaterThan(0);
    expect(g.heapTotalMb).toBeGreaterThanOrEqual(g.heapUsedMb);
    expect(g.rssMb).toBeGreaterThan(0);
    expect(g.heavyInFlight).toBe(2);
    expect(g.heavyQueued).toBe(1);
    expect(g).not.toHaveProperty('exportsInFlight');
  });

  it('reports the export gate beside the pages gate', () => {
    const g = readGauge({
      gate: { inFlight: () => 0, queued: () => 0 },
      exportGate: { inFlight: () => 1, queued: () => 2 },
    });
    expect(g).toMatchObject({ exportsInFlight: 1, exportsQueued: 2 });
  });

  it('logs on the interval and stops cleanly', () => {
    vi.useFakeTimers();
    const log = vi.fn();
    const stop = startProcessGauge({ intervalMs: 1000, gate: { inFlight: () => 0, queued: () => 0 }, log });
    vi.advanceTimersByTime(3000);
    expect(log).toHaveBeenCalledTimes(3);
    stop();
    vi.advanceTimersByTime(3000);
    expect(log).toHaveBeenCalledTimes(3);
  });

  it('logs one [gauge] line by default', () => {
    vi.useFakeTimers();
    const lines = vi.spyOn(console, 'log').mockImplementation(() => {});
    const stop = startProcessGauge({ intervalMs: 1000, gate: { inFlight: () => 1, queued: () => 0 } });
    vi.advanceTimersByTime(1000);
    stop();
    expect(lines).toHaveBeenCalledTimes(1);
    expect(lines.mock.calls[0]![0]).toBe('[gauge] process');
    expect(lines.mock.calls[0]![1]).toMatchObject({ gauge: { heavyInFlight: 1, heavyQueued: 0 } });
  });
});
