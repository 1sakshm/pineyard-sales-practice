import type { InsightTier } from '@/lib/types';
import { foldTierName } from '@/lib/campaigns/tiers';

/**
 * Number formatting for the insights report. Indian grouping (12,34,567)
 * because the campaigns this report was built for are dialled in India, and a
 * reader who groups by lakh reads "13,407" and "1,34,070" at a glance.
 */

export const fmt = (n: number): string => n.toLocaleString('en-IN');

/**
 * Credits as a reader wants them: whole numbers once the figure is large
 * enough that a decimal is noise, two places below that.
 */
export function fmtCredits(n: number): string {
  return n.toLocaleString('en-IN', { maximumFractionDigits: Math.abs(n) >= 100 ? 0 : 2 });
}

/** A per-lead cost: always one decimal, the precision it is compared at. */
export function fmtPer(n: number | null | undefined): string {
  return n === null || n === undefined
    ? '—'
    : n.toLocaleString('en-IN', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

/**
 * A percentage already expressed out of 100. Whole above 10%, one decimal
 * below, so a small slice keeps its size; a real-but-tiny slice reads `<0.1%`
 * rather than a zero its own count contradicts.
 */
export function fmtPct(pct: number): string {
  if (!Number.isFinite(pct)) return '—';
  if (pct > 0 && pct < 0.1) return '<0.1%';
  return `${pct >= 10 ? Math.round(pct) : Math.round(pct * 10) / 10}%`;
}

/** `part` as a share of `whole`. A zero denominator has no share: `—`, never `0%`. */
export function share(part: number, whole: number): string {
  return whole > 0 ? fmtPct((part / whole) * 100) : '—';
}

/** A 0–1 rate as a percentage. */
export function rate(r: number | null | undefined): string {
  return r === null || r === undefined ? '—' : fmtPct(r * 100);
}

/** Seconds as m:ss — a call length, never an hour. */
export function mmss(secs: number | null | undefined): string {
  if (secs === null || secs === undefined || !Number.isFinite(secs)) return '—';
  const whole = Math.max(0, Math.round(secs));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

export const hourLabel = (h: number) => `${String(h).padStart(2, '0')}:00`;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * A `YYYY-MM-DD` local date as "27 Sep", with the year only when it is not
 * this one. Parsed and spelled by hand: `new Date('2026-09-27')` is UTC
 * midnight, which a browser west of Greenwich prints as the 26th, and ICU
 * spells September "Sept" in some English locales and "Sep" in others.
 */
export function dayLabel(date: string, now = new Date()): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return date;
  const month = MONTHS[Number(m[2]) - 1];
  if (!month) return date;
  const label = `${Number(m[3])} ${month}`;
  return Number(m[1]) === now.getFullYear() ? label : `${label} ${m[1]}`;
}

/** The zone if `Intl` knows it, else undefined (the browser's own). */
export function safeZone(zone: string | null | undefined): string | undefined {
  if (!zone) return undefined;
  try {
    new Intl.DateTimeFormat('en-IN', { timeZone: zone });
    return zone;
  } catch {
    return undefined;
  }
}

/**
 * A clock time, "19:42", in the campaign's zone. `hourCycle: 'h23'`, never
 * `hour12: false`: the latter asks for a 24-hour clock without saying which,
 * and some engines answer h24 and print five past midnight as "24:05".
 */
export function clock(iso: string | null | undefined, zone?: string): string | null {
  if (!iso) return null;
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return null;
  return at.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: zone });
}

/** "Today 18:00", "Tomorrow 11:30" or "2 Oct, 16:00", in the campaign's zone. */
export function when(iso: string | null | undefined, zone?: string, now = new Date()): string | null {
  if (!iso) return null;
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return null;
  const day = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: zone });
  const time = clock(iso, zone);
  const tomorrow = new Date(now.getTime() + 86_400_000);
  const yesterday = new Date(now.getTime() - 86_400_000);
  if (day(at) === day(now)) return `Today ${time}`;
  if (day(at) === day(tomorrow)) return `Tomorrow ${time}`;
  if (day(at) === day(yesterday)) return `Yesterday ${time}`;
  return `${dayLabel(day(at), now)}, ${time}`;
}

/**
 * The tier a free-text reference names. Quotes and action items carry the
 * tier as a string; it is matched on key first, then on the folded name, and
 * an unknown one is kept as its own label rather than dropped.
 */
export function resolveTier(
  ref: string | null | undefined,
  tiers: readonly InsightTier[],
): Pick<InsightTier, 'key' | 'name'> | null {
  if (!ref) return null;
  const folded = foldTierName(ref);
  return (
    tiers.find((t) => t.key === ref) ??
    tiers.find((t) => foldTierName(t.key) === folded || foldTierName(t.name) === folded) ?? {
      key: ref,
      name: ref,
    }
  );
}
