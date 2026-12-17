'use client';

import { useState } from 'react';
import { CheckCircle2, ChevronDown, CircleDashed, Loader2, MinusCircle, XCircle } from 'lucide-react';
import { CallTranscript } from '@/components/calls/transcript';
import { Pill } from './score';
import { duration } from '@/lib/format';
import { callTime } from '@/lib/evals/format';
import type { Run, Scenario, ScenarioResult } from '@/lib/evals/types';

/**
 * One test run: progress while it runs, then each scenario's verdict, the
 * checks behind it, and the conversation.
 *
 * Scenarios are listed in the suite's order, and each flips from waiting to
 * its result as the run reaches it. A scenario the run has not reached reads
 * "Waiting", and only the next one reads "Calling": the run works through them
 * one at a time, so marking them all as in progress would be a claim about
 * five calls when one is happening.
 */

type RowState = 'passed' | 'failed' | 'not_run' | 'calling' | 'waiting';

const STATE: Record<RowState, { label: string; icon: React.ReactNode; tone: 'positive' | 'negative' | 'muted' | 'active' }> = {
  passed: { label: 'Passed', tone: 'positive', icon: <CheckCircle2 size={15} className="text-[var(--success)]" aria-hidden /> },
  failed: { label: 'Failed', tone: 'negative', icon: <XCircle size={15} className="text-[var(--danger)]" aria-hidden /> },
  not_run: { label: 'Not run', tone: 'muted', icon: <MinusCircle size={15} className="text-[var(--text-faint)]" aria-hidden /> },
  calling: { label: 'Calling', tone: 'active', icon: <Loader2 size={15} className="animate-spin text-[var(--accent)]" aria-hidden /> },
  waiting: { label: 'Waiting', tone: 'muted', icon: <CircleDashed size={15} className="text-[var(--text-faint)]" aria-hidden /> },
};

