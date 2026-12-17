import { ApiError } from '../lib/errors.js';
import { prisma } from '../lib/prisma.js';
import { campaignInWorkspace } from '../lib/campaign.js';
import { CREDIT_MULTIPLIER } from '../lib/credits.js';
import { foldBucketName } from '../lib/campaignBuckets.js';
import type { InsightTheme } from '../lib/insightConfig.js';
import {
  type AttemptFact,
  type InsightCampaign,
  type InsightSnapshot,
  type LeadRollup,
  type Tier,
  displayCredits,
  durationBucket,
  groupBy,
  latestWhatsapp,
  loadInsightSnapshot,
  loadLongestCustomerTurns,
  loadThemeMatches,
  loadTopQuotes,
  localParts,
} from '../lib/campaignInsights/core.js';

/**
 * The campaign Analytics tab, as one payload.
 *
 * Pure aggregation over one campaign's insight snapshot — every rule about
 * what a dial, a pick-up, a tier or a spend is lives in the shared core
 * (`src/lib/campaignInsights/core.ts`) and is only counted here. The contract
 * is `CampaignInsights` in docs/plans/2026-09-29-campaign-insights-design.md
 * §3.1; field names and shapes follow it exactly.
 *
 * Vocabulary below: a **lead** is a `LeadRollup` (one campaign contact), an
 * **attempt** is an `AttemptFact` (one placed dial). Every date and hour is
 * local to the campaign's timezone.
 */

// ---------------------------------------------------------------------------
// Contract
// ---------------------------------------------------------------------------

export interface InsightsQuery {
  segmentA?: string;
  segmentB?: string;
  category?: string;
}

export interface TierCount {
  key: string;
  count: number;
}

export type DurationBuckets = [number, number, number, number, number];

export interface CohortRow {
  date: string | null;
  leads: number;
  dialled: number;
  pickedUp: number;
  durations: DurationBuckets;
  whatsappSent: number;
  won: number;
  disqualified: number;
  spendCredits: number;
  perWonCredits: number | null;
}

export interface DayRow {
  date: string;
  leadsDialled: number;
  fresh: number;
  old: number;
  attempts: number;
  pickedUp: number;
  durations: DurationBuckets;
  whatsappSent: number;
  won: number;
  disqualified: number;
  spendCredits: number;
  perWonCredits: number | null;
}

export interface SegmentRow {
  name: string;
  leads: number;
  reached: number;
  won: number;
}

export interface SegmentTable {
  field: string;
  rows: SegmentRow[];
  other: (SegmentRow & { breakdown: SegmentRow[] }) | null;
}

export type Signal =
  | { kind: 'action_theme'; themeId: string; label: string; count: number }
  | { kind: 'callbacks_owed'; count: number }
  | { kind: 'do_not_call'; count: number }
  | { kind: 'retry_by_2'; pct: number }
  | { kind: 'best_hour'; hour: number; avgConnectedSecs: number; topTierRate: number };

export interface ActionItem {
  campaignContactId: string;
  name: string | null;
  business: string | null;
  phone: string;
  city: string | null;
  tier: string | null;
  quote: string | null;
  at: string | null;
}

export type LadderStep = '1' | '2' | '3' | '4' | '5+';

export interface CampaignInsights {
  generatedAt: string;
  timezone: string;
  bucketKey: string | null;
  tiers: Tier[];
  freshness: {
    status: 'on_track' | 'window_open' | 'missed';
    message: string;
    window: string;
    uploadedToday: number;
    today: string;
  } | null;
  kpis: {
    leads: number;
    calls: number;
    avgAttempts: number | null;
    pickedUp: number;
    tierCounts: TierCount[];
    won: number;
    spendCredits: number;
    perWonCredits: number | null;
    perTopTierCredits: number | null;
  };
  funnel: { key: 'enrolled' | 'dialled' | 'picked_up' | 'won' | 'top_tier'; label: string; count: number }[];
  cohorts: { rows: CohortRow[]; totals: CohortRow };
  days: { rows: DayRow[]; totals: DayRow };
  segments: { availableFields: string[]; a: SegmentTable | null; b: SegmentTable | null };
  voice: {
    themes: { id: string; label: string; action: boolean; calls: number; wonRate: number | null }[];
    quotes: { text: string; name: string | null; business: string | null; city: string | null; tier: string | null }[];
  };
  retry: {
    categories: string[];
    category: string | null;
    ladder: { attempt: LadderStep; firstReached: number; cumulativePct: number; byTier: TierCount[]; unbucketed: number }[];
    hourly: {
      hour: number;
      dials: number;
      pickedUp: number;
      pickupRate: number | null;
      byTier: TierCount[];
      avgConnectedSecs: number | null;
    }[];
  };
  signals: Signal[];
  actionLists: {
    callbacks: ActionItem[];
    doNotCall: ActionItem[];
    themes: { themeId: string; label: string; items: ActionItem[] }[];
  };
}

// ---------------------------------------------------------------------------
// Cache
// ---------------------------------------------------------------------------

/**
 * What a report costs is almost all query-independent: the snapshot, the
 * theme matches, the quote reads and the action lists read the same rows
 * whatever `segmentA`, `segmentB` or `category` say. So that part — a
 * `Prepared` report — is cached per CAMPAIGN, and the query only picks the
 * two sections it shapes (segments and retry), which are plain arithmetic
 * over the cached context. A made-up `?category=` therefore costs that
 * arithmetic, never a rebuild.
 *
 * Sixty seconds, twice the tab's 30 s poll: a TTL equal to the poll made
 * every poll of a lone viewer land just after its own entry expired, and a
 * build on the production database takes seconds, which the TTL counts from
 * its end rather than its start.
 *
 * A build in flight is shared: a reader arriving while one runs waits for
 * it instead of starting another. A failed build is dropped, but only if the
 * entry is still that build — a newer one may have replaced it meanwhile.
 *
 * Keyed on the campaign alone because the workspace check runs BEFORE the
 * cache is consulted: a caller who cannot see the campaign never reaches it.
 * Bounded, least recently read out first, so a process serving many
 * campaigns cannot grow it without limit.
 */
