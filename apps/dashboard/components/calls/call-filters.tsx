'use client';

import { useEffect, useState } from 'react';
import { ComboBox, Input as HeroInput, Label as HeroLabel, ListBox } from '@heroui/react';
import type { Key } from 'react-aria-components';
import { Label } from '@/components/ui/primitives';
import { DateRangeField } from '@/components/ui/date-range-field';
import type { Agent, Campaign } from '@/lib/types';
import { ComboFilter } from './combo-filter';

/**
 * The filter bar over the call list.
 *
 * Filter state lives in the page's query string, so a filtered view is a link
 * somebody can send and the back button walks through what was looked at.
 *
 * Status and outcome are **comboboxes, not dropdowns and not bare text**. Those
 * values come from whichever carrier placed the call and the set grows without
 * this dashboard deploying, so a closed `<select>` would make a real
 * disposition unfilterable and report it as "there were none". But that argues
 * for accepting anything, not for offering nothing: a bare text field put the
 * burden of the carrier's spelling on the reader — `no_answer` or `no answer`
 * or `No Answer` — and a wrong guess returns an empty list that looks exactly
 * like a fact about their calls. `ComboFilter` lists what is known and still
 * commits whatever is typed.
 *
 * The suggestions are the known vocabulary **merged with the values actually on
 * the rows in hand**, so a carrier word this build has never heard of becomes
 * selectable the moment it appears in a result — the list teaches itself rather
 * than waiting for a deploy.
 *
 * They commit at once now, rather than on a 400ms delay: a choice from a list
 * is a finished thought, where a half-typed word was not. A listing request can
 * walk two thousand upstream rows against a per-workspace cap of thirty a
 * minute, and one request per keystroke rate-limited the whole workspace after
 * two words — which is the failure the debounce existed to prevent, and which
 * picking from a list does not have. The free-text escape hatch inside the
 * combobox commits on Enter, deliberately, for the same reason.
 *
 * The dates are one range field rather than a From and a To. The pair was
 * two native date inputs that each committed alone; the range field commits a
 * whole range, which is the only thing the reader ever meant, and writes the
 * same `from` / `to` days to the URL that the pair did.
 *
 * The campaign picker is a typeahead because a workspace collects campaigns —
 * a dozen is ordinary — and the agent picker stays a native select because it
 * lists a handful. Same control family, chosen by the size of the set.
 *
 * The typeahead's text is controlled alongside its selection. Left
 * uncontrolled, React Stately reports a cleared selection the moment the input
 * empties, so select-all and Backspace to retype a name dropped the campaign
 * filter, wrote the URL, fired a listing request, and reset the input to "All
 * campaigns" over what was being typed. With both controlled, only an item
 * actually picked reaches the URL; the text is what the reader typed until
 * then, and falls back to the selection's name when they leave the field.
 */

/**
 * The values worth offering before anything has been seen.
 *
 * A starting point, never a boundary. Anything a carrier actually returns is
 * merged in from the rows on screen, and anything at all can still be typed.
 */
export const KNOWN_STATUSES = [
  'completed',
  'no_answer',
  'busy',
  'failed',
  'canceled',
  'in_progress',
  'ringing',
  'queued',
];

/** Voicemail is here and never in status — a list showing only status reports
 *  every voicemail as "completed". */
export const KNOWN_DISPOSITIONS = [
  'completed',
  'voicemail',
  'no_answer',
  'busy',
  'failed',
  'interested',
  'not_interested',
  'callback',
  'wrong_number',
  'hung_up',
];

/** Known values plus whatever the rows in hand actually carry, deduped
 *  case-insensitively so one carrier's capitalisation is not a second entry. */
export function mergeOptions(known: string[], seen: (string | null)[]): string[] {
  const out: string[] = [];
  const taken = new Set<string>();
  for (const value of [...known, ...seen]) {
    const text = value?.trim();
    if (!text) continue;
    const key = text.toLowerCase();
    if (taken.has(key)) continue;
    taken.add(key);
    out.push(text);
  }
  return out;
}

export interface CallFilterValues {
  agentId: string;
  campaignId: string;
  from: string;
  to: string;
  status: string;
  disposition: string;
}

export const EMPTY_FILTERS: CallFilterValues = {
  agentId: '',
  campaignId: '',
  from: '',
  to: '',
  status: '',
  disposition: '',
};

export function hasAnyFilter(values: CallFilterValues): boolean {
  return Object.values(values).some((value) => value !== '');
}

/** The ComboBox item standing for "no campaign filter". A key of its own,
 *  since an empty string is not a key React Aria will carry. */
const ALL_CAMPAIGNS = '__all__';
type CampaignItem = { id: string; name: string };

function Field({ id, label, children }: { id: string; label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0 flex-1">
      <Label htmlFor={id}>{label}</Label>
      {children}
    </div>
  );
}

const SELECT_CLASS =
  'h-9 w-full rounded-[var(--radius)] border border-[var(--border-control)] bg-[var(--bg)] px-2.5 text-[13.5px] focus:border-[var(--accent)] focus:outline-none';

