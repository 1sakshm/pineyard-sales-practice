import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import { prisma } from '../src/lib/prisma.js';
import { phoneMatches, phoneMatchSql, phoneSearch } from '../src/lib/contactSearch.js';

/**
 * The phone half of a search, in SQL, must answer exactly as `phoneMatches`
 * does in memory: the Leads page moves from one to the other, and a number
 * found on one path and not the other is a lead that vanishes when the page
 * switches over.
 */

const STORED = [
  '+919822222222',
  '+919876543210',
  '+918022220000',
  '+447911123456',
  '+12025550143',
  '+9198222',
  // The same national digits under another country: an exact search for the
  // Indian number must never find it.
  '+19822222222',
];

const SEARCHES = [
  '9822222222',
  '09822222222',
  '+91 98222 22222',
  '0091 9822222222',
  '98222',
  '2222',
  '+44 (0)7911 123456',
  '44 07911',
  '+1-987-654-3210',
  '+9198',
  '022',
];

describe('phoneMatchSql', () => {
  it.each(SEARCHES)('finds in SQL exactly what phoneMatches finds in memory for %s', async (q) => {
    const search = phoneSearch(q);
    expect(search, `${q} should parse as a phone search`).not.toBeNull();

    const rows = await prisma.$queryRaw<{ phone: string }[]>`
      SELECT v.phone FROM (VALUES ${Prisma.join(STORED.map((p) => Prisma.sql`(${p})`))}) AS v(phone)
      WHERE ${phoneMatchSql(Prisma.sql`v.phone`, search!)}
      ORDER BY v.phone`;

    expect(rows.map((r) => r.phone)).toEqual(STORED.filter((p) => phoneMatches(p, search!)).sort());
  });
});
