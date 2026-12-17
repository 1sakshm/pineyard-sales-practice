import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/api-error';
import { START_BUSY, retryDelayMs, startWithRetry } from '@/lib/start-with-retry';

const throttled = (retryAfterSecs?: number) =>
  new ApiError('PRACTICE_START_THROTTLED', 'slow down', 429, retryAfterSecs === undefined ? undefined : { retryAfterSecs });

function fakeClock() {
  let t = 0;
  return {
    now: () => t,
    sleep: vi.fn(async (ms: number) => {
      t += ms;
    }),
  };
}

describe('startWithRetry', () => {
  it('waits at least 3 seconds, or retryAfterSecs when longer', () => {
    expect(retryDelayMs(throttled(1))).toBe(3000);
    expect(retryDelayMs(throttled(10))).toBe(10_000);
    expect(retryDelayMs(throttled())).toBe(3000);
  });

  it('returns once a retry succeeds', async () => {
    const clock = fakeClock();
    const start = vi.fn().mockRejectedValueOnce(throttled(5)).mockResolvedValueOnce('ok');
    const onThrottled = vi.fn();
    await expect(startWithRetry(start, { ...clock, onThrottled })).resolves.toBe('ok');
    expect(start).toHaveBeenCalledTimes(2);
    expect(onThrottled).toHaveBeenCalledTimes(1);
    expect(clock.sleep).toHaveBeenCalledWith(5000, undefined);
  });

  it('gives up with "Busy, try again" after two minutes', async () => {
    const clock = fakeClock();
    const start = vi.fn().mockRejectedValue(throttled(10));
    await expect(startWithRetry(start, clock)).rejects.toMatchObject({ code: START_BUSY });
    expect(clock.now()).toBeLessThanOrEqual(120_000);
    expect(start.mock.calls.length).toBeGreaterThanOrEqual(12);
  });

  it('throws any other refusal straight away', async () => {
    const clock = fakeClock();
    const start = vi.fn().mockRejectedValue(new ApiError('PRACTICE_LINES_BUSY', 'busy', 409));
    await expect(startWithRetry(start, clock)).rejects.toMatchObject({ code: 'PRACTICE_LINES_BUSY' });
    expect(start).toHaveBeenCalledTimes(1);
  });

  it('does not start a call after the page is gone', async () => {
    const clock = fakeClock();
    let gone = false;
    const start = vi.fn().mockImplementationOnce(async () => {
      gone = true;
      throw throttled(3);
    });
    start.mockResolvedValue('ok');
    await expect(startWithRetry(start, { ...clock, isCancelled: () => gone })).rejects.toMatchObject({
      code: 'CANCELLED',
    });
    expect(start).toHaveBeenCalledTimes(1);
  });

  it('opens nothing when cancelled before the first try', async () => {
    const controller = new AbortController();
    controller.abort();
    const start = vi.fn().mockResolvedValue('ok');
    await expect(startWithRetry(start, { ...fakeClock(), signal: controller.signal })).rejects.toMatchObject({
      code: 'CANCELLED',
    });
    expect(start).not.toHaveBeenCalled();
  });

  it('stops waiting at once when Cancel is pressed mid-wait', async () => {
    const controller = new AbortController();
    const start = vi.fn().mockRejectedValueOnce(throttled(60)).mockResolvedValue('ok');
    const pending = startWithRetry(start, { signal: controller.signal });
    // Let the first attempt fail and the 60 s wait begin, then cancel.
    await Promise.resolve();
    await Promise.resolve();
    controller.abort();
    await expect(pending).rejects.toMatchObject({ code: 'CANCELLED' });
    expect(start).toHaveBeenCalledTimes(1);
  });
});
