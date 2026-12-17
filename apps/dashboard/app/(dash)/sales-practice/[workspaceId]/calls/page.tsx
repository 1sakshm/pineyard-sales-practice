'use client';

import { Suspense, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Eye, PhoneCall, RefreshCw, X } from 'lucide-react';
import { EmptyState, SkeletonRows } from '@/components/evals/states';
import { useLoad } from '@/components/evals/use-load';
import { Button, Checkbox, Input, Select } from '@/components/ui/primitives';
import { toast } from '@/components/ui/toast';
import { PracticeCallsTable } from '@/components/practice-admin/calls-table';
import { ExportButton } from '@/components/practice-admin/export-button';
import { FilterBar, usePracticeFilters } from '@/components/practice-admin/filters';
import { usePracticeContext } from '@/components/practice-admin/practice-context';
import { readVersions, VersionSelect } from '@/components/practice-admin/scorecard-changes';
import { PracticeLoadError, practiceMessage } from '@/components/practice-admin/states';
import { useAgentList, usePersonaList } from '@/components/practice-admin/use-practice';
import {
  CALL_RESULT_LABEL,
  CALL_SORT_LABEL,
  MIN_DURATION_OPTIONS,
  SCORE_STATUSES,
  callsQueryKey,
  carriedSearch,
  parseMissed,
  readCallsQuery,
} from '@/lib/practice/calls';
import { practicePath, usePracticeApi } from '@/lib/practice/api';
import { SCORE_STATUS_LABEL } from '@/lib/practice/format';
import type { CallList, CallResult, CallSort } from '@/lib/practice/types';

/**
 * Every practice call in the window, 50 a page (PRD C6, C8).
 *
 * Beside the shared report filters: score status, result (passed / not passed
 * / must-pass missed), a score range, a minimum duration, a sort, and toggles
 * for hiding too-short calls, calls waiting for review and calls the agent
 * flagged. `?missed=<personaId>:<key>` (from Gaps, the Overview and the agent
 * report) narrows to the calls that missed one point, and says so in a chip.
 * Not-scored calls can be retried one at a time, by selection, or all at once.
 * The export carries every filter on screen (B7).
 */

const LIMIT = 50;

/** A whole number field that writes to the URL on blur or Enter, not on every keystroke. */
function NumberFilter({
  label,
  value,
  min,
  max,
  onCommit,
  placeholder,
}: {
  label: string;
  value: number | undefined;
  min: number;
  max: number;
  onCommit: (value: string | null) => void;
  placeholder: string;
}) {
  const [text, setText] = useState(value === undefined ? '' : String(value));
  useEffect(() => setText(value === undefined ? '' : String(value)), [value]);
  const commit = () => {
    const trimmed = text.trim();
    if (trimmed === '') return onCommit(null);
    const n = Number(trimmed);
    if (!Number.isInteger(n) || n < min || n > max) {
      setText(value === undefined ? '' : String(value));
      return;
    }
    if (n !== value) onCommit(String(n));
  };
  return (
    <label className="flex flex-col gap-1 text-[12px] font-medium text-[var(--text-muted)]">
      {label}
      <Input
        type="number"
        inputMode="numeric"
        min={min}
        max={max}
        value={text}
        placeholder={placeholder}
        onChange={(event) => setText(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') commit();
        }}
        className="w-[84px]"
      />
    </label>
  );
}

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="flex h-9 items-center gap-2 text-[12.5px] text-[var(--text-muted)]">
      <Checkbox checked={checked} onChange={(event) => onChange(event.target.checked)} />
      {label}
    </label>
  );
}

function Chip({ children, onClear, clearLabel }: { children: React.ReactNode; onClear: () => void; clearLabel: string }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-[var(--border-control)] bg-[var(--surface)] py-0.5 pr-1 pl-2.5 text-[12.5px]">
      {children}
      <button
        type="button"
        onClick={onClear}
        aria-label={clearLabel}
        className="inline-flex h-5 w-5 items-center justify-center rounded-full text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
      >
        <X size={12} aria-hidden />
      </button>
    </span>
  );
}

