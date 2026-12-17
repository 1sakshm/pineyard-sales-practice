import { percent } from '@/lib/evals/format';
import type { Summary } from '@/lib/evals/types';

/**
 * "Where calls fail": the scorecard's questions ranked by how often they were
 * answered against the call.
 *
 * Each row prints its fraction as well as its bar, because "40%" of five calls
 * and of five hundred are different findings. A question that never failed is
 * left off rather than drawn as an empty bar: the panel is about what to
 * coach, and a list padded with zeroes buries the two rows that matter.
 */
export function FailingCriteria({ rows, limit = 6 }: { rows: Summary['by_criterion']; limit?: number }) {
  const failing = rows.filter((row) => (row.fail_rate ?? 0) > 0 && row.evaluated > 0).slice(0, limit);

  if (failing.length === 0) {
    return (
      <p className="py-6 text-center text-[13px] text-[var(--text-muted)]">
        No question failed on the calls in this range.
      </p>
    );
  }

  return (
    <ol className="space-y-3.5">
      {failing.map((row, index) => {
        const rate = row.fail_rate ?? 0;
        const failed = Math.round(rate * row.evaluated);
        return (
          <li key={row.key}>
            <div className="flex items-baseline gap-2.5">
              <span className="w-4 shrink-0 text-right text-[11.5px] tabular-nums text-[var(--text-faint)]">
                {index + 1}
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-[13px] leading-snug">{row.question}</p>
                <p className="mt-0.5 text-[11.5px] text-[var(--text-faint)]">
                  {row.section} · failed on {failed.toLocaleString()} of {row.evaluated.toLocaleString()} calls
                </p>
              </div>
              <span className="shrink-0 text-[13px] font-semibold tabular-nums">{percent(rate)}</span>
            </div>
            <div aria-hidden className="mt-1.5 ml-[26px] h-1.5 overflow-hidden rounded-full bg-[var(--chart-track)]">
              <span
                className="block h-full rounded-full bg-[var(--chart-8)]"
                style={{ width: `${Math.max(rate * 100, 2)}%` }}
              />
            </div>
          </li>
        );
      })}
    </ol>
  );
}
