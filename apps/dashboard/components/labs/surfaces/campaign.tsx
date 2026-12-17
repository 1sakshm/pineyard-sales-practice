'use client';

import { type ComponentProps, useState } from 'react';
import { getLocalTimeZone, Time, today, type DateValue } from '@internationalized/date';
import type { Key } from 'react-aria-components';
import {
  Button as HeroButton,
  Calendar,
  ComboBox,
  DateField,
  DatePicker,
  Input,
  Label,
  ListBox,
  TimeField,
  ToastProvider,
  toast,
} from '@heroui/react';
import CampaignDetailPage from '@/app/(dash)/campaigns/[id]/page';
import { Button } from '@/components/ui/primitives';
import { PRESETS, TIMEZONES, windowSummary } from '@/lib/dialing-window';
import { DEFAULT_COUNTRIES } from '@/lib/campaigns/countries';
import { scheduleDialog } from '@/lib/campaigns/lifecycle';
import {
  CAMPAIGN_DRAFT,
  CAMPAIGN_RUNNING,
  DecisionList,
  LabFrame,
  LabGroup,
  LabHeader,
  useLabFetch,
} from './ops-fixtures';

/**
 * Lab: the campaign detail page, one Current frame per tab, then the three
 * places the design changes. Dev only.
 *
 * Proposed, in order:
 *  1. the lifecycle cluster's feedback as a HeroUI Toast — the real page,
 *     with the lab raising the toast where the request would have gone;
 *  2. the Schedule dialog's `datetime-local` as DatePicker + TimeField;
 *  3. the Settings tab's dialing window as TimeField ×2 + a timezone ComboBox.
 *
 * TimeField is not on the approved HeroUI list (DateRangePicker, Calendar,
 * ComboBox, Toast, Pagination). It is proposed here as an addition and
 * flagged in the decision list; `time-field.css` is not yet imported in
 * globals.css, so the wrapper carries its two utilities inline.
 */

const RUNNING = { pathname: `/campaigns/${CAMPAIGN_RUNNING.id}`, params: { id: CAMPAIGN_RUNNING.id } };
const DRAFT = { pathname: `/campaigns/${CAMPAIGN_DRAFT.id}`, params: { id: CAMPAIGN_DRAFT.id } };

type Segment = ComponentProps<typeof DateField.Segment>['segment'];
const renderSegment = (segment: Segment) => <DateField.Segment segment={segment} />;

/** What the toast says for each swallowed lifecycle button. */
const TOASTS: Record<string, { title: string; description: string }> = {
  Start: { title: 'Campaign started', description: 'Dialing begins at the next open hour of its window.' },
  'Start now': { title: 'Campaign started', description: 'The booked start was replaced by this one.' },
  Pause: { title: 'Campaign paused', description: 'Calls already in flight finish; nothing new is dialed.' },
  Resume: { title: 'Campaign resumed', description: 'Dialing picks up where it stopped.' },
  'Stop campaign': { title: 'Campaign stopped', description: 'The queue was cleared. Contacts not yet reached stay as they are.' },
  'Schedule start': { title: 'Start scheduled', description: 'The campaign starts on its own at that time.' },
};

function lifecycleToast(label: string) {
  const copy = TOASTS[label];
  if (copy) toast.success(copy.title, { description: copy.description });
}

function CalendarBody() {
  return (
    <>
      <Calendar.Header>
        <Calendar.NavButton slot="previous" />
        <Calendar.Heading />
        <Calendar.NavButton slot="next" />
      </Calendar.Header>
      <Calendar.Grid>
        <Calendar.GridHeader>
          {(day) => <Calendar.HeaderCell>{day}</Calendar.HeaderCell>}
        </Calendar.GridHeader>
        <Calendar.GridBody>{(date) => <Calendar.Cell date={date} />}</Calendar.GridBody>
      </Calendar.Grid>
    </>
  );
}

function LabTimeField({
  label,
  value,
  onChange,
  testId,
}: {
  label: string;
  value: Time | null;
  onChange: (next: Time | null) => void;
  testId: string;
}) {
  return (
    <TimeField
      aria-label={label}
      value={value}
      onChange={onChange}
      hourCycle={24}
      className="flex flex-col gap-1"
    >
      <DateField.Group>
        <DateField.Input data-testid={testId}>{renderSegment}</DateField.Input>
      </DateField.Group>
    </TimeField>
  );
}

/** The Schedule dialog's body, laid flat inside the frame so it can be read
 *  without opening it: the real dialog is a fixed overlay. */
