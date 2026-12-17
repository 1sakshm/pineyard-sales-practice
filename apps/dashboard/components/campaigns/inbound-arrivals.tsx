'use client';

import { useMemo, useState } from 'react';
import { arrivalDays, localHourOf, type ArrivalDay } from '@/lib/campaigns/inbound-activity';
import type { CampaignInboundActivity } from '@/lib/types';

/**
 * When calls come in — today hour by hour, or the fortnight day by day.
 *
 * The one chart on this page, and the one thing an inbound campaign has that
 * an outbound one does not: calls **arrive**, on somebody else's schedule, so
 * the shape of the day is the operator's actual question and no lifetime total
 * can answer it.
 *
 * **Today is drawn over yesterday's same hours.** Eleven calls by nine in the
 * morning means nothing on its own — the number an operator needs is whether
 * that is ahead of or behind where the line usually stands at nine, and a
 * part-finished day compared against nothing reads as a collapse every
 * morning. The ghost is that comparison, and it is why this chart defaults to
 * today rather than to the fortnight.
 *
 * Both views come out of ONE fold of ONE response, so they cannot disagree
 * about which calls happened when.
 */

const PLOT = 116;
const MIN_BAR = 2;

export function InboundArrivals({
  activity,
  zone,
  /** Injected so the fold and the "now" marker cannot read two different
   *  instants, and so a test can stand on a fixed day. */
  now,
}: {
  activity: CampaignInboundActivity;
  zone: string;
  now: Date;
}) {
  const [view, setView] = useState<'today' | 'days'>('today');

  const days = useMemo(() => arrivalDays(activity, zone, now), [activity, zone, now]);
  const today = days[days.length - 1];
  const yesterday = days.length > 1 ? days[days.length - 2] : null;
  const hourNow = localHourOf(now, zone);

  // Both halves, and the second is what keeps this honest: a grid of zeroes
  // beside a `firstCallAt` the backend could not read (it is workspace-scoped,
  // and a campaign whose rows were written under another workspace answers
  // null) must not be reported as a line that never rang. Requiring the window
  // to be empty too means the claim is only ever made when the bars agree
  // with it.
  const neverRung =
    activity.firstCallAt == null && days.every((day) => day.calls === 0);

  return (
    <section className="rounded-[var(--radius-lg)] border border-[var(--border)] px-4 py-4">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-[13px] font-medium">When calls arrive</h3>
        <div
          role="group"
          aria-label="Which period to chart"
          className="flex overflow-hidden rounded-[var(--radius)] border border-[var(--border-control)]"
        >
          <Tab on={view === 'today'} onClick={() => setView('today')}>
            Today
          </Tab>
          <Tab on={view === 'days'} onClick={() => setView('days')}>
            Last {activity.days} days
          </Tab>
        </div>
      </div>

      {view === 'today' ? (
        <TodayBars today={today} yesterday={yesterday} hourNow={hourNow} />
      ) : (
        <DayBars days={days} />
      )}

      <p className="mt-3 border-t border-[var(--border)] pt-2.5 text-[11.5px] text-[var(--text-faint)]">
        {/*
          A line that has NEVER rung says so, in either view, instead of
          reporting a quiet window.

          `firstCallAt` is lifetime where every other figure here is windowed,
          and it exists for exactly this: "nobody rang this fortnight" and
          "nobody has ever rung this number" are different facts and a window
          of zeroes cannot tell them apart. A newly configured campaign
          otherwise renders a fortnight of empty bars under "No calls in the
          last 14 days", which is a claim about the window rather than about
          the line — and the reader's next move (check the routing, or wait)
          turns on which of the two it is.
        */}
        {neverRung ? (
          <>This line has never received a call.</>
        ) : (
          <>{view === 'today' ? todayCaption(today, yesterday, hourNow) : daysCaption(days)}</>
        )}{' '}
        Times are {zone} times, by the moment the call arrived.
      </p>
    </section>
  );
}

function Tab({
  on,
  onClick,
  children,
}: {
  on: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      // The selected state is announced, not only painted: a segmented control
      // whose choice is a background colour tells a screen reader nothing.
      aria-pressed={on}
      onClick={onClick}
      className={`px-3 py-1 text-[12.5px] transition-colors ${
        on
          ? 'bg-[var(--text)] font-medium text-[var(--bg)]'
          : 'bg-[var(--bg)] text-[var(--text-muted)] hover:bg-[var(--surface-hover)]'
      }`}
    >
      {children}
    </button>
  );
}

const HOUR_LABELS = new Set([0, 6, 12, 18]);

