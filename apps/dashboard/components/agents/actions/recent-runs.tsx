'use client';

import { Panel, PanelBody, PanelHeader } from '@/components/agents/panel';
import { TabError } from '@/components/agents/tab-state';
import { useLiveList } from '@/components/agents/use-live-list';
import { StatusPill } from '@/components/ui/status-pill';
import { absoluteTime, relativeTime } from '@/lib/format';
import type { ActionRun } from '@/lib/types';

/**
 * What actually ran, over the last day.
 *
 * The only thing on this tab that says whether the configuration above it
 * WORKS. Everything else describes intent; a sheet lookup pointed at a
 * spreadsheet nobody shared reads, on every other panel here, exactly like one
 * that is filling the prompt on every call.
 *
 * **Nothing is stored on this side.** The platform keeps a 30-day window and
 * these are read through it, so an empty list is a fact about the window and
 * never about the agent — and the copy says which.
 *
 * Its own read, and its own failure. A history that could not be fetched says
 * nothing about whether the actions above it are correct, so it must not take
 * them down with it.
 */
export function RecentRuns({ base, query }: { base: string; query: string }) {
  const runs = useLiveList<ActionRun>(
    `${base}/action-runs${query}`,
    'Could not load this agent’s recent runs.',
    { select: runsOf },
  );

  return (
    <Panel>
      <PanelHeader
        title="Recent runs"
        meta="What these actions did around this agent’s calls in the last 24 hours."
      />
      <PanelBody>
        {runs.loading ? (
          <p className="text-[13px] text-[var(--text-muted)]">Loading recent runs…</p>
        ) : runs.error ? (
          <TabError
            title="Could not load recent runs"
            message={runs.error}
            onRetry={() => void runs.reload()}
          />
        ) : (runs.rows ?? []).length === 0 ? (
          <p className="text-[13px] text-[var(--text-muted)]">
            Nothing ran in the last 24 hours. The platform keeps 30 days of runs, so this is
            never the agent’s whole history.
          </p>
        ) : (
          <ul
            aria-label="Recent runs"
            className="flex flex-col divide-y divide-[var(--border)]"
          >
            {(runs.rows ?? []).map((run, index) => (
              <li
                key={run.id ?? index}
                className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2"
              >
                <span
                  className="min-w-[10ch] text-[12.5px] text-[var(--text-muted)]"
                  title={run.created_at ? absoluteTime(run.created_at) : undefined}
                >
                  {run.created_at ? relativeTime(run.created_at) : 'Not reported'}
                </span>
                <span className="min-w-[18ch] font-mono text-[12.5px]">
                  {run.fn ?? run.tool_slug ?? 'Not reported'}
                </span>
                <StatusPill status={statusLabel(run.status)} />
                {/* Milliseconds, not `duration()`: that formatter renders call
                    lengths as `m:ss`, and "0:00" for a 240ms hook is a figure
                    nobody can act on. A run with none reported prints none. */}
                {typeof run.latency_ms === 'number' ? (
                  <span className="text-[12px] text-[var(--text-faint)] tabular-nums">
                    {run.latency_ms.toLocaleString()} ms
                  </span>
                ) : null}
                {run.error ? (
                  <span className="w-full text-[12px] text-[var(--danger)]">{run.error}</span>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </PanelBody>
    </Panel>
  );
}

/**
 * The rows out of the backend's envelope: `{ runs, next_cursor, window }`.
 *
 * A bare array — the shape an earlier build read — is NOT the rows. It is
 * a response this build does not recognise, and answers as an empty window
 * rather than as a list the contract never promised.
 */
function runsOf(data: unknown): ActionRun[] {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return [];
  const runs = (data as { runs?: unknown }).runs;
  return Array.isArray(runs) ? (runs as ActionRun[]) : [];
}

/**
 * The platform's status as a word.
 *
 * **`SKIPPED` is the one that must not read as a failure.** A skip is the
 * conditions working — the action was told to sit out a call where a value it
 * needs is empty — and a reader who sees it beside an error spends the
 * afternoon debugging an action behaving exactly as asked. `StatusPill` leaves
 * a word it does not recognise neutral, which is the right answer for a status
 * the platform adds after this build ships.
 */
function statusLabel(status: string | null): string {
  if (!status) return 'Not reported';

  switch (status) {
    case 'OK':
      return 'OK';
    case 'SKIPPED':
      return 'Skipped';
    case 'UPSTREAM_ERROR':
      return 'Failed';
    case 'DENIED':
      return 'Denied';
    case 'RATE_LIMITED':
      return 'Rate limited';
    case 'MISSING_REQUIRED_FIELDS':
      return 'Missing values';
    default:
      return status;
  }
}
