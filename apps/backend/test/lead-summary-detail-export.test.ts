import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { truncateAll } from './setup.js';
import { seedMessy, type Messy } from './fixtures/messyWorkspace.js';
import { makeWorkspace } from './helpers.js';
import { prisma } from '../src/lib/prisma.js';
import { env } from '../src/lib/env.js';
import {
  clearLeadsCache,
  leadDetail,
  parseLeadsQuery,
  prepareLeadsExport,
  streamLeadsExport,
} from '../src/services/leads.js';
import { runLeadSummaryRefresh } from '../src/services/leadSummary/refresh.js';

/**
 * Lead detail and the CSV export read the stored summaries too once the page
 * does: through the in-memory index they would build a whole workspace on
 * every click, now that the list no longer keeps that index warm. Each must
 * answer exactly as the index path does.
 */

vi.mock('../src/adapter/vocobase.js', () => ({
  getCall: vi.fn(),
  getCallRecordingUrl: vi.fn(),
  fetchRecording: vi.fn(),
  listCalls: vi.fn(async () => ({ calls: [] })),
}));

const previous = env.leadsFromSummary;

beforeEach(async () => {
  await truncateAll();
  clearLeadsCache();
  vi.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  env.leadsFromSummary = previous;
  vi.restoreAllMocks();
});

async function summarised(): Promise<Messy> {
  const m = await seedMessy();
  await runLeadSummaryRefresh({ sweepBatch: 10_000, steadySweepBatch: 0 });
  return m;
}

async function viaIndex<T>(run: () => Promise<T>): Promise<T | { error: string }> {
  env.leadsFromSummary = false;
  clearLeadsCache();
  return outcome(run);
}

async function viaSummary<T>(run: () => Promise<T>): Promise<T | { error: string }> {
  env.leadsFromSummary = true;
  clearLeadsCache();
  return outcome(run);
}

async function outcome<T>(run: () => Promise<T>): Promise<T | { error: string }> {
  try {
    return await run();
  } catch (error) {
    return { error: (error as Error).message };
  }
}

async function csv(workspaceId: string, raw: Record<string, string>): Promise<string> {
  const prepared = await prepareLeadsExport(workspaceId, parseLeadsQuery(raw));
  let out = '';
  await streamLeadsExport(prepared, (chunk) => {
    out += chunk;
  });
  return out;
}

describe('lead detail from the summaries', () => {
  it('answers exactly as the index path does, for every lead and a foreign one', async () => {
    const m = await summarised();
    const ids = (await prisma.campaignContact.findMany({ select: { id: true } })).map((c) => c.id);

    for (const id of ids) {
      expect(await viaSummary(() => leadDetail(m.ws.id, id)), id).toEqual(await viaIndex(() => leadDetail(m.ws.id, id)));
    }
  });

  it('decides membership from the summaries, not the in-memory index', async () => {
    const m = await summarised();
    await prisma.campaignLeadSummary.delete({ where: { campaignContactId: m.ids.ramesh } });

    expect(await viaSummary(() => leadDetail(m.ws.id, m.ids.ramesh))).toEqual({ error: 'Lead not found.' });
    expect(await viaIndex(() => leadDetail(m.ws.id, m.ids.ramesh))).not.toHaveProperty('error');
  });
});

describe('the leads export from the summaries', () => {
  it('writes exactly the file the index path writes, for every bucket, direction, search and campaign', async () => {
    const m = await summarised();
    const buckets = ['all', 't:hot', 't:cold', 't:interested', 'reached_unbucketed', 'not_connected', 'not_dialled', 't:nonsense'];

    for (const campaignId of [null, m.outbound.id]) {
      for (const bucket of buckets) {
        for (const direction of ['all', 'inbound']) {
          for (const q of [null, 'ramesh', '%']) {
            const raw: Record<string, string> = { bucket, direction };
            if (campaignId) raw.campaignId = campaignId;
            if (q) raw.q = q;
            expect(await viaSummary(() => csv(m.ws.id, raw)), JSON.stringify(raw)).toEqual(await viaIndex(() => csv(m.ws.id, raw)));
          }
        }
      }
    }
  });

  it('selects its leads from the summaries, not the in-memory index', async () => {
    const m = await summarised();
    await prisma.campaignLeadSummary.delete({ where: { campaignContactId: m.ids.ramesh } });
    const ramesh = await prisma.campaignContact.findUniqueOrThrow({ where: { id: m.ids.ramesh }, include: { contact: true } });
    const phone = ramesh.contact.phone.replace('+', '');

    expect(await viaSummary(() => csv(m.ws.id, { bucket: 'all' }))).not.toContain(phone);
    expect(await viaIndex(() => csv(m.ws.id, { bucket: 'all' }))).toContain(phone);
  });
});

describe('after a transfer re-points an enrolment at another workspace\'s contact', () => {
  async function remapped() {
    const m = await summarised();
    const elsewhere = await makeWorkspace(m.owner, 'Elsewhere');
    const cc = await prisma.campaignContact.findUniqueOrThrow({ where: { id: m.ids.neverDialled }, include: { contact: true } });
    const theirs = await prisma.contact.create({ data: { workspaceId: elsewhere.id, phone: cc.contact.phone, name: 'Their Own Name' } });
    await prisma.campaign.update({ where: { id: m.outbound.id }, data: { workspaceId: elsewhere.id } });
    await prisma.campaignContact.update({ where: { id: cc.id }, data: { contactId: theirs.id } });
    env.leadsFromSummary = true;
    clearLeadsCache();
    return { m, elsewhere, cc };
  }

  it("the export never writes the row read under the old contact", async () => {
    const { elsewhere } = await remapped();

    expect(await csv(elsewhere.id, { bucket: 'all' })).not.toContain('Never Dialled');
  });

  it('the detail is a 404 until the job re-reads the lead', async () => {
    const { elsewhere, cc } = await remapped();

    expect(await outcome(() => leadDetail(elsewhere.id, cc.id))).toEqual({ error: 'Lead not found.' });
  });
});
