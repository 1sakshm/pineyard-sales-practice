'use client';

import { Search } from 'lucide-react';
import type { Agent, Campaign } from '@/lib/types';
import { DateRangeField } from '@/components/ui/date-range-field';
import { DurationFilter } from '@/components/ui/duration-filter';
import { CANONICAL_DISPOSITIONS, dispositionLabel } from '@/lib/campaigns/presentation';

/**
 * The bar over the Calls log: a search box, the five filters, and the live
 * marker — one row, no labels drawn, because every control names itself.
 *
 * Status is a closed `<select>` here, where the older upstream-backed list
 * needed an open combobox: the log's statuses are this platform's own dial
 * states, not a carrier's growing vocabulary, so the set is known.
 *
 * The same select offers the **outcomes**, in their own group. The server
 * matches `status` against the call's status *or* its lower-cased
 * disposition, so `voicemail` is a filter it answers — and a log filterable
 * only by status could not find the voicemails, which are every one of them
 * "completed". The outcomes are the platform's documented nine less the two
 * that are also statuses: under that OR match `completed` and `failed` are one
 * filter each, and offering them twice would suggest two different answers.
 */

export interface CallLogFilterValues {
  campaignId: string;
  agentId: string;
  status: string;
  from: string;
  to: string;
  /** Whole seconds, inclusive, against the call's own duration; '' for none. */
  minDur: string;
  maxDur: string;
}

/** The outcomes the log's `status` filter can match, labelled as the rest of
 *  the app labels a disposition. */
export const CALL_LOG_OUTCOMES: { value: string; label: string }[] = CANONICAL_DISPOSITIONS.filter(
  (value) => value !== 'completed' && value !== 'failed',
).map((value) => ({ value, label: dispositionLabel(value) }));

export const CALL_LOG_STATUSES: { value: string; label: string }[] = [
  { value: 'completed', label: 'Completed' },
  { value: 'in_progress', label: 'In progress' },
  { value: 'ringing', label: 'Ringing' },
  { value: 'queued', label: 'Queued' },
  { value: 'failed', label: 'Failed' },
  { value: 'abandoned', label: 'Abandoned' },
];

const KNOWN_STATUS_VALUES = new Set([...CALL_LOG_STATUSES, ...CALL_LOG_OUTCOMES].map((o) => o.value));

const FILTER_CLASS =
  'h-8 min-w-0 max-w-[200px] rounded-[var(--radius)] border border-[var(--border-control)] bg-[var(--bg)] px-2 text-[12.5px] focus:border-[var(--accent)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--accent)]';

export function CallLogToolbar({
  search,
  onSearch,
  values,
  onChange,
  agents,
  campaigns,
  live,
  onClear,
}: {
  search: string;
  onSearch: (value: string) => void;
  values: CallLogFilterValues;
  onChange: (next: CallLogFilterValues) => void;
  /** Null while loading, or when the list could not be read: the picker is then empty but usable. */
  agents: Agent[] | null;
  campaigns: Campaign[] | null;
  /** Whether this view is being refreshed on a timer. */
  live: boolean;
  /** Present only while a search or filter is in force; clears them all at once. */
  onClear?: () => void;
}) {
  const set = (key: keyof CallLogFilterValues) => (value: string) => onChange({ ...values, [key]: value });

  // A campaign or agent a shared link names that this list does not carry is
  // still shown as chosen, or the select would silently read "All" over a
  // filter that is in force.
  const campaignOptions = withSelected(campaigns ?? [], values.campaignId);
  const agentOptions = withSelected(agents ?? [], values.agentId);

  return (
    <div className="mb-3 flex flex-wrap items-center gap-2">
      <div className="relative min-w-[220px] flex-[1_1_260px] sm:max-w-[380px]">
        <Search
          size={14}
          aria-hidden
          className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-[var(--text-faint)]"
        />
        <input
          type="search"
          aria-label="Search calls"
          // The server's q reads the contact's name and phone, the status, the
          // outcome and the values of the call's variables — nothing else. A
          // business or city matches only when a variable carries it.
          placeholder="Search name, phone, status, outcome or call variables"
          value={search}
          maxLength={80}
          onChange={(event) => onSearch(event.target.value)}
          className="h-8 w-full rounded-[var(--radius)] border border-[var(--border-control)] bg-[var(--bg)] pr-2.5 pl-8 text-[13px] placeholder:text-[var(--text-faint)] focus:border-[var(--accent)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--accent)]"
        />
      </div>

      <select
        aria-label="Campaign"
        className={FILTER_CLASS}
        value={values.campaignId}
        onChange={(event) => set('campaignId')(event.target.value)}
      >
        <option value="">All campaigns</option>
        {campaignOptions.map((campaign) => (
          <option key={campaign.id} value={campaign.id}>
            {campaign.name}
          </option>
        ))}
      </select>

      <select
        aria-label="Agent"
        className={FILTER_CLASS}
        value={values.agentId}
        onChange={(event) => set('agentId')(event.target.value)}
      >
        <option value="">All agents</option>
        {agentOptions.map((agent) => (
          <option key={agent.id} value={agent.id}>
            {agent.name}
          </option>
        ))}
      </select>

      <select
        aria-label="Status or outcome"
        className={FILTER_CLASS}
        value={values.status}
        onChange={(event) => set('status')(event.target.value)}
      >
        <option value="">Any status or outcome</option>
        {/* A value a link names that neither list carries is still what the
            log is filtered by, so it is shown as chosen rather than as "Any". */}
        {values.status && !KNOWN_STATUS_VALUES.has(values.status) ? (
          <option value={values.status}>{values.status.replace(/[_-]+/g, ' ')}</option>
        ) : null}
        <optgroup label="Call status">
          {CALL_LOG_STATUSES.map((status) => (
            <option key={status.value} value={status.value}>
              {status.label}
            </option>
          ))}
        </optgroup>
        <optgroup label="Outcome">
          {CALL_LOG_OUTCOMES.map((outcome) => (
            <option key={outcome.value} value={outcome.value}>
              {outcome.label}
            </option>
          ))}
        </optgroup>
      </select>

      <DurationFilter
        label="Call duration"
        className={FILTER_CLASS}
        value={{ min: values.minDur, max: values.maxDur }}
        onChange={(next) => onChange({ ...values, minDur: next.min, maxDur: next.max })}
      />

      <DateRangeField
        id="call-log-dates"
        label="Dates"
        hideLabel
        value={{ from: values.from || null, to: values.to || null }}
        onChange={(next) => onChange({ ...values, from: next.from ?? '', to: next.to ?? '' })}
        className="w-[230px]"
      />

      {onClear ? (
        <button
          type="button"
          onClick={onClear}
          className="h-8 rounded-[var(--radius)] px-2 text-[12.5px] text-[var(--text-muted)] hover:bg-[var(--surface)] hover:text-[var(--text)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--accent)]"
        >
          Clear
        </button>
      ) : null}

      {live ? (
        <span className="ml-auto inline-flex items-center gap-1.5 text-[12px] text-[var(--text-muted)]">
          <span
            aria-hidden
            className="h-[7px] w-[7px] rounded-full bg-[var(--success)] motion-safe:animate-pulse"
          />
          Live · updates every 12s
        </span>
      ) : null}
    </div>
  );
}

/** The options, plus the selected id when the list does not carry it. */
function withSelected<T extends { id: string; name: string }>(
  items: T[],
  selected: string,
): { id: string; name: string }[] {
  if (!selected || items.some((item) => item.id === selected)) return items;
  return [{ id: selected, name: 'Unavailable' }, ...items];
}