function CallsBody() {
  const api = usePracticeApi();
  const context = usePracticeContext();
  const { filters, update, goToPage } = usePracticeFilters();
  const personas = usePersonaList();
  const agents = useAgentList();
  const page = Math.max(1, Math.min(200, Number(filters.params.get('page')) || 1));
  const own = useMemo(() => readCallsQuery(filters.params), [filters.params]);
  const versions = readVersions(filters.params, 'all');
  const missed = parseMissed(filters.params.get('missed'));
  const query = useMemo(() => ({ ...filters.query, ...own }), [filters.query, own]);
  const queryKey = `${filters.key}|${callsQueryKey(own)}`;

  const calls = useLoad<CallList>(api.workspaceId ? `practice-calls|${api.workspaceId}|${queryKey}|${page}` : null, () =>
    api.calls({ ...query, page, limit: LIMIT }),
  );
  // How many calls in the window are not scored, for the badge and "Retry all".
  const notScored = useLoad<CallList>(api.workspaceId ? `practice-calls-failed|${api.workspaceId}|${filters.key}` : null, () =>
    api.calls({ ...filters.query, scoreStatus: 'FAILED', page: 1, limit: 1 }),
  );
  const data = calls.data;
  const pages = data ? Math.max(1, Math.ceil(data.total / LIMIT)) : 1;

  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [retrying, setRetrying] = useState<Set<string>>(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  // A selection belongs to the list it was made on.
  useEffect(() => setSelected(new Set()), [queryKey, page]);

  const afterRetry = () => {
    void calls.refresh();
    void notScored.refresh();
  };

  const retryOne = async (id: string) => {
    setRetrying((s) => new Set(s).add(id));
    try {
      await api.rescore(id);
      toast.success('Scoring again', 'The call is back in the queue. It updates here once scored.');
      afterRetry();
    } catch (err) {
      toast.danger('Could not retry scoring', practiceMessage(err, 'Try again in a moment.'));
    } finally {
      setRetrying((s) => {
        const next = new Set(s);
        next.delete(id);
        return next;
      });
    }
  };

  const retryMany = async (ids?: string[]) => {
    setBulkBusy(true);
    try {
      const result = await api.rescoreMany(ids);
      toast.success(
        result.queued === 1 ? '1 call is being scored again' : `${result.queued.toLocaleString()} calls are being scored again`,
        result.skipped > 0 ? `${result.skipped.toLocaleString()} could not be retried (already scored or not yours).` : undefined,
      );
      setSelected(new Set());
      afterRetry();
    } catch (err) {
      toast.danger('Could not retry scoring', practiceMessage(err, 'Try again in a moment.'));
    } finally {
      setBulkBusy(false);
    }
  };

  const failedTotal = notScored.data?.total ?? 0;
  const missedQuestion = data?.items.find((row) => row.missed)?.missed?.question ?? null;
  const reviewQueue = context?.reviewQueue ?? 0;

  return (
    <>
      <FilterBar filters={filters} update={update} personas={personas.data} agents={agents.data}>
        <label className="flex flex-col gap-1 text-[12px] font-medium text-[var(--text-muted)]">
          Score
          <Select value={own.scoreStatus ?? ''} onChange={(event) => update({ score: event.target.value })} className="w-[170px]">
            <option value="">Any</option>
            {SCORE_STATUSES.map((status) => (
              <option key={status} value={status}>
                {SCORE_STATUS_LABEL[status]}
              </option>
            ))}
          </Select>
        </label>
        <label className="flex flex-col gap-1 text-[12px] font-medium text-[var(--text-muted)]">
          Result
          <Select value={own.result ?? ''} onChange={(event) => update({ result: event.target.value })} className="w-[170px]">
            <option value="">Any result</option>
            {(Object.keys(CALL_RESULT_LABEL) as CallResult[]).map((result) => (
              <option key={result} value={result}>
                {CALL_RESULT_LABEL[result]}
              </option>
            ))}
          </Select>
        </label>
        <NumberFilter label="Min score" value={own.minScore} min={0} max={100} placeholder="0" onCommit={(v) => update({ minScore: v })} />
        <NumberFilter label="Max score" value={own.maxScore} min={0} max={100} placeholder="100" onCommit={(v) => update({ maxScore: v })} />
        <label className="flex flex-col gap-1 text-[12px] font-medium text-[var(--text-muted)]">
          Duration
          <Select
            value={own.minDurationSecs ? String(own.minDurationSecs) : ''}
            onChange={(event) => update({ minDur: event.target.value })}
            className="w-[140px]"
          >
            <option value="">Any length</option>
            {MIN_DURATION_OPTIONS.map((secs) => (
              <option key={secs} value={secs}>
                {secs / 60}+ min
              </option>
            ))}
          </Select>
        </label>
        <label className="flex flex-col gap-1 text-[12px] font-medium text-[var(--text-muted)]">
          Sort
          <Select
            value={own.sort ?? '-startedAt'}
            onChange={(event) => update({ sort: event.target.value === '-startedAt' ? null : event.target.value })}
            className="w-[150px]"
          >
            {(Object.keys(CALL_SORT_LABEL) as CallSort[]).map((sort) => (
              <option key={sort} value={sort}>
                {CALL_SORT_LABEL[sort]}
              </option>
            ))}
          </Select>
        </label>
        <VersionSelect value={versions} fallback="all" onChange={(v) => update({ versions: v })} />
        <div className="flex flex-wrap items-center gap-x-4">
          <Toggle label="Hide too-short" checked={Boolean(own.hideTooShort)} onChange={(on) => update({ hideShort: on ? '1' : null })} />
          <Toggle label="Needs review" checked={Boolean(own.needsReview)} onChange={(on) => update({ review: on ? 'needs' : null })} />
          <Toggle label="Flagged by rep" checked={Boolean(own.flagged)} onChange={(on) => update({ flagged: on ? '1' : null })} />
        </div>
        <div className="ml-auto">
          <ExportButton kind="calls" query={query} label="Export CSV" count={data?.total ?? null} />
        </div>
      </FilterBar>

      {missed || own.assignmentId ? (
        <div className="-mt-2 mb-4 flex flex-wrap items-center gap-2">
          {missed ? (
            <Chip onClear={() => update({ missed: null })} clearLabel="Stop filtering by a missed point">
              Missed: <span className="font-medium">{missedQuestion ?? 'a scorecard point'}</span>
            </Chip>
          ) : null}
          {own.assignmentId ? (
            <Chip onClear={() => update({ assignment: null })} clearLabel="Stop filtering by assignment">
              One assignment&apos;s calls
            </Chip>
          ) : null}
        </div>
      ) : null}

      {failedTotal > 0 || reviewQueue > 0 ? (
        <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-[var(--radius-lg)] border border-[var(--border)] px-4 py-2.5 text-[13px]">
          {failedTotal > 0 ? (
            <span className="flex flex-wrap items-center gap-2">
              <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-[var(--surface-hover)] px-1.5 text-[12px] font-semibold tabular-nums">
                {failedTotal.toLocaleString()}
              </span>
              <span>{failedTotal === 1 ? 'call is' : 'calls are'} not scored in this range</span>
              {own.scoreStatus !== 'FAILED' ? (
                <button type="button" onClick={() => update({ score: 'FAILED' })} className="font-medium underline">
                  Show them
                </button>
              ) : null}
              <Button onClick={() => void retryMany()} loading={bulkBusy && selected.size === 0}>
                {bulkBusy && selected.size === 0 ? null : <RefreshCw size={13} aria-hidden />}
                Retry all
              </Button>
            </span>
          ) : null}
          {reviewQueue > 0 ? (
            <Link
              href={practicePath(api.workspaceId ?? '', 'review')}
              className="inline-flex items-center gap-1.5 font-medium hover:underline"
            >
              <Eye size={14} aria-hidden />
              {reviewQueue === 1 ? '1 call needs review' : `${reviewQueue.toLocaleString()} calls need review`}
            </Link>
          ) : null}
        </div>
      ) : null}

      {selected.size > 0 ? (
        <div className="mb-3 flex items-center gap-3 text-[13px]" role="status">
          <span>{selected.size === 1 ? '1 call selected' : `${selected.size} calls selected`}</span>
          <Button variant="primary" onClick={() => void retryMany([...selected])} loading={bulkBusy}>
            Retry scoring
          </Button>
          <Button variant="ghost" onClick={() => setSelected(new Set())}>
            Clear
          </Button>
        </div>
      ) : null}

      {calls.error ? (
        <PracticeLoadError error={calls.error} what="practice calls" onRetry={calls.reload} />
      ) : calls.loading || !data ? (
        <SkeletonRows rows={8} label="Loading practice calls" />
      ) : data.total === 0 ? (
        <EmptyState icon={PhoneCall} title="No practice calls match these filters">
          {missed ? 'Nobody missed this point in this range.' : 'Calls appear here once reps practise in the practice app.'}
        </EmptyState>
      ) : data.items.length === 0 ? (
        <EmptyState
          icon={PhoneCall}
          title="No calls on this page"
          action={<Button onClick={() => goToPage(1)}>Back to page 1</Button>}
        />
      ) : (
        <>
          <PracticeCallsTable
            rows={data.items}
            label="Practice calls"
            workspaceId={api.workspaceId ?? ''}
            linkSearch={carriedSearch(filters.params)}
            onRetry={(id) => void retryOne(id)}
            retryingIds={retrying}
            selected={selected}
            onToggle={(id, on) =>
              setSelected((s) => {
                const next = new Set(s);
                if (on) next.add(id);
                else next.delete(id);
                return next;
              })
            }
          />
          <div className="mt-4 flex items-center justify-between text-[12.5px] text-[var(--text-muted)]">
            <span role="status">
              Page {page} of {pages} · {data.total.toLocaleString()} {data.total === 1 ? 'call' : 'calls'}
              {data.truncated ? ' · narrow the filters to see older calls' : ''}
            </span>
            <span className="flex gap-2">
              <Button disabled={page <= 1} onClick={() => goToPage(page - 1)}>
                Previous page
              </Button>
              <Button disabled={page >= pages} onClick={() => goToPage(page + 1)}>
                Next page
              </Button>
            </span>
          </div>
        </>
      )}
    </>
  );
}

export default function PracticeCallsPage() {
  return (
    <Suspense fallback={<SkeletonRows rows={8} label="Loading practice calls" />}>
      <CallsBody />
    </Suspense>
  );
}