function ProposedScheduleDialog() {
  const now = today(getLocalTimeZone());
  const [date, setDate] = useState<DateValue | null>(now.add({ days: 1 }));
  const [time, setTime] = useState<Time | null>(new Time(9, 0));
  const copy = scheduleDialog();

  return (
    <div className="px-8 py-7">
      <div
        role="group"
        aria-labelledby="lab-schedule-title"
        className="w-full max-w-[420px] rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--bg)] p-5 shadow-[var(--shadow-menu)]"
      >
        <h2 id="lab-schedule-title" className="text-[15px] font-semibold tracking-[-0.01em]">
          {copy.title}
        </h2>
        <div className="mt-3 space-y-3 text-[13px] text-[var(--text-muted)]">
          <p>{copy.body}</p>
          <div className="mt-3 flex flex-wrap items-end gap-3">
            <DatePicker value={date} onChange={setDate} minValue={now}>
              <Label>Start on</Label>
              <DateField.Group>
                <DateField.Input data-testid="schedule-date">{renderSegment}</DateField.Input>
                <DateField.Suffix>
                  <DatePicker.Trigger>
                    <DatePicker.TriggerIndicator />
                  </DatePicker.Trigger>
                </DateField.Suffix>
              </DateField.Group>
              <DatePicker.Popover>
                <Calendar>
                  <CalendarBody />
                </Calendar>
              </DatePicker.Popover>
            </DatePicker>
            <div className="flex flex-col gap-1">
              <Label>At</Label>
              <LabTimeField label="Start time" value={time} onChange={setTime} testId="schedule-time" />
            </div>
          </div>
          <p className="text-[12px] text-[var(--text-faint)]">In your own time zone.</p>
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="ghost">Cancel</Button>
          <Button variant="primary" onClick={() => lifecycleToast('Schedule start')}>
            {copy.cta}
          </Button>
        </div>
      </div>
    </div>
  );
}

type Zone = { id: string; name: string };
const ZONES: Zone[] = [{ id: '', name: 'Not set' }, ...TIMEZONES.map((tz) => ({ id: tz, name: tz }))];

const presetClass =
  'h-7 rounded-full border border-[var(--border-control)] bg-[var(--bg)] px-2.5 text-[12.5px] text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)] disabled:opacity-55';

const toTime = (stored: string): Time | null => {
  const match = /^(\d{2}):(\d{2})$/.exec(stored);
  return match ? new Time(Number(match[1]), Number(match[2])) : null;
};
const fromTime = (value: Time | null): string =>
  value ? `${String(value.hour).padStart(2, '0')}:${String(value.minute).padStart(2, '0')}` : '';

/** The Settings tab's "Dialing window" panel with the proposed controls. The
 *  presets, the sentence and the summary line are the shipped ones. */
function ProposedDialingWindow() {
  const [from, setFrom] = useState(CAMPAIGN_RUNNING.fromTime ?? '');
  const [to, setTo] = useState(CAMPAIGN_RUNNING.toTime ?? '');
  const [zone, setZone] = useState<Key | null>(CAMPAIGN_RUNNING.timezone ?? '');
  const [country, setCountry] = useState(CAMPAIGN_RUNNING.defaultCountry ?? '');

  const summary = windowSummary({ fromTime: from, toTime: to, timezone: String(zone ?? '') });

  return (
    <div className="px-8 py-7">
      <section className="max-w-[720px] rounded-[var(--radius-lg)] border border-[var(--border)]">
        <header className="border-b border-[var(--border)] px-4 py-3">
          <h2 className="text-[13.5px] font-semibold">Dialing window</h2>
          <p className="text-[12.5px] text-[var(--text-muted)]">The hours this campaign may call in.</p>
        </header>
        <div className="px-4 py-4">
          <div className="mb-3 flex flex-wrap gap-1.5">
            {PRESETS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                className={presetClass}
                onClick={() => {
                  setFrom(preset.from);
                  setTo(preset.to);
                }}
              >
                {preset.label}
              </button>
            ))}
            <button
              type="button"
              className={presetClass}
              onClick={() => {
                setFrom('');
                setTo('');
              }}
            >
              Clear
            </button>
          </div>

          {/* A div, not the page's <p>: the React Aria groups inside are divs. */}
          <div className="flex flex-wrap items-center gap-x-2 gap-y-2 text-[13.5px]">
            <span>Call between</span>
            <LabTimeField label="Start time" value={toTime(from)} onChange={(t) => setFrom(fromTime(t))} testId="window-from" />
            <span>and</span>
            <LabTimeField label="End time" value={toTime(to)} onChange={(t) => setTo(fromTime(t))} testId="window-to" />
            <span>in</span>
            <ComboBox
              aria-label="Timezone"
              defaultItems={ZONES}
              selectedKey={zone}
              onSelectionChange={setZone}
              className="w-56"
            >
              <ComboBox.InputGroup>
                <Input placeholder="Search time zones" />
                <ComboBox.Trigger />
              </ComboBox.InputGroup>
              <ComboBox.Popover>
                <ListBox>
                  {(item: Zone) => (
                    <ListBox.Item id={item.id} textValue={item.name}>
                      {item.name}
                      <ListBox.ItemIndicator />
                    </ListBox.Item>
                  )}
                </ListBox>
              </ComboBox.Popover>
            </ComboBox>
          </div>

          <p className="mt-2 text-[12.5px] text-[var(--text-muted)]" data-testid="window-summary">
            {summary}
          </p>

          <div className="mt-5 border-t border-[var(--border)] pt-4">
            <label
              htmlFor="lab-settings-country"
              className="mb-1 block text-[12px] font-medium text-[var(--text-muted)]"
            >
              Default country
            </label>
            {/* Stays native: six options plus "None" is under the ComboBox
                threshold, and a native select is the cheaper control. */}
            <select
              id="lab-settings-country"
              value={country}
              onChange={(event) => setCountry(event.target.value)}
              className="h-9 w-full max-w-[420px] rounded-[var(--radius)] border border-[var(--border-control)] bg-[var(--bg)] px-2.5 text-[13.5px] focus:border-[var(--accent)] focus:outline-none"
            >
              <option value="">None — every number must carry its own country code</option>
              {DEFAULT_COUNTRIES.map(({ code, label }) => (
                <option key={code} value={code}>
                  {label}
                </option>
              ))}
            </select>
            <p className="mt-1.5 text-[12.5px] text-[var(--text-faint)]">
              An uploaded number with no country code is read as this country. Leave this unset
              to require every row to be explicit.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}

