'use client';

import { Flame, Target } from 'lucide-react';
import { todayCounter } from '@/lib/messages';
import type { Persona, RepStats } from '@/lib/types';

/**
 * Score-free motivation: today's count, the streak, this week against the
 * manager's goal, and a suggested next customer. Counts only — never how a
 * call went.
 */
export function Motivation({
  today,
  stats,
  suggested,
  onPickSuggested,
}: {
  today: { count: number; limit: number };
  stats: RepStats;
  suggested: Persona | null;
  onPickSuggested?: (id: string) => void;
}) {
  const goal = stats.weeklyGoal;
  const weekShare = goal ? Math.min(1, stats.callsThisWeek / goal) : 0;

  return (
    <section aria-label="Your practice" className="grid gap-3 sm:grid-cols-3">
      <div className="rounded-[var(--radius)] border border-[var(--border)] px-3 py-2.5">
        <p className="text-[12px] text-[var(--text-faint)]">Today</p>
        <p className="text-[14px] font-semibold tabular-nums">{todayCounter(today.count, today.limit)}</p>
      </div>

      <div className="rounded-[var(--radius)] border border-[var(--border)] px-3 py-2.5">
        <p className="text-[12px] text-[var(--text-faint)]">This week</p>
        <p className="flex items-center gap-1.5 text-[14px] font-semibold tabular-nums">
          {goal ? <Target aria-hidden className="h-4 w-4 text-[var(--accent)]" /> : null}
          {goal
            ? `${stats.callsThisWeek} of ${goal} ${goal === 1 ? 'call' : 'calls'}`
            : `${stats.callsThisWeek} ${stats.callsThisWeek === 1 ? 'call' : 'calls'}`}
        </p>
        {goal ? (
          <div
            role="progressbar"
            aria-label="Weekly goal"
            aria-valuemin={0}
            aria-valuemax={goal}
            aria-valuenow={Math.min(stats.callsThisWeek, goal)}
            className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[var(--chart-track)]"
          >
            <div className="h-full rounded-full bg-[var(--accent)]" style={{ width: `${Math.round(weekShare * 100)}%` }} />
          </div>
        ) : null}
        {goal && stats.callsThisWeek >= goal ? (
          <p className="mt-1 text-[12px] font-medium text-[var(--success)]">Weekly goal reached</p>
        ) : null}
      </div>

      <div className="rounded-[var(--radius)] border border-[var(--border)] px-3 py-2.5">
        <p className="text-[12px] text-[var(--text-faint)]">Streak</p>
        <p className="flex items-center gap-1.5 text-[14px] font-semibold tabular-nums">
          <Flame
            aria-hidden
            className={`h-4 w-4 ${stats.streakDays > 0 ? 'text-[var(--warning)]' : 'text-[var(--text-faint)]'}`}
          />
          {stats.streakDays > 0
            ? `${stats.streakDays} ${stats.streakDays === 1 ? 'day' : 'days'} in a row`
            : 'Practise today to start one'}
        </p>
        <p className="text-[12px] text-[var(--text-muted)]">
          {stats.totalCalls} {stats.totalCalls === 1 ? 'call' : 'calls'} · {stats.practisedPersonas}{' '}
          {stats.practisedPersonas === 1 ? 'customer' : 'customers'} practised
        </p>
      </div>

      {suggested && onPickSuggested ? (
        <p className="text-[13px] text-[var(--text-muted)] sm:col-span-3">
          Ready for a new one? Try{' '}
          <button
            type="button"
            onClick={() => onPickSuggested(suggested.id)}
            className="font-medium text-[var(--accent)] underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
          >
            {suggested.label}
          </button>{' '}
          next.
        </p>
      ) : null}
    </section>
  );
}
