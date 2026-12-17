import type { Account, Campaign, PhoneNumber, Workspace } from '@prisma/client';
import { prisma } from '../../src/lib/prisma.js';
import { makeAccount, makePhoneNumber, makeWorkspace } from '../helpers.js';

/**
 * One workspace with a case for every rule the lead rollup has — best-ever over
 * latest, folded spellings, an answer off a voicemail, a refused claim, a call
 * still ringing, imported history, BOTH and INBOUND-only campaigns, an
 * enrolment-less caller, a campaign with no bucket key, spend, WhatsApp, fat
 * variables and CSV columns — and a neighbouring workspace that must never show.
 * Shared by the Leads parity tests: a path is only proven equal on this.
 */

let seq = 0;

export interface Messy {
  owner: Account;
  ws: Workspace;
  did: PhoneNumber;
  outbound: Campaign;
  both: Campaign;
  inboundOnly: Campaign;
  unbucketed: Campaign;
  /** Campaign contact ids of the leads the tests name. */
  ids: Record<'ramesh' | 'voicemail' | 'refusedThenSilent' | 'coldAgain' | 'both1' | 'both3' | 'caller' | 'neverDialled', string>;
}

export async function contactIn(ws: Workspace, campaign: Campaign, fields: { name?: string; metadata?: object; createdAt?: Date } = {}) {
  seq += 1;
  const contact = await prisma.contact.create({
    data: {
      workspaceId: ws.id,
      phone: `+9198765${String(10000 + seq).padStart(5, '0')}`,
      name: fields.name,
      metadata: fields.metadata ?? {},
    },
  });
  return prisma.campaignContact.create({
    data: {
      campaignId: campaign.id,
      contactId: contact.id,
      createdAt: fields.createdAt ?? new Date(Date.UTC(2026, 8, 1, 0, 0, seq)),
    },
  });
}

export async function dial(
  m: Messy,
  cc: { id: string; campaignId: string },
  attemptNo: number,
  fields: {
    at?: Date;
    disposition?: string | null;
    answer?: [string, string];
    durationSecs?: number;
    refused?: boolean;
    variables?: object;
    sessionId?: string;
    spend?: bigint;
  } = {},
) {
  const at = fields.at ?? new Date(Date.UTC(2026, 8, 20, 5, attemptNo, seq % 60));
  const a = await prisma.callAttempt.create({
    data: {
      workspaceId: m.ws.id,
      accountId: m.owner.id,
      campaignId: cc.campaignId,
      campaignContactId: cc.id,
      attemptNo,
      startedAt: at,
      status: fields.refused ? 'FAILED' : 'COMPLETED',
      launchError: fields.refused ? 'refused' : null,
      resolvedAt: at,
      disposition: fields.disposition === undefined ? 'completed' : fields.disposition,
      durationSecs: fields.durationSecs ?? 30,
      extraction: fields.answer ? { [fields.answer[0]]: fields.answer[1] } : undefined,
      variables: fields.variables,
      upstreamSessionId: fields.sessionId,
    },
  });
  if (fields.spend) {
    await prisma.creditTransaction.create({
      data: { accountId: m.owner.id, workspaceId: m.ws.id, callAttemptId: a.id, amount: -fields.spend, type: 'CALL_USAGE', reference: a.id },
    });
  }
  return a;
}

export async function arrival(
  m: Messy,
  campaign: Campaign,
  cc: { id: string } | null,
  fields: { settled?: boolean; durationSecs?: number; answer?: [string, string]; sessionId?: string; at?: Date } = {},
) {
  seq += 1;
  const at = fields.at ?? new Date(Date.UTC(2026, 8, 21, 6, seq % 60));
  return prisma.campaignInboundCall.create({
    data: {
      campaignId: campaign.id,
      campaignContactId: cc?.id ?? null,
      workspaceId: m.ws.id,
      phoneNumberId: m.did.id,
      fromNumber: `+9199999${String(10000 + seq).padStart(5, '0')}`,
      arrivedAt: at,
      endedAt: fields.settled ? new Date(at.getTime() + 60_000) : null,
      durationSecs: fields.durationSecs ?? null,
      disposition: fields.settled ? 'answered' : null,
      extraction: fields.answer ? { [fields.answer[0]]: fields.answer[1] } : undefined,
      upstreamSessionId: fields.sessionId,
    },
  });
}

