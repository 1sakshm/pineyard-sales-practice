'use client';

import Link from 'next/link';
import { Sparkles } from 'lucide-react';
import { EmptyRow } from '@/components/agents/grid-list';
import { Panel, PanelHeader } from '@/components/agents/panel';
import { SkeletonRows } from '@/components/evals/states';
import { useLoad } from '@/components/evals/use-load';
import { agentName } from '@/lib/practice/calls';
import { practicePath, usePracticeApi } from '@/lib/practice/api';
import { formatScore } from '@/lib/practice/format';
import type { BestExamples } from '@/lib/practice/types';
import { PracticeLoadError } from './states';

/**
 * "Learn from the best rep" (bigger bet) — lead-facing only. For each
 * scorecard point of one persona: the lead-pinned model answer, then up to
 * three passing examples in the reps' own words, each linking to its call
 * so the lead can play it to the team. Reps never see this (reps stay blind);
 * a lead shares it by hand if they choose.
 */

export function BestExamplesList({
  rows,
  workspaceId,
  onlyKey,
}: {
  rows: BestExamples[];
  workspaceId: string;
  /** Show one point only (the Gaps row a lead opened). */
  onlyKey?: string | null;
}) {
  const shown = onlyKey ? rows.filter((r) => r.key === onlyKey) : rows;
  const withContent = shown.filter((r) => r.modelAnswer || r.examples.length > 0);
  if (withContent.length === 0) {
    return (
      <EmptyRow>
        No passing examples with quotes yet. They appear once reps pass these points on the current scorecard.
      </EmptyRow>
    );
  }
  return (
    <ul className="divide-y divide-[var(--border)]">
      {withContent.map((row) => (
        <li key={row.key} className="px-4 py-3 text-[13px]">
          <p className="font-medium">{row.question}</p>
          {row.modelAnswer ? (
            <div className="mt-1.5 rounded-[var(--radius)] bg-[var(--surface)] px-3 py-2">
              <p className="text-[11.5px] font-medium tracking-[0.04em] text-[var(--text-faint)] uppercase">Model answer</p>
              <p className="mt-0.5 whitespace-pre-wrap">{row.modelAnswer}</p>
            </div>
          ) : null}
          {row.examples.length > 0 ? (
            <ul className="mt-2 space-y-2">
              {row.examples.map((example) => (
                <li key={example.callId} className="border-l-2 border-[var(--success)] pl-3">
                  <p className="italic">“{example.quote}”</p>
                  {example.reason ? <p className="mt-0.5 text-[12px] text-[var(--text-muted)]">{example.reason}</p> : null}
                  <p className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                    {agentName(example.agent)} · scored {formatScore(example.score)} ·{' '}
                    <Link
                      href={practicePath(workspaceId, `calls/${encodeURIComponent(example.callId)}`)}
                      className="font-medium text-[var(--text)] hover:underline"
                    >
                      Open call<span className="sr-only"> by {agentName(example.agent)}</span>
                    </Link>
                  </p>
                </li>
              ))}
            </ul>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/** The panel, loading `GET /personas/:id/best-examples` itself. */
export function BestExamplesPanel({
  personaId,
  personaName,
  onlyKey,
}: {
  personaId: string;
  personaName?: string | null;
  onlyKey?: string | null;
}) {
  const api = usePracticeApi();
  const workspaceId = api.workspaceId ?? '';
  const load = useLoad<BestExamples[]>(
    api.workspaceId && personaId ? `practice-best|${api.workspaceId}|${personaId}` : null,
    () => api.bestExamples(personaId),
  );
  return (
    <Panel>
      <PanelHeader
        title={personaName ? `How top reps handled ${personaName}` : 'How top reps handled these points'}
        meta={
          <span className="inline-flex items-center gap-1">
            <Sparkles size={12} aria-hidden />
            For you only
          </span>
        }
      />
      {load.error ? (
        <PracticeLoadError error={load.error} what="the best examples" onRetry={load.reload} />
      ) : load.loading || !load.data ? (
        <SkeletonRows rows={3} label="Loading the best examples" />
      ) : (
        <BestExamplesList rows={load.data} workspaceId={workspaceId} onlyKey={onlyKey} />
      )}
    </Panel>
  );
}
