import { describe, expect, it } from 'vitest';
// @ts-expect-error — a plain .mjs script, no declarations.
import { collapseRoute, parseInput, profile } from '../scripts/route-profile.mjs';

const WS = 'cmg8h2k3l0000abcdefghijkl';

describe('route profile', () => {
  it('ranks routes by total time, ids collapsed', () => {
    const rows = profile([
      { req: { method: 'GET', url: `/api/workspaces/${WS}/campaigns` }, responseTime: 100 },
      { req: { method: 'GET', url: `/api/workspaces/${WS}/campaigns?status=RUNNING` }, responseTime: 300 },
      { req: { method: 'POST', url: '/webhooks/vocobase' }, responseTime: 2 },
    ]);
    expect(rows).toEqual([
      { route: 'GET /api/workspaces/:id/campaigns', n: 2, p50: 100, p90: 300, max: 300, total: 400 },
      { route: 'POST /webhooks/vocobase', n: 1, p50: 2, p90: 2, max: 2, total: 2 },
    ]);
  });

  it('averages dbQueries and dbMs where the lines carry them', () => {
    const [row] = profile([
      { req: { method: 'GET', url: '/a' }, responseTime: 10, dbQueries: 4, dbMs: 8 },
      { req: { method: 'GET', url: '/a' }, responseTime: 20, dbQueries: 6, dbMs: 12 },
      { req: { method: 'GET', url: '/a' }, responseTime: 30 },
    ]);
    expect(row).toMatchObject({ n: 3, dbQueries: 5, dbMs: 10 });
  });

  it("reads the pino line out of Render's envelope, and skips lines that are not requests", () => {
    const rows = profile([
      { message: JSON.stringify({ req: { method: 'GET', url: '/b' }, responseTime: 7 }), timestamp: 'x' },
      { message: '[gauge] process' },
      { message: JSON.stringify({ msg: 'listening' }) },
    ]);
    expect(rows).toEqual([{ route: 'GET /b', n: 1, p50: 7, p90: 7, max: 7, total: 7 }]);
  });

  it('collapses cuids and uuids, and strips the query string', () => {
    expect(collapseRoute(`/api/workspaces/${WS}/call-log/3f2b1c9e-8a7d-4e6f-9b0a-1c2d3e4f5a6b?x=1`)).toBe(
      '/api/workspaces/:id/call-log/:id',
    );
    expect(collapseRoute('/api/workspaces/:id/analytics/leads/outcome')).toBe('/api/workspaces/:id/analytics/leads/outcome');
  });

  it('accepts a JSON array or one object per line', () => {
    const one = { message: 'a' };
    expect(parseInput(JSON.stringify([one, one]))).toHaveLength(2);
    expect(parseInput(`${JSON.stringify(one)}\n\n${JSON.stringify(one)}\n`)).toHaveLength(2);
    // Several 15-minute windows concatenated: arrays back to back.
    expect(parseInput(`${JSON.stringify([one])}\n${JSON.stringify([one, one])}`)).toHaveLength(3);
  });

  it('survives a stray closer and a mangled value without dropping the rest', () => {
    const one = { message: 'a' };
    const errors: unknown[] = [];
    const original = console.error;
    console.error = (...args: unknown[]) => { errors.push(args); };
    try {
      expect(parseInput(`]}${JSON.stringify(one)}\n{"message": tru}\n${JSON.stringify(one)}`)).toHaveLength(2);
    } finally {
      console.error = original;
    }
    expect(errors).toHaveLength(1);
  });
});
