import { describe, expect, it } from 'vitest';
import { reportsPoolUrl } from '../src/lib/reportsPoolUrl.js';

describe('reportsPoolUrl', () => {
  it('adds the pool parameters to a bare URL', () => {
    const url = reportsPoolUrl('postgresql://u:p@host:5432/db', { connectionLimit: 4, poolTimeoutSecs: 5, statementTimeoutMs: 60_000 });
    expect(new URL(url).searchParams.get('connection_limit')).toBe('4');
    expect(new URL(url).searchParams.get('pool_timeout')).toBe('5');
    expect(url.startsWith('postgresql://u:p@host:5432/db?')).toBe(true);
  });

  it('keeps existing parameters and overrides only the pool ones', () => {
    const url = reportsPoolUrl(
      'postgresql://u:p@host/db?sslmode=require&connection_limit=17',
      { connectionLimit: 4, poolTimeoutSecs: 5, statementTimeoutMs: 60_000 },
    );
    const params = new URL(url).searchParams;
    expect(params.get('sslmode')).toBe('require');
    expect(params.get('connection_limit')).toBe('4');
    expect(params.get('pool_timeout')).toBe('5');
  });

  it('refuses a limit below one', () => {
    expect(() => reportsPoolUrl('postgresql://u:p@host/db', { connectionLimit: 0, poolTimeoutSecs: 5, statementTimeoutMs: 60_000 })).toThrow(/connectionLimit/);
  });

  /**
   * The server cancels a statement that runs past the bound, so a wedged one
   * cannot hold a reports connection — or the lead-bucket computation's
   * single slot — until the process restarts.
   */
  it('bounds every statement on the pool with a server-side timeout', () => {
    const url = reportsPoolUrl('postgresql://u:p@host/db', { connectionLimit: 4, poolTimeoutSecs: 5, statementTimeoutMs: 60_000 });
    expect(new URL(url).searchParams.get('options')).toBe('-c statement_timeout=60000');
  });

  it('keeps server options the operator set, and replaces only its own', () => {
    const url = reportsPoolUrl(
      'postgresql://u:p@host/db?options=-c%20search_path%3Dreports%20-c%20statement_timeout%3D5',
      { connectionLimit: 4, poolTimeoutSecs: 5, statementTimeoutMs: 60_000 },
    );
    expect(new URL(url).searchParams.get('options')).toBe('-c search_path=reports -c statement_timeout=60000');
  });

  it('refuses a statement timeout below one millisecond', () => {
    expect(() =>
      reportsPoolUrl('postgresql://u:p@host/db', { connectionLimit: 4, poolTimeoutSecs: 5, statementTimeoutMs: 0 }),
    ).toThrow(/statementTimeoutMs/);
  });
});
