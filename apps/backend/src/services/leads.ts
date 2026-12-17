import { ApiError } from '../lib/errors.js';
import { prisma } from '../lib/prisma.js';
import { campaignInWorkspace } from '../lib/campaign.js';
import { createPromiseCache } from '../lib/promiseCache.js';
import { phoneMatches, phoneSearch, type PhoneSearch } from '../lib/contactSearch.js';
import { normalizeTranscript } from '../lib/serialize.js';
import type { LeadField } from '../lib/insightConfig.js';
import {
  CUSTOMER_ROLES,
  displayCredits,
  isRecord,
  latestWhatsapp,
  loadCallFacts,
  loadInsightCampaigns,
  loadLeadContacts,
  loadLeadRollups,
  loadTiers,
  rollupLeads,
  type InsightCampaign,
  type LeadRollup,
  type Tier,
  type WhatsappFact,
} from '../lib/campaignInsights/core.js';
import { toCsvLine, type ExportSink } from './analyticsExport.js';
import {
  STATE_TABS,
  TIER_PREFIX,
  assertBucket,
  buildTabsFromCounts,
  defaultBucket,
  type BucketCount,
  type LeadTab,
} from './leadTabs.js';
import { callLogDetail, durationRangeParams, positiveParam, searchParam, summaryOf, type CallLogDetail } from './callLog.js';
import { env } from '../lib/env.js';
import { listLeadsFromSummary, selectFromSummary, storedTiers, summaryLeadCampaign } from './leadSummary/read.js';

/**
 * The Leads page: one row per campaign contact, at its best-ever bucket,
 * merged across the workspace's campaigns.
 *
 * Everything here is a reading of `rollupLeads` — the same rollup the campaign
 * Analytics tab reads — so a lead's bucket on this page and its bucket in a
 * campaign's report cannot disagree. This is the one reader that includes
 * INBOUND-only campaigns: their callers are leads somebody works, even though
 * no dial ever reached them. Every other reader is about dialling and keeps
 * them out.
 *
 * The page never holds a workspace's calls at once. It keeps one small
 * `LeadSummary` per lead (the index, cached 30 s), built a chunk of contacts at
 * a time; the rows on screen, a lead's detail and each export batch are rolled
 * up in full for just those leads. Holding every dial, every contact's CSV row
 * and every WhatsApp message of a large workspace together is what took the
 * process past 2 GiB, every time somebody opened this page (2026-10-03..05).
 */

export const DEFAULT_LEADS_PAGE_SIZE = 50;
export const MAX_LEADS_PAGE_SIZE = 200;
const MAX_PAGE = 1_000_000;

/** Representative calls read per round trip by the export. */
export const EXPORT_BATCH = 200;

type LeadFields = Record<LeadField, string | null>;

export type { LeadTab } from './leadTabs.js';

export interface LeadRow {
  id: string;
  campaign: { id: string; name: string };
  phone: string;
  fields: LeadFields;
  attempts: number;
  /** Calls this lead made to the campaign, settled or not. */
  inboundCalls: number;
  longestCallSecs: number | null;
  tier: { key: string; name: string; won: boolean } | null;
  whatsapp: { status: 'sent' | 'skipped' | 'failed'; at: string } | null;
  enrolledAt: string;
  importedHistory: boolean;
}

/** Leads per direction, inside the search and the campaign, over every bucket. */
export interface LeadDirections {
  all: number;
  outbound: number;
  inbound: number;
}

