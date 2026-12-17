import type { AgentStatus, Difficulty, InviteStatus, ScoreStatus, Trend } from './types';

export const DIFFICULTIES: Difficulty[] = ['EASY', 'MEDIUM', 'HARD'];

export const DIFFICULTY_LABEL: Record<Difficulty, string> = { EASY: 'Easy', MEDIUM: 'Medium', HARD: 'Hard' };

export const DIFFICULTY_TONE: Record<Difficulty, 'positive' | 'caution' | 'negative'> = {
  EASY: 'positive',
  MEDIUM: 'caution',
  HARD: 'negative',
};

/** How each difficulty changes the customer's behaviour (PRD A7). */
export const DIFFICULTY_HELP: Record<Difficulty, string> = {
  EASY: 'Agrees easily',
  MEDIUM: 'Raises 2–3 objections',
  HARD: 'Sceptical and interrupts',
};

export const AGENT_STATUS_LABEL: Record<AgentStatus, string> = {
  INVITED: 'Invited',
  ACTIVE: 'Active',
  REMOVED: 'Removed',
};

export const SCORE_STATUS_LABEL: Record<ScoreStatus, string> = {
  PENDING: 'Scoring…',
  SCORED: 'Scored',
  TOO_SHORT: 'Too short to score',
  FAILED: 'Not scored',
};

/** "Manoj (Hard)". */
export function personaLabel(name: string, difficulty: Difficulty): string {
  return `${name} (${DIFFICULTY_LABEL[difficulty] ?? difficulty})`;
}

export function formatScore(score: number | null | undefined): string {
  return score === null || score === undefined ? '—' : `${Math.round(score)}`;
}

export function formatPercent(value: number | null | undefined): string {
  return value === null || value === undefined ? '—' : `${Math.round(value)}%`;
}

export function formatDuration(secs: number | null | undefined): string {
  if (secs === null || secs === undefined) return '—';
  const m = Math.floor(secs / 60);
  const s = Math.round(secs % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function formatMinutes(secs: number): string {
  const minutes = Math.round(secs / 60);
  return minutes === 1 ? '1 min' : `${minutes} min`;
}

/**
 * The one date formatter for Sales Practice: "3 Nov, 14:05", with the year
 * added whenever the instant is not in the current year ("3 Nov 2025, 14:05")
 * — a bare "3 Nov" on a call from last year reads as three weeks ago.
 * `withTime: false` drops the clock for day-level facts (a due date).
 */
export function formatDate(
  iso: string | null | undefined,
  { withTime = true, now = new Date() }: { withTime?: boolean; now?: Date } = {},
): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  const options: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short' };
  if (date.getFullYear() !== now.getFullYear()) options.year = 'numeric';
  if (withTime) {
    options.hour = '2-digit';
    options.minute = '2-digit';
  }
  return date.toLocaleString(undefined, options);
}

/**
 * "just now", "5 min ago", "3 hours ago", "yesterday", "4 days ago", then the
 * date itself past a week — relative time stops helping once the reader has
 * to count back. For "Last active"; the absolute instant belongs in a title.
 */
export function formatRelative(iso: string | null | undefined, now: Date = new Date()): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  const secs = Math.round((now.getTime() - date.getTime()) / 1000);
  if (secs < 0) return formatDate(iso, { now });
  if (secs < 60) return 'just now';
  const mins = Math.floor(secs / 60);
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} ${hours === 1 ? 'hour' : 'hours'} ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return 'yesterday';
  if (days < 7) return `${days} days ago`;
  return formatDate(iso, { withTime: false, now });
}

/** A rep as people say it: their name, else their email. */
export function repName(agent: { email: string; name?: string | null }): string {
  const name = agent.name?.trim();
  return name ? name : agent.email;
}

/** Where an invite to the practice app stands, in words a lead acts on. */
export const INVITE_STATUS_LABEL: Record<InviteStatus, string> = {
  QUEUED: 'Invite on its way',
  HELD: 'Invite held until launch',
  SENT: 'Invite sent',
  EXISTING_USER: 'Sign-in link sent',
  FAILED: 'Invite failed',
  NOT_SENT: 'No invite sent',
};

/** Credits as the API sends them (a display decimal string), or a dash. */
export function formatCredits(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === '') return '—';
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return String(value);
  return n.toLocaleString(undefined, { maximumFractionDigits: 2 });
}

export function trendText(trend: Trend | null): string {
  if (!trend) return '—';
  if (trend.direction === 'flat') return 'Flat';
  return `${trend.change > 0 ? '+' : ''}${trend.change}`;
}

/** A raw extraction value as text, for the call view. */
export function rawText(value: unknown): string {
  if (value === null || value === undefined || value === '') return 'Nothing extracted';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

/** ISO range for the last N days ending now. */
export function lastDays(days: number, now: Date = new Date()): { from: string; to: string } {
  return { from: new Date(now.getTime() - days * 86_400_000).toISOString(), to: now.toISOString() };
}
