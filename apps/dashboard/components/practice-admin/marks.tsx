import { ArrowDown, ArrowRight, ArrowUp } from 'lucide-react';
import { Pill } from '@/components/evals/score';
import {
  AGENT_STATUS_LABEL,
  DIFFICULTY_LABEL,
  DIFFICULTY_TONE,
  SCORE_STATUS_LABEL,
  formatScore,
  trendText,
} from '@/lib/practice/format';
import type { AgentStatus, Difficulty, ScoreStatus, Trend } from '@/lib/practice/types';

/**
 * The small marks Sales Practice rows are drawn with. Every one carries its
 * word; colour only reinforces it.
 */

export function DifficultyBadge({ difficulty }: { difficulty: Difficulty }) {
  return <Pill tone={DIFFICULTY_TONE[difficulty] ?? 'muted'}>{DIFFICULTY_LABEL[difficulty] ?? difficulty}</Pill>;
}

const STATUS_TONE: Record<AgentStatus, 'positive' | 'muted' | 'active'> = {
  INVITED: 'active',
  ACTIVE: 'positive',
  REMOVED: 'muted',
};

export function AgentStatusPill({ status }: { status: AgentStatus }) {
  return <Pill tone={STATUS_TONE[status] ?? 'muted'}>{AGENT_STATUS_LABEL[status] ?? status}</Pill>;
}

export function PublishedPill({ published }: { published: boolean }) {
  return published ? <Pill tone="positive">Published</Pill> : <Pill tone="muted">Draft</Pill>;
}

export function PassedPill({ passed }: { passed: boolean | null }) {
  if (passed === true) return <Pill tone="positive">Passed</Pill>;
  if (passed === false) return <Pill tone="negative">Not passed</Pill>;
  return <span className="text-[var(--text-faint)]">—</span>;
}

/** A score, or why there is none: "Scoring…", "Too short to score", "Not scored". */
export function ScoreCell({ score, status }: { score: number | null; status: ScoreStatus }) {
  if (status === 'SCORED' && score !== null) {
    return <span className="font-medium tabular-nums">{formatScore(score)}</span>;
  }
  return <span className="text-[12.5px] text-[var(--text-muted)]">{SCORE_STATUS_LABEL[status] ?? 'Not scored'}</span>;
}

/** A score trend: arrow plus the signed change in points, or "Flat". */
export function TrendMark({ trend }: { trend: Trend | null }) {
  if (!trend) return <span className="text-[var(--text-faint)]">—</span>;
  const Icon = trend.direction === 'up' ? ArrowUp : trend.direction === 'down' ? ArrowDown : ArrowRight;
  const tone =
    trend.direction === 'up'
      ? 'text-[var(--success)]'
      : trend.direction === 'down'
        ? 'text-[var(--danger)]'
        : 'text-[var(--text-muted)]';
  const words =
    trend.direction === 'flat' ? 'Flat' : `${trend.direction === 'up' ? 'Up' : 'Down'} ${Math.abs(trend.change)} points`;
  return (
    <span className={`inline-flex items-center gap-1 tabular-nums ${tone}`} title={words}>
      <Icon size={13} aria-hidden />
      <span aria-hidden>{trendText(trend)}</span>
      <span className="sr-only">{words}</span>
    </span>
  );
}
