'use client';

import { useState } from 'react';
import { formatShare } from '@/lib/analytics-palette';
import type { WeeklyCell } from '@/lib/types';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

type Measure = 'connectivity' | 'attempted';

/**
 * When this workspace's calls actually get answered, by local day and hour.
 *
 * The question is operational — *move the dialing window* — so the default
 * measure is **connectivity**, not volume. A volume map only ever shows the
 * hours the campaign already calls in, which the operator chose, and reads
 * as a recommendation to keep doing it.
 *
 * **Connectivity over a handful of dials is noise**, so a cell under
 * `MIN_SAMPLE` is drawn as unmeasured rather than as a rate. A single
 * answered call in a quiet hour is otherwise a 100% cell, and a heatmap's
 * whole job is to make the brightest cell the one to act on.
 *
 * The zone comes from the payload and is printed by the caller, never
 * assumed: bucketing UTC and labelling it "local" is the failure this whole
 * chart would otherwise quietly commit.
 */
const MIN_SAMPLE = 5;

export function WeeklyHeatmap({ cells }: { cells: WeeklyCell[] }) {
  const [measure, setMeasure] = useState<Measure>('connectivity');

  if (cells.length === 0) {
    return (
      <p className="rounded-[var(--radius)] border border-dashed border-[var(--border-strong)] px-3.5 py-6 text-center text-[13px] text-[var(--text-muted)]">
        No calls were placed in this range, so there is no pattern to show yet.
      </p>
    );
  }

  const byKey = new Map(cells.map((cell) => [`${cell.weekday}:${cell.hour}`, cell]));

  // Only the hours that actually carry calls. A full 24 columns on a
  // campaign that dials 10-6 is two thirds empty grid, and the shape of the
  // week is what the reader is scanning for.
  const hours = [...new Set(cells.map((cell) => cell.hour))].sort((a, b) => a - b);

  const peakVolume = Math.max(...cells.map((cell) => cell.attempted));

  /** 0..1, or null when the cell has nothing worth reading. */
  const intensity = (cell: WeeklyCell | undefined): number | null => {
    if (!cell || cell.attempted === 0) return null;

    if (measure === 'attempted') return peakVolume === 0 ? null : cell.attempted / peakVolume;

    return cell.attempted < MIN_SAMPLE ? null : cell.connected / cell.attempted;
  };

  /**
   * Whether any hour clears the sample floor.
   *
   * A workspace whose calls are spread thinly has no cell worth rating, and
   * drawing the grid anyway produces a full week of identical grey. That is
   * *correct* — every hour genuinely is unrated — and it reads as a broken
   * chart, which is worse than saying so: a reader should not have to get to
   * a caption to find out the picture is not the picture.
   *
   * The volume measure has no floor, so it is offered as the way to see
   * something rather than left to be discovered.
   */
  const ratable = measure !== 'connectivity' || cells.some((cell) => cell.attempted >= MIN_SAMPLE);

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {(
          [
            ['connectivity', 'Answer rate'],
            ['attempted', 'Call volume'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            aria-pressed={measure === id}
            onClick={() => setMeasure(id)}
            className={`rounded-full border px-2.5 py-1 text-[12px] ${
              measure === id
                ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-fg)]'
                : 'border-[var(--border-control)] text-[var(--text-muted)]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {!ratable ? (
        <p className="rounded-[var(--radius)] border border-dashed border-[var(--border-strong)] px-3.5 py-8 text-center text-[13px] text-[var(--text-muted)]">
          No hour in this range has {MIN_SAMPLE} calls or more, so there is no answer rate worth
          reading yet. Widen the range, or switch to <strong>Call volume</strong> to see when this
          workspace dials.
        </p>
      ) : (
      <div className="overflow-x-auto">
        <table className="w-full min-w-[520px] border-separate border-spacing-[2px] text-[11px]">
          <caption className="sr-only">
            {measure === 'connectivity'
              ? 'Answer rate by weekday and hour'
              : 'Calls placed by weekday and hour'}
          </caption>
          <thead>
            <tr>
              <th scope="col" className="w-9" />
              {hours.map((hour) => (
                <th
                  key={hour}
                  scope="col"
                  className="pb-1 text-center font-medium text-[var(--text-faint)]"
                >
                  {hour}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {DAYS.map((day, weekday) => (
              <tr key={day}>
                <th
                  scope="row"
                  className="pr-1 text-right font-medium text-[var(--text-faint)]"
                >
                  {day}
                </th>
                {hours.map((hour) => {
                  const cell = byKey.get(`${weekday}:${hour}`);
                  const value = intensity(cell);

                  const title = !cell
                    ? `${day} ${hour}:00 — no calls`
                    : value === null
                      ? `${day} ${hour}:00 — ${cell.attempted} call${
                          cell.attempted === 1 ? '' : 's'
                        }, too few to rate`
                      : measure === 'connectivity'
                        ? `${day} ${hour}:00 — ${formatShare(value * 100)} answered, ${
                            cell.connected
                          } of ${cell.attempted}`
                        : `${day} ${hour}:00 — ${cell.attempted} calls`;

                  return (
                    <td key={hour} className="p-0">
                      <span
                        title={title}
                        aria-label={title}
                        className="block h-6 w-full rounded-[3px]"
                        style={
                          value === null
                            ? {
                                // Unmeasured and empty share a tone on
                                // purpose: neither is a low rate, and
                                // shading them differently would put two
                                // kinds of absence on one scale.
                                background: 'var(--chart-track)',
                              }
                            : {
                                background: 'var(--accent)',
                                // A floor, so a real-but-weak hour is still
                                // visibly a cell with data in it rather
                                // than indistinguishable from an empty one.
                                opacity: 0.15 + value * 0.85,
                              }
                        }
                      />
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      )}

      {/*
        The data, for anyone the picture does not serve.

        Every other chart on this page ships one; the heatmap — the ONE chart
        whose entire meaning is carried by opacity and nothing else — did not.
        Its cells were empty `<span>`s carrying an `aria-label`, which is not a
        reliable accessible name on a role-less element, and a screen reader
        walking a `<table>` reads cell CONTENT: the grid came out as an empty
        7xN lattice under a correct caption. `title` is mouse-only, so by
        keyboard and on touch there was no path to any cell's value at all.
      */}
      <table className="sr-only">
        <caption>Calls by weekday and hour</caption>
        <thead>
          <tr>
            <th scope="col">Weekday</th>
            <th scope="col">Hour</th>
            <th scope="col">Calls placed</th>
            <th scope="col">Answered</th>
          </tr>
        </thead>
        <tbody>
          {cells.map((cell) => (
            <tr key={`${cell.weekday}:${cell.hour}`}>
              <th scope="row">{DAYS[cell.weekday] ?? cell.weekday}</th>
              <td>{`${String(cell.hour).padStart(2, '0')}:00`}</td>
              <td>{cell.attempted}</td>
              <td>{cell.connected}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <p className="mt-2 text-[11.5px] text-[var(--text-faint)]">
        {!ratable
          ? `An hour needs at least ${MIN_SAMPLE} calls before an answer rate means anything — one answered call is not a 100% hour.`
          : measure === 'connectivity'
          ? `Darker is a higher answer rate. An hour with fewer than ${MIN_SAMPLE} calls is left blank rather than rated — one answered call is not a 100% hour.`
          : 'Darker is more calls placed. This shows when the campaign dials, which is a choice already made, rather than when people answer.'}
      </p>
    </div>
  );
}