export interface LeadsPage {
  tabs: LeadTab[];
  directions: LeadDirections;
  bucket: string;
  items: LeadRow[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface LeadDetail {
  id: string;
  statusMix: { label: string; count: number }[];
  costCredits: number;
  representativeCall: CallLogDetail | null;
  whatsapp: { status: 'sent' | 'skipped' | 'failed'; at: string; template: string | null }[];
}

// ---------------------------------------------------------------------------
// The index, cached
// ---------------------------------------------------------------------------

/**
 * What the page keeps of a lead between requests: enough to put it under a
 * tab, a direction and a search, sort it and draw its row. What only a row's
 * detail or the export reads — the session ids, the status mix, the spend,
 * the representative call — is read again for those leads when asked.
 */
export const LEAD_SUMMARY_KEYS = [
  'id',
  'campaignId',
  'phone',
  'fields',
  'placed',
  'inboundCalls',
  'lastPlacedAt',
  'lastInboundAt',
  'enrolledAt',
  'longestReachedSecs',
  'tier',
  'state',
  'importedHistory',
] as const satisfies readonly (keyof LeadRollup)[];

export type LeadSummary = Pick<LeadRollup, (typeof LEAD_SUMMARY_KEYS)[number]>;

export interface LeadIndex {
  campaigns: InsightCampaign[];
  tiers: Map<string, Tier[]>;
  leads: LeadSummary[];
}

/**
 * Contacts rolled up per round trip while building the index. Measured on a
 * seeded 40k-contact, 120k-dial workspace: 1,000 peaks the heap at ~112 MB but
 * takes 40 round trips; 5,000 peaks at ~187 MB in 8; 2,500 sits between
 * (~120-170 MB, 16). The whole-snapshot read it replaced peaked at ~386 MB.
 */
export const LEAD_INDEX_CHUNK = 2_500;

function summarise(lead: LeadRollup): LeadSummary {
  return Object.fromEntries(LEAD_SUMMARY_KEYS.map((k) => [k, lead[k]])) as LeadSummary;
}

/**
 * Every lead of the workspace, summarised, `chunk` contacts at a time: the
 * calls and contact rows of one chunk are dropped before the next is read, so
 * what this holds is the summaries, not the workspace.
 */
export async function loadLeadIndex(workspaceId: string, chunk: number = LEAD_INDEX_CHUNK): Promise<LeadIndex> {
  const campaigns = await loadInsightCampaigns(workspaceId, { includeInboundOnly: true });
  const [tiers, contacts] = await Promise.all([
    loadTiers(campaigns),
    prisma.campaignContact.findMany({
      where: { campaignId: { in: campaigns.map((c) => c.id) } },
      select: { id: true },
      orderBy: { id: 'asc' },
    }),
  ]);

  const leads: LeadSummary[] = [];
  for (let start = 0; start < contacts.length; start += chunk) {
    const scope = { contactIds: contacts.slice(start, start + chunk).map((c) => c.id) };
    const [facts, rows] = await Promise.all([loadCallFacts(campaigns, scope), loadLeadContacts(campaigns, scope)]);
    for (const lead of rollupLeads(campaigns, rows, facts, tiers)) leads.push(summarise(lead));
  }
  return { campaigns, tiers, leads };
}

/**
 * Thirty seconds, and at most fifty workspaces at once: switching tab, typing
 * in the search box and paging are all the same index looked at differently,
 * and rebuilding it per keystroke would make the page's cost scale with how
 * fast somebody types.
 */
const indexes = createPromiseCache<LeadIndex>({ ttlMs: 30_000, maxEntries: 50 });

function indexOf(workspaceId: string): Promise<LeadIndex> {
  return indexes.get(workspaceId, () => loadLeadIndex(workspaceId));
}

/** Test seam: forget every cached index. */
export function clearLeadsCache(): void {
  indexes.clear();
  readiness.clear();
}

/** The full rollup of these leads, by id, with their WhatsApp messages. */
async function rollupsOf(index: LeadIndex, ids: readonly string[]) {
  const { leads, whatsapp } = await loadLeadRollups(index.campaigns, index.tiers, ids);
  return { byId: new Map(leads.map((l) => [l.id, l])), whatsapp };
}

// ---------------------------------------------------------------------------
// Tabs
// ---------------------------------------------------------------------------

/** The tab a lead sits under. */
function bucketOf(lead: Pick<LeadSummary, 'tier' | 'state'>): string {
  return lead.tier ? `${TIER_PREFIX}${lead.tier.key}` : lead.state;
}

// ---------------------------------------------------------------------------
// Direction
// ---------------------------------------------------------------------------

export const DIRECTIONS = ['all', 'outbound', 'inbound'] as const;
export type Direction = (typeof DIRECTIONS)[number];

/**
 * Outbound: the lead is on a list that dials — an OUTBOUND or BOTH campaign —
 * or something did dial it. Inbound: it has called in, whether or not that
 * call has settled. A BOTH lead who was dialled and also rang back is both,
 * and a lead on a BOTH list who only ever called in is both too: it is still
 * on the dial list.
 */
function inDirection(lead: LeadSummary, direction: Direction, types: ReadonlyMap<string, string>): boolean {
  if (direction === 'all') return true;
  if (direction === 'inbound') return lead.inboundCalls > 0;
  return types.get(lead.campaignId) !== 'INBOUND' || lead.placed > 0;
}

function countDirections(leads: readonly LeadSummary[], types: ReadonlyMap<string, string>): LeadDirections {
  let outbound = 0;
  let inbound = 0;
  for (const lead of leads) {
    if (inDirection(lead, 'outbound', types)) outbound += 1;
    if (inDirection(lead, 'inbound', types)) inbound += 1;
  }
  return { all: leads.length, outbound, inbound };
}

/**
 * The tabs, counted over the leads in scope and never over the search.
 *
 * A tier is one tab across every campaign that produced it, keyed by its
 * folded name. It is won when any of those campaigns wins it, and ranks at
 * the best rank any of them gives it — won tabs first, because a won lead is
 * the one somebody should be calling back, then by that rank, then by size.
 * The name shown is the spelling most of its leads carry.
 */
function buildTabs(
  tiersByCampaign: ReadonlyMap<string, Tier[]>,
  campaignIds: Set<string>,
  leads: LeadSummary[],
  /** Every lead of these campaigns, whatever the direction. */
  campaignLeads: LeadSummary[],
): LeadTab[] {
  const counts = new Map<string, BucketCount>();
  for (const lead of leads) {
    const bucket = bucketOf(lead);
    const k = `${lead.campaignId}\u0000${bucket}`;
    const entry = counts.get(k) ?? { campaignId: lead.campaignId, bucket, count: 0 };
    entry.count += 1;
    counts.set(k, entry);
  }
  const reachedAnywhere = campaignLeads.some((l) => bucketOf(l) === 'reached_unbucketed');
  return buildTabsFromCounts(tiersByCampaign, campaignIds, [...counts.values()], reachedAnywhere);
}

// ---------------------------------------------------------------------------
// Query
// ---------------------------------------------------------------------------

export interface LeadsQuery {
  campaignId: string | null;
  /** Absent means "the first tab with leads" on the list, "all" on the export. */
  bucket: string | null;
  q: string | null;
  direction: Direction;
  /** Inclusive bounds on the lead's longest answered call, in seconds. */
  minDurationSecs: number | null;
  maxDurationSecs: number | null;
  page: number;
  pageSize: number;
}

/** What narrows the list inside a tab: the search and the duration. Neither
 *  moves a tab's count, which is over the leads in scope. */
export type LeadsFilter = Pick<LeadsQuery, 'q' | 'minDurationSecs' | 'maxDurationSecs'>;

function single(name: string, raw: unknown): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'string') throw new ApiError(400, 'VALIDATION_ERROR', `${name} must be given at most once.`);
  return raw.trim() === '' ? null : raw.trim();
}

