import { formatShare, share } from '@/lib/analytics-palette';

export interface Category {
  id: string;
  label: string;
  count: number;
  color: string;
}

/**
 * A few named quantities side by side — Lead State, Goal Achieved.
 *
 * Separate from `BarChart`, which draws a dense time series and takes
 * `AnalyticsPoint[]`. This is the categorical case: a handful of bars, each
 * labelled, each carrying its own value. Making one component do both means
 * a `kind` prop and two disjoint halves of a render.
 *
 * **Every bar prints its own count.** A bar is a comparison and a number is
 * a fact, and a reader checking one against the campaign's own records needs
 * the second. The share goes in the legend beneath rather than on the bar,
 * where it would compete with the count for the same space.
 *
 * **A zero-count category is listed, not drawn** — same rule the donut keeps.
 * "Nobody landed here" is a result, and a category that vanishes when it
 * empties makes the reader wonder whether it was ever there.
 */
export function CategoryBars({
  categories,
  title,
}: {
  categories: Category[];
  title: string;
}) {
  const total = categories.reduce((sum, c) => sum + c.count, 0);

  if (total === 0) {
    return (
      <p className="rounded-[var(--radius)] border border-dashed border-[var(--border-strong)] px-3.5 py-8 text-center text-[13px] text-[var(--text-muted)]">
        No leads to break down in this range.
      </p>
    );
  }

  // Scaled to the largest bar rather than to the total: with two categories
  // at 52% and 48% a total-scaled chart draws two half-height bars and looks
  // like a chart of something else.
  const max = Math.max(...categories.map((c) => c.count));

  return (
    <div>
      <div
        role="img"
        aria-label={`${title}: ${categories
          .map((c) => `${c.label} ${c.count.toLocaleString()}`)
          .join(', ')}`}
        className="flex h-[168px] items-end justify-around gap-4 border-b border-[var(--border)] pb-0"
      >
        {categories.map((category) => (
          <div key={category.id} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end">
            <span className="mb-1 text-[11.5px] tabular-nums text-[var(--text-muted)]">
              {category.count.toLocaleString()}
            </span>
            <span
              className="w-full max-w-[72px] rounded-t-[4px]"
              style={{
                background: category.color,
                // A category with no leads still occupies its slot, at a
                // hairline rather than at nothing, so the axis keeps its
                // shape and the label below it still names something.
                height: max === 0 ? 2 : `${Math.max(2, (category.count / max) * 132)}px`,
              }}
            />
          </div>
        ))}
      </div>

      <div className="mt-2 flex flex-wrap justify-center gap-x-4 gap-y-1">
        {categories.map((category) => (
          <span key={category.id} className="inline-flex items-center gap-1.5 text-[11.5px]">
            <span
              aria-hidden
              className="h-2 w-2 shrink-0 rounded-full"
              style={{ background: category.color }}
            />
            <span className="text-[var(--text-muted)]">{category.label}</span>
            <span className="tabular-nums text-[var(--text-faint)]">
              {formatShare(share(category.count, total))}
            </span>
          </span>
        ))}
      </div>
    </div>
  );
}
