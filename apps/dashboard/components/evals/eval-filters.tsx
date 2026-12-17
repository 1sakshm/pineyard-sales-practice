'use client';

import { useMemo } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { X } from 'lucide-react';
import { Select } from '@/components/ui/primitives';
import { RangePicker } from '@/components/analytics/range-picker';
import {
  PRESETS,
  readWindow,
  resolveWindow,
  type AnalyticsWindow,
  type LocalRange,
  type PresetDays,
} from '@/lib/analytics-range';
import type { Agent } from '@/lib/types';
import type { Scorecard } from '@/lib/evals/types';

/**
 * The filters Overview and Calls share, held in the URL so a filtered view is
 * a link and Back walks the reader's path.
 *
 * The window defaults to **7 days** here, not the analytics surface's 30: a
 * QA lead opens this page to see last week's calls, and a month of scores
 * averages away the week that went wrong. The range goes to the API as
 * instants resolved in the reader's zone, the rule `lib/analytics-range.ts`
 * holds, so this morning's calls are not dropped for a reader in IST.
 */

export type ResultFilter = 'all' | 'passed' | 'failed';

export interface EvalFilters {
  agentId: string;
  scorecardId: string;
  result: ResultFilter;
  window: AnalyticsWindow;
  range: LocalRange;
  /** `from` and `to` as ISO instants, for the API. */
  from: string;
  to: string;
  page: number;
}

const DEFAULT_DAYS: PresetDays = 7;

function readEvalWindow(params: URLSearchParams): AnalyticsWindow {
  const window = readWindow(params);
  if (window.kind === 'custom') return window;
  const days = Number(params.get('days'));
  return { kind: 'preset', days: (PRESETS as readonly number[]).includes(days) ? (days as PresetDays) : DEFAULT_DAYS };
}

export function useEvalFilters() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();

  const filters = useMemo<EvalFilters>(() => {
    const search = new URLSearchParams(params?.toString() ?? '');
    const window = readEvalWindow(search);
    const range = resolveWindow(window);
    const result = search.get('result');
    const page = Math.max(1, Math.floor(Number(search.get('page')) || 1));
    return {
      agentId: search.get('agent') ?? '',
      scorecardId: search.get('scorecard') ?? '',
      result: result === 'passed' || result === 'failed' ? result : 'all',
      window,
      range,
      from: range.from.toISOString(),
      to: range.to.toISOString(),
      page,
    };
  }, [params]);

  /** Replace, not push: a filter edits the view already on screen. Resets the page. */
  const update = (mutate: (search: URLSearchParams) => void, { keepPage = false } = {}) => {
    const search = new URLSearchParams(params?.toString() ?? '');
    mutate(search);
    if (!keepPage) search.delete('page');
    const text = search.toString();
    router.replace(text ? `${pathname}?${text}` : pathname ?? '/evals', { scroll: false });
  };

  /** Push: turning a page is a step Back should undo. */
  const goToPage = (page: number) => {
    const search = new URLSearchParams(params?.toString() ?? '');
    if (page <= 1) search.delete('page');
    else search.set('page', String(page));
    router.push(`${pathname}?${search.toString()}`, { scroll: false });
  };

  return { filters, update, goToPage };
}

export function EvalFilterBar({
  filters,
  update,
  agents,
  scorecards,
  showResult = false,
}: {
  filters: EvalFilters;
  update: ReturnType<typeof useEvalFilters>['update'];
  agents: Agent[] | null;
  scorecards: Scorecard[] | null;
  showResult?: boolean;
}) {
  const narrowed = Boolean(filters.agentId || filters.scorecardId || filters.result !== 'all');
  const presetDays = filters.window.kind === 'preset' ? filters.window.days : null;

  // A filter naming something this workspace does not hold (a link from
  // another workspace) is still shown, as itself, so it can be cleared.
  const agentKnown = !filters.agentId || agents?.some((a) => a.id === filters.agentId);
  const scorecardKnown = !filters.scorecardId || scorecards?.some((s) => s.id === filters.scorecardId);

  return (
    <div className="mb-5 flex flex-col gap-3 rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] p-3 lg:flex-row lg:flex-wrap lg:items-center">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3 lg:flex lg:flex-wrap lg:items-center">
        <label className="sr-only" htmlFor="evals-agent">
          Agent
        </label>
        <Select
          id="evals-agent"
          value={filters.agentId}
          onChange={(event) =>
            update((search) => {
              if (event.target.value) search.set('agent', event.target.value);
              else search.delete('agent');
            })
          }
          className="lg:w-[190px]"
        >
          <option value="">All agents</option>
          {!agentKnown ? <option value={filters.agentId}>Unknown agent</option> : null}
          {(agents ?? []).map((agent) => (
            <option key={agent.id} value={agent.id}>
              {agent.name}
            </option>
          ))}
        </Select>

        <label className="sr-only" htmlFor="evals-scorecard">
          Scorecard
        </label>
        <Select
          id="evals-scorecard"
          value={filters.scorecardId}
          onChange={(event) =>
            update((search) => {
              if (event.target.value) search.set('scorecard', event.target.value);
              else search.delete('scorecard');
            })
          }
          className="lg:w-[190px]"
        >
          <option value="">All scorecards</option>
          {!scorecardKnown ? <option value={filters.scorecardId}>Unknown scorecard</option> : null}
          {(scorecards ?? []).map((card) => (
            <option key={card.id} value={card.id}>
              {card.name}
            </option>
          ))}
        </Select>

        {showResult ? (
          <>
            <label className="sr-only" htmlFor="evals-result">
              Result
            </label>
            <Select
              id="evals-result"
              value={filters.result}
              onChange={(event) =>
                update((search) => {
                  if (event.target.value === 'all') search.delete('result');
                  else search.set('result', event.target.value);
                })
              }
              className="lg:w-[150px]"
            >
              <option value="all">Passed and failed</option>
              <option value="passed">Passed only</option>
              <option value="failed">Failed only</option>
            </Select>
          </>
        ) : null}
      </div>

      <div className="min-w-0 lg:ml-auto">
        <RangePicker
          days={presetDays}
          range={filters.range}
          onChange={(days) =>
            update((search) => {
              search.delete('from');
              search.delete('to');
              if (days === DEFAULT_DAYS) search.delete('days');
              else search.set('days', String(days));
            })
          }
          onWindow={(next) =>
            update((search) => {
              if (next.from && next.to) {
                search.set('from', next.from);
                search.set('to', next.to);
                search.delete('days');
              } else {
                search.delete('from');
                search.delete('to');
              }
            })
          }
        />
      </div>

      {narrowed ? (
        <button
          type="button"
          onClick={() =>
            update((search) => {
              search.delete('agent');
              search.delete('scorecard');
              search.delete('result');
            })
          }
          className="inline-flex items-center gap-1 self-start rounded-[var(--radius)] px-2 py-1 text-[12.5px] text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)] lg:self-center"
        >
          <X size={13} aria-hidden />
          Clear filters
        </button>
      ) : null}
    </div>
  );
}