/** Spelled exactly: `INBOUND` is a campaign type, and reading it as a
 *  direction would make two vocabularies one by accident. */
function directionParam(raw: unknown): Direction {
  const value = single('direction', raw);
  if (value === null) return 'all';
  if (!(DIRECTIONS as readonly string[]).includes(value)) {
    throw new ApiError(400, 'VALIDATION_ERROR', `Unknown direction: ${value}. Use all, outbound or inbound.`);
  }
  return value as Direction;
}

export function parseLeadsQuery(query: Record<string, unknown>): LeadsQuery {
  return {
    campaignId: single('campaignId', query.campaignId),
    bucket: single('bucket', query.bucket),
    q: searchParam(query.q)?.toLowerCase() ?? null,
    direction: directionParam(query.direction),
    ...durationRangeParams(query),
    page: positiveParam('page', query.page, 1, MAX_PAGE),
    // Clamped above the cap, refused below 1, as every paged listing here.
    pageSize: Math.min(positiveParam('pageSize', query.pageSize, DEFAULT_LEADS_PAGE_SIZE), MAX_LEADS_PAGE_SIZE),
  };
}

interface Scope {
  index: LeadIndex;
  /** The campaign's leads, whatever their direction. */
  campaignLeads: LeadSummary[];
  /** The leads in the direction asked for: what the tabs count and the list reads. */
  leads: LeadSummary[];
  tabs: LeadTab[];
  campaignNames: Map<string, string>;
  campaignTypes: Map<string, string>;
}

