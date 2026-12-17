import { CheckCircle2, Eye, ShieldAlert } from 'lucide-react';
import { PILL_TONES, type PillTone } from '@/components/ui/status-pill';
import { answerLabel, answerTone, scoreText, scoreTone, type ScoreTone } from '@/lib/evals/format';
import type { Answer, CriterionType, EvaluationRow } from '@/lib/evals/types';

/**
 * The marks a scored call is drawn with.
 *
 * Every one carries its word or its number; colour only reinforces it, the
 * rule `StatusPill` sets. The tints are StatusPill's own, so a "Failed" here
 * and a "Failed" on the calls page are the same object.
 */

const TONE: Record<ScoreTone, PillTone> = {
  positive: 'positive',
  caution: 'caution',
  negative: 'negative',
  muted: 'muted',
};

/** A score as a compact numeric badge: `82`, or `Scoring` while pending. */
export function ScoreBadge({
  row,
  className = '',
}: {
  row: Pick<EvaluationRow, 'score' | 'passed' | 'fatal_failed' | 'status'>;
  className?: string;
}) {
  const text = scoreText(row.score);
  if (row.status === 'pending' || text === null) {
    return (
      <span
        className={`inline-flex h-6 items-center rounded-full border px-2 text-[12px] font-medium ${PILL_TONES.muted} ${className}`}
      >
        {row.status === 'failed' ? 'Not scored' : 'Scoring'}
      </span>
    );
  }
  const tone = TONE[scoreTone({ score: row.score, passed: row.passed, fatal: row.fatal_failed })];
  return (
    <span
      data-tone={tone}
      aria-label={`Score ${text} out of 100`}
      className={`inline-flex h-6 min-w-[38px] items-center justify-center rounded-full border px-2 text-[12.5px] font-semibold tabular-nums ${PILL_TONES[tone]} ${className}`}
    >
      {text}
    </span>
  );
}

/** Passed / Failed / Failed (must-pass), in words. */
export function ResultPill({
  row,
}: {
  row: Pick<EvaluationRow, 'passed' | 'fatal_failed' | 'status'>;
}) {
  if (row.status === 'pending') return <Pill tone="active">Scoring</Pill>;
  if (row.status === 'failed') return <Pill tone="muted">Not scored</Pill>;
  if (row.fatal_failed) {
    return (
      <Pill tone="negative">
        <ShieldAlert size={12} aria-hidden />
        Must-pass failed
      </Pill>
    );
  }
  if (row.passed === true) return <Pill tone="positive">Passed</Pill>;
  if (row.passed === false) return <Pill tone="negative">Failed</Pill>;
  return <Pill tone="muted">Not scored</Pill>;
}

export function Pill({ tone, children }: { tone: PillTone; children: React.ReactNode }) {
  return (
    <span
      data-tone={tone}
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[12px] font-medium whitespace-nowrap ${PILL_TONES[tone]}`}
    >
      {children}
    </span>
  );
}

/** One criterion's answer: `Yes`, `No`, `N/A`, `7/10`. */
export function AnswerChip({ answer, type }: { answer: Answer; type: CriterionType }) {
  const tone = TONE[answerTone(answer, type)];
  return (
    <span
      data-tone={tone}
      className={`inline-flex h-6 min-w-[44px] items-center justify-center rounded-[var(--radius)] border px-2 text-[12.5px] font-semibold tabular-nums ${PILL_TONES[tone]}`}
    >
      {answerLabel(answer, type)}
    </span>
  );
}

/** Reviewed by a person: an eye, and the word for anyone who cannot see it. */
export function ReviewedMark({ reviewed }: { reviewed: boolean }) {
  if (!reviewed) return <span className="text-[12px] text-[var(--text-faint)]">Not reviewed</span>;
  return (
    <span className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--success)]">
      <CheckCircle2 size={13} aria-hidden />
      Reviewed
    </span>
  );
}

/** A tiny marker used in tight rows, where the word sits in `title` and sr-only. */
export function ReviewedDot({ reviewed }: { reviewed: boolean }) {
  return reviewed ? (
    <span title="Reviewed by your team" className="inline-flex text-[var(--success)]">
      <Eye size={13} aria-hidden />
      <span className="sr-only">Reviewed</span>
    </span>
  ) : null;
}
