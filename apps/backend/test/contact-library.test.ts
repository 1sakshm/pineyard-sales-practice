import { beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../src/lib/prisma.js';
import { upsertContactRows } from '../src/lib/contactLibrary.js';
import type { ParsedContactRow } from '../src/lib/contacts-csv.js';
import { truncateAll } from './setup.js';
import { makeAccount, makeWorkspace } from './helpers.js';

beforeEach(async () => {
  await truncateAll();
});

const phone = (i: number) => `+1415555${String(i).padStart(4, '0')}`;

const rowsFor = (from: number, to: number, label: string): ParsedContactRow[] =>
  Array.from({ length: to - from }, (_, i) => ({
    row: i + 2,
    phone: phone(from + i),
    tags: [],
    metadata: { [label]: 'yes' },
  }));

describe('upsertContactRows', () => {
  it('survives concurrent uploads that share phones in opposite orders', async () => {
    const alice = await makeAccount('alice');
    const ws = await makeWorkspace(alice, 'A Co');

    // Known phones exercise the merge UPDATE; the overlapping fresh range
    // exercises two inserts racing for the same new phones.
    await prisma.contact.createMany({
      data: Array.from({ length: 1000 }, (_, i) => ({
        workspaceId: ws.id,
        phone: phone(i),
        metadata: {},
      })),
    });

    for (let round = 0; round < 5; round++) {
      const label = `r${round}`;
      const forward = rowsFor(0, 1500, label);
      const reverse = [...forward].reverse();

      const results = await Promise.allSettled([
        upsertContactRows(ws.id, forward),
        upsertContactRows(ws.id, reverse),
        upsertContactRows(ws.id, forward),
        upsertContactRows(ws.id, reverse),
      ]);

      const failures = results.filter((r) => r.status === 'rejected');
      expect(failures.map((f) => String((f as PromiseRejectedResult).reason))).toEqual([]);
    }

    expect(await prisma.contact.count()).toBe(1500);
    const merged = await prisma.contact.findFirstOrThrow({ where: { phone: phone(1200) } });
    expect(merged.metadata).toEqual({ r0: 'yes', r1: 'yes', r2: 'yes', r3: 'yes', r4: 'yes' });
  }, 60_000);

  it('merges into a phone a concurrent upload created after the lookup', async () => {
    const alice = await makeAccount('alice');
    const ws = await makeWorkspace(alice, 'A Co');

    const rows = rowsFor(0, 300, 'mine');
    const results = await Promise.all([
      upsertContactRows(ws.id, rows),
      upsertContactRows(ws.id, rowsFor(0, 300, 'theirs')),
    ]);

    expect(await prisma.contact.count()).toBe(300);
    // Both calls answer the same ids, whichever of them created the rows.
    expect(results[0]).toEqual(results[1]);
    const contact = await prisma.contact.findFirstOrThrow({ where: { phone: phone(42) } });
    expect(contact.metadata).toEqual({ mine: 'yes', theirs: 'yes' });
  });
});