/**
 * The leads a request may read, and the tabs over them.
 *
 * A campaign id resolves through `campaignInWorkspace` first, so a foreign
 * one is the same 404 every campaign route gives — never an empty page, which
 * would start filling the day that campaign moved here.
 */
async function scope(workspaceId: string, campaignId: string | null, direction: Direction = 'all'): Promise<Scope> {
  if (campaignId) await campaignInWorkspace(workspaceId, campaignId);

  const index = await indexOf(workspaceId);
  const campaigns = index.campaigns.filter((c) => !campaignId || c.id === campaignId);
  const ids = new Set(campaigns.map((c) => c.id));
  const campaignTypes = new Map(index.campaigns.map((c) => [c.id, c.type]));
  const campaignLeads = index.leads.filter((l) => ids.has(l.campaignId));
  const leads = campaignLeads.filter((l) => inDirection(l, direction, campaignTypes));

  return {
    index,
    campaignLeads,
    leads,
    tabs: buildTabs(index.tiers, ids, leads, campaignLeads),
    campaignNames: new Map(index.campaigns.map((c) => [c.id, c.name])),
    campaignTypes,
  };
}


/** The phone is matched as the contacts list matches it — forgiving of a
 *  trunk zero, spaces and a spaced country code — and the rest as text. */
function matchesQuery(lead: LeadSummary, q: string | null, phone: PhoneSearch | null): boolean {
  if (!q) return true;
  const f = lead.fields;
  if (phone && phoneMatches(lead.phone, phone)) return true;
  return [f.name, f.business, f.city, f.category, f.volume].some((v) => v?.toLowerCase().includes(q));
}

/**
 * The duration bounds read the longest answered call. A lead nobody reached
 * has no such call, so any bound leaves it out — "under 30s" means a short
 * conversation, not none.
 */
function matchesDuration(lead: LeadSummary, f: LeadsFilter): boolean {
  if (f.minDurationSecs === null && f.maxDurationSecs === null) return true;
  const secs = lead.longestReachedSecs;
  if (secs === null) return false;
  return (f.minDurationSecs === null || secs >= f.minDurationSecs) && (f.maxDurationSecs === null || secs <= f.maxDurationSecs);
}

function matchesFilter(lead: LeadSummary, f: LeadsFilter, phone: PhoneSearch | null): boolean {
  return matchesQuery(lead, f.q, phone) && matchesDuration(lead, f);
}

/** The latest call either way the phone rang. */
function lastCallAt(lead: LeadSummary): Date | null {
  const dial = lead.lastPlacedAt;
  const inbound = lead.lastInboundAt;
  if (!dial) return inbound;
  if (!inbound) return dial;
  return dial > inbound ? dial : inbound;
}

