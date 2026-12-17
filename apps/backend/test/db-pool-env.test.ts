import { afterEach, describe, expect, it, vi } from 'vitest';

async function loadEnv() {
  vi.resetModules();
  return (await import('../src/lib/env.js')).env;
}

describe('db pool env', () => {
  afterEach(() => {
    delete process.env.REPORTS_POOL_SIZE;
    delete process.env.REPORTS_POOL_TIMEOUT_SECS;
    delete process.env.REPORTS_STATEMENT_TIMEOUT_MS;
    delete process.env.HEAVY_ROUTE_MAX_IN_FLIGHT;
    delete process.env.HEAVY_ROUTE_QUEUE_MS;
    delete process.env.SLOW_QUERY_MS;
  });

  it('defaults to a 4-connection reports pool and a 3-wide heavy gate', async () => {
    const env = await loadEnv();
    expect(env.reportsPoolSize).toBe(4);
    expect(env.reportsPoolTimeoutSecs).toBe(15);
    expect(env.reportsStatementTimeoutMs).toBe(60_000);
    expect(env.heavyRouteMaxInFlight).toBe(3);
    expect(env.heavyRouteQueueMs).toBe(15000);
    expect(env.slowQueryMs).toBe(500);
  });

  it('reads overrides', async () => {
    process.env.REPORTS_POOL_SIZE = '2';
    process.env.HEAVY_ROUTE_MAX_IN_FLIGHT = '1';
    process.env.REPORTS_STATEMENT_TIMEOUT_MS = '90000';
    const env = await loadEnv();
    expect(env.reportsPoolSize).toBe(2);
    expect(env.heavyRouteMaxInFlight).toBe(1);
    expect(env.reportsStatementTimeoutMs).toBe(90_000);
  });

  it('refuses a zero-sized reports pool', async () => {
    process.env.REPORTS_POOL_SIZE = '0';
    await expect(loadEnv()).rejects.toThrow(/REPORTS_POOL_SIZE/);
  });
});