export const INSIGHTS_CACHE_TTL_MS = 60_000;
export const INSIGHTS_CACHE_MAX_CAMPAIGNS = 32;
/** Query shapes remembered per campaign; a view is cheap to recompute. */
const MAX_VIEWS_PER_CAMPAIGN = 16;

type View = Pick<CampaignInsights, 'segments' | 'retry'>;

interface Prepared {
  ctx: Ctx;
  /** Everything but the query-shaped sections, built once. */
  fixed: Omit<CampaignInsights, 'segments' | 'retry'>;
  /** Query-shaped sections already computed, least recently used first. */
  views: Map<string, View>;
}

interface Entry {
  build: Promise<Prepared>;
  /** When the build finished; null while it runs. */
  settledAt: number | null;
}

const cache = new Map<string, Entry>();

/** Test seam: forget every cached report. */
export function clearInsightsCache(): void {
  cache.clear();
}

/**
 * Forget one campaign's cached report, after a save that can change it.
 *
 * The report is built from the campaign row itself (themes, field mapping,
 * bucket key, won buckets, zone), so a settings save must not wait out the
 * cache's lifetime to show. A build already running keeps its readers; it is
 * no longer the entry, so the next reader starts a fresh one.
 */
export function forgetCampaignInsights(campaignId: string): void {
  cache.delete(campaignId);
}

function fresh(entry: Entry, clock: number): boolean {
  return entry.settledAt === null || clock - entry.settledAt < INSIGHTS_CACHE_TTL_MS;
}