/**
 * Worked tabs by the latest call, newest first, whichever way it rang — the
 * lead somebody spoke to this morning is the one to look at. Nobody has
 * called a not-dialled lead, so those go by enrollment. The id settles every
 * tie, so no lead sits on two pages.
 */
function sortLeads(leads: LeadSummary[], bucket: string): LeadSummary[] {
  const at = (l: LeadSummary) => (bucket === 'not_dialled' ? l.enrolledAt : lastCallAt(l))?.getTime() ?? -Infinity;
  return [...leads].sort((a, b) => at(b) - at(a) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

function selectLeads(sc: Scope, bucket: string, f: LeadsFilter): LeadSummary[] {
  const inBucket = bucket === 'all' ? sc.leads : sc.leads.filter((l) => bucketOf(l) === bucket);
  const phone = f.q ? phoneSearch(f.q) : null;
  return sortLeads(inBucket.filter((l) => matchesFilter(l, f, phone)), bucket);
}

function whatsappStatus(fact: WhatsappFact): 'sent' | 'skipped' | 'failed' {
  return fact.outcome.toLowerCase() as 'sent' | 'skipped' | 'failed';
}

function shapeLead(sc: Scope, lead: LeadSummary, wa: WhatsappFact | null): LeadRow {
  return {
    id: lead.id,
    campaign: { id: lead.campaignId, name: sc.campaignNames.get(lead.campaignId) ?? '' },
    phone: lead.phone,
    fields: lead.fields,
    attempts: lead.placed,
    inboundCalls: lead.inboundCalls,
    longestCallSecs: lead.longestReachedSecs,
    tier: lead.tier ? { key: lead.tier.key, name: lead.tier.name, won: lead.tier.won } : null,
    whatsapp: wa ? { status: whatsappStatus(wa), at: wa.at.toISOString() } : null,
    enrolledAt: lead.enrolledAt.toISOString(),
    importedHistory: lead.importedHistory,
  };
}

// ---------------------------------------------------------------------------
// Routes' services
// ---------------------------------------------------------------------------

/** The page, from the in-memory index. */
export async function listLeadsFromIndex(workspaceId: string, query: LeadsQuery): Promise<LeadsPage> {
  const sc = await scope(workspaceId, query.campaignId, query.direction);

  let bucket = query.bucket;
  if (bucket) assertBucket(bucket, sc.tabs, false);
  else bucket = defaultBucket(sc.tabs);

  const selected = selectLeads(sc, bucket, query);
  const start = (query.page - 1) * query.pageSize;
  const phone = query.q ? phoneSearch(query.q) : null;
  const page = selected.slice(start, start + query.pageSize);
  // WhatsApp is read for the rows on screen only, through their own calls.
  const full = await rollupsOf(sc.index, page.map((l) => l.id));
  const whatsappOf = (lead: LeadSummary) => {
    const rollup = full.byId.get(lead.id);
    return rollup ? latestWhatsapp(rollup, full.whatsapp) : null;
  };

  return {
    tabs: sc.tabs,
    // Inside the search and duration, unlike the bucket counts: a direction
    // tab answers "how many of the leads I am looking for rang which way".
    directions: countDirections(
      sc.campaignLeads.filter((l) => matchesFilter(l, query, phone)),
      sc.campaignTypes,
    ),
    bucket,
    items: page.map((l) => shapeLead(sc, l, whatsappOf(l))),
    page: query.page,
    pageSize: query.pageSize,
    total: selected.length,
    totalPages: Math.ceil(selected.length / query.pageSize),
  };
}

/**
 * The page: from the stored summaries once the refresh job has swept every
 * lead at least once (and the kill switch allows), else from the in-memory
 * index. Both serve the same page; the parity test holds them to it.
 */
export async function listLeads(workspaceId: string, query: LeadsQuery): Promise<LeadsPage> {
  return (await summaryActive()) ? listLeadsFromSummary(workspaceId, query) : listLeadsFromIndex(workspaceId, query);
}

/**
 * Whether the page, a lead's detail and the export read the stored summaries.
 * All three switch together: once the list stops warming the in-memory index,
 * a detail or export that still used it would build a whole workspace per click.
 */
async function summaryActive(): Promise<boolean> {
  return env.leadsFromSummary && (await summaryReady());
}

/**
 * Whether the table may be served: the first full sweep has completed, and the
 * job has completed a run recently. A job that keeps failing leaves the table
 * as it was when it stopped; past `leadSummaryMaxStalenessMs` the page goes
 * back to the in-memory index rather than serve it. Asked at most every 15 s.
 */
const readiness = createPromiseCache<boolean>({ ttlMs: 15_000, maxEntries: 1 });

async function summaryReady(): Promise<boolean> {
  return readiness.get('ready', async () => {
    const state = await prisma.leadSummaryState.findUnique({
      where: { id: 'singleton' },
      select: { fullSweepAt: true, watermark: true },
    });
    if (!state?.fullSweepAt) return false;
    const fresh = state.watermark != null && Date.now() - state.watermark.getTime() < env.leadSummaryMaxStalenessMs;
    if (!fresh) console.warn('[lead-summary] stale: serving the Leads page from the in-memory index', { watermark: state.watermark });
    return fresh;
  });
}

/**
 * The full rollup of one lead, or null when it is not one of the workspace's.
 * The summaries (or the in-memory index) decide membership; the detail is then
 * read for this lead alone, under its campaign's tiers.
 */
async function detailRollup(workspaceId: string, campaignContactId: string) {
  if (await summaryActive()) {
    const campaignId = await summaryLeadCampaign(workspaceId, campaignContactId);
    if (!campaignId) return null;
    const campaigns = await loadInsightCampaigns(workspaceId, { campaignIds: [campaignId], includeInboundOnly: true });
    const { leads, whatsapp } = await loadLeadRollups(campaigns, await storedTiers(workspaceId, campaignId), [campaignContactId]);
    return { byId: new Map(leads.map((l) => [l.id, l])), whatsapp };
  }
  const sc = await scope(workspaceId, null);
  return sc.leads.some((l) => l.id === campaignContactId) ? rollupsOf(sc.index, [campaignContactId]) : null;
}

function statusMixOf(lead: LeadRollup): { label: string; count: number }[] {
  return Object.entries(lead.statusMix)
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count || (a.label < b.label ? -1 : 1));
}

/** The call-log id of a lead's representative call. */
function representativeId(lead: LeadRollup): string | null {
  const call = lead.representativeCall;
  if (!call) return null;
  return call.kind === 'inbound' ? `in_${call.id}` : call.id;
}

export async function leadDetail(workspaceId: string, campaignContactId: string): Promise<LeadDetail> {
  const full = await detailRollup(workspaceId, campaignContactId);
  const lead = full?.byId.get(campaignContactId);
  if (!full || !lead) throw new ApiError(404, 'NOT_FOUND', 'Lead not found.');

  const callId = representativeId(lead);
  const messages = lead.sessionIds
    .flatMap((s) => full.whatsapp.get(s) ?? [])
    .sort((a, b) => b.at.getTime() - a.at.getTime());

  return {
    id: lead.id,
    statusMix: statusMixOf(lead),
    costCredits: displayCredits(lead.spendInternal),
    representativeCall: callId ? await callLogDetail(workspaceId, callId) : null,
    whatsapp: messages.map((m) => ({ status: whatsappStatus(m), at: m.at.toISOString(), template: m.template })),
  };
}

// ---------------------------------------------------------------------------
// The export
// ---------------------------------------------------------------------------

export const LEADS_EXPORT_COLUMNS = [
  'campaign',
  'name',
  'business',
  'city',
  'category',
  'volume',
  'phone',
  'bucket',
  'attempts',
  'inbound_calls',
  'longest_call_secs',
  'cost_credits',
  'status_mix',
  'enrolled_at',
  'imported_history',
  'whatsapp',
  'whatsapp_at',
  'summary',
  'transcript',
] as const;

export interface PreparedLeadsExport {
  workspaceId: string;
  /** The bucket asked for, or `all`; the filename is built from it. */
  bucket: string;
  scope: Scope;
  leads: LeadSummary[];
}

/**
 * Everything that can refuse the export, done before the first byte: once the
 * header row is out the status line has gone with it, and the only way left
 * to report a problem is to cut the download short.
 */
export async function prepareLeadsExport(workspaceId: string, query: LeadsQuery): Promise<PreparedLeadsExport> {
  const bucket = query.bucket ?? 'all';
  if (await summaryActive()) {
    const selected = await selectFromSummary(workspaceId, query, bucket);
    const [campaigns, tiers] = await Promise.all([
      loadInsightCampaigns(workspaceId, { includeInboundOnly: true }),
      storedTiers(workspaceId),
    ]);
    const sc: Scope = {
      index: { campaigns, tiers, leads: selected.leads },
      campaignLeads: selected.leads,
      leads: selected.leads,
      tabs: selected.tabs,
      campaignNames: selected.campaignNames,
      campaignTypes: new Map(campaigns.map((c) => [c.id, c.type])),
    };
    return { workspaceId, bucket, scope: sc, leads: selected.leads };
  }
  const sc = await scope(workspaceId, query.campaignId, query.direction);
  assertBucket(bucket, sc.tabs, true);
  return { workspaceId, bucket, scope: sc, leads: selectLeads(sc, bucket, query) };
}

/** `t:not interested` → `t-not-interested`: safe inside a header a client
 *  may write to disk. */
export function exportFilename(bucket: string, at: Date = new Date()): string {
  const safe = bucket.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'bucket';
  return `leads-${safe}-${at.toISOString().slice(0, 10)}.csv`;
}

/** A transcript as plain lines, customer turns named as such and every other
 *  speaker as the agent — the reader of a spreadsheet wants the two sides. */
function flattenTranscript(value: unknown): string {
  const transcript = normalizeTranscript(value);
  if (transcript.kind !== 'turns') return '';
  const customer = new Set<string>(CUSTOMER_ROLES);
  return transcript.turns
    .map((t) => `${customer.has(t.role.toLowerCase()) ? 'Customer' : 'Agent'}: ${t.content}`)
    .join('\n');
}

interface HeavyCall {
  summary: string;
  transcript: string;
}

/**
 * The summary and transcript of a batch of representative calls, in two
 * statements — one per source. The transcript is the heavy column, so it is
 * read a batch at a time and never for the whole workspace at once.
 *
 * Scoped to campaigns this workspace holds NOW, not only by id: the ids come
 * from an index cached for 30 s, and a campaign transferred away inside
 * that window must not carry its transcripts out with it. A call that fails
 * the scope exports with blank summary and transcript cells.
 */
async function heavyCalls(workspaceId: string, leads: LeadRollup[]): Promise<Map<string, HeavyCall>> {
  const attemptIds: string[] = [];
  const inboundIds: string[] = [];
  const inboundCampaigns = new Set<string>();
  for (const lead of leads) {
    const call = lead.representativeCall;
    if (call?.kind === 'attempt') attemptIds.push(call.id);
    else if (call?.kind === 'inbound') {
      inboundIds.push(call.id);
      inboundCampaigns.add(lead.campaignId);
    }
  }

  // `CampaignInboundCall` has no relation to its campaign, and its own
  // `workspaceId` is not moved when a campaign is, so the scope is the set of
  // those campaigns this workspace holds right now.
  const ownedInbound = inboundIds.length
    ? (
        await prisma.campaign.findMany({
          where: { id: { in: [...inboundCampaigns] }, workspaceId },
          select: { id: true },
        })
      ).map((c) => c.id)
    : [];

  const [attempts, inbound] = await Promise.all([
    attemptIds.length
      ? prisma.callAttempt.findMany({
          where: { id: { in: attemptIds }, campaign: { workspaceId } },
          select: { id: true, extraction: true, transcript: true },
        })
      : [],
    ownedInbound.length
      ? prisma.campaignInboundCall.findMany({
          where: { id: { in: inboundIds }, campaignId: { in: ownedInbound } },
          select: { id: true, extraction: true, transcript: true },
        })
      : [],
  ]);

  const out = new Map<string, HeavyCall>();
  const add = (key: string, row: { extraction: unknown; transcript: unknown }) =>
    out.set(key, {
      summary: summaryOf(isRecord(row.extraction) ? row.extraction : null)?.text ?? '',
      transcript: flattenTranscript(row.transcript),
    });
  for (const row of attempts) add(row.id, row);
  for (const row of inbound) add(`in_${row.id}`, row);
  return out;
}

function tabName(lead: Pick<LeadSummary, 'tier' | 'state'>): string {
  if (lead.tier) return lead.tier.name;
  return STATE_TABS.find((s) => s.key === lead.state)?.name ?? lead.state;
}

/**
 * Writes the export, header first, a batch at a time — the call-export
 * streaming pattern: backpressure honoured per batch, and a reader who went
 * away ends the walk rather than suspending it.
 */
export async function streamLeadsExport(
  prepared: PreparedLeadsExport,
  sink: ExportSink | ((chunk: string) => boolean | void),
): Promise<void> {
  const { write, drain, aborted } =
    typeof sink === 'function' ? { write: sink, drain: undefined, aborted: undefined } : sink;
  const sc = prepared.scope;

  // The BOM, so a spreadsheet opens this as UTF-8 rather than guessing — which
  // is how a name in Devanagari arrives mangled.
  write('﻿');
  write(`${toCsvLine([...LEADS_EXPORT_COLUMNS])}\r\n`);

  for (let start = 0; start < prepared.leads.length; start += EXPORT_BATCH) {
    // A row is the lead as it was listed — the index the bucket was chosen
    // from — so the file agrees with the tab it was exported from. Only what
    // the index does not keep (cost, status mix, WhatsApp, the best call) is
    // read now, a batch at a time, and only while the lead is still this
    // workspace's to read; a lead removed or transferred since keeps its row
    // with those cells blank, as a call failing the transcript's scope does.
    const batch = prepared.leads.slice(start, start + EXPORT_BATCH);
    const rolled = await rollupsOf(sc.index, batch.map((l) => l.id));
    const heavy = await heavyCalls(prepared.workspaceId, [...rolled.byId.values()]);
    let full = false;

    for (const lead of batch) {
      const now = rolled.byId.get(lead.id);
      const wa = now ? latestWhatsapp(now, rolled.whatsapp) : null;
      const call = now ? heavy.get(representativeId(now) ?? '') : undefined;
      const row = [
        sc.campaignNames.get(lead.campaignId) ?? '',
        lead.fields.name,
        lead.fields.business,
        lead.fields.city,
        lead.fields.category,
        lead.fields.volume,
        lead.phone,
        tabName(lead),
        lead.placed,
        lead.inboundCalls,
        lead.longestReachedSecs,
        now ? displayCredits(now.spendInternal) : null,
        now ? statusMixOf(now).map((s) => `${s.label}: ${s.count}`).join('; ') : null,
        lead.enrolledAt.toISOString(),
        lead.importedHistory,
        wa ? whatsappStatus(wa) : null,
        wa ? wa.at.toISOString() : null,
        call?.summary ?? null,
        call?.transcript ?? null,
      ];
      if (write(`${toCsvLine(row)}\r\n`) === false) full = true;
    }

    if (aborted?.()) return;
    if (full && drain) await drain();
    if (aborted?.()) return;
  }
}