function ResultBody({ result }: { result: ScenarioResult }) {
  if (result.status === 'not_run') {
    return <p className="text-[13px] text-[var(--text-muted)]">{result.note ?? 'This scenario was not run.'}</p>;
  }
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
      <div>
        <h4 className="mb-2 text-[11.5px] font-medium tracking-[0.06em] text-[var(--text-faint)] uppercase">Checks</h4>
        {result.checks.length === 0 ? (
          <p className="text-[13px] text-[var(--text-muted)]">No checks were recorded.</p>
        ) : (
          <ul className="space-y-2.5">
            {result.checks.map((check, i) => (
              <li key={i} className="flex gap-2">
                {check.passed ? (
                  <CheckCircle2 size={15} className="mt-0.5 shrink-0 text-[var(--success)]" aria-hidden />
                ) : (
                  <XCircle size={15} className="mt-0.5 shrink-0 text-[var(--danger)]" aria-hidden />
                )}
                <div className="min-w-0">
                  <p className="text-[13px]">
                    <span className="sr-only">{check.passed ? 'Passed: ' : 'Failed: '}</span>
                    {check.criterion}
                  </p>
                  {check.reason ? <p className="mt-0.5 text-[12.5px] text-[var(--text-muted)]">{check.reason}</p> : null}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div>
        <h4 className="mb-2 text-[11.5px] font-medium tracking-[0.06em] text-[var(--text-faint)] uppercase">
          Conversation{result.duration_seconds ? ` · ${duration(result.duration_seconds)}` : ''}
        </h4>
        <CallTranscript
          transcript={
            result.transcript.length > 0 ? { kind: 'turns', turns: result.transcript } : { kind: 'unavailable', reason: null }
          }
          processingComplete
          scrollClassName="max-h-[420px]"
        />
      </div>
    </div>
  );
}

export function RunPanel({ run, scenarios }: { run: Run; scenarios: Scenario[] }) {
  const results = run.results ?? [];
  const running = run.status === 'running';
  const total = run.progress.total || scenarios.length;
  const done = run.progress.done;
  const [open, setOpen] = useState<string | null>(null);

  // Scenarios in the suite's order, then any result for a scenario since removed.
  const known = new Set(scenarios.map((s) => s.id));
  const rows: { id: string; name: string; result: ScenarioResult | undefined }[] = [
    ...scenarios.map((s) => ({ id: s.id, name: s.name, result: results.find((r) => r.scenario_id === s.id) })),
    ...results
      .filter((r) => !known.has(r.scenario_id))
      .map((r) => ({ id: r.scenario_id, name: r.scenario_name ?? 'Removed scenario', result: r })),
  ];
  const firstPending = rows.findIndex((row) => !row.result);

  const stateOf = (row: (typeof rows)[number], index: number): RowState => {
    if (row.result) return row.result.status;
    if (!running) return 'not_run';
    return index === firstPending ? 'calling' : 'waiting';
  };

  const pct = total > 0 ? Math.round((done / total) * 100) : 0;

  return (
    <section
      aria-label="Test run"
      aria-busy={running || undefined}
      className="overflow-hidden rounded-[var(--radius-lg)] border border-[var(--border)]"
    >
      <header className="border-b border-[var(--border)] bg-[var(--surface)] px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h3 className="text-[13.5px] font-medium">{running ? 'Running tests' : 'Test run'}</h3>
            <span className="text-[12px] text-[var(--text-faint)]">{callTime(run.created_at)}</span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5" role="status" aria-live="polite">
            {running ? (
              <span className="text-[12.5px] text-[var(--text-muted)] tabular-nums">
                {done} of {total} done
              </span>
            ) : null}
            <Pill tone="positive">{run.passed} passed</Pill>
            <Pill tone={run.failed > 0 ? 'negative' : 'muted'}>{run.failed} failed</Pill>
            {run.not_run > 0 ? <Pill tone="muted">{run.not_run} not run</Pill> : null}
          </div>
        </div>
        <div
          role="progressbar"
          aria-label="Scenarios finished"
          aria-valuemin={0}
          aria-valuemax={total}
          aria-valuenow={done}
          className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-[var(--chart-track)]"
        >
          <span
            className={`block h-full rounded-full transition-[width] duration-500 ease-out ${
              running ? 'bg-[var(--accent)]' : run.failed > 0 ? 'bg-[var(--chart-2)]' : 'bg-[var(--chart-6)]'
            }`}
            style={{ width: `${running ? Math.max(pct, 3) : 100}%` }}
          />
        </div>
      </header>

      <ul className="divide-y divide-[var(--border)]">
        {rows.map((row, index) => {
          const state = stateOf(row, index);
          const meta = STATE[state];
          const expandable = Boolean(row.result);
          const isOpen = open === row.id && expandable;
          const failedChecks = row.result?.checks.filter((c) => !c.passed).length ?? 0;
          return (
            <li key={row.id}>
              <button
                type="button"
                disabled={!expandable}
                aria-expanded={expandable ? isOpen : undefined}
                onClick={() => setOpen(isOpen ? null : row.id)}
                className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors enabled:hover:bg-[var(--surface)] disabled:cursor-default"
              >
                {meta.icon}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-medium">{row.name}</span>
                  {row.result && row.result.status !== 'not_run' ? (
                    <span className="block text-[12px] text-[var(--text-faint)]">
                      {row.result.checks.length - failedChecks} of {row.result.checks.length} checks passed
                      {row.result.duration_seconds ? ` · ${duration(row.result.duration_seconds)}` : ''}
                    </span>
                  ) : null}
                </span>
                <Pill tone={meta.tone}>{meta.label}</Pill>
                {expandable ? (
                  <ChevronDown
                    size={15}
                    aria-hidden
                    className={`shrink-0 text-[var(--text-faint)] transition-transform ${isOpen ? 'rotate-180' : ''}`}
                  />
                ) : (
                  <span className="w-[15px]" aria-hidden />
                )}
              </button>
              {isOpen && row.result ? (
                <div className="border-t border-[var(--border)] bg-[var(--bg)] px-4 py-4">
                  <ResultBody result={row.result} />
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