function cachedPrepare(workspaceId: string, campaignId: string): Promise<Prepared> {
  const clock = Date.now();
  const hit = cache.get(campaignId);
  if (hit && fresh(hit, clock)) {
    // Most recently read goes last, so the oldest key is the one to drop.
    cache.delete(campaignId);
    cache.set(campaignId, hit);
    return hit.build;
  }

  const entry: Entry = { build: undefined as unknown as Promise<Prepared>, settledAt: null };
  entry.build = prepare(workspaceId, campaignId, new Date()).then(
    (prepared) => {
      entry.settledAt = Date.now();
      return prepared;
    },
    (err: unknown) => {
      if (cache.get(campaignId) === entry) cache.delete(campaignId);
      throw err;
    },
  );

  cache.delete(campaignId);
  for (const [key, e] of cache) if (!fresh(e, clock)) cache.delete(key);
  while (cache.size >= INSIGHTS_CACHE_MAX_CAMPAIGNS) cache.delete(cache.keys().next().value!);
  cache.set(campaignId, entry);
  return entry.build;
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

export async function buildCampaignInsights(
  workspaceId: string,
  campaignId: string,
  query: InsightsQuery = {},
  options: { now?: Date } = {},
): Promise<CampaignInsights> {
  // The isolation boundary: a foreign id is a 404 before anything is read,
  // the cache included.
  await campaignInWorkspace(workspaceId, campaignId);

  // An injected clock is a test asking about a particular instant, so it
  // neither reads nor fills the cache.
  const prepared = options.now
    ? await prepare(workspaceId, campaignId, options.now)
    : await cachedPrepare(workspaceId, campaignId);
  return render(prepared, query);
}

/** The query-independent report: every read, and every section but two. */
async function prepare(workspaceId: string, campaignId: string, now: Date): Promise<Prepared> {
  const snapshot = await loadInsightSnapshot(workspaceId, { campaignIds: [campaignId] });
  const campaign = snapshot.campaigns.find((c) => c.id === campaignId);
  if (!campaign) {
    // The snapshot leaves out INBOUND campaigns: they never dial, so there is
    // no dial to report on. Their own analytics tab is a different surface.
    throw new ApiError(404, 'NOT_FOUND', 'Insights are only available for campaigns that dial.');
  }

  const ctx = context(snapshot, campaign);

  // The two reads that need the transcript go to Postgres directly. Theme
  // matches are kept to reached placed dials in the SQL (a voicemail greeting
  // is not the customer, a refused claim's row is not a call); the filter here
  // keeps them to the dials this snapshot read.
  const themes = campaign.config.themes ?? [];
  const matched = await loadThemeMatches(campaign.id, themes);
  const matches = new Map([...matched].filter(([id]) => ctx.attemptById.has(id)));

  const quoteCalls = quoteCandidates(ctx);
  const actions = await planActionLists(ctx, themes, matches);
  // The voice quotes are ranked in Postgres, so eight come back rather than
  // one per won lead; the action lists read only the calls they name.
  const [top, turns] = await Promise.all([
    loadTopQuotes(
      quoteCalls.map((q) => q.attempt.id),
      { minChars: MIN_QUOTE_CHARS, limit: MAX_QUOTES },
    ),
    loadLongestCustomerTurns([...new Set(actions.quoteAttemptIds)]),
  ]);

  return {
    ctx,
    fixed: {
      generatedAt: now.toISOString(),
      timezone: campaign.timezone,
      bucketKey: campaign.leadBucketKey,
      tiers: ctx.tiers,
      freshness: freshness(ctx, now),
      kpis: kpis(ctx),
      funnel: funnel(ctx),
      cohorts: cohorts(ctx),
      days: days(ctx),
      voice: {
        themes: voiceThemes(ctx, themes, matches),
        quotes: voiceQuotes(quoteCalls, top),
      },
      signals: signals(ctx, themes, matches, actions.counts),
      actionLists: actions.render(turns),
    },
    views: new Map(),
  };
}

/** One query's report, off a prepared one. */
function render(prepared: Prepared, query: InsightsQuery): CampaignInsights {
  // Stringified, never joined: "a|" + "b" and "a" + "|b" are different queries.
  const key = JSON.stringify([query.segmentA ?? null, query.segmentB ?? null, query.category ?? null]);
  let view = prepared.views.get(key);
  if (view) {
    prepared.views.delete(key);
  } else {
    view = { segments: segments(prepared.ctx, query), retry: retry(prepared.ctx, query) };
    if (prepared.views.size >= MAX_VIEWS_PER_CAMPAIGN) prepared.views.delete(prepared.views.keys().next().value!);
  }
  prepared.views.set(key, view);

  const f = prepared.fixed;
  return {
    generatedAt: f.generatedAt,
    timezone: f.timezone,
    bucketKey: f.bucketKey,
    tiers: f.tiers,
    freshness: f.freshness,
    kpis: f.kpis,
    funnel: f.funnel,
    cohorts: f.cohorts,
    days: f.days,
    segments: view.segments,
    voice: f.voice,
    retry: view.retry,
    signals: f.signals,
    actionLists: f.actionLists,
  };
}

// ---------------------------------------------------------------------------
// Shared context
// ---------------------------------------------------------------------------

interface Ctx {
  campaign: InsightCampaign;
  snapshot: InsightSnapshot;
  tiers: Tier[];
  tierByKey: Map<string, Tier>;
  leads: LeadRollup[];
  leadById: Map<string, LeadRollup>;
  attempts: AttemptFact[];
  attemptById: Map<string, AttemptFact>;
  attemptsByLead: Map<string, AttemptFact[]>;
}

function context(snapshot: InsightSnapshot, campaign: InsightCampaign): Ctx {
  const tiers = campaign.leadBucketKey ? (snapshot.tiers.get(campaign.id) ?? []) : [];
  const leads = snapshot.leads.filter((l) => l.campaignId === campaign.id);
  const attempts = snapshot.facts.attempts.filter((a) => a.campaignId === campaign.id);
  const attemptsByLead = new Map<string, AttemptFact[]>();
  for (const a of attempts) {
    const list = attemptsByLead.get(a.campaignContactId);
    if (list) list.push(a);
    else attemptsByLead.set(a.campaignContactId, [a]);
  }
  return {
    campaign,
    snapshot,
    tiers,
    tierByKey: new Map(tiers.map((t) => [t.key, t])),
    leads,
    leadById: new Map(leads.map((l) => [l.id, l])),
    attempts,
    attemptById: new Map(attempts.map((a) => [a.id, a])),
    attemptsByLead,
  };
}

// ---------------------------------------------------------------------------
// Freshness: has today's upload landed
// ---------------------------------------------------------------------------

/**
 * The banner over the tab, for a campaign that expects a daily upload.
 *
 * "Today" and the hour are the campaign's, not the server's. An upload is a
 * lead enrolled today that is not imported history: a contact dialled before
 * it was enrolled here arrived with its past, not as today's list.
 *
 * Once anything is enrolled today the campaign is on track whatever the hour;
 * with nothing enrolled it is on track only until the window opens, open until
 * it closes, and missed after.
 */
function freshness(ctx: Ctx, now: Date): CampaignInsights['freshness'] {
  const window = ctx.campaign.config.uploadWindow;
  if (!window) return null;

  const tz = ctx.campaign.timezone;
  const local = localParts(now, tz);
  const uploadedToday = ctx.leads.filter(
    (l) => !l.importedHistory && localParts(l.enrolledAt, tz).date === local.date,
  ).length;
  const opens = clockHour(window.startHour);
  const closes = clockHour(window.endHour);

  let status: 'on_track' | 'window_open' | 'missed';
  let message: string;
  if (uploadedToday > 0) {
    status = 'on_track';
    message = `${uploadedToday} ${uploadedToday === 1 ? 'lead' : 'leads'} enrolled today.`;
  } else if (local.hour < window.startHour) {
    status = 'on_track';
    message = `The upload window opens at ${opens}.`;
  } else if (local.hour < window.endHour) {
    status = 'window_open';
    message = `Nothing uploaded yet today. Upload before ${closes} so the dialler has a full day.`;
  } else {
    status = 'missed';
    message = `The upload window closed at ${closes} with nothing enrolled.`;
  }

  return {
    status,
    message,
    window: `daily ${opens}–${closes} ${zoneName(tz, now)}`,
    uploadedToday,
    today: local.date,
  };
}

/** 9 → "09:00". The window's end may be 24, midnight at the day's close. */
function clockHour(hour: number): string {
  return `${String(hour).padStart(2, '0')}:00`;
}

/**
 * The zone's short name at `instant`, as a reader would say it: "IST", "EDT",
 * "UTC". No one locale names every zone — en-US spells India "GMT+5:30",
 * en-IN spells New York "GMT-4" — so the first locale that gives a name
 * rather than an offset wins, and the offset is the fallback.
 */
function zoneName(timezone: string, instant: Date): string {
  let fallback: string | null = null;
  for (const locale of ['en-US', 'en-IN', 'en-GB']) {
    const name = new Intl.DateTimeFormat(locale, { timeZone: timezone, timeZoneName: 'short' })
      .formatToParts(instant)
      .find((p) => p.type === 'timeZoneName')?.value;
    if (!name) continue;
    if (!/^(GMT|UTC)[+-]/.test(name)) return name;
    fallback ??= name;
  }
  return fallback ?? timezone;
}

// ---------------------------------------------------------------------------
// KPIs and funnel
// ---------------------------------------------------------------------------

function kpis(ctx: Ctx): CampaignInsights['kpis'] {
  const { leads, attempts, tiers } = ctx;
  const spend = sumSpend(leads);
  const won = leads.filter((l) => l.tier?.won).length;
  const top = tiers[0];

  return {
    leads: leads.length,
    calls: attempts.length,
    avgAttempts: leads.length ? round(attempts.length / leads.length, 1) : null,
    pickedUp: leads.filter((l) => l.reached).length,
    tierCounts: tierCounts(tiers, leads, (l) => l.tier?.key ?? null),
    won,
    spendCredits: displayCredits(spend),
    perWonCredits: perCredits(spend, won),
    perTopTierCredits: top ? perCredits(spend, leads.filter((l) => l.tier?.key === top.key).length) : null,
  };
}

function funnel(ctx: Ctx): CampaignInsights['funnel'] {
  const { leads, tiers, campaign } = ctx;
  // Every stage is drawn from the one before it. On a two-way campaign a lead
  // can be reached, and tiered, only by calling in; it was never dialled, so
  // it stops at "enrolled" rather than being picked up out of nowhere.
  const dialled = leads.filter((l) => l.placed > 0);
  const picked = dialled.filter((l) => l.reached);
  const stages: CampaignInsights['funnel'] = [
    { key: 'enrolled', label: 'Enrolled', count: leads.length },
    { key: 'dialled', label: 'Dialled at least once', count: dialled.length },
    { key: 'picked_up', label: 'Picked up at least once', count: picked.length },
  ];

  // Named from the campaign's own won list, in its stored order, so the stage
  // is there (at zero) before the first win rather than appearing with it. A
  // won bucket the calls have produced is named the way the calls spell it.
  if (campaign.leadBucketKey && campaign.wonBuckets.length > 0) {
    const names = [...new Set(campaign.wonBuckets.map(foldBucketName))].map(
      (key) => ctx.tierByKey.get(key)?.name ?? campaign.wonBuckets.find((w) => foldBucketName(w) === key)!,
    );
    stages.push({ key: 'won', label: `Won · ${names.join(' + ')}`, count: picked.filter((l) => l.tier?.won).length });
  }
  if (tiers[0]) {
    stages.push({ key: 'top_tier', label: tiers[0].name, count: picked.filter((l) => l.tier?.key === tiers[0].key).length });
  }
  return stages;
}

// ---------------------------------------------------------------------------
// Cohorts: leads by the day they were enrolled
// ---------------------------------------------------------------------------

/** A row's counts before they are shaped for the wire; spend stays exact. */
interface Tally {
  leads: number;
  dialled: number;
  pickedUp: number;
  durations: DurationBuckets;
  whatsappSent: number;
  won: number;
  disqualified: number;
  spend: bigint;
}

function cohorts(ctx: Ctx): CampaignInsights['cohorts'] {
  const { leads, campaign, snapshot } = ctx;
  // A lead whose first placed dial predates its enrollment is history imported
  // from elsewhere: its enrollment date says when it was uploaded here, not
  // when anybody started working it, so it gets a row of its own.
  const groups = groupBy(leads, (l) => (l.importedHistory ? null : localParts(l.enrolledAt, campaign.timezone).date));

  const tallies = [...groups.entries()].map(([date, members]) => {
    const tally: Tally = {
      leads: members.length,
      dialled: members.filter((l) => l.placed > 0).length,
      // Of those dialled, as the funnel: a lead only ever reached by calling
      // in is not a pick-up of this cohort's dialling.
      pickedUp: members.filter((l) => l.placed > 0 && l.reached).length,
      // Calls, not leads: every reached dial of the cohort by its length.
      durations: bucketDurations(members.flatMap((l) => ctx.attemptsByLead.get(l.id) ?? [])),
      whatsappSent: members.filter((l) => latestWhatsapp(l, snapshot.whatsapp)?.outcome === 'SENT').length,
      won: members.filter((l) => l.tier?.won).length,
      disqualified: members.filter((l) => l.tier?.disqualified).length,
      spend: sumSpend(members),
    };
    return { date, tally };
  });

  tallies.sort((x, y) => (x.date === null ? 1 : y.date === null ? -1 : y.date.localeCompare(x.date)));

  const total = tallies.reduce<Tally>((acc, { tally }) => addTally(acc, tally), zeroTally());
  return {
    rows: tallies.map(({ date, tally }) => cohortRow(date, tally)),
    totals: cohortRow('total', total),
  };
}

function cohortRow(date: string | null, t: Tally): CohortRow {
  return {
    date,
    leads: t.leads,
    dialled: t.dialled,
    pickedUp: t.pickedUp,
    durations: t.durations,
    whatsappSent: t.whatsappSent,
    won: t.won,
    disqualified: t.disqualified,
    spendCredits: displayCredits(t.spend),
    perWonCredits: perCredits(t.spend, t.won),
  };
}

function zeroTally(): Tally {
  return { leads: 0, dialled: 0, pickedUp: 0, durations: [0, 0, 0, 0, 0], whatsappSent: 0, won: 0, disqualified: 0, spend: 0n };
}

function addTally(a: Tally, b: Tally): Tally {
  return {
    leads: a.leads + b.leads,
    dialled: a.dialled + b.dialled,
    pickedUp: a.pickedUp + b.pickedUp,
    durations: a.durations.map((n, i) => n + b.durations[i]) as DurationBuckets,
    whatsappSent: a.whatsappSent + b.whatsappSent,
    won: a.won + b.won,
    disqualified: a.disqualified + b.disqualified,
    spend: a.spend + b.spend,
  };
}

/** Reached dials by connected length; a dial with no length is left out. */
function bucketDurations(attempts: readonly AttemptFact[]): DurationBuckets {
  const out: DurationBuckets = [0, 0, 0, 0, 0];
  for (const a of attempts) {
    if (!a.reached) continue;
    const b = durationBucket(a.durationSecs);
    if (b !== null) out[b] += 1;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Days: what the dialler did on each local day
// ---------------------------------------------------------------------------

/** How many dialling days the table reaches back. */
const DAY_ROWS = 60;

function days(ctx: Ctx): CampaignInsights['days'] {
  const { attempts, campaign, snapshot, leads } = ctx;
  const tz = campaign.timezone;
  const byDate = groupBy(attempts, (a) => localParts(a.startedAt, tz).date);
  const dates = [...byDate.keys()].sort((a, b) => b.localeCompare(a)).slice(0, DAY_ROWS);

  // Every local date on which each lead was sent a WhatsApp message, across
  // all of its calls' sessions.
  const sentOn = new Map<string, Set<string>>();
  for (const l of leads) {
    for (const session of l.sessionIds) {
      for (const m of snapshot.whatsapp.get(session) ?? []) {
        if (m.outcome !== 'SENT') continue;
        const set = sentOn.get(l.id) ?? new Set<string>();
        set.add(localParts(m.at, tz).date);
        sentOn.set(l.id, set);
      }
    }
  }

  const all = { dialled: new Set<string>(), pickedUp: new Set<string>(), won: new Set<string>(), disq: new Set<string>(), sent: new Set<string>() };
  let fresh = 0;
  let old = 0;
  let attemptCount = 0;
  let spend = 0n;
  const durations: DurationBuckets = [0, 0, 0, 0, 0];

  const rows = dates.map((date): DayRow => {
    const list = byDate.get(date)!;
    const dialled = new Set(list.map((a) => a.campaignContactId));
    // Fresh means this is the day of the lead's FIRST-EVER placed dial. The
    // ordinal is counted over the lead's whole history, so a lead first rung
    // before the window opens is old on every day inside it — never "fresh"
    // merely because it is the first dial this table happens to show.
    const freshLeads = new Set(list.filter((a) => a.ordinal === 1).map((a) => a.campaignContactId));
    const picked = new Set(list.filter((a) => a.reached).map((a) => a.campaignContactId));
    const won = new Set(list.filter((a) => attemptTier(ctx, a)?.won).map((a) => a.campaignContactId));
    const disq = new Set(
      list.filter((a) => attemptTier(ctx, a)?.disqualified && !won.has(a.campaignContactId)).map((a) => a.campaignContactId),
    );
    const sent = new Set([...sentOn.entries()].filter(([, set]) => set.has(date)).map(([id]) => id));
    const daySpend = sumSpend(list);
    const dayDurations = bucketDurations(list);

    for (const id of dialled) all.dialled.add(id);
    for (const id of picked) all.pickedUp.add(id);
    for (const id of won) all.won.add(id);
    for (const id of disq) all.disq.add(id);
    for (const id of sent) all.sent.add(id);
    fresh += freshLeads.size;
    old += dialled.size - freshLeads.size;
    attemptCount += list.length;
    spend += daySpend;
    dayDurations.forEach((n, i) => (durations[i] += n));

    return {
      date,
      leadsDialled: dialled.size,
      fresh: freshLeads.size,
      old: dialled.size - freshLeads.size,
      attempts: list.length,
      pickedUp: picked.size,
      durations: dayDurations,
      whatsappSent: sent.size,
      won: won.size,
      disqualified: disq.size,
      spendCredits: displayCredits(daySpend),
      perWonCredits: perCredits(daySpend, won.size),
    };
  });

  // Flow figures add up across days; lead figures are distinct leads over the
  // whole window, so a lead dialled on three days is one lead dialled. A lead
  // won on any included day is not also counted as disqualified, which is the
  // per-day rule applied to the window.
  const disqualified = [...all.disq].filter((id) => !all.won.has(id)).length;
  return {
    rows,
    totals: {
      date: 'total',
      leadsDialled: all.dialled.size,
      fresh,
      old,
      attempts: attemptCount,
      pickedUp: all.pickedUp.size,
      durations,
      whatsappSent: all.sent.size,
      won: all.won.size,
      disqualified,
      spendCredits: displayCredits(spend),
      perWonCredits: perCredits(spend, all.won.size),
    },
  };
}

/** The tier this one call answered, when it answered one this campaign ranks. */
function attemptTier(ctx: Ctx, a: AttemptFact): Tier | undefined {
  return a.tier ? ctx.tierByKey.get(a.tier) : undefined;
}

// ---------------------------------------------------------------------------
// Segments: how leads split by what the upload said about them
// ---------------------------------------------------------------------------

/** The lead fields a segment table may be drawn over, in the order offered. */
const SEGMENT_FIELDS = ['category', 'volume', 'city', 'business'] as const;
/** How many values get a row of their own before the rest fold into Other. */
const SEGMENT_ROWS = 6;
const NOT_SET = '(not set)';

function segments(ctx: Ctx, query: InsightsQuery): CampaignInsights['segments'] {
  // Offered only when the campaign maps the field to a variable at all: a
  // table of one "(not set)" row for a column nobody uploaded says nothing.
  const availableFields: string[] = SEGMENT_FIELDS.filter((f) => ctx.campaign.fields[f] != null);
  const table = (field: string) =>
    availableFields.includes(field) ? segmentTable(ctx.leads, field as (typeof SEGMENT_FIELDS)[number]) : null;
  return {
    availableFields,
    a: table(query.segmentA ?? 'category'),
    b: table(query.segmentB ?? 'volume'),
  };
}

function segmentTable(leads: readonly LeadRollup[], field: (typeof SEGMENT_FIELDS)[number]): SegmentTable {
  // Grouped by the bucket fold, so "Sweets" and "sweets " are one value; the
  // row is named by the spelling most leads carried.
  const groups = new Map<string, { spellings: Map<string, number>; row: SegmentRow }>();
  for (const l of leads) {
    const raw = l.fields[field]?.trim() || NOT_SET;
    const key = raw === NOT_SET ? NOT_SET : foldBucketName(raw);
    const g = groups.get(key) ?? { spellings: new Map<string, number>(), row: { name: raw, leads: 0, reached: 0, won: 0 } };
    g.spellings.set(raw, (g.spellings.get(raw) ?? 0) + 1);
    g.row.leads += 1;
    if (l.reached) g.row.reached += 1;
    if (l.tier?.won) g.row.won += 1;
    groups.set(key, g);
  }

  const all = [...groups.values()].map(({ spellings, row }) => ({ ...row, name: mostCommon(spellings) }));
  all.sort((a, b) => b.leads - a.leads || byName(a, b));

  // A cell holding several values ("Sweets|Kirana", "Tea, Coffee") is an
  // upload that did not pick one. It is still counted — under Other — but it
  // never takes one of the six rows from a real value, however many leads it has.
  const top = all.filter((r) => !/[|,]/.test(r.name)).slice(0, SEGMENT_ROWS);
  const folded = all.filter((r) => !top.includes(r));

  return {
    field,
    rows: [...top].sort((a, b) => b.won - a.won || b.leads - a.leads || byName(a, b)),
    other: folded.length
      ? {
          name: `Other (${folded.length} types)`,
          leads: folded.reduce((n, r) => n + r.leads, 0),
          reached: folded.reduce((n, r) => n + r.reached, 0),
          won: folded.reduce((n, r) => n + r.won, 0),
          breakdown: folded,
        }
      : null,
  };
}

/** The most frequent spelling; ties break on byte order, as tier names do. */
function mostCommon(counts: ReadonlyMap<string, number>): string {
  let best = '';
  let bestCount = -1;
  for (const [name, count] of [...counts.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (count > bestCount) {
      best = name;
      bestCount = count;
    }
  }
  return best;
}

function byName(a: { name: string }, b: { name: string }): number {
  return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
}

// ---------------------------------------------------------------------------
// Voice: what customers said
// ---------------------------------------------------------------------------

/** Shorter than this is an acknowledgement ("haan ji"), not a quote. */
const MIN_QUOTE_CHARS = 20;
const MAX_QUOTES = 8;

function voiceThemes(
  ctx: Ctx,
  themes: readonly InsightTheme[],
  matches: ReadonlyMap<string, string[]>,
): CampaignInsights['voice']['themes'] {
  return themes
    .map((t) => {
      const calls = [...matches].filter(([, ids]) => ids.includes(t.id)).map(([id]) => ctx.attemptById.get(id)!);
      const won = calls.filter((a) => attemptTier(ctx, a)?.won).length;
      return {
        id: t.id,
        label: t.label,
        action: t.action,
        calls: calls.length,
        // Without tiers nothing is won or lost, which is not the same as 0%.
        wonRate: ctx.tiers.length && calls.length ? Math.round((100 * won) / calls.length) : null,
      };
    })
    .filter((t) => t.calls > 0)
    .sort((a, b) => b.calls - a.calls);
}

interface QuoteCall {
  lead: LeadRollup;
  attempt: AttemptFact;
  tier: Tier;
}

/**
 * One won call per lead to quote from: the lead's representative call when
 * that is one of its won calls — its best-tier conversation — else its latest
 * won call.
 */
function quoteCandidates(ctx: Ctx): QuoteCall[] {
  const out: QuoteCall[] = [];
  for (const lead of ctx.leads) {
    const won = (ctx.attemptsByLead.get(lead.id) ?? []).filter((a) => attemptTier(ctx, a)?.won);
    if (won.length === 0) continue;
    const rep = lead.representativeCall;
    const chosen =
      (rep?.kind === 'attempt' ? won.find((a) => a.id === rep.id) : undefined) ??
      won.reduce((latest, a) => (a.ordinal > latest.ordinal ? a : latest));
    out.push({ lead, attempt: chosen, tier: attemptTier(ctx, chosen)! });
  }
  return out;
}

function voiceQuotes(
  calls: readonly QuoteCall[],
  top: readonly { id: string; quote: string }[],
): CampaignInsights['voice']['quotes'] {
  // Verbatim, in the language it was spoken: never translated, and never
  // trimmed beyond the cap the read applies. Already ranked, longest first,
  // over at least MIN_QUOTE_CHARS, at most MAX_QUOTES.
  const byAttempt = new Map(calls.map((c) => [c.attempt.id, c]));
  return top.map(({ id, quote }) => {
    const c = byAttempt.get(id)!;
    return {
      text: quote,
      name: c.lead.fields.name,
      business: c.lead.fields.business,
      city: c.lead.fields.city,
      tier: c.tier.name,
    };
  });
}

// ---------------------------------------------------------------------------
// Retry: is it worth ringing again, and when
// ---------------------------------------------------------------------------

const LADDER_STEPS: readonly LadderStep[] = ['1', '2', '3', '4', '5+'];
const RETRY_CATEGORIES = 5;

function retry(ctx: Ctx, query: InsightsQuery): CampaignInsights['retry'] {
  const categories = topCategories(ctx.leads);
  // `?category=` narrows both charts to one category, matched by its fold so
  // the dashboard may send the display spelling back as it received it.
  const wanted = query.category ? foldBucketName(query.category) : null;
  const leads = wanted === null ? ctx.leads : ctx.leads.filter((l) => foldBucketName(l.fields.category ?? '') === wanted);

  return {
    categories,
    category: query.category ?? null,
    ladder: ladder(ctx, leads),
    hourly: hourly(ctx, leads.flatMap((l) => ctx.attemptsByLead.get(l.id) ?? [])),
  };
}

/** The five most common category values, in their display spelling. */
function topCategories(leads: readonly LeadRollup[]): string[] {
  const groups = new Map<string, Map<string, number>>();
  for (const l of leads) {
    const raw = l.fields.category?.trim();
    if (!raw) continue;
    const key = foldBucketName(raw);
    const spellings = groups.get(key) ?? new Map<string, number>();
    spellings.set(raw, (spellings.get(raw) ?? 0) + 1);
    groups.set(key, spellings);
  }
  return [...groups.values()]
    .map((spellings) => ({ name: mostCommon(spellings), leads: [...spellings.values()].reduce((a, b) => a + b, 0) }))
    .sort((a, b) => b.leads - a.leads || byName(a, b))
    .slice(0, RETRY_CATEGORIES)
    .map((c) => c.name);
}

/**
 * Which placed dial first reached each lead. The ordinal is over placed dials
 * only, so a refused claim before a conversation does not push it a rung up.
 * A lead reached only by calling in was never reached by a dial and is on no
 * rung.
 */
function ladder(ctx: Ctx, leads: readonly LeadRollup[]): CampaignInsights['retry']['ladder'] {
  const rungs = new Map<LadderStep, LeadRollup[]>(LADDER_STEPS.map((s) => [s, []]));
  for (const l of leads) {
    const reached = (ctx.attemptsByLead.get(l.id) ?? []).filter((a) => a.reached);
    if (reached.length === 0) continue;
    const first = Math.min(...reached.map((a) => a.ordinal));
    rungs.get(first >= 5 ? '5+' : (String(first) as LadderStep))!.push(l);
  }

  const total = [...rungs.values()].reduce((n, list) => n + list.length, 0);
  let running = 0;
  return LADDER_STEPS.map((attempt) => {
    const list = rungs.get(attempt)!;
    running += list.length;
    return {
      attempt,
      firstReached: list.length,
      cumulativePct: total ? round((100 * running) / total, 1) : 0,
      byTier: tierCounts(ctx.tiers, list, (l) => l.tier?.key ?? null),
      unbucketed: list.filter((l) => !l.tier).length,
    };
  });
}

function hourly(ctx: Ctx, attempts: readonly AttemptFact[]): CampaignInsights['retry']['hourly'] {
  const byHour = groupBy(attempts, (a) => localParts(a.startedAt, ctx.campaign.timezone).hour);
  return [...byHour.entries()]
    .sort(([a], [b]) => a - b)
    .map(([hour, list]) => {
      const picked = list.filter((a) => a.reached);
      const timed = picked.filter((a) => a.durationSecs !== null);
      return {
        hour,
        dials: list.length,
        pickedUp: picked.length,
        pickupRate: list.length ? round(picked.length / list.length, 3) : null,
        byTier: tierCounts(ctx.tiers, list, (a) => a.tier),
        avgConnectedSecs: timed.length
          ? Math.round(timed.reduce((n, a) => n + (a.durationSecs ?? 0), 0) / timed.length)
          : null,
      };
    });
}

// ---------------------------------------------------------------------------
// Signals: the few things worth saying out loud
// ---------------------------------------------------------------------------

/** Fewer reached calls than this in an hour is too few to call it the best. */
const BEST_HOUR_MIN_REACHED = 20;

function signals(
  ctx: Ctx,
  themes: readonly InsightTheme[],
  matches: ReadonlyMap<string, string[]>,
  counts: { callbacks: number; doNotCall: number },
): Signal[] {
  const out: Signal[] = [];

  for (const t of themes.filter((th) => th.action)) {
    const leads = new Set(themeAttempts(ctx, t.id, matches).map((a) => a.campaignContactId));
    if (leads.size > 0) out.push({ kind: 'action_theme', themeId: t.id, label: t.label, count: leads.size });
  }
  if (counts.callbacks > 0) out.push({ kind: 'callbacks_owed', count: counts.callbacks });
  if (counts.doNotCall > 0) out.push({ kind: 'do_not_call', count: counts.doNotCall });

  // Over every lead, whatever category the retry charts are narrowed to.
  const byTwo = ladder(ctx, ctx.leads)[1].cumulativePct;
  if (byTwo > 0) out.push({ kind: 'retry_by_2', pct: byTwo });

  const best = bestHour(ctx);
  if (best) out.push({ kind: 'best_hour', ...best });
  return out;
}

/**
 * The local hour whose reached calls most often land in the top tier — named
 * only when it clearly beats the campaign as a whole (by a quarter) over
 * enough calls to mean it.
 */
function bestHour(ctx: Ctx): { hour: number; avgConnectedSecs: number; topTierRate: number } | null {
  const top = ctx.tiers[0]?.key;
  if (!top) return null;
  const reached = ctx.attempts.filter((a) => a.reached);
  const topTotal = reached.filter((a) => a.tier === top).length;

  let best: { hour: number; list: AttemptFact[]; topCount: number } | null = null;
  const byHour = groupBy(reached, (a) => localParts(a.startedAt, ctx.campaign.timezone).hour);
  for (const [hour, list] of [...byHour.entries()].sort(([a], [b]) => a - b)) {
    if (list.length < BEST_HOUR_MIN_REACHED) continue;
    const topCount = list.filter((a) => a.tier === top).length;
    // Compared as cross-products, so no rate is ever rounded before it is judged.
    if (!best || topCount * best.list.length > best.topCount * list.length) best = { hour, list, topCount };
  }
  if (!best || best.topCount === 0) return null;
  // rate ≥ 1.25 × overall, i.e. top/n ≥ 5/4 × topTotal/reached.
  if (4 * best.topCount * reached.length < 5 * topTotal * best.list.length) return null;

  const timed = best.list.filter((a) => a.durationSecs !== null);
  return {
    hour: best.hour,
    avgConnectedSecs: timed.length ? Math.round(timed.reduce((n, a) => n + (a.durationSecs ?? 0), 0) / timed.length) : 0,
    topTierRate: round(best.topCount / best.list.length, 3),
  };
}

function themeAttempts(ctx: Ctx, themeId: string, matches: ReadonlyMap<string, string[]>): AttemptFact[] {
  return [...matches].filter(([, ids]) => ids.includes(themeId)).map(([id]) => ctx.attemptById.get(id)!);
}

// ---------------------------------------------------------------------------
// Action lists: people somebody should do something about
// ---------------------------------------------------------------------------

const ACTION_LIST_MAX = 50;

interface ActionPlan {
  counts: { callbacks: number; doNotCall: number };
  /** Every call a list item quotes from, for the one transcript read. */
  quoteAttemptIds: string[];
  render(turns: ReadonlyMap<string, string>): CampaignInsights['actionLists'];
}

/** An item before its quote is known: the lead, and the call to quote. */
interface PendingItem {
  lead: LeadRollup;
  quoteFrom: AttemptFact | null;
  at: Date | null;
}

async function planActionLists(
  ctx: Ctx,
  themes: readonly InsightTheme[],
  matches: ReadonlyMap<string, string[]>,
): Promise<ActionPlan> {
  const campaignId = ctx.campaign.id;
  // Owed is `armKind = CALLBACK` on a waiting row and nothing else: a resume
  // is not a promise, and a settled row keeps whatever arm it last carried.
  const owed = { campaignId, status: 'PENDING', armKind: 'CALLBACK' } as const;
  const [callbackRows, callbackCount, dncRows, dncCount] = await Promise.all([
    prisma.campaignContact.findMany({
      where: owed,
      select: { id: true, callbackAt: true },
      orderBy: [{ callbackAt: 'asc' }, { id: 'asc' }],
      take: ACTION_LIST_MAX,
    }),
    prisma.campaignContact.count({ where: owed }),
    // Over-read: a row whose number matches no lead here is left off the
    // list, so the first fifty rows may not make fifty items.
    prisma.doNotCall.findMany({
      where: { campaignId },
      select: { phone: true, sourceCampaignContactId: true, createdAt: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      take: ACTION_LIST_MAX * 4,
    }),
    prisma.doNotCall.count({ where: { campaignId } }),
  ]);

  const latestReached = (lead: LeadRollup) =>
    (ctx.attemptsByLead.get(lead.id) ?? []).filter((a) => a.reached).at(-1) ?? null;

  const callbacks: PendingItem[] = callbackRows.flatMap((row) => {
    const lead = ctx.leadById.get(row.id);
    return lead ? [{ lead, quoteFrom: latestReached(lead), at: row.callbackAt }] : [];
  });

  // A listing names the contact whose call put it there when it can; one that
  // does not (an uploaded opt-out) is matched to a lead by number.
  const byPhone = new Map(ctx.leads.map((l) => [l.phone, l]));
  const doNotCall: PendingItem[] = dncRows
    .flatMap((row) => {
      const lead =
        (row.sourceCampaignContactId ? ctx.leadById.get(row.sourceCampaignContactId) : undefined) ?? byPhone.get(row.phone);
      return lead ? [{ lead, quoteFrom: latestReached(lead), at: row.createdAt }] : [];
    })
    .slice(0, ACTION_LIST_MAX);

  const themeLists = themes
    .filter((t) => t.action)
    .map((t) => {
      const latest = new Map<string, AttemptFact>();
      for (const a of themeAttempts(ctx, t.id, matches)) {
        const seen = latest.get(a.campaignContactId);
        if (!seen || a.startedAt > seen.startedAt || (+a.startedAt === +seen.startedAt && a.ordinal > seen.ordinal)) {
          latest.set(a.campaignContactId, a);
        }
      }
      const items: PendingItem[] = [...latest.values()]
        .sort((a, b) => +b.startedAt - +a.startedAt)
        .slice(0, ACTION_LIST_MAX)
        .map((a) => ({ lead: ctx.leadById.get(a.campaignContactId)!, quoteFrom: a, at: a.startedAt }));
      return { themeId: t.id, label: t.label, items };
    });

  const all = [...callbacks, ...doNotCall, ...themeLists.flatMap((t) => t.items)];
  return {
    counts: { callbacks: callbackCount, doNotCall: dncCount },
    quoteAttemptIds: all.flatMap((i) => (i.quoteFrom ? [i.quoteFrom.id] : [])),
    render(turns) {
      const item = (p: PendingItem): ActionItem => ({
        campaignContactId: p.lead.id,
        name: p.lead.fields.name,
        business: p.lead.fields.business,
        phone: p.lead.phone,
        city: p.lead.fields.city,
        tier: p.lead.tier?.name ?? null,
        quote: (p.quoteFrom && turns.get(p.quoteFrom.id)) ?? null,
        at: p.at?.toISOString() ?? null,
      });
      return {
        callbacks: callbacks.map(item),
        doNotCall: doNotCall.map(item),
        themes: themeLists.map((t) => ({ themeId: t.themeId, label: t.label, items: t.items.map(item) })),
      };
    },
  };
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

function round(value: number, places: number): number {
  const f = 10 ** places;
  return Math.round(value * f) / f;
}

function sumSpend(items: readonly { spendInternal: bigint }[]): bigint {
  return items.reduce((sum, i) => sum + i.spendInternal, 0n);
}

/** Display credits per unit, two decimals; null when there is nothing to divide by. */
function perCredits(internal: bigint, n: number): number | null {
  if (n <= 0) return null;
  return round(Number(internal) / Number(CREDIT_MULTIPLIER) / n, 2);
}

function tierCounts<T>(tiers: readonly Tier[], items: readonly T[], keyOf: (item: T) => string | null): TierCount[] {
  const counts = new Map<string, number>();
  for (const item of items) {
    const k = keyOf(item);
    if (k) counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  return tiers.map((t) => ({ key: t.key, count: counts.get(t.key) ?? 0 }));
}
