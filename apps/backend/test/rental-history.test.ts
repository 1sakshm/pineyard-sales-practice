import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Account, Workspace } from '@prisma/client';
import { prisma } from '../src/lib/prisma.js';
import { truncateAll } from './setup.js';
import { makeAccount, makeWorkspace } from './helpers.js';
import {
  assignPhoneNumber,
  releasePhoneNumber,
  rentPhoneNumber,
} from '../src/services/didRental.js';
import { runRenewalSweep } from '../src/services/didRenewal.js';

/**
 * Every path that hands a number to a workspace opens a `PhoneNumberRental`,
 * and every path that takes it away closes one with the reason. The Released
 * tab is built from these rows, so a path that forgets is a number that
 * silently never appears in a workspace's history.
 */

vi.mock('../src/lib/clerkUsers.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/lib/clerkUsers.js')>()),
  findOrCreateClerkUser: async (email: string) => ({
    clerkUserId: `user_${email.replace(/[^a-z0-9]/gi, '_')}`,
    email,
    name: null,
    imageUrl: null,
    created: true,
  }),
}));
vi.mock('../src/services/agentHandover.js', () => ({
  detachForeignResources: async () => undefined,
}));

const { onboardCustomer } = await import('../src/services/onboarding.js');

let owner: Account;
let workspace: Workspace;

const makeDid = (did: string) =>
  prisma.phoneNumber.create({ data: { did, provider: 'voicelink' } });

const rentalsOf = (phoneNumberId: string) =>
  prisma.phoneNumberRental.findMany({ where: { phoneNumberId }, orderBy: { createdAt: 'asc' } });

beforeEach(async () => {
  await truncateAll();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  owner = await makeAccount('owner');
  workspace = await makeWorkspace(owner, 'Acme');
  await prisma.account.update({ where: { id: owner.id }, data: { credits: 100_000_000n } });
});

describe('rental history', () => {
  it('rent opens one row', async () => {
    const did = await makeDid('+919429390403');
    const rented = await rentPhoneNumber({ phoneNumberId: did.id, workspace });

    const rows = await rentalsOf(did.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      workspaceId: workspace.id,
      releasedAt: null,
      reason: null,
    });
    expect(rows[0].rentedAt?.getTime()).toBe(rented.rentedAt?.getTime());
  });

  it('release closes it with RELEASED_BY_WORKSPACE', async () => {
    const did = await makeDid('+919429390403');
    await rentPhoneNumber({ phoneNumberId: did.id, workspace });
    await releasePhoneNumber({ phoneNumberId: did.id, workspace });

    const rows = await rentalsOf(did.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].releasedAt).not.toBeNull();
    expect(rows[0].rentedAt).not.toBeNull();
    expect(rows[0].reason).toBe('RELEASED_BY_WORKSPACE');
  });

  it('a re-rent by another workspace opens a second row and the first stays closed', async () => {
    const other = await makeAccount('other');
    const otherWs = await makeWorkspace(other, 'Other');
    await prisma.account.update({ where: { id: other.id }, data: { credits: 100_000_000n } });
    const did = await makeDid('+919429390403');

    await rentPhoneNumber({ phoneNumberId: did.id, workspace });
    await releasePhoneNumber({ phoneNumberId: did.id, workspace });
    await rentPhoneNumber({ phoneNumberId: did.id, workspace: otherWs });

    const rows = await rentalsOf(did.id);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ workspaceId: workspace.id, reason: 'RELEASED_BY_WORKSPACE' });
    expect(rows[0].releasedAt).not.toBeNull();
    expect(rows[1]).toMatchObject({ workspaceId: otherWs.id, releasedAt: null, reason: null });
  });

  it('a nonpayment release closes with NONPAYMENT', async () => {
    await prisma.account.update({ where: { id: owner.id }, data: { credits: 0n } });
    const did = await prisma.phoneNumber.create({
      data: {
        did: '+919429390403',
        status: 'ASSIGNED',
        workspaceId: workspace.id,
        rentedAt: new Date('2026-07-15T00:00:00.000Z'),
        nextRenewalAt: new Date('2026-07-15T00:00:00.000Z'),
      },
    });
    await prisma.phoneNumberRental.create({
      data: {
        phoneNumberId: did.id,
        workspaceId: workspace.id,
        rentedAt: new Date('2026-07-15T00:00:00.000Z'),
      },
    });

    await runRenewalSweep({ now: new Date('2026-08-01T00:00:00.000Z'), graceDays: 0 });

    const rows = await rentalsOf(did.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].reason).toBe('NONPAYMENT');
    expect(rows[0].releasedAt).not.toBeNull();
  });

  it('a release with no open row (pre-backfill gap) still records a closed one', async () => {
    await prisma.account.update({ where: { id: owner.id }, data: { credits: 0n } });
    const did = await prisma.phoneNumber.create({
      data: {
        did: '+919429390403',
        status: 'ASSIGNED',
        workspaceId: workspace.id,
        nextRenewalAt: new Date('2026-07-15T00:00:00.000Z'),
      },
    });

    await runRenewalSweep({ now: new Date('2026-08-01T00:00:00.000Z'), graceDays: 0 });

    const rows = await rentalsOf(did.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ rentedAt: null, reason: 'NONPAYMENT' });
    expect(rows[0].releasedAt).not.toBeNull();
  });

  it('a staff take-away closes with STAFF, and a staff assignment opens a row', async () => {
    const other = await makeAccount('other');
    const otherWs = await makeWorkspace(other, 'Other');
    const did = await makeDid('+919429390403');

    await assignPhoneNumber(did.id, workspace.id);
    let rows = await rentalsOf(did.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ workspaceId: workspace.id, releasedAt: null });

    await assignPhoneNumber(did.id, otherWs.id, { force: true });
    rows = await rentalsOf(did.id);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ workspaceId: workspace.id, reason: 'STAFF' });
    expect(rows[0].releasedAt).not.toBeNull();
    expect(rows[1]).toMatchObject({ workspaceId: otherWs.id, releasedAt: null });

    await assignPhoneNumber(did.id, null, { force: true });
    rows = await rentalsOf(did.id);
    expect(rows).toHaveLength(2);
    expect(rows[1]).toMatchObject({ workspaceId: otherWs.id, reason: 'STAFF' });
    expect(rows[1].releasedAt).not.toBeNull();
  });

  it('re-assigning a number to the workspace already holding it opens nothing new', async () => {
    const did = await makeDid('+919429390403');
    await assignPhoneNumber(did.id, workspace.id);
    await assignPhoneNumber(did.id, workspace.id);

    const rows = await rentalsOf(did.id);
    expect(rows).toHaveLength(1);
    expect(rows[0].releasedAt).toBeNull();
  });

  it('onboarding opens a row', async () => {
    const did = await makeDid('+919429390403');
    const result = await onboardCustomer({
      email: 'ops@moomba.test',
      workspaceName: 'Moomba Foods',
      agentIds: [],
      phoneNumberIds: [did.id],
      credits: '500',
      tierId: null,
    });

    const rows = await rentalsOf(did.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ workspaceId: result.workspace.id, releasedAt: null });
    expect(rows[0].rentedAt).not.toBeNull();
  });
});

