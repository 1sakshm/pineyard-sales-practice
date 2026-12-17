import { Prisma, type DailySummaryTrigger } from '@prisma/client';
import { prisma } from '../lib/prisma.js';
import { notificationRow } from '../lib/notify.js';
import { readInsightConfig } from '../lib/insightConfig.js';
import {
  DEFAULT_TIMEZONE,
  displayCredits,
  loadInsightSnapshot,
  localParts,
  type Tier,
} from '../lib/campaignInsights/core.js';

/**
 * The day-end summary: what one campaign did today, as a notification.
 *
 * "Today" is the campaign-local calendar day of the instant it is built, read
 * in `Campaign.timezone` (India when unset) — the same day the Analytics tab's
 * day rows use, through the same shared facts. Every figure is over PLACED
 * dials only: a claim the platform refused is not a dial, and one still
 * ringing is not yet a fact about anybody.
 *
 * Two triggers. A SCHEDULED summary is sent by the `daily-summary` maintenance
 * job once the campaign's local hour reaches `insightConfig.dailySummary.hour`
 * — and at hour 0 it summarises YESTERDAY, the day that just ended, since the
 * day that has just begun is empty (`scheduledDate`),
 * and **at most once per local day**: the `CampaignDailySummary` row is written
 * in the same transaction as the notification and its unique key is the lock,
 * so two workers ticking on the same quarter-hour produce one notification,
 * and a notification that fails to write leaves the day open for the next
 * pass. A MANUAL summary is an operator pressing "Send now" and goes every
 * time; its row only records when.
 */

export const DAILY_SUMMARY_TYPE = 'campaign.daily_summary';

/** How many summaries one pass may send. A backlog drains over later passes. */
export const DAILY_SUMMARY_MAX_PER_PASS = 200;

/** Statuses a scheduled summary is sent for: a campaign still in play. */
const SUMMARY_STATUSES = ['RUNNING', 'PAUSED', 'CREDIT_EXHAUSTED'] as const;

export interface DailySummaryStats {
  /** Distinct leads with a placed dial today. */
  leadsDialled: number;
  /** Of those, the leads whose first-ever placed dial was today. */
  fresh: number;
  /** Distinct leads a person was reached on today. */
  pickedUp: number;
  /** Distinct leads with a won-tier answer on a dial today. */
  won: number;
  /** `won`, split by each lead's best won tier today, in rank order. */
  wonByTier: { key: string; name: string; count: number }[];
  /** Ledger spend on today's dials, display credits. */
  spendCredits: number;
}

export interface DailySummary {
  localDate: string;
  title: string;
  body: string;
  stats: DailySummaryStats;
}

export interface DailySummaryDelivery {
  delivery: 'sent' | 'failed';
  sentAt: string | null;
  /** A scheduled summary this local day had already been sent. */
  skipped?: true;
}

function zoneOf(timezone: string | null | undefined): string {
  if (!timezone) return DEFAULT_TIMEZONE;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone });
    return timezone;
  } catch {
    return DEFAULT_TIMEZONE;
  }
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The calendar date before a YYYY-MM-DD one. */
function dayBefore(date: string): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) - 24 * 60 * 60_000).toISOString().slice(0, 10);
}

/**
 * The local date a scheduled summary covers: today's, except at hour 0.
 *
 * Hour 0 is due the moment a local day starts, when that day has nothing in
 * it yet; the day worth reading then is the one that just ended. It is also
 * the claim's key, so the pass that checks "already sent" and the send that
 * claims agree on it — and a campaign moved from hour 20 to hour 0 after its
 * 20:00 send finds that day already claimed at midnight rather than sending it
 * twice.
 */
function scheduledDate(now: Date, timezone: string, hour: number): string {
  const today = localParts(now, timezone).date;
  return hour === 0 ? dayBefore(today) : today;
}

/** Up to two decimals, no trailing zeros: 431, 12.5, 0.33. */
const credits = (value: number) => String(Math.round(value * 100) / 100);

