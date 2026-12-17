'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { formatScore } from '@/lib/practice/format';

/**
 * A rep's scores over time, one dot per scored call, joined by a line, with
 * the pass mark as a dashed rule. Hand-drawn SVG: the dashboard carries no
 * chart library.
 *
 * - **Filled dot = passed, hollow = not passed**, so pass/fail reads without
 *   colour; the legend says which is which.
 * - Every dot is a focusable link to its call, named in words (date, score,
 *   result, persona), and the same points are a real table behind "Show as a
 *   table" for anyone who would rather not read a chart.
 * - The x axis is scaled by time, so a burst of calls on one day does not
 *   look like weeks of practice.
 * - Where a persona's scorecard version changes between two calls a dashed
 *   marker says "v2": the ruler changed there, not necessarily the rep.
 * - Axis labels are HTML outside the SVG, so they stay legible when the chart
 *   scales down on a phone.
 */

export interface ScoreTrendPoint {
  at: string;
  score: number;
  personaName: string;
  callId?: string;
  passed?: boolean | null;
  passScore?: number | null;
  personaId?: string;
  scorecardVersion?: number | null;
}

const W = 640;
const H = 170;
const PAD = { top: 10, right: 12, bottom: 10, left: 10 };

function dayLabel(iso: string, withYear: boolean): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', ...(withYear ? { year: 'numeric' } : {}) });
}

function resultWord(passed: boolean | null | undefined): string {
  return passed === true ? 'passed' : passed === false ? 'not passed' : 'no result';
}

/** Where a persona's scorecard version changed between its consecutive points. */
export function versionChanges(points: ScoreTrendPoint[]): Array<{ index: number; version: number; personaName: string }> {
  const lastByPersona = new Map<string, number>();
  const out: Array<{ index: number; version: number; personaName: string }> = [];
  points.forEach((p, index) => {
    if (p.scorecardVersion === null || p.scorecardVersion === undefined) return;
    const persona = p.personaId ?? p.personaName;
    const before = lastByPersona.get(persona);
    if (before !== undefined && before !== p.scorecardVersion) out.push({ index, version: p.scorecardVersion, personaName: p.personaName });
    lastByPersona.set(persona, p.scorecardVersion);
  });
  return out;
}