function TodayBars({
  today,
  yesterday,
  hourNow,
}: {
  today: ArrivalDay | undefined;
  yesterday: ArrivalDay | null;
  hourNow: number;
}) {
  if (!today) return null;

  // Scaled over BOTH series, or the ghost would be clipped by a quiet morning
  // and the comparison it exists to make would be unreadable.
  const peak = Math.max(...today.hours, ...(yesterday?.hours ?? [0]), 0);

  return (
    <>
      <div
        role="img"
        aria-label={`${today.calls.toLocaleString()} calls so far today, by hour, against the same hours yesterday`}
        className="flex items-end gap-[3px] border-b border-[var(--border)]"
        style={{ height: PLOT }}
      >
        {today.hours.map((calls, hour) => (
          <span
            key={hour}
            data-hour-slot
            className="relative flex min-w-0 flex-1 justify-center"
            style={{ height: PLOT }}
            title={`${String(hour).padStart(2, '0')}:00 — ${
              hour > hourNow ? 'not yet' : `${calls} today`
            }${yesterday ? `, ${yesterday.hours[hour]} yesterday` : ''}`}
          >
            {yesterday && yesterday.hours[hour] > 0 ? (
              <span
                data-ghost
                className="absolute bottom-0 left-0 right-0 rounded-t-[2px] bg-[var(--chart-track)]"
                style={{ height: barHeight(yesterday.hours[hour], peak) }}
              />
            ) : null}
            {/* An hour the clock has not reached draws nothing at all — a
                zero-height bar there would read as an hour nobody rang in. */}
            {hour <= hourNow && calls > 0 ? (
              <span
                data-bar
                className="absolute bottom-0 left-[18%] right-[18%] rounded-t-[2px] bg-[var(--chart-1)]"
                style={{ height: barHeight(calls, peak) }}
              />
            ) : null}
            {hour === hourNow ? (
              <span
                aria-hidden
                className="absolute bottom-0 top-0 right-[-1px] w-px bg-[var(--border-control)]"
              />
            ) : null}
          </span>
        ))}
      </div>
      <div className="mt-1.5 flex gap-[3px]">
        {today.hours.map((_, hour) => (
          <span
            key={hour}
            className="min-w-0 flex-1 text-center text-[10px] tabular-nums text-[var(--text-faint)]"
          >
            {HOUR_LABELS.has(hour) ? String(hour).padStart(2, '0') : ''}
          </span>
        ))}
      </div>
      {yesterday ? (
        <div className="mt-2.5 flex items-center gap-4 text-[11px] text-[var(--text-faint)]">
          <Key color="var(--chart-1)" label="Today" />
          <Key color="var(--chart-track)" label="Yesterday" />
        </div>
      ) : null}
    </>
  );
}

function DayBars({ days }: { days: ArrivalDay[] }) {
  if (days.length === 0) return null;

  const peak = Math.max(...days.map((day) => day.calls), 0);
  const total = days.reduce((sum, day) => sum + day.calls, 0);

  return (
    <>
      <div
        role="img"
        aria-label={`${total.toLocaleString()} calls received over ${days.length} days`}
        className="flex items-end gap-[3px] border-b border-[var(--border)]"
        style={{ height: PLOT }}
      >
        {days.map((day) => (
          <span
            key={day.date}
            // The slot exists whether or not the day has a bar in it, so a
            // quiet range reads as days on which nobody rang rather than as a
            // chart that came up short.
            data-day-slot
            className="relative flex min-w-0 flex-1 justify-center"
            style={{ height: PLOT }}
            title={`${day.date} — ${day.calls} ${day.calls === 1 ? 'call' : 'calls'}`}
          >
            {day.calls > 0 ? (
              <span
                data-bar
                className="absolute bottom-0 left-[14%] right-[14%] rounded-t-[2px] bg-[var(--chart-1)]"
                style={{ height: barHeight(day.calls, peak) }}
              />
            ) : null}
          </span>
        ))}
      </div>
      <div className="mt-1.5 flex gap-[3px]">
        {days.map((day) => (
          <span
            key={day.date}
            className="min-w-0 flex-1 text-center text-[10px] tabular-nums text-[var(--text-faint)]"
          >
            {/* The day of the month alone: a fortnight of `09-14`s is a row of
                identical prefixes nobody reads past. */}
            {day.date.slice(8)}
          </span>
        ))}
      </div>
    </>
  );
}

function Key({ color, label }: { color: string; label: string }) {
  return (
    <span className="flex items-center gap-1.5">
      <span className="block h-2.5 w-2.5 rounded-[2px]" style={{ background: color }} />
      {label}
    </span>
  );
}

/** Guarded rather than divided: `0/0` is NaN, and a NaN height collapses the
 *  row — an all-quiet day would draw no chart at all. */
function barHeight(calls: number, peak: number): number {
  if (peak === 0 || calls === 0) return 0;

  return Math.max((calls / peak) * PLOT, MIN_BAR);
}

function todayCaption(
  today: ArrivalDay | undefined,
  yesterday: ArrivalDay | null,
  hourNow: number,
): string {
  if (!today) return '';

  const calls = `${today.calls.toLocaleString()} ${today.calls === 1 ? 'call' : 'calls'} so far today.`;
  if (!yesterday) return calls;

  // Yesterday up to the SAME hour, never yesterday's whole day: comparing a
  // morning against a full day reports every line as collapsing, every
  // morning.
  const soFar = yesterday.hours.slice(0, hourNow + 1).reduce((sum, count) => sum + count, 0);
  const gap = today.calls - soFar;

  if (gap === 0) return `${calls} Exactly where yesterday stood at this hour.`;

  return `${calls} ${Math.abs(gap).toLocaleString()} ${gap > 0 ? 'ahead of' : 'behind'} where yesterday stood at this hour.`;
}

function daysCaption(days: ArrivalDay[]): string {
  const total = days.reduce((sum, day) => sum + day.calls, 0);
  if (total === 0) return `No calls in the last ${days.length} days.`;

  const busiest = days.reduce((best, day) => (day.calls > best.calls ? day : best), days[0]);

  return `${total.toLocaleString()} calls over ${days.length} days. Busiest day ${busiest.date}, with ${busiest.calls.toLocaleString()}.`;
}