export async function whatsapp(sessionId: string, outcome: 'SENT' | 'SKIPPED' | 'FAILED', day: number) {
  seq += 1;
  await prisma.whatsappMessage.create({
    data: {
      dedupeKey: `wa-${seq}`,
      upstreamSessionId: sessionId,
      toNumber: '+91',
      outcome,
      eventAt: new Date(Date.UTC(2026, 8, day)),
      templateRef: `tpl-${outcome.toLowerCase()}`,
    },
  });
}

/** A workspace with every case the rollup has a rule for, and a neighbour. */
export async function seedMessy(): Promise<Messy> {
  const owner = await makeAccount('owner');
  const ws = await makeWorkspace(owner, 'Touchbase');
  const did = await makePhoneNumber(ws, '+9180000');
  const campaign = (fields: Partial<Campaign>) =>
    prisma.campaign.create({
      data: { workspaceId: ws.id, status: 'RUNNING', timezone: 'Asia/Kolkata', name: 'x', ...fields },
    });
  const m: Messy = {
    owner,
    ws,
    did,
    outbound: await campaign({
      name: 'Autopay',
      type: 'OUTBOUND',
      leadBucketKey: 'disposition',
      wonBuckets: ['HOT', 'WARM'],
      variableMap: { 'Shop City': 'customer_city', 'Business Name': 'business_name' },
    }),
    both: await campaign({ name: 'Both ways', type: 'BOTH', leadBucketKey: 'lead_tier', wonBuckets: ['Interested'] }),
    inboundOnly: await campaign({ name: 'Inbound', type: 'INBOUND', leadBucketKey: 'lead_tier', wonBuckets: ['Interested'] }),
    unbucketed: await campaign({ name: 'No buckets', type: 'OUTBOUND', leadBucketKey: null }),
    ids: {} as Messy['ids'],
  };
  const fat = 'x'.repeat(4_000);

  // Outbound: best-ever beats latest; spellings fold; a voicemail answer is not one.
  const ramesh = await contactIn(ws, m.outbound, { metadata: { 'shop city': 'Bhopal', unrelated: fat } });
  await dial(m, ramesh, 1, {
    answer: ['disposition', 'HOT'],
    durationSecs: 90,
    sessionId: 'sess-ramesh-1',
    spend: 12_500n,
    variables: { contact_name: 'Ramesh', business_name: 'Agarwal Sweets', transcript_memory: fat },
  });
  await dial(m, ramesh, 2, { answer: ['disposition', 'COLD'], durationSecs: 40, sessionId: 'sess-ramesh-2', spend: 5_000n });
  await whatsapp('sess-ramesh-1', 'SKIPPED', 20);
  await whatsapp('sess-ramesh-2', 'SENT', 22);

  const hotAgain = await contactIn(ws, m.outbound, { name: 'Suresh' });
  await dial(m, hotAgain, 1, { answer: ['disposition', 'Hot '], durationSecs: 70 });
  for (const spelling of ['Not Interested', 'not interested', 'NOT  INTERESTED']) {
    const cc = await contactIn(ws, m.outbound);
    await dial(m, cc, 1, { answer: ['disposition', spelling], durationSecs: 25 });
  }
  // Two leads say COLD once each, one says cold three times: the name goes by
  // calls, so `cold` — only if every call is counted, not every lead.
  const cold = await contactIn(ws, m.outbound);
  await dial(m, cold, 1, { answer: ['disposition', 'COLD'], durationSecs: 33 });
  const coldAgain = await contactIn(ws, m.outbound);
  for (const n of [1, 2, 3]) await dial(m, coldAgain, n, { answer: ['disposition', 'cold'], durationSecs: 20 });

  const voicemail = await contactIn(ws, m.outbound);
  await dial(m, voicemail, 1, { disposition: 'voicemail', answer: ['disposition', 'Maybe'] });

  const refusedThenSilent = await contactIn(ws, m.outbound);
  // Never placed, though its disposition alone would read as reached.
  await dial(m, refusedThenSilent, 1, { refused: true, disposition: 'completed', answer: ['disposition', 'Ghost'] });
  await dial(m, refusedThenSilent, 2, { disposition: 'no_answer', durationSecs: 0 });

  const reachedNoBucket = await contactIn(ws, m.outbound, { metadata: { 'business name': 'Gupta Traders' } });
  await dial(m, reachedNoBucket, 1, { durationSecs: 45, variables: { contact_name: 'Gupta' } });

  const imported = await contactIn(ws, m.outbound, { createdAt: new Date(Date.UTC(2026, 8, 25)) });
  await dial(m, imported, 1, { at: new Date(Date.UTC(2026, 7, 1)), answer: ['disposition', 'WARM'], durationSecs: 61 });

  const neverDialled = await contactIn(ws, m.outbound, { name: 'Never Dialled', metadata: { 'Shop City': 'Indore' } });

  // Both: dialled and rang back; one only rang back; one call still ringing.
  const both1 = await contactIn(ws, m.both);
  await dial(m, both1, 1, { answer: ['lead_tier', 'interested'], durationSecs: 80, sessionId: 'sess-both-1' });
  await arrival(m, m.both, both1, { settled: true, durationSecs: 200, answer: ['lead_tier', 'Callback'], sessionId: 'sess-both-in-1' });
  await whatsapp('sess-both-in-1', 'FAILED', 23);
  const both2 = await contactIn(ws, m.both);
  await arrival(m, m.both, both2, { settled: true, durationSecs: 50, answer: ['lead_tier', 'Callback'] });
  const both3 = await contactIn(ws, m.both);
  await arrival(m, m.both, both3, { answer: ['lead_tier', 'Pending'] });

  // Inbound only: a known caller, and a caller nobody enrolled.
  const caller = await contactIn(ws, m.inboundOnly);
  await arrival(m, m.inboundOnly, caller, { settled: true, durationSecs: 140, answer: ['lead_tier', 'Interested'] });
  await arrival(m, m.inboundOnly, null, { settled: true, durationSecs: 20, answer: ['lead_tier', 'Callback'] });
  await arrival(m, m.inboundOnly, null, { settled: true, durationSecs: 20, answer: ['lead_tier', 'callback'] });

  // No bucket key: answers exist but are never tiers.
  const plain = await contactIn(ws, m.unbucketed);
  await dial(m, plain, 1, { answer: ['disposition', 'HOT'], durationSecs: 55 });

  // A neighbour whose rows must never show up.
  const other = await makeAccount('other');
  const ows = await makeWorkspace(other, 'Neighbour');
  const oc = await prisma.campaign.create({
    data: { workspaceId: ows.id, name: 'Theirs', leadBucketKey: 'disposition', wonBuckets: ['HOT'] },
  });
  const ocontact = await prisma.contact.create({ data: { workspaceId: ows.id, phone: '+919000000001' } });
  const occ = await prisma.campaignContact.create({ data: { campaignId: oc.id, contactId: ocontact.id } });
  await prisma.callAttempt.create({
    data: {
      workspaceId: ows.id,
      accountId: other.id,
      campaignId: oc.id,
      campaignContactId: occ.id,
      attemptNo: 1,
      startedAt: new Date(Date.UTC(2026, 8, 20)),
      resolvedAt: new Date(Date.UTC(2026, 8, 20)),
      status: 'COMPLETED',
      disposition: 'completed',
      durationSecs: 60,
      extraction: { disposition: 'HOT' },
    },
  });

  m.ids = {
    ramesh: ramesh.id,
    voicemail: voicemail.id,
    refusedThenSilent: refusedThenSilent.id,
    coldAgain: coldAgain.id,
    both1: both1.id,
    both3: both3.id,
    caller: caller.id,
    neverDialled: neverDialled.id,
  };
  return m;
}