/**
 * A release served by the previous build during the deploy window leaves the
 * backfilled open row behind on a number that is back in the pool. The next
 * tenancy must close it rather than trip the one-open-row index.
 */
describe('a stale open row left by an older build', () => {
  async function staleDid(did: string) {
    const rival = await makeWorkspace(await makeAccount(`rival${did.slice(-2)}`), 'Rival');
    const number = await makeDid(did);
    await prisma.phoneNumberRental.create({
      data: { phoneNumberId: number.id, workspaceId: rival.id, rentedAt: new Date('2026-10-01') },
    });
    return { number, rival };
  }

  async function expectReopened(phoneNumberId: string, rivalId: string, holderId: string) {
    const rows = await rentalsOf(phoneNumberId);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ workspaceId: rivalId, reason: 'STAFF' });
    expect(rows[0]?.releasedAt).not.toBeNull();
    expect(rows[1]).toMatchObject({ workspaceId: holderId, releasedAt: null });
  }

  it('does not block a rent', async () => {
    const { number, rival } = await staleDid('+919429390401');
    await rentPhoneNumber({ phoneNumberId: number.id, workspace });
    await expectReopened(number.id, rival.id, workspace.id);
  });

  it('does not block a bulk rent by count', async () => {
    const { rentPhoneNumbers } = await import('../src/services/didRental.js');
    const { number, rival } = await staleDid('+919429390401');
    await makeDid('+919429390409');

    await rentPhoneNumbers({ count: 2, workspace });

    await expectReopened(number.id, rival.id, workspace.id);
  });

  it('does not block a staff assign', async () => {
    const { number, rival } = await staleDid('+919429390401');
    await assignPhoneNumber(number.id, workspace.id);
    await expectReopened(number.id, rival.id, workspace.id);
  });

  it('does not block onboarding', async () => {
    const { number, rival } = await staleDid('+919429390401');
    const result = await onboardCustomer({
      email: 'ops@moomba.test',
      workspaceName: 'Moomba Foods',
      agentIds: [],
      phoneNumberIds: [number.id],
      credits: '500',
      tierId: null,
    });
    await expectReopened(number.id, rival.id, result.workspace.id);
  });
});
