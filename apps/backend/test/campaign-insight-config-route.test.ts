import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { Prisma, type CampaignStatus } from '@prisma/client';

/**
 * A campaign's reporting settings on the campaign API.
 *
 * `insightConfig` decides how the Analytics tab, the Calls log and the Leads
 * page read a campaign's calls, and nothing the dialer does. So it is editable
 * in every status — the lead-bucket settings' rule — and a campaign that
 * finished last week is exactly the one worth configuring a report for.
 */
vi.mock('../src/adapter/vocobase.js', () => ({
  voicelinkCallReady: vi.fn(),
  startCall: vi.fn(),
  getConcurrency: vi.fn(),
  getCall: vi.fn(),
}));

const { createApp } = await import('../src/app.js');
const { prisma } = await import('../src/lib/prisma.js');
const { truncateAll } = await import('./setup.js');
const { addMember, as, makeAccount, makeAgent, makeWorkspace } = await import('./helpers.js');

const app = createApp();
const ALICE = as('user_alice', 'alice@pineyard.test');
const BOB = as('user_bob', 'bob@pineyard.test');

const CONFIG = {
  themes: [{ id: 'rate', label: 'Asked for rates', keywords: ['Rate list', 'price'], action: true }],
  fields: { business: 'shop_name' },
  uploadWindow: { startHour: 9, endHour: 11 },
  dailySummary: { enabled: true, hour: 19 },
};

beforeEach(async () => {
  await truncateAll();
});

async function seed(status: CampaignStatus = 'RUNNING') {
  const alice = await makeAccount('alice');
  const ws = await makeWorkspace(alice, 'Moomba');
  const agent = await makeAgent(ws, 'Caller');
  const campaign = await prisma.campaign.create({
    data: {
      workspaceId: ws.id,
      name: 'Outbound',
      status,
      agentId: agent.id,
      variableMap: { Name: 'contact_name', City: 'city' },
      ...(status === 'STOPPED' ? { stoppedAt: new Date() } : {}),
    },
  });

  return { alice, ws, agent, campaign };
}

const patch = (ws: string, id: string, body: unknown, who = ALICE) =>
  request(app).patch(`/api/workspaces/${ws}/campaigns/${id}`).set(...who).send(body);

const stored = async (id: string) =>
  (await prisma.campaign.findUniqueOrThrow({ where: { id }, select: { insightConfig: true } })).insightConfig;

