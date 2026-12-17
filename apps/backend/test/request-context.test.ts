import { describe, expect, it } from 'vitest';
import { getRequestContext, runWithRequestContext, recordQuery } from '../src/lib/requestContext.js';

describe('request context', () => {
  it('is absent outside a request', () => {
    expect(getRequestContext()).toBeUndefined();
  });

  it('is visible across awaits inside the run', async () => {
    await runWithRequestContext({ pool: 'reports' }, async () => {
      await Promise.resolve();
      expect(getRequestContext()?.pool).toBe('reports');
    });
  });

  it('accumulates query time and count', async () => {
    await runWithRequestContext({ pool: 'default' }, async () => {
      recordQuery(12);
      recordQuery(30);
      expect(getRequestContext()).toMatchObject({ dbQueries: 2, dbMs: 42 });
    });
  });

  it('ignores a query recorded outside any request', () => {
    expect(() => recordQuery(5)).not.toThrow();
  });
});
