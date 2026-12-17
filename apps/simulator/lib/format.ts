import type { Difficulty } from './types';

/** "03:12". */
export function formatClock(totalSecs: number): string {
  const secs = Math.max(0, Math.floor(totalSecs));
  const m = Math.floor(secs / 60);
  const s = secs % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

/** "6:48" — a remaining time or a call length. */
export function formatDuration(totalSecs: number): string {
  const secs = Math.max(0, Math.floor(totalSecs));
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

/** "6 minutes 48 seconds" — for a screen reader. */
export function spokenDuration(totalSecs: number): string {
  const secs = Math.max(0, Math.floor(totalSecs));
  const m = Math.floor(secs / 60);
  const s = secs % 60;
  const parts: string[] = [];
  if (m > 0) parts.push(`${m} ${m === 1 ? 'minute' : 'minutes'}`);
  if (s > 0 || m === 0) parts.push(`${s} ${s === 1 ? 'second' : 'seconds'}`);
  return parts.join(' ');
}

/** "Up to 10 minutes". */
export function capLabel(capSecs: number): string {
  const mins = Math.max(1, Math.round(capSecs / 60));
  return `Up to ${mins} ${mins === 1 ? 'minute' : 'minutes'}`;
}

export const DIFFICULTY_LABEL: Record<Difficulty, string> = { EASY: 'Easy', MEDIUM: 'Medium', HARD: 'Hard' };
export const DIFFICULTY_ORDER: Difficulty[] = ['EASY', 'MEDIUM', 'HARD'];

/** "24 Nov, 3:05 PM" in the agent's own time zone. */
export function formatCallDate(iso: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return '';
  const date = at.toLocaleDateString([], { day: 'numeric', month: 'short' });
  const time = at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return `${date}, ${time}`;
}

function startOfDay(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/** "due today", "due tomorrow", "due Fri", "due 3 Dec", "overdue". */
export function dueLabel(dueAt: string | null, overdue: boolean, now: Date = new Date()): string | null {
  if (overdue) return 'overdue';
  if (!dueAt) return null;
  const at = new Date(dueAt);
  if (Number.isNaN(at.getTime())) return null;
  const days = Math.round((startOfDay(at) - startOfDay(now)) / 86_400_000);
  if (days <= 0) return 'due today';
  if (days === 1) return 'due tomorrow';
  if (days < 7) return `due ${at.toLocaleDateString([], { weekday: 'short' })}`;
  return `due ${at.toLocaleDateString([], { day: 'numeric', month: 'short' })}`;
}

/** "3 min ago" — for an open call's start. */
export function agoLabel(iso: string, now: number = Date.now()): string {
  const at = new Date(iso).getTime();
  if (Number.isNaN(at)) return '';
  const mins = Math.max(0, Math.round((now - at) / 60_000));
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  return `${hours} ${hours === 1 ? 'hour' : 'hours'} ago`;
}

/** "Priya" from "Priya Sharma", or the part of an email before the @. */
export function firstName(name: string | null | undefined, email: string): string {
  const trimmed = name?.trim();
  if (trimmed) return trimmed.split(/\s+/)[0]!;
  return email.split('@')[0] ?? email;
}

/** "PS" for the avatar. */
export function initials(name: string | null | undefined, email: string): string {
  const trimmed = name?.trim();
  if (trimmed) {
    const words = trimmed.split(/\s+/);
    return ((words[0]?.[0] ?? '') + (words.length > 1 ? (words[words.length - 1]?.[0] ?? '') : '')).toUpperCase();
  }
  return (email[0] ?? '?').toUpperCase();
}
