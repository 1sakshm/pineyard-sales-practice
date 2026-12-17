import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import { statementTimedOut } from '../src/lib/campaignListBuckets.js';

/**
 * The lead-bucket computation holds a process-wide slot until its statement
 * settles, so the statement is bounded by the reports pool's server-side
 * `statement_timeout`. The cancellation Postgres raises for that is told
 * apart from every other failure, so the route can answer `BUSY` rather than
 * a 500 — the database was too busy to count, the code is not broken.
 */
describe('statementTimedOut', () => {
  const raw = (code: string) =>
    new Prisma.PrismaClientKnownRequestError('Raw query failed', {
      code: 'P2010',
      clientVersion: '6.19.3',
      meta: { code, message: 'canceling statement due to statement timeout' },
    });

  it('recognises the cancellation Postgres raises for statement_timeout', () => {
    expect(statementTimedOut(raw('57014'))).toBe(true);
  });

  it('leaves every other raw-query failure alone', () => {
    expect(statementTimedOut(raw('42P01'))).toBe(false);
    expect(statementTimedOut(new Error('canceling statement due to statement timeout'))).toBe(false);
    expect(statementTimedOut(undefined)).toBe(false);
  });
});