export function CampaignSurface() {
  useLabFetch();

  return (
    <div className="px-8 py-7">
      <ToastProvider />
      <LabHeader
        title="Surface: campaign detail"
        note="Every tab as shipped, for a running campaign with a goal and a live call count. Then the three controls the design changes. Lifecycle buttons are inert here."
      />

      <LabGroup title="Current" note="app/(dash)/campaigns/[id]/page.tsx and its five tabs, as shipped." />

      <LabFrame label="Current — Overview (running; goal verdict card; 3 calls in flight)" {...RUNNING}>
        <CampaignDetailPage />
      </LabFrame>
      <LabFrame label="Current — Contacts" {...RUNNING} search="tab=contacts">
        <CampaignDetailPage />
      </LabFrame>
      <LabFrame label="Current — Queue" {...RUNNING} search="tab=queue">
        <CampaignDetailPage />
      </LabFrame>
      <LabFrame label="Current — Analytics" {...RUNNING} search="tab=analytics">
        <CampaignDetailPage />
      </LabFrame>
      <LabFrame label="Current — Settings (dialing window, agent, numbers, retries, goal)" {...RUNNING} search="tab=settings">
        <CampaignDetailPage />
      </LabFrame>
      <LabFrame label="Current — Overview of a draft (Start; Schedule in the overflow menu)" {...DRAFT}>
        <CampaignDetailPage />
      </LabFrame>
      <LabFrame label="Current — Overview, MEMBER (no lifecycle cluster)" {...RUNNING} role="MEMBER">
        <CampaignDetailPage />
      </LabFrame>

      <LabGroup
        title="Proposed"
        note="Three changes. Everything else on the page — the goal verdict card, the buckets, follow-ups, the contacts, queue and analytics tabs — is the Current frame above."
      />

      <LabFrame
        label="Proposed — lifecycle feedback as a HeroUI Toast (press Pause)"
        {...RUNNING}
        onInert={lifecycleToast}
        footer={
          <HeroButton
            size="sm"
            variant="tertiary"
            onPress={() =>
              toast.danger('Start refused', {
                description: 'This campaign has no number to dial from. Choose one in Settings.',
              })
            }
          >
            Preview a refusal toast
          </HeroButton>
        }
      >
        <CampaignDetailPage />
      </LabFrame>

      <LabFrame label="Proposed — Schedule dialog: DatePicker + TimeField" {...DRAFT}>
        <ProposedScheduleDialog />
      </LabFrame>

      <LabFrame label="Proposed — Settings: dialing window with TimeField and a timezone ComboBox" {...RUNNING} search="tab=settings">
        <ProposedDialingWindow />
      </LabFrame>

      <DecisionList
        used={[
          'HeroUI Toast (success and danger) with a ToastProvider region mounted once on the page.',
          'HeroUI DatePicker with Calendar for the scheduled start date.',
          'HeroUI TimeField for the scheduled start time and both ends of the dialing window — NOT on the approved list; a decision to add it. Its stylesheet (time-field.css, 18 lines) is not yet imported.',
          'HeroUI ComboBox for the timezone (10 zones plus "Not set" — over the ~8-option line).',
          'The shipped page, tabs, LifecycleActions, presets, windowSummary and the country select.',
        ]}
        changes={[
          'The lifecycle cluster’s failure banner (role="status" under the buttons) becomes a danger Toast; a successful Start / Pause / Resume gets a success Toast where today the pill just changes.',
          'The Schedule dialog’s single datetime-local input becomes a date picker beside a time field.',
          'The dialing window’s two 48-option time selects become time fields; the timezone select becomes a ComboBox.',
        ]}
        stays={[
          'The goal verdict card, the lead buckets card, follow-ups and the attempts feed — untouched.',
          'The live call count stays text ("3 in flight" in the dialer note); no Bar Visualizer, there is no audio here.',
          'Contacts, Queue and Analytics tabs, and the contact journey dialog.',
          'The agent picker (a custom listbox with status pills, 3 agents), the numbers add-select (few options) and the default-country select (6 options) stay as they are.',
          'Stop, Complete, Delete and Schedule confirmations stay dialogs; only their outcome is reported by toast.',
          'The MEMBER view: no lifecycle cluster, read-only tabs, unchanged.',
        ]}
      />
    </div>
  );
}
