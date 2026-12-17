'use client';

import { type ComponentProps } from 'react';
import { X } from 'lucide-react';
import { parseDate, toCalendarDate, type DateValue } from '@internationalized/date';
import { DateField, DateRangePicker, Label as HeroLabel, RangeCalendar } from '@heroui/react';

/**
 * A labelled date range, spoken in plain days.
 *
 * HeroUI's DateRangePicker wants `@internationalized/date` values; the rest of
 * this dashboard keeps dates as `YYYY-MM-DD` strings, because that is what the
 * query string carries and what a shared link should read as. This wrapper
 * does the translation at its edge so no surface has to know the calendar
 * library exists.
 *
 * A range is either whole or absent. The picker cannot show one bound on its
 * own, so a value with only `from` or only `to` (a hand-edited link, say) is
 * rendered as empty while the clear affordance stays offered — the filter is
 * still applied and the reader still has a way to drop it.
 *
 * The clear control is a real button with a name, not a keyboard sequence over
 * six segments. Deleting a date in the picker means backspacing each segment;
 * that is a fine way to correct one and a poor way to say "no dates".
 */

export interface DateRangeValue {
  from: string | null;
  to: string | null;
}

type Segment = ComponentProps<typeof DateField.Segment>['segment'];
const renderSegment = (segment: Segment) => <DateField.Segment segment={segment} />;

/** `YYYY-MM-DD` → CalendarDate, or null for anything the calendar cannot read. */
function toDate(day: string | null | undefined): DateValue | null {
  if (!day) return null;
  try {
    return parseDate(day);
  } catch {
    return null;
  }
}

/** Any DateValue → `YYYY-MM-DD`; a time, if one ever arrived, is dropped. */
export function toDay(value: DateValue): string {
  return toCalendarDate(value).toString();
}

export function DateRangeField({
  id,
  label,
  value,
  onChange,
  className = '',
  hideLabel = false,
}: {
  id: string;
  label: string;
  value: DateRangeValue;
  onChange: (next: DateRangeValue) => void;
  className?: string;
  /** Keep the label for assistive tech but do not draw it (a bar whose neighbours have no label). */
  hideLabel?: boolean;
}) {
  const start = toDate(value.from);
  const end = toDate(value.to);
  const range = start && end ? { start, end } : null;
  const hasValue = Boolean(value.from || value.to);

  return (
    <DateRangePicker
      value={range}
      onChange={(next) =>
        onChange(next ? { from: toDay(next.start), to: toDay(next.end) } : { from: null, to: null })
      }
      aria-label={label}
      className={`min-w-0 ${className}`}
      data-testid={id}
    >
      <HeroLabel className={hideLabel ? 'sr-only' : 'text-[12px] font-medium text-[var(--text-muted)]'}>{label}</HeroLabel>
      <DateField.Group>
        <DateField.Input slot="start" data-testid={`${id}-start`}>
          {renderSegment}
        </DateField.Input>
        <DateRangePicker.RangeSeparator>–</DateRangePicker.RangeSeparator>
        <DateField.Input slot="end" data-testid={`${id}-end`}>
          {renderSegment}
        </DateField.Input>
        <DateField.Suffix>
          {hasValue ? (
            <button
              type="button"
              aria-label={`Clear ${label.toLowerCase()}`}
              onClick={() => onChange({ from: null, to: null })}
              className="inline-flex rounded-[var(--radius)] p-0.5 text-[var(--text-faint)] hover:text-[var(--text)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
            >
              <X size={13} aria-hidden="true" />
            </button>
          ) : null}
          <DateRangePicker.Trigger>
            <DateRangePicker.TriggerIndicator />
          </DateRangePicker.Trigger>
        </DateField.Suffix>
      </DateField.Group>
      <DateRangePicker.Popover>
        <RangeCalendar>
          <RangeCalendar.Header>
            <RangeCalendar.NavButton slot="previous" />
            <RangeCalendar.Heading />
            <RangeCalendar.NavButton slot="next" />
          </RangeCalendar.Header>
          <RangeCalendar.Grid>
            <RangeCalendar.GridHeader>
              {(day) => <RangeCalendar.HeaderCell>{day}</RangeCalendar.HeaderCell>}
            </RangeCalendar.GridHeader>
            <RangeCalendar.GridBody>{(date) => <RangeCalendar.Cell date={date} />}</RangeCalendar.GridBody>
          </RangeCalendar.Grid>
        </RangeCalendar>
      </DateRangePicker.Popover>
    </DateRangePicker>
  );
}
