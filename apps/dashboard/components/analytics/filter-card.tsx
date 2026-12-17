'use client';

import { useEffect, useState } from 'react';
import { Check, SlidersHorizontal } from 'lucide-react';
import { Button } from '@/components/ui/primitives';
import { CampaignFilter, type FilterCampaign } from './campaign-filter';
import { RangePicker } from './range-picker';
import type { DateRangeValue } from '@/components/ui/date-range-field';
import {
  resolveWindow,
  type AnalyticsWindow,
  type PresetDays,
} from '@/lib/analytics-range';

/**
 * Everything the four tabs are filtered by, in one card.
 *
 * **Deferred, not live.** Nothing refetches until Apply. Each tab costs
 * three grouped reads over a workspace's whole contact history, so a live
 * card would leave several in flight on the way to a three-control change
 * and render whichever landed last — which is not necessarily the one the
 * controls are showing. The reference product defers for the same reason.
 *
 * The consequence has to be visible or deferral is just a slower control:
 * while the draft differs from what is on screen the button is live and
 * says so, so a reader cannot mistake an edited control for an applied one.
 */

export const CAMPAIGN_STATUSES = [
  'DRAFT',
  'SCHEDULED',
  'RUNNING',
  'PAUSED',
  'COMPLETED',
  'STOPPED',
  'CREDIT_EXHAUSTED',
] as const;

export const LEAD_STATES = [
  'PENDING',
  'QUEUED',
  'CALLING',
  'COMPLETED',
  'FAILED',
  'EXCLUDED',
  'SKIPPED',
] as const;

const TITLE_CASE = (value: string) =>
  value
    .toLowerCase()
    .split('_')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');

/** Everything the page reads out of this card. */
export interface LeadFilters {
  /**
   * The interaction window, as the URL spells it: a preset or a custom pair.
   * Kept in the shape `readWindow`/`resolveWindow` already use so the card,
   * the query string and the request cannot disagree about which days.
   */
  window: AnalyticsWindow;
  campaigns: string[];
  campaignStatuses: string[];
  leadStates: string[];
  leadCreatedFrom: string;
  leadCreatedUntil: string;
}

