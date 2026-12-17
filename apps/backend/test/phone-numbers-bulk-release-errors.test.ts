import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { prisma } from '../src/lib/prisma.js';
import { truncateAll } from './setup.js';
import { as, makeAccount, makeWorkspace } from './helpers.js';

vi.mock('../src/adapter/vocobase.js', () => ({
  listPurchasedDids: vi.fn(),
  listPlatformPhoneNumbers: vi.fn(),
}));

/** Ids the wrapped release fails on, as a database error would. */
const explodes = new Set<string>();

vi.mock('../src/services/didRental.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/services/didRental.js')>();
  return {
    ...actual,
    releasePhoneNumber: vi.fn(async (args: { phoneNumberId: string }) => {
      if (explodes.has(args.phoneNumberId)) throw new Error('connection reset');
      return actual.releasePhoneNumber(args as never);
    }),
  };
});

const { createApp } = await import('../src/app.js');
const app = createApp();

beforeEach(async () => {
  await truncateAll();
  explodes.clear();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('bulk release with an unexpected failure', () => {
  it('reports the id as INTERNAL_ERROR and carries on with the rest', async () => {
    const owner = await makeAccount('owner');
    const workspace = await makeWorkspace(owner, 'Acme');
    const [a, b] = await Promise.all(
      ['+919429390401', '+919429390402'].map((did) =>
        prisma.phoneNumber.create({ data: { did, status: 'ASSIGNED', workspaceId: workspace.id } }),
      ),
    );
    explodes.add(a!.id);

    const res = await request(app)
      .post(`/api/workspaces/${workspace.id}/phone-numbers/release`)
      .set(...as(owner.clerkUserId, owner.email))
      .send({ ids: [a!.id, b!.id] });

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      released: [b!.id],
      failed: [{ id: a!.id, code: 'INTERNAL_ERROR' }],
    });
    expect(console.error).toHaveBeenCalled();
  });
});