export function CallFilters({
  values,
  agents,
  campaigns,
  statusOptions = [],
  dispositionOptions = [],
  onChange,
  onClear,
}: {
  values: CallFilterValues;
  /** Null while loading. A picker that cannot list agents still lets the rest
   *  of the bar work — the filter is simply not offered. */
  agents: Agent[] | null;
  campaigns: Campaign[] | null;
  /** Values seen on the rows currently loaded, merged into the suggestions. */
  statusOptions?: (string | null)[];
  dispositionOptions?: (string | null)[];
  onChange: (next: CallFilterValues) => void;
  onClear: () => void;
}) {
  const set = (key: keyof CallFilterValues) => (value: string) =>
    onChange({ ...values, [key]: value });
  // Both bounds in one change: two edits would apply a half-range in between,
  // and each would be a listing request.
  const setRange = (from: string, to: string) => onChange({ ...values, from, to });

  return (
    <FilterBar
      values={values}
      agents={agents}
      campaigns={campaigns}
      statusOptions={mergeOptions(KNOWN_STATUSES, statusOptions)}
      dispositionOptions={mergeOptions(KNOWN_DISPOSITIONS, dispositionOptions)}
      set={set}
      setRange={setRange}
      onClear={onClear}
    />
  );
}

function FilterBar({
  values,
  agents,
  campaigns,
  statusOptions,
  dispositionOptions,
  set,
  setRange,
  onClear,
}: {
  values: CallFilterValues;
  agents: Agent[] | null;
  campaigns: Campaign[] | null;
  statusOptions: string[];
  dispositionOptions: string[];
  set: (key: keyof CallFilterValues) => (value: string) => void;
  setRange: (from: string, to: string) => void;
  onClear: () => void;
}) {
  const campaignItems: CampaignItem[] = [
    { id: ALL_CAMPAIGNS, name: 'All campaigns' },
    ...(campaigns ?? []).map((campaign) => ({ id: campaign.id, name: campaign.name })),
  ];
  const selectedCampaign = values.campaignId || ALL_CAMPAIGNS;
  const campaignName = (key: Key | null) =>
    campaignItems.find((item) => item.id === String(key))?.name ?? '';

  // The typed text, held here rather than by the ComboBox: see the note at the
  // top. Re-synced whenever the URL names a different campaign or the list
  // arrives and can finally put a name to the id a link carried.
  const [campaignText, setCampaignText] = useState(() => campaignName(selectedCampaign));
  useEffect(() => {
    setCampaignText(campaignName(selectedCampaign));
    // `campaigns` is the list; `campaignItems` is rebuilt from it every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedCampaign, campaigns]);

  // Fires for an item picked, and — since the text is controlled — on blur
  // or Enter with the current key when the text no longer matches it. Either
  // way the text goes back to the selection's name; the URL changes only when
  // the campaign did. Null never arrives while both are controlled; it is
  // ignored rather than read as "clear", which is the bug this replaces.
  const pickCampaign = (key: Key | null) => {
    if (key == null) return;
    setCampaignText(campaignName(key));
    const next = key === ALL_CAMPAIGNS ? '' : String(key);
    if (next !== values.campaignId) set('campaignId')(next);
  };

  return (
    <div className="mb-4 rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] px-4 py-3">
      <div className="flex flex-wrap items-end gap-3">
        <Field id="filter-agent" label="Agent">
          <select
            id="filter-agent"
            className={SELECT_CLASS}
            value={values.agentId}
            onChange={(e) => set('agentId')(e.target.value)}
          >
            <option value="">All agents</option>
            {(agents ?? []).map((agent) => (
              <option key={agent.id} value={agent.id}>
                {agent.name}
              </option>
            ))}
          </select>
        </Field>

        <ComboBox
          defaultItems={campaignItems}
          selectedKey={selectedCampaign}
          onSelectionChange={pickCampaign}
          inputValue={campaignText}
          onInputChange={setCampaignText}
          className="min-w-0 flex-1"
        >
          <HeroLabel className="text-[12px] font-medium text-[var(--text-muted)]">Campaign</HeroLabel>
          <ComboBox.InputGroup>
            <HeroInput id="filter-campaign" placeholder="All campaigns" />
            <ComboBox.Trigger />
          </ComboBox.InputGroup>
          <ComboBox.Popover>
            <ListBox>
              {(campaign: CampaignItem) => (
                <ListBox.Item id={campaign.id} textValue={campaign.name}>
                  {campaign.name}
                  <ListBox.ItemIndicator />
                </ListBox.Item>
              )}
            </ListBox>
          </ComboBox.Popover>
        </ComboBox>

        <DateRangeField
          id="filter-dates"
          label="Dates"
          value={{ from: values.from || null, to: values.to || null }}
          onChange={(next) => setRange(next.from ?? '', next.to ?? '')}
          className="flex-[1.4]"
        />

        <ComboFilter
          id="filter-status"
          label="Status"
          value={values.status}
          options={statusOptions}
          onCommit={set('status')}
        />

        {/* Named "Outcome" rather than "Disposition": voicemail lives here, not
            in Status, and the label is what tells a reader where to look. */}
        <ComboFilter
          id="filter-disposition"
          label="Outcome"
          value={values.disposition}
          options={dispositionOptions}
          onCommit={set('disposition')}
        />
      </div>

      {/* Hidden rather than disabled when there is nothing to clear — a greyed
          control invites a click that does nothing. */}
      {hasAnyFilter(values) ? (
        <button
          type="button"
          onClick={onClear}
          className="mt-3 text-[12.5px] text-[var(--accent)] underline hover:no-underline"
        >
          Clear filters
        </button>
      ) : null}
    </div>
  );
}