/** A multi-select over a fixed vocabulary. Nothing ticked means no filter. */
function EnumSelect({
  label,
  options,
  selected,
  onChange,
}: {
  label: string;
  options: readonly string[];
  selected: string[];
  onChange: (next: string[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const chosen = new Set(selected);

  const summary =
    selected.length === 0
      ? `All ${label.toLowerCase()}`
      : selected.length === 1
        ? TITLE_CASE(selected[0]!)
        : `${selected.length} selected`;

  return (
    <div>
      <p className="mb-1.5 text-[11px] uppercase tracking-[0.06em] text-[var(--text-faint)]">
        {label}
      </p>
      <div className="relative">
        <button
          type="button"
          onClick={() => setOpen((value) => !value)}
          aria-expanded={open}
          aria-haspopup="listbox"
          className="inline-flex h-9 w-full items-center justify-between gap-2 rounded-[var(--radius)] border border-[var(--border-control)] bg-[var(--bg)] px-2.5 text-left text-[12.5px] hover:bg-[var(--surface)]"
        >
          <span className="truncate">{summary}</span>
        </button>

        {open ? (
          <>
            {/* Click-away without a document listener: the overlay is what
                closes it, so the menu cannot be left open behind a tab
                switch that unmounts the button. */}
            <button
              type="button"
              aria-hidden
              tabIndex={-1}
              className="fixed inset-0 z-10 cursor-default"
              onClick={() => setOpen(false)}
            />
            <div
              role="listbox"
              aria-multiselectable
              aria-label={label}
              className="absolute left-0 top-[calc(100%+4px)] z-20 max-h-[260px] w-full min-w-[190px] overflow-y-auto rounded-[var(--radius)] border border-[var(--border-strong)] bg-[var(--bg)] p-1 shadow-[var(--shadow-menu)]"
            >
              {options.map((option) => {
                const active = chosen.has(option);

                return (
                  <button
                    key={option}
                    type="button"
                    role="option"
                    aria-selected={active}
                    onClick={() =>
                      onChange(
                        active
                          ? selected.filter((value) => value !== option)
                          : [...selected, option],
                      )
                    }
                    className="flex w-full items-center gap-2 rounded-[5px] px-2 py-1.5 text-left text-[12.5px] hover:bg-[var(--surface-hover)]"
                  >
                    <span
                      aria-hidden
                      className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[3px] border ${
                        active
                          ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-fg)]'
                          : 'border-[var(--border-control)]'
                      }`}
                    >
                      {active ? <Check size={10} strokeWidth={3.5} /> : null}
                    </span>
                    <span className="truncate">{TITLE_CASE(option)}</span>
                  </button>
                );
              })}
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}

export function FilterCard({
  campaigns,
  campaignsLoading,
  applied,
  onApply,
}: {
  campaigns: FilterCampaign[];
  campaignsLoading?: boolean;
  /** What the page is currently showing. The draft starts here. */
  applied: LeadFilters;
  onApply: (next: LeadFilters) => void;
}) {
  const [draft, setDraft] = useState<LeadFilters>(applied);

  /*
    Re-seed when the applied set changes from outside — a link pasted with its
    own query string, or the browser's back button. Without this the controls
    would keep showing the previous reader's draft over the new page's figures.

    Keyed on the applied set's VALUE, not its identity. `applied` is rebuilt by
    a `useMemo` over the search params, so its identity changes on every
    navigation — and a tab switch is a navigation. Seeded on identity, ticking
    a status, going to Activity to check something and coming back silently
    threw the tick away: the card said "Not applied yet", and then said nothing
    at all. A deferred-Apply card whose draft does not survive a glance at
    another tab is not a deferred card.
  */
  const appliedKey = JSON.stringify(applied);
  useEffect(() => {
    setDraft(applied);
    // `applied` is deliberately absent: its identity is the thing being
    // ignored, and adding it back restores the bug.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appliedKey]);

  const dirty = JSON.stringify(draft) !== appliedKey;

  const set = <K extends keyof LeadFilters>(key: K, value: LeadFilters[K]) =>
    setDraft((current) => ({ ...current, [key]: value }));

  return (
    <section className="mb-4 rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--bg)] px-4 py-4">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span
            aria-hidden
            className="inline-flex h-8 w-8 items-center justify-center rounded-[9px] bg-[var(--accent)]"
          >
            <SlidersHorizontal size={15} className="text-[var(--accent-fg)]" />
          </span>
          <div>
            <h2 className="text-[13.5px] font-medium">Filters</h2>
            <p className="text-[11.5px] text-[var(--text-faint)]">
              {dirty
                ? 'Not applied yet — the figures below still show the previous filters.'
                : 'Refine what these figures cover.'}
            </p>
          </div>
        </div>

        <Button disabled={!dirty} onClick={() => onApply(draft)}>
          Apply filters
        </Button>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <div>
          <p className="mb-1.5 text-[11px] uppercase tracking-[0.06em] text-[var(--text-faint)]">
            Campaigns
          </p>
          <CampaignFilter
            campaigns={campaigns}
            selected={draft.campaigns}
            onChange={(next) => set('campaigns', next)}
            loading={campaignsLoading}
          />
        </div>

        <EnumSelect
          label="Campaign status"
          options={CAMPAIGN_STATUSES}
          selected={draft.campaignStatuses}
          onChange={(next) => set('campaignStatuses', next)}
        />

        <EnumSelect
          label="Lead state"
          options={LEAD_STATES}
          selected={draft.leadStates}
          onChange={(next) => set('leadStates', next)}
        />

        <div className="sm:col-span-2 lg:col-span-3">
          <p className="mb-1.5 text-[11px] uppercase tracking-[0.06em] text-[var(--text-faint)]">
            Interaction activity
          </p>
          <RangePicker
            days={draft.window.kind === 'preset' ? draft.window.days : null}
            range={resolveWindow(draft.window)}
            onChange={(days: PresetDays) => set('window', { kind: 'preset', days })}
            onWindow={(next: DateRangeValue) =>
              /*
                Both ends are nullable on the field and required on the window.
                A cleared field keeps the preset that is APPLIED rather than
                emitting a half-custom window: `readWindow` degrades an empty
                custom window to the DEFAULT preset, so pressing the field's X
                on a 7-day view applied a 30-day one — a window the reader
                never chose, under a URL reading `?from=&to=` that they would
                then copy and share.
              */
              set(
                'window',
                next.from && next.to
                  ? { kind: 'custom', from: next.from, to: next.to }
                  : applied.window,
              )
            }
          />
          <p className="mt-1.5 text-[11.5px] text-[var(--text-faint)]">
            When the calls happened. Separate from when the lead entered, below.
          </p>
        </div>

        <div className="sm:col-span-2 lg:col-span-3">
          <p className="mb-1.5 text-[11px] uppercase tracking-[0.06em] text-[var(--text-faint)]">
            Lead created
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="date"
              aria-label="Lead created from"
              value={draft.leadCreatedFrom}
              onChange={(event) => set('leadCreatedFrom', event.target.value)}
              className="h-9 rounded-[var(--radius)] border border-[var(--border-control)] bg-[var(--bg)] px-2.5 text-[12.5px]"
            />
            <span className="text-[12.5px] text-[var(--text-faint)]">to</span>
            <input
              type="date"
              aria-label="Lead created until"
              value={draft.leadCreatedUntil}
              onChange={(event) => set('leadCreatedUntil', event.target.value)}
              className="h-9 rounded-[var(--radius)] border border-[var(--border-control)] bg-[var(--bg)] px-2.5 text-[12.5px]"
            />
          </div>
        </div>
      </div>
    </section>
  );
}
