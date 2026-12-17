'use client';

import { type ComponentProps, useId } from 'react';
import { Time } from '@internationalized/date';
import type { Key } from 'react-aria-components';
import { ComboBox, DateField, Input, ListBox, TimeField } from '@heroui/react';
import {
  EVERY_DAY,
  PRESETS,
  TIMEZONES,
  WEEKDAYS,
  WEEKDAYS_ONLY,
  toggleDay,
  windowSummary,
  type WindowValue,
} from '@/lib/dialing-window';

/**
 * The hours a campaign is allowed to dial in, as one control.
 *
 * This replaces two bare `<input type="time">` boxes and a lone timezone
 * select. Those were three fields in two groups that did not explain each
 * other: nothing said what they added up to, nothing caught a backwards window,
 * and `type="time"` renders differently in every browser — several offer a
 * seconds field the API rejects and a free minute a campaign has no use for.
 *
 * The two ends are HeroUI TimeFields — hour and minute segments, 24-hour,
 * typed or stepped with the arrow keys — where they were two 48-option
 * selects. A select could only offer the half hours, and a campaign stored
 * with 09:15 had to be smuggled into the list to keep it; a segmented field
 * shows whatever is stored and lets any minute be typed. The zone is a
 * ComboBox: ten names plus "Not set" is past the point where a native select
 * is quicker to scan than to search.
 *
 * The component owns no state. Value in, changes out — so the form that
 * validates the window and the control that renders it cannot hold two
 * different ideas of what is in the fields. The strings it exchanges are the
 * ones the API stores: `HH:MM` for each end and an IANA id, or empty.
 */

type Segment = ComponentProps<typeof DateField.Segment>['segment'];
const renderSegment = (segment: Segment) => <DateField.Segment segment={segment} />;

/** `HH:MM` → a Time the field can hold; anything else is an empty field. */
function toTime(stored: string): Time | null {
  const match = /^(\d{2}):(\d{2})$/.exec(stored);
  return match ? new Time(Number(match[1]), Number(match[2])) : null;
}

/** A Time → the `HH:MM` the API stores; an empty field is an empty string. */
function fromTime(value: Time | null): string {
  if (!value) return '';
  return `${String(value.hour).padStart(2, '0')}:${String(value.minute).padStart(2, '0')}`;
}

/**
 * The "no zone" row needs a key, and React Aria treats an empty one as no
 * selection at all — so it carries this sentinel in the list and is written
 * back as the empty string the campaign actually stores.
 */
const NO_ZONE = 'none';

