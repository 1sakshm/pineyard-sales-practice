'use client';

import { useId, useState } from 'react';
import { Select } from '@/components/ui/primitives';
import { scoreMath, tryScore, type DraftCriterion, type TryAnswer } from './persona-draft';

/**
 * The score math, live (scorecard builder): how much each point is worth, how
 * much weight a pass needs, and a "try a call" row where the lead sets each
 * answer and sees the score the server would give — by the same rule
 * (`tryScore` mirrors `practiceScoring.ts`): weights over the points that
 * apply, a missed must-pass zeroes the call, and only a conditional point may
 * come back N/A.
 *
 * Answers are kept by row identity, so reordering the scorecard does not move
 * a "No" onto a different point.
 */
export function ScorePreview({ criteria, passScore }: { criteria: DraftCriterion[]; passScore: number }) {
  const base = useId();
  const [answers, setAnswers] = useState<Record<string, TryAnswer>>({});
  const math = scoreMath(criteria, passScore);

  if (criteria.length === 0 || math.totalWeight === 0) return null;

  const uidOf = (c: DraftCriterion, i: number) => c.uid ?? `i${i}`;
  const list = criteria.map((c, i) => {
    const a = answers[uidOf(c, i)];
    if (a === undefined) return c.type === 'yes_no' ? 'yes' : 10;
    if (a === 'na' && typeof c.appliesWhen !== 'string') return c.type === 'yes_no' ? 'no' : 0;
    return a;
  }) as TryAnswer[];
  const result = tryScore(criteria, list, passScore);
  const passPct = Number.isFinite(passScore) ? passScore : 0;

  return (
    <section aria-labelledby={`${base}-h`} className="mt-4 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-3">
      <h3 id={`${base}-h`} className="text-[12.5px] font-medium">
        How the score works
      </h3>
      <ul className="mt-1 list-disc pl-4 text-[12.5px] text-[var(--text-muted)]">
        <li>
          {criteria.length} point{criteria.length === 1 ? '' : 's'}, total weight {math.totalWeight}. A weight-1 point is
          worth {Math.round(100 / math.totalWeight)} of 100.
        </li>
        <li>
          To pass ({passPct}+), an agent needs {math.weightToPass} of {math.totalWeight} weight
          {math.needsEveryPoint ? ' — that is every point, so one miss fails the call.' : '.'}
        </li>
        {math.mustPass > 0 ? (
          <li>
            {math.mustPass} must-pass point{math.mustPass === 1 ? '' : 's'}: a “No” on any of them scores the call 0.
          </li>
        ) : null}
        <li>A point that is not conditional and was never covered in the call counts as “No”.</li>
      </ul>

      <details className="mt-2">
        <summary className="cursor-pointer text-[12.5px] font-medium text-[var(--accent)]">Try a call</summary>
        <ol className="mt-2 flex flex-col gap-1.5">
          {criteria.map((c, i) => {
            const uid = uidOf(c, i);
            const value = list[i];
            return (
              <li key={uid} className="flex flex-wrap items-center justify-between gap-2 text-[12.5px]">
                <label htmlFor={`${base}-${uid}`} className="min-w-0 flex-1 truncate" title={c.question}>
                  {i + 1}. {c.question.trim() || 'Untitled point'}
                </label>
                <Select
                  id={`${base}-${uid}`}
                  className="w-[110px]"
                  value={String(value)}
                  onChange={(event) => {
                    const raw = event.target.value;
                    const next: TryAnswer = raw === 'yes' || raw === 'no' || raw === 'na' ? raw : Number(raw);
                    setAnswers((prev) => ({ ...prev, [uid]: next }));
                  }}
                >
                  {c.type === 'yes_no' ? (
                    <>
                      <option value="yes">Yes</option>
                      <option value="no">No</option>
                    </>
                  ) : (
                    Array.from({ length: 11 }, (_, n) => (
                      <option key={n} value={n}>
                        {n}/10
                      </option>
                    ))
                  )}
                  {typeof c.appliesWhen === 'string' ? <option value="na">Didn’t apply</option> : null}
                </Select>
              </li>
            );
          })}
        </ol>
        <p role="status" className="mt-2 text-[13px]">
          {result.score === null ? (
            'Nothing applied, so the call would not be scored.'
          ) : (
            <>
              This call would score <strong className="tabular-nums">{result.score}</strong> and{' '}
              <strong>{result.passed ? 'pass' : 'not pass'}</strong>
              {result.fatalFailed ? ' (a must-pass point was missed)' : ''}.
            </>
          )}
        </p>
      </details>
    </section>
  );
}