export function ScoreTrend({
  points,
  passScore,
  hrefFor,
  label = 'Scores over time',
  compact = false,
}: {
  points: ScoreTrendPoint[];
  /** The pass mark to draw; defaults to the latest point's own. */
  passScore?: number | null;
  /** A link for a point's call. */
  hrefFor?: (callId: string) => string;
  label?: string;
  /** Smaller, for a per-persona grid. */
  compact?: boolean;
}) {
  const router = useRouter();
  if (points.length === 0) {
    return <p className="px-4 py-8 text-center text-[13px] text-[var(--text-faint)]">No scored calls in this range yet.</p>;
  }

  const sorted = [...points].sort((a, b) => a.at.localeCompare(b.at));
  const height = compact ? 110 : H;
  const innerW = W - PAD.left - PAD.right;
  const innerH = height - PAD.top - PAD.bottom;
  const times = sorted.map((p) => new Date(p.at).getTime());
  const t0 = times[0];
  const t1 = times[times.length - 1];
  const span = Number.isFinite(t0) && Number.isFinite(t1) ? t1 - t0 : 0;
  // Time-scaled when the points span time; evenly spaced otherwise.
  const x = (i: number) =>
    PAD.left +
    (sorted.length === 1
      ? innerW / 2
      : span > 0 && Number.isFinite(times[i])
        ? ((times[i] - t0) / span) * innerW
        : (i / (sorted.length - 1)) * innerW);
  const y = (score: number) => PAD.top + innerH - (Math.max(0, Math.min(100, score)) / 100) * innerH;
  const path = sorted.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(p.score).toFixed(1)}`).join(' ');
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  const mark = passScore ?? last.passScore ?? null;
  const multiYear = new Date(first.at).getFullYear() !== new Date(last.at).getFullYear();
  const passes = sorted.filter((p) => p.passed === true).length;
  const summary = `${sorted.length} scored ${sorted.length === 1 ? 'call' : 'calls'} from ${dayLabel(first.at, multiYear)} to ${dayLabel(
    last.at,
    multiYear,
  )}. First ${formatScore(first.score)}, latest ${formatScore(last.score)}${
    sorted.some((p) => p.passed !== undefined && p.passed !== null) ? `, ${passes} passed` : ''
  }.`;
  const changes = versionChanges(sorted);
  const r = compact ? 3 : 4;

  return (
    <figure className={compact ? 'px-3 py-2' : 'px-4 py-3'}>
      <div className="relative pl-7">
        {(compact ? [0, 100] : [0, 50, 100]).map((tick) => (
          <span
            key={tick}
            aria-hidden
            className="absolute left-0 w-6 -translate-y-1/2 text-right text-[11px] leading-none text-[var(--text-faint)] tabular-nums"
            style={{ top: `${(y(tick) / height) * 100}%` }}
          >
            {tick}
          </span>
        ))}
        <svg viewBox={`0 0 ${W} ${height}`} className="block h-auto w-full min-w-0" role="group" aria-label={`${label}. ${summary}`}>
          {[0, 50, 100].map((tick) => (
            <line key={tick} x1={PAD.left} x2={W - PAD.right} y1={y(tick)} y2={y(tick)} stroke="var(--border)" strokeWidth={1} />
          ))}
          {mark !== null ? (
            <line
              x1={PAD.left}
              x2={W - PAD.right}
              y1={y(mark)}
              y2={y(mark)}
              stroke="var(--text-faint)"
              strokeDasharray="4 3"
              strokeWidth={1}
            />
          ) : null}
          {changes.map((c) => {
            const cx = (x(c.index - 1) + x(c.index)) / 2;
            return (
              <g key={`v-${c.index}`}>
                <line x1={cx} x2={cx} y1={PAD.top} y2={height - PAD.bottom} stroke="var(--text-faint)" strokeDasharray="2 3" strokeWidth={1} />
                <text x={cx + 3} y={PAD.top + 10} fontSize={compact ? 13 : 11} fill="var(--text-muted)">
                  v{c.version}
                </text>
              </g>
            );
          })}
          <path d={path} fill="none" stroke="var(--chart-1)" strokeWidth={2} strokeLinejoin="round" />
          {sorted.map((p, i) => {
            const name = `${dayLabel(p.at, multiYear)}, ${p.personaName}: ${formatScore(p.score)}, ${resultWord(p.passed)}`;
            const dot = (
              <circle
                cx={x(i)}
                cy={y(p.score)}
                r={r}
                fill={p.passed === true ? 'var(--chart-1)' : 'var(--bg)'}
                stroke="var(--chart-1)"
                strokeWidth={2}
              >
                <title>{name}</title>
              </circle>
            );
            const href = p.callId && hrefFor ? hrefFor(p.callId) : null;
            return href ? (
              <a
                key={`${p.at}-${i}`}
                href={href}
                aria-label={`${name}. Open the call`}
                className="cursor-pointer outline-none focus-visible:[&>circle]:stroke-[var(--accent)] focus-visible:[&>circle]:[stroke-width:4]"
                onClick={(event) => {
                  if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
                  event.preventDefault();
                  router.push(href);
                }}
              >
                {dot}
              </a>
            ) : (
              <g key={`${p.at}-${i}`}>{dot}</g>
            );
          })}
        </svg>
      </div>
      <div aria-hidden className="mt-0.5 flex justify-between pl-7 text-[11px] text-[var(--text-faint)]">
        <span>{dayLabel(first.at, multiYear)}</span>
        {sorted.length > 1 ? <span>{dayLabel(last.at, multiYear)}</span> : null}
      </div>
      <figcaption className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-[var(--text-muted)]">
        <span>{summary}</span>
        <span className="inline-flex items-center gap-1.5" aria-hidden>
          <svg width="10" height="10" viewBox="0 0 10 10">
            <circle cx="5" cy="5" r="3.5" fill="var(--chart-1)" stroke="var(--chart-1)" strokeWidth="1.5" />
          </svg>
          Passed
          <svg width="10" height="10" viewBox="0 0 10 10" className="ml-2">
            <circle cx="5" cy="5" r="3.5" fill="var(--bg)" stroke="var(--chart-1)" strokeWidth="1.5" />
          </svg>
          Not passed
          {mark !== null ? (
            <>
              <svg width="16" height="6" viewBox="0 0 16 6" className="ml-2">
                <line x1="0" x2="16" y1="3" y2="3" stroke="var(--text-faint)" strokeDasharray="4 3" />
              </svg>
              Pass mark {mark}
            </>
          ) : null}
        </span>
      </figcaption>
      {compact ? null : (
        <details className="mt-2 text-[12.5px]">
          <summary className="cursor-pointer text-[var(--text-muted)] hover:text-[var(--text)]">Show as a table</summary>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full min-w-[420px] text-left">
              <caption className="sr-only">{label}</caption>
              <thead className="text-[11.5px] text-[var(--text-faint)] uppercase">
                <tr>
                  <th scope="col" className="py-1 pr-3 font-medium">Date</th>
                  <th scope="col" className="py-1 pr-3 font-medium">Persona</th>
                  <th scope="col" className="py-1 pr-3 text-right font-medium">Score</th>
                  <th scope="col" className="py-1 pr-3 font-medium">Result</th>
                  <th scope="col" className="py-1 font-medium">
                    <span className="sr-only">Call</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {[...sorted].reverse().map((p, i) => (
                  <tr key={`${p.at}-row-${i}`} className="border-t border-[var(--border)]">
                    <td className="py-1 pr-3">{dayLabel(p.at, true)}</td>
                    <td className="py-1 pr-3">
                      {p.personaName}
                      {p.scorecardVersion ? <span className="text-[var(--text-faint)]"> · v{p.scorecardVersion}</span> : null}
                    </td>
                    <td className="py-1 pr-3 text-right tabular-nums">{formatScore(p.score)}</td>
                    <td className="py-1 pr-3">{p.passed === true ? 'Passed' : p.passed === false ? 'Not passed' : '—'}</td>
                    <td className="py-1">
                      {p.callId && hrefFor ? (
                        <Link href={hrefFor(p.callId)} className="hover:underline">
                          Open
                        </Link>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </figure>
  );
}
