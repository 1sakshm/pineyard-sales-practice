import type { CampaignInsights } from '@/lib/types';
import { fmt, share } from './format';
import { ReportSection } from './report-section';

type Stage = NonNullable<CampaignInsights['funnel']>[number];

/** The narrowest a stage may draw, so a tiny last stage still has room for its count. */
const MIN_WIDTH = 18;

/**
 * Section 2. A true centred taper: each stage's width is its share of the
 * first, and the line between two stages is what that step lost. The colour
 * ramp runs indigo to vermilion as the leads get hotter, and the step that
 * lost the most is marked in words — colour never carries it alone.
 */
export function FunnelSection({ stages }: { stages: Stage[] | null }) {
  return (
    <ReportSection
      id="funnel"
      available={stages !== null}
      sub="Width is each stage against the leads enrolled. The line between two stages is what that step lost."
    >
      {stages && stages.length > 0 ? <Taper stages={stages} /> : stages ? <EmptyNote /> : null}
    </ReportSection>
  );
}

function EmptyNote() {
  return <p className="text-[13px] text-[var(--text-muted)]">No stages to show yet.</p>;
}

function Taper({ stages }: { stages: Stage[] }) {
  const first = stages[0].count;

  let worst = -1;
  let worstLost = 0;
  stages.forEach((stage, i) => {
    if (i === 0) return;
    const lost = stages[i - 1].count - stage.count;
    if (lost > worstLost) {
      worstLost = lost;
      worst = i;
    }
  });

  return (
    <ol aria-label="Funnel, widest stage first" className="flex flex-col items-center py-1">
      {stages.map((stage, i) => {
        const width = first > 0 ? Math.max(MIN_WIDTH, (stage.count / first) * 100) : MIN_WIDTH;
        const prev = i > 0 ? stages[i - 1].count : null;
        const lost = prev === null ? 0 : prev - stage.count;

        return (
          <li key={`${stage.key}-${i}`} className="flex w-full flex-col items-center">
            {prev === null ? null : lost > 0 ? (
              <p className="flex h-[34px] items-center gap-1.5 text-[12px] text-[var(--text-muted)]">
                <span aria-hidden className="mr-1 h-full w-px bg-[var(--border-strong)]" />
                <span aria-hidden>↓</span>
                <b className={`tabular-nums text-[var(--danger)] ${i === worst ? 'text-[13px]' : ''}`}>{fmt(lost)}</b>
                lost here ({share(lost, prev)})
                {i === worst ? (
                  <span className="rounded-full border border-[color-mix(in_srgb,var(--danger)_35%,transparent)] px-1.5 text-[10.5px] font-semibold uppercase tracking-[0.05em] text-[var(--danger)]">
                    Biggest leak
                  </span>
                ) : null}
              </p>
            ) : (
              <p className="flex h-[34px] items-center gap-1.5 text-[12px] text-[var(--success)]">
                <span aria-hidden className="mr-1 h-full w-px bg-[var(--border-strong)]" />
                no drop-off
              </p>
            )}
            <div
              className="flex h-[50px] min-w-[190px] max-w-full items-center justify-center gap-2.5 rounded-full px-[18px] text-white transition-[width] duration-500 ease-out motion-reduce:transition-none"
              style={{ width: `${width}%`, background: `var(--funnel-${Math.min(i + 1, 5)})` }}
            >
              <span className="text-[16px] font-semibold tabular-nums">{fmt(stage.count)}</span>
              <span className="truncate text-[12px] opacity-95">
                {stage.label} · {share(stage.count, first)}
              </span>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