type Zone = { id: string; name: string };
const ZONES: Zone[] = [
  { id: NO_ZONE, name: 'Not set' },
  ...TIMEZONES.map((tz) => ({ id: tz, name: tz })),
];
export function DialingWindow({
  value,
  onChange,
  disabled,
  error,
  bare = false,
}: {
  value: WindowValue;
  /** Partial: a preset writes both ends in one change. */
  onChange: (patch: Partial<WindowValue>) => void;
  disabled: boolean;
  /** From `windowError`, or null. Owned by the form, which decides when to show it. */
  error: string | null;
  /**
   * The caller already supplies the heading and the card.
   *
   * The create page numbers its sections and draws each as a panel, so the
   * control's own heading would state the same fact twice and its border would
   * be a bordered box inside a bordered card.
   */
  bare?: boolean;
}) {
  const id = useId();
  const errorId = `${id}-error`;
  const summaryId = `${id}-summary`;

  // Every field points at the error and the summary, because any of them can
  // be the one that is wrong and none is the sole subject of the sentence.
  const describedBy = [error ? errorId : null, summaryId].filter(Boolean).join(' ');

  const timeField = (label: string, key: 'fromTime' | 'toTime', stored: string) => (
    // `aria-label` rather than a visible one: the sentence reads as prose, but
    // a control with no accessible name is unusable without it.
    <TimeField
      aria-label={label}
      value={toTime(stored)}
      onChange={(next) => onChange({ [key]: fromTime(next) })}
      hourCycle={24}
      isDisabled={disabled}
      isInvalid={error ? true : undefined}
      aria-describedby={describedBy || undefined}
      className="inline-flex"
    >
      <DateField.Group>
        <DateField.Input data-testid={`${id}-${key}`}>{renderSegment}</DateField.Input>
      </DateField.Group>
    </TimeField>
  );

  const onZone = (key: Key | null) =>
    onChange({ timezone: key === null || key === NO_ZONE ? '' : String(key) });

  const days = value.dialDays ?? EVERY_DAY;

  const body = (
    <>
      {/* Days first: which days a campaign calls on is the coarser decision,
          and reading it after the hours makes the hours mean something
          different than they did a moment ago. */}
      <div className="mb-3">
        <p id={`${id}-days-label`} className="mb-1.5 text-[12px] font-medium text-[var(--text-muted)]">
          Days
        </p>
        <div
          role="group"
          aria-labelledby={`${id}-days-label`}
          className="flex flex-wrap gap-x-3.5 gap-y-2"
        >
          {WEEKDAYS.map((weekday) => (
            <label key={weekday.day} className="inline-flex items-center gap-1.5 text-[13.5px]">
              <input
                type="checkbox"
                checked={days.includes(weekday.day)}
                disabled={disabled}
                aria-label={weekday.long}
                onChange={() => onChange({ dialDays: toggleDay(days, weekday.day) })}
                className="h-4 w-4 rounded border-[var(--border-control)] accent-[var(--accent)]"
              />
              {weekday.short}
            </label>
          ))}
        </div>

        <div className="mt-2 flex flex-wrap gap-1.5">
          <button
            type="button"
            disabled={disabled}
            onClick={() => onChange({ dialDays: [...WEEKDAYS_ONLY] })}
            className={presetClass}
          >
            Weekdays
          </button>
          <button
            type="button"
            disabled={disabled}
            onClick={() => onChange({ dialDays: [...EVERY_DAY] })}
            className={presetClass}
          >
            Every day
          </button>
        </div>
      </div>

      <div className="mb-3 flex flex-wrap gap-1.5">
          {PRESETS.map((preset) => (
            <button
              key={preset.label}
              type="button"
              disabled={disabled}
              // Both ends in one change. Two would let a re-render land between
              // them and briefly hold a half window that fails its own check.
              onClick={() => onChange({ fromTime: preset.from, toTime: preset.to })}
              className={presetClass}
            >
              {preset.label}
            </button>
          ))}
          <button
            type="button"
            disabled={disabled}
            onClick={() => onChange({ fromTime: '', toTime: '' })}
            className={presetClass}
          >
            Clear
          </button>
        </div>

        {/* The sentence. `flex-wrap` so it reflows rather than overflowing on a
            narrow viewport — it is prose with controls in it, not a table. A
            div rather than a paragraph: the fields inside are groups. */}
        <div className="flex flex-wrap items-center gap-x-2 gap-y-2 text-[13.5px]">
          <span>Call between</span>
          {timeField('Start time', 'fromTime', value.fromTime)}
          <span>and</span>
          {timeField('End time', 'toTime', value.toTime)}
          <span>in</span>
          <ComboBox
            aria-label="Timezone"
            defaultItems={ZONES}
            selectedKey={value.timezone || NO_ZONE}
            onSelectionChange={onZone}
            isDisabled={disabled}
            isInvalid={error ? true : undefined}
            aria-describedby={describedBy || undefined}
            className="w-56"
          >
            <ComboBox.InputGroup>
              <Input placeholder="Search time zones" />
              <ComboBox.Trigger />
            </ComboBox.InputGroup>
            <ComboBox.Popover>
              <ListBox>
                {/* "No timezone" stays expressible — it is what a campaign
                    with no window has. It is simply no longer where a new one
                    starts. */}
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

        {error ? (
          <p
            id={errorId}
            role="alert"
            className="mt-2.5 text-[12.5px] text-[var(--danger)]"
          >
            {error}
          </p>
        ) : null}

        {/* Never blank. A missing summary reads as a rendering fault, and "no
            window" has a consequence worth stating. */}
        <p id={summaryId} className="mt-2.5 text-[12.5px] text-[var(--text-faint)]">
          {windowSummary(value)}
        </p>
    </>
  );

  if (bare) return body;

  return (
    <section className="mb-6">
      <h2 className="mb-3 text-[13.5px] font-semibold">Dialing window</h2>

      <div className="rounded-[var(--radius-lg)] border border-[var(--border)] px-3.5 py-3">
        {body}
      </div>
    </section>
  );
}

const presetClass =
  'h-7 rounded-[var(--radius)] border border-[var(--border-control)] px-2.5 text-[12.5px] text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text)] focus:border-[var(--accent)] focus:outline-none disabled:cursor-not-allowed disabled:opacity-60';