/** `day` is the local date to summarise (YYYY-MM-DD); today's when omitted. */
export async function buildDailySummary(
  workspaceId: string,
  campaignId: string,
  now: Date = new Date(),
  day?: string,
): Promise<DailySummary> {
  const snapshot = await loadInsightSnapshot(workspaceId, { campaignIds: [campaignId] });
  const campaign = snapshot.campaigns[0];

  if (!campaign) throw new Error(`campaign ${campaignId} is not a dialling campaign of workspace ${workspaceId}`);

  const tz = campaign.timezone;
  const current = localParts(now, tz).date;
  const today = day ?? current;
  const tiers = snapshot.tiers.get(campaign.id) ?? [];
  const wonTiers = new Map(tiers.filter((t) => t.won).map((t) => [t.key, t]));

  const attempts = snapshot.facts.attempts.filter((a) => a.campaignId === campaign.id);
  const todays = attempts.filter((a) => localParts(a.startedAt, tz).date === today);

  const dialled = new Set<string>();
  const fresh = new Set<string>();
  const pickedUp = new Set<string>();
  const bestWon = new Map<string, Tier>();
  let spend = 0n;

  // Ordinal 1 is a lead's first-ever placed dial, over its whole history.
  for (const a of attempts) {
    if (a.ordinal === 1 && localParts(a.startedAt, tz).date === today) fresh.add(a.campaignContactId);
  }

  for (const a of todays) {
    dialled.add(a.campaignContactId);
    spend += a.spendInternal;
    if (a.reached) pickedUp.add(a.campaignContactId);

    const tier = a.tier ? wonTiers.get(a.tier) : undefined;
    const held = bestWon.get(a.campaignContactId);
    if (tier && (!held || tier.rank < held.rank)) bestWon.set(a.campaignContactId, tier);
  }

  const wonByTier = [...wonTiers.values()]
    .map((t) => ({
      key: t.key,
      name: t.name,
      count: [...bestWon.values()].filter((b) => b.key === t.key).length,
    }))
    .filter((t) => t.count > 0);

  const stats: DailySummaryStats = {
    leadsDialled: dialled.size,
    fresh: fresh.size,
    pickedUp: pickedUp.size,
    won: bestWon.size,
    wonByTier,
    spendCredits: displayCredits(spend),
  };

  const clauses = [
    `${plural(stats.leadsDialled, 'lead', 'leads')} dialled (${stats.fresh} fresh)`,
    `${stats.pickedUp} picked up`,
  ];

  // A campaign that sorts no leads has no notion of won, and a "0 won" there
  // would read as a campaign that won nobody.
  if (campaign.leadBucketKey) {
    const split = wonByTier.map((t) => `${t.name} ${t.count}`).join(', ');
    clauses.push(`${stats.won} won${split ? ` (${split})` : ''}`);
  }

  const spendText = credits(stats.spendCredits);
  clauses.push(`${spendText} ${stats.spendCredits === 1 ? 'credit' : 'credits'}`);

  const label = today === current ? 'Today' : today === dayBefore(current) ? 'Yesterday' : today;

  return {
    localDate: today,
    title: `${campaign.name} · day-end summary`,
    body: `${label}: ${clauses.join(', ')}.`,
    stats,
  };
}

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

/**
 * Builds today's summary and delivers it to every member.
 *
 * **The send record and the notification are one transaction.** The
 * notification is the whole of the delivery, so it is written here rather
 * than through `notify`, which swallows a failed write: a summary whose
 * notification did not land reports `failed`, and its `CampaignDailySummary`
 * row rolls back with it — the day stays open and the next pass tries again.
 * Nothing is ever recorded as sent that was not.
 *
 * SCHEDULED: the row's unique key is the lock. Two overlapping passes both
 * build, and the one whose insert collides rolls back its notification with
 * it and reports the earlier send as `skipped`. A build that fails claims
 * nothing. MANUAL goes every time and upserts its row to record when — a
 * native `INSERT … ON CONFLICT DO UPDATE`, so a double click cannot collide.
 */
