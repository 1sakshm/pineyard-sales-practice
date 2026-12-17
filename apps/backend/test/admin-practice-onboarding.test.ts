import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { prisma } from '../src/lib/prisma.js';
import { truncateAll } from './setup.js';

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
vi.mock('../src/services/agentHandover.js', () => ({ detachForeignResources: async () => undefined }));

const TOKEN = 'staff-token-for-practice-onboarding-tests';
process.env.ADMIN_STAFF_TOKEN = TOKEN;

const { createApp } = await import('../src/app.js');
const { setInviteEnqueuer } = await import('../src/services/practiceInvites.js');

/** Onboarding with the optional Sales Practice fieldset (v2 spec §6). */

const app = createApp();
let queued: string[];

beforeEach(async () => {
  await truncateAll();
  queued = [];
  setInviteEnqueuer(async (jobs) => {
    queued.push(...jobs.map((j) => j.id));
  });
});

afterEach(async () => {
  setInviteEnqueuer(null);
  await truncateAll();
});

const onboard = (practice: unknown) =>
  request(app)
    .post('/api/admin/customers/onboard')
    .set('X-Admin-Token', TOKEN)
    .send({ email: 'ops@moomba.test', workspaceName: 'Moomba Foods', credits: '500', practice });

describe('onboarding with Sales Practice', () => {
  it('creates the settings row and the first leads in the same request, and queues their invitations', async () => {
    const res = await onboard({ status: 'SETUP', leads: [{ email: 'Lead@Moomba.test', name: 'Priya' }, { email: 'lead@moomba.test' }] });
    expect(res.status).toBe(201);
    expect(res.body.data.practice).toEqual({ status: 'SETUP', leads: 1 });
    const workspaceId = res.body.data.workspace.id as string;
    expect(await prisma.practiceSettings.findUniqueOrThrow({ where: { workspaceId } })).toMatchObject({ status: 'SETUP', enabled: true });
    const leads = await prisma.salesLead.findMany({ where: { workspaceId } });
    expect(leads.map((l) => [l.email, l.name, l.inviteStatus])).toEqual([['lead@moomba.test', 'Priya', 'QUEUED']]);
    expect(queued).toEqual([leads[0]!.id]);
    const actions = (await prisma.practiceAuditLog.findMany({ where: { workspaceId } })).map((a) => a.action).sort();
    expect(actions).toEqual(['LEAD_ADDED', 'STATUS_CHANGED']);
  });

  it('leaves practice off when the fieldset is absent, and refuses OFF as a starting status', async () => {
    const res = await onboard(undefined);
    expect(res.status).toBe(201);
    expect(res.body.data.practice).toBeNull();
    expect(await prisma.practiceSettings.count()).toBe(0);
    await truncateAll();
    expect((await onboard({ status: 'OFF', leads: [] })).status).toBe(400);
  });
});
