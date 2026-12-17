import { percent, scoreText, shortDay, utcDays } from '@/lib/evals/format';
import type { Summary } from '@/lib/evals/types';

/**
 * Average score by day, with the pass rate under each bar.
 *
 * Built the way `components/analytics/bar-chart.tsx` is: HTML bars with real
 * pixel control rather than a stretched SVG, capped widths, one `role="img"`
 * whose label says what the chart says, and every value again in a hidden
 * table. No chart library.
 *
 * **A day nobody was scored on is an empty slot, never a zero bar.** A score
 * of 0 is a real and alarming result (a must-pass question failed), so a
 * missing day drawn at zero would read as the worst day of the week. The slot
 * is present so the week keeps its seven days, and it is labelled as empty.
 *
 * The scale is the score's own 0 to 100, not the busiest day's: two bars at 74
 * and 78 must look close, because they are.
 */

const PLOT = 150;
const MAX_BAR = 34;
const CALLOUT_LIMIT = 14;

export function ScoreTrend({ summary, passScore }: { summary: Summary; passScore: number | null }) {
  const byDate = new Map(summary.by_day.map((day) => [day.date.slice(0, 10), day]));
  const days = summary.from && summary.to ? utcDays(summary.from, summary.to) : [];
  const points = (days.length ? days : summary.by_day.map((d) => d.date.slice(0, 10))).map((date) => {
    const day = byDate.get(date);
    return {
      date,
      evaluated: day?.evaluated ?? 0,
      avg: day && day.evaluated > 0 ? day.avg_score : null,
      pass: day && day.evaluated > 0 ? day.pass_rate : null,
    };
  });

  if (points.length === 0) return null;

  const scored = points.filter((p) => p.avg !== null);
  const labelAll = points.length <= CALLOUT_LIMIT;
  const ticks = Math.max(1, Math.ceil(points.length / 8));
  const best = scored.reduce<(typeof points)[number] | null>((top, p) => (!top || (p.avg ?? 0) > (top.avg ?? 0) ? p : top), null);
  const worst = scored.reduce<(typeof points)[number] | null>((low, p) => (!low || (p.avg ?? 101) < (low.avg ?? 101) ? p : low), null);

  const label =
    scored.length === 0
      ? `No calls were scored between ${shortDay(points[0].date)} and ${shortDay(points[points.length - 1].date)}.`
      : `Average score by day over ${points.length} days. ${scored.length} days had scored calls. ` +
        (best ? `Best ${shortDay(best.date)} at ${scoreText(best.avg)}. ` : '') +
        (worst && worst !== best ? `Lowest ${shortDay(worst.date)} at ${scoreText(worst.avg)}.` : '');

  return (
    <div>
      <div className="relative" style={{ height: PLOT + 18 }}>
        {passScore !== null ? (
          <div
            aria-hidden
            className="pointer-events-none absolute inset-x-0 z-10 border-t border-dashed border-[var(--text-faint)]"
            style={{ bottom: (passScore / 100) * PLOT }}
          >
            <span className="absolute -top-[9px] right-0 bg-[var(--bg)] pl-1.5 text-[10.5px] text-[var(--text-faint)]">
              Pass mark {passScore}
            </span>
          </div>
        ) : null}
        <div role="img" aria-label={label} className="flex h-full items-end gap-[2px] border-b border-[var(--border)]">
          {points.map((point) => {
            const height = point.avg === null ? 0 : Math.max((point.avg / 100) * PLOT, 2);
            const below = passScore !== null && point.avg !== null && point.avg < passScore;
            return (
              <div
                key={point.date}
                data-bar-slot
                className="flex min-w-0 flex-1 flex-col items-center justify-end"
                title={
                  point.avg === null
                    ? `${shortDay(point.date)}: no calls scored`
                    : `${shortDay(point.date)}: average ${scoreText(point.avg)}, ${percent(point.pass) ?? '—'} passed, ${point.evaluated} calls`
                }
              >
                <span aria-hidden className="mb-1 text-[10px] leading-none tabular-nums text-[var(--text-faint)]">
                  {point.avg !== null && labelAll ? scoreText(point.avg) : ' '}
                </span>
                {point.avg === null ? (
                  <span className="mb-0 h-[2px] w-full rounded-full bg-[var(--chart-track)]" style={{ maxWidth: MAX_BAR }} />
                ) : (
                  <span
                    className="w-full rounded-t-[3px]"
                    style={{
                      maxWidth: MAX_BAR,
                      height,
                      // Under the pass mark reads in the caution slot, and the
                      // number on the bar says the same thing in greyscale.
                      background: below ? 'var(--chart-2)' : 'var(--chart-1)',
                    }}
                  />
                )}
              </div>
            );
          })}
        </div>
      </div>

      <div aria-hidden className="mt-1 flex gap-[2px]">
        {points.map((point, index) => (
          <span
            key={point.date}
            className="min-w-0 flex-1 overflow-visible text-center text-[10.5px] leading-tight whitespace-nowrap text-[var(--text-faint)]"
          >
            {labelAll || index % ticks === 0 ? shortDay(point.date).replace(/^\w+,?\s/, '') : ''}
          </span>
        ))}
      </div>
      {labelAll ? (
        <div aria-hidden className="mt-0.5 flex gap-[2px]">
          {points.map((point) => (
            <span
              key={point.date}
              className="min-w-0 flex-1 text-center text-[10.5px] leading-tight tabular-nums text-[var(--text-muted)]"
            >
              {point.pass === null ? '' : percent(point.pass)}
            </span>
          ))}
        </div>
      ) : null}

      <p className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11.5px] text-[var(--text-faint)]">
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden className="h-2.5 w-2.5 rounded-[2px] bg-[var(--chart-1)]" /> Average score
        </span>
        {passScore !== null ? (
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden className="h-2.5 w-2.5 rounded-[2px] bg-[var(--chart-2)]" /> Below the pass mark
          </span>
        ) : null}
        {labelAll ? <span>Percent under each day: calls that passed</span> : null}
        <span>Days are UTC days.</span>
      </p>

      <table className="sr-only">
        <caption>Average score and pass rate by day</caption>
        <thead>
          <tr>
            <th scope="col">Day</th>
            <th scope="col">Calls scored</th>
            <th scope="col">Average score</th>
            <th scope="col">Passed</th>
          </tr>
        </thead>
        <tbody>
          {points.map((point) => (
            <tr key={point.date}>
              <th scope="row">{point.date}</th>
              <td>{point.evaluated}</td>
              <td>{scoreText(point.avg) ?? 'none scored'}</td>
              <td>{percent(point.pass) ?? 'none scored'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