describe('PATCH insightConfig', () => {
  it.each<CampaignStatus>(['DRAFT', 'RUNNING', 'PAUSED', 'COMPLETED', 'STOPPED'])(
    'is accepted on a %s campaign',
    async (status) => {
      const { ws, campaign } = await seed(status);

      const res = await patch(ws.id, campaign.id, { insightConfig: CONFIG });

      expect(res.status).toBe(200);
      expect(res.body.data.insightConfig).toMatchObject({ dailySummary: { enabled: true, hour: 19 } });
      // Normalised by the schema on the way in: keywords are stored lower-cased.
      expect(await stored(campaign.id)).toEqual({
        ...CONFIG,
        themes: [{ ...CONFIG.themes[0], keywords: ['rate list', 'price'] }],
      });
    },
  );

  it('is accepted beside a resubmitted form that changes nothing locked', async () => {
    const { ws, campaign } = await seed('RUNNING');

    const res = await patch(ws.id, campaign.id, { name: 'Outbound', insightConfig: CONFIG });

    expect(res.status).toBe(200);
    expect(await stored(campaign.id)).not.toBeNull();
  });

  it('does not excuse a locked field beside it, and the refusal names only that field', async () => {
    const { ws, campaign } = await seed('RUNNING');

    const res = await patch(ws.id, campaign.id, { name: 'Renamed', insightConfig: CONFIG });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('CAMPAIGN_CONFIG_LOCKED');
    expect(res.body.error.message).toMatch(/^Cannot change name on a running campaign/);
    expect(res.body.error.message).not.toContain('insightConfig');
    expect(await stored(campaign.id)).toBeNull();
  });

  it('refuses an invalid config with the first schema message', async () => {
    const { ws, campaign } = await seed();

    const res = await patch(ws.id, campaign.id, {
      insightConfig: { uploadWindow: { startHour: 11, endHour: 9 } },
    });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.message).toContain('The upload window must end after it starts.');
    expect(await stored(campaign.id)).toBeNull();
  });

  it('refuses a key the schema does not know', async () => {
    const { ws, campaign } = await seed();

    const res = await patch(ws.id, campaign.id, { insightConfig: { colour: 'red' } });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('refuses something that is not an object', async () => {
    const { ws, campaign } = await seed();

    for (const insightConfig of ['all', 7, [CONFIG]]) {
      const res = await patch(ws.id, campaign.id, { insightConfig });
      expect(res.status).toBe(400);
    }
  });

  it('clears the column with null, as SQL NULL', async () => {
    const { ws, campaign } = await seed();
    await prisma.campaign.update({ where: { id: campaign.id }, data: { insightConfig: CONFIG } });

    const res = await patch(ws.id, campaign.id, { insightConfig: null });

    expect(res.status).toBe(200);
    expect(
      await prisma.campaign.count({ where: { id: campaign.id, insightConfig: { equals: Prisma.DbNull } } }),
    ).toBe(1);
  });

  it('leaves the column alone when the body does not mention it', async () => {
    const { ws, campaign } = await seed('DRAFT');
    await prisma.campaign.update({ where: { id: campaign.id }, data: { insightConfig: CONFIG } });

    const res = await patch(ws.id, campaign.id, { name: 'Renamed' });

    expect(res.status).toBe(200);
    expect(await stored(campaign.id)).toEqual(CONFIG);
  });

  it('is ADMIN only', async () => {
    const { ws, campaign } = await seed();
    await addMember(ws, await makeAccount('bob'), 'MEMBER');

    const res = await patch(ws.id, campaign.id, { insightConfig: CONFIG }, BOB);

    expect(res.status).toBe(403);
    expect(await stored(campaign.id)).toBeNull();
  });

  it('is a 404 for another workspace’s campaign', async () => {
    const { campaign } = await seed();
    const other = await makeWorkspace(await makeAccount('bob'), 'Other');

    const res = await patch(other.id, campaign.id, { insightConfig: CONFIG }, BOB);

    expect(res.status).toBe(404);
  });
});

describe('GET a campaign’s insight settings', () => {
  const get = (ws: string, id: string, who = ALICE) =>
    request(app).get(`/api/workspaces/${ws}/campaigns/${id}`).set(...who);

  it('returns the stored config, the guess and the variable keys', async () => {
    const { alice, ws, campaign } = await seed();
    await prisma.campaign.update({ where: { id: campaign.id }, data: { insightConfig: CONFIG } });

    // A dial that carried variables the map does not name: the keys the
    // campaign actually sends are read off its attempts as well.
    const contact = await prisma.contact.create({ data: { workspaceId: ws.id, phone: '+919876500001' } });
    const cc = await prisma.campaignContact.create({ data: { campaignId: campaign.id, contactId: contact.id } });
    await prisma.callAttempt.create({
      data: {
        workspaceId: ws.id,
        accountId: alice.id,
        campaignId: campaign.id,
        campaignContactId: cc.id,
        attemptNo: 1,
        status: 'COMPLETED',
        variables: { contact_name: 'Asha', shop_name: 'Asha Stores', business_category: 'Kirana' },
      },
    });

    const res = await get(ws.id, campaign.id);

    expect(res.status).toBe(200);
    expect(res.body.data.insightConfig).toMatchObject({ uploadWindow: { startHour: 9, endHour: 11 } });
    // The map's keys in the order the stored JSON gives them, then the dials'.
    expect(res.body.data.insightVariableKeys).toEqual(['city', 'contact_name', 'shop_name', 'business_category']);
    expect(res.body.data.insightFieldGuess).toEqual({
      name: 'contact_name',
      business: 'shop_name',
      city: 'city',
      category: 'business_category',
      volume: null,
    });
  });

  it('returns null for a campaign that never configured insights', async () => {
    const { ws, campaign } = await seed();

    const res = await get(ws.id, campaign.id);

    expect(res.body.data.insightConfig).toBeNull();
    expect(res.body.data.insightVariableKeys).toEqual(['city', 'contact_name']);
  });

  /**
   * The disqualified buckets the report counts while nothing is stored, from
   * the bucket names the panel lists. Without it the panel showed every box
   * unticked beside a report counting NOT INTERESTED as disqualified.
   */
  async function bucketed(answers: string[], wonBuckets: string[] = []) {
    const seeded = await seed();
    const { alice, ws, campaign } = seeded;
    await prisma.campaign.update({ where: { id: campaign.id }, data: { leadBucketKey: 'interest', wonBuckets } });

    for (const [i, answer] of answers.entries()) {
      const contact = await prisma.contact.create({ data: { workspaceId: ws.id, phone: `+91987650010${i}` } });
      const cc = await prisma.campaignContact.create({ data: { campaignId: campaign.id, contactId: contact.id } });
      await prisma.callAttempt.create({
        data: {
          workspaceId: ws.id,
          accountId: alice.id,
          campaignId: campaign.id,
          campaignContactId: cc.id,
          attemptNo: 1,
          status: 'COMPLETED',
          disposition: 'completed',
          extraction: { interest: answer },
        },
      });
    }

    return seeded;
  }

  it('returns the disqualified buckets the backend guesses, folded', async () => {
    const { ws, campaign } = await bucketed(['Not interested', 'Hot', 'Hot']);

    const res = await get(ws.id, campaign.id);

    expect(res.status).toBe(200);
    expect(res.body.data.leadBuckets.buckets.map((b: { name: string }) => b.name)).toEqual(['Hot', 'Not interested']);
    expect(res.body.data.insightDisqualifiedGuess).toEqual(['not interested']);
  });

  it('guesses over the won buckets and a stored order too, the names the panel lists', async () => {
    const { ws, campaign } = await bucketed(['Hot'], ['DNC']);
    await prisma.campaign.update({
      where: { id: campaign.id },
      data: { insightConfig: { bucketOrder: ['hot', 'not_interested'] } },
    });

    const res = await get(ws.id, campaign.id);

    expect(res.body.data.insightDisqualifiedGuess).toEqual(['dnc', 'not interested']);
  });

  it('still sends the guess when a choice is stored, so the panel can offer it back', async () => {
    const { ws, campaign } = await bucketed(['Not interested', 'Hot']);
    await prisma.campaign.update({
      where: { id: campaign.id },
      data: { insightConfig: { disqualifiedBuckets: [] } },
    });

    const res = await get(ws.id, campaign.id);

    expect(res.body.data.insightConfig).toEqual({ disqualifiedBuckets: [] });
    expect(res.body.data.insightDisqualifiedGuess).toEqual(['not interested']);
  });

  it('returns an empty guess for a campaign that sorts no leads', async () => {
    const { ws, campaign } = await seed();

    const res = await get(ws.id, campaign.id);

    expect(res.body.data.insightDisqualifiedGuess).toEqual([]);
  });

  it('keeps every field it already returned', async () => {
    const { ws, campaign } = await seed();

    const res = await get(ws.id, campaign.id);

    for (const key of ['id', 'name', 'status', 'outcomes', 'leadBuckets', 'retryCount', 'agent']) {
      expect(res.body.data).toHaveProperty(key);
    }
  });

  it('is readable by a MEMBER', async () => {
    const { ws, campaign } = await seed();
    await addMember(ws, await makeAccount('bob'), 'MEMBER');

    const res = await get(ws.id, campaign.id, BOB);

    expect(res.status).toBe(200);
    expect(res.body.data).toHaveProperty('insightFieldGuess');
  });

  it('does not add the fields to the campaign list', async () => {
    const { ws } = await seed();

    const res = await request(app).get(`/api/workspaces/${ws.id}/campaigns`).set(...ALICE);

    expect(res.status).toBe(200);
    const [row] = res.body.data.campaigns;
    expect(row).not.toHaveProperty('insightConfig');
    expect(row).not.toHaveProperty('insightFieldGuess');
    expect(row).not.toHaveProperty('insightDisqualifiedGuess');
  });
});