export async function sendDailySummary(
  target: { workspaceId: string; campaignId: string },
  trigger: DailySummaryTrigger,
  now: Date = new Date(),
): Promise<DailySummaryDelivery> {
  const { workspaceId, campaignId } = target;

  // Both triggers: a deleted workspace has no members left to tell. The
  // manual route cannot reach here for one (the membership guard refuses it),
  // but this is the function both paths share, so the rule lives here too.
  const campaign = await prisma.campaign.findFirst({
    where: { id: campaignId, workspaceId, workspace: { deletedAt: null } },
    select: { timezone: true, insightConfig: true },
  });
  if (!campaign) return failed(target, trigger, new Error('campaign not found in a live workspace'));

  // A manual send is always today so far; a scheduled one may be yesterday.
  const hour = readInsightConfig(campaign.insightConfig).dailySummary?.hour;
  const day =
    trigger === 'SCHEDULED' && hour !== undefined ? scheduledDate(now, zoneOf(campaign.timezone), hour) : undefined;

  let summary: DailySummary;
  try {
    summary = await buildDailySummary(workspaceId, campaignId, now, day);
  } catch (error) {
    return failed(target, trigger, error);
  }

  const { localDate } = summary;

  try {
    await prisma.$transaction(async (tx) => {
      if (trigger === 'SCHEDULED') {
        await tx.campaignDailySummary.create({ data: { campaignId, localDate, trigger, createdAt: now } });
      } else {
        await tx.campaignDailySummary.upsert({
          where: { campaignId_localDate_trigger: { campaignId, localDate, trigger } },
          create: { campaignId, localDate, trigger, createdAt: now },
          update: { createdAt: now },
        });
      }
      await tx.notification.create({
        data: notificationRow(
          workspaceId,
          'ALL_MEMBERS',
          DAILY_SUMMARY_TYPE,
          summary.title,
          summary.body,
          `/campaigns/${campaignId}?tab=analytics`,
        ),
      });
    });
  } catch (error) {
    if (trigger === 'SCHEDULED' && isUniqueViolation(error)) {
      const existing = await prisma.campaignDailySummary.findUnique({
        where: { campaignId_localDate_trigger: { campaignId, localDate, trigger } },
        select: { createdAt: true },
      });

      return { delivery: 'sent', sentAt: existing?.createdAt.toISOString() ?? null, skipped: true };
    }

    return failed(target, trigger, error, 'could not deliver the summary');
  }

  return { delivery: 'sent', sentAt: now.toISOString() };
}

function failed(
  target: { workspaceId: string; campaignId: string },
  trigger: DailySummaryTrigger,
  error: unknown,
  what = 'could not build the summary',
): DailySummaryDelivery {
  console.error(`[daily-summary] ${what}`, { ...target, trigger, err: error });

  return { delivery: 'failed', sentAt: null };
}

let running = false;

/**
 * One scheduled pass: every campaign still in play whose summary is switched
 * on and whose local hour has reached the configured one, and which has not
 * had today's scheduled summary yet.
 *
 * Bounded at `DAILY_SUMMARY_MAX_PER_PASS` sends and re-entrancy guarded in
 * process, like the other maintenance sweeps; the unique row is what makes a
 * second process — or a pass that overlaps this one — harmless.
 */
export async function runDailySummaryPass(
  now: Date = new Date(),
): Promise<{ considered: number; sent: number; failed: number; skipped?: true }> {
  if (running) return { considered: 0, sent: 0, failed: 0, skipped: true };
  running = true;

  try {
    const candidates = await prisma.campaign.findMany({
      where: {
        status: { in: [...SUMMARY_STATUSES] },
        type: { not: 'INBOUND' },
        // PAUSED and CREDIT_EXHAUSTED survive a workspace delete (neither
        // blocks it), so without this a deleted workspace is summarised daily.
        workspace: { deletedAt: null },
        insightConfig: { path: ['dailySummary', 'enabled'], equals: true },
      },
      select: { id: true, workspaceId: true, timezone: true, insightConfig: true },
      orderBy: { id: 'asc' },
    });

    const due = candidates.flatMap((c) => {
      const setting = readInsightConfig(c.insightConfig).dailySummary;
      if (!setting?.enabled) return [];

      const zone = zoneOf(c.timezone);
      return localParts(now, zone).hour >= setting.hour
        ? [{ ...c, localDate: scheduledDate(now, zone, setting.hour) }]
        : [];
    });

    // Already sent today, in one read rather than one per campaign.
    const done = due.length
      ? await prisma.campaignDailySummary.findMany({
          where: {
            trigger: 'SCHEDULED',
            OR: due.map((c) => ({ campaignId: c.id, localDate: c.localDate })),
          },
          select: { campaignId: true },
        })
      : [];
    const sentToday = new Set(done.map((d) => d.campaignId));

    let sent = 0;
    let failedCount = 0;

    for (const c of due.filter((d) => !sentToday.has(d.id)).slice(0, DAILY_SUMMARY_MAX_PER_PASS)) {
      try {
        const result = await sendDailySummary({ workspaceId: c.workspaceId, campaignId: c.id }, 'SCHEDULED', now);
        if (result.delivery === 'failed') failedCount += 1;
        else if (!result.skipped) sent += 1;
      } catch (error) {
        // One campaign's database error must not cost every campaign after it.
        failedCount += 1;
        console.error('[daily-summary] scheduled send failed', { campaignId: c.id, err: error });
      }
    }

    return { considered: candidates.length, sent, failed: failedCount };
  } finally {
    running = false;
  }
}
