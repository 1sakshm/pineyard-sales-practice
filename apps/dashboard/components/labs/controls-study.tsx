'use client';

import { type ComponentProps, useEffect, useRef, useState } from 'react';
import { getLocalTimeZone, today, type DateValue } from '@internationalized/date';
import type { Key } from 'react-aria-components';
import {
  Button as HeroButton,
  Calendar,
  Chip,
  ComboBox,
  DateField,
  DatePicker,
  DateRangePicker,
  Input,
  Label,
  ListBox,
  Pagination,
  RangeCalendar,
  ToastProvider,
  toast,
} from '@heroui/react';
import { Button } from '@/components/ui/primitives';
import { StatusPill } from '@/components/ui/status-pill';
import { AvatarBadge } from '@/components/ui/avatar-badge';

/**
 * Design lab: HeroUI controls rendered beside the dashboard's own primitives,
 * with Pineyard's tokens feeding HeroUI's variables. Dev only; never linked.
 *
 * Two questions this page exists to answer, both by computed style rather
 * than by eye (#computed at the bottom):
 *   1. Where HeroUI and Pineyard declare the same custom property name, does Pineyard's
 *      unlayered value win the cascade?
 *   2. Did wiring HeroUI in change a single colour on an existing Pineyard
 *      component? The Pineyard Button, StatusPill and AvatarBadge here are the
 *      before/after canaries.
 */

type Agent = { id: string; name: string; type: string };

const AGENTS: Agent[] = [
  { id: 'a1', name: 'Aria', type: 'Outbound sales' },
  { id: 'a2', name: 'Bishop', type: 'Collections' },
  { id: 'a3', name: 'Cleo', type: 'Appointment setter' },
  { id: 'a4', name: 'Dax', type: 'Lead qualifier' },
  { id: 'a5', name: 'Echo', type: 'Survey' },
  { id: 'a6', name: 'Fenn', type: 'Renewal reminder' },
  { id: 'a7', name: 'Greta', type: 'Support callback' },
  { id: 'a8', name: 'Hugo', type: 'Payment reminder' },
];

const PAGE_COUNT = 12;

/** The custom properties whose cascade winner the page reports. */
const TRACKED_VARS = [
  // Both sides declare these: Pineyard's unlayered hex must win.
  '--accent',
  '--accent-hover',
  '--surface',
  '--surface-hover',
  '--border',
  '--success',
  '--warning',
  '--danger',
  '--radius',
  // Pineyard only.
  '--accent-fg',
  '--border-control',
  // HeroUI names, mapped from Pineyard tokens.
  '--background',
  '--foreground',
  '--accent-foreground',
  '--default',
  '--default-foreground',
  '--muted',
  '--field-background',
  '--field-border',
  '--field-placeholder',
  '--overlay',
  '--separator',
  '--focus',
  // Derived by HeroUI with color-mix() from the mapped values.
  '--accent-soft',
  '--accent-soft-foreground',
  '--default-hover',
  '--success-hover',
  '--danger-soft',
] as const;

type Box = { bg: string; color: string; border: string; font: string };

/** Element → the four computed values a colour regression would show up in. */
const CANARIES: Array<[string, string]> = [
  ['Pineyard Button primary', '[data-canary="pineyard-primary"]'],
  ['Pineyard Button secondary', '[data-canary="pineyard-secondary"]'],
  ['StatusPill ACTIVE', '[data-canary="status-pill"] [data-tone="positive"]'],
  ['StatusPill FAILED', '[data-canary="status-pill"] [data-tone="negative"]'],
  ['HeroUI Button primary', '[data-canary="hero-primary"]'],
  ['HeroUI Button secondary', '[data-canary="hero-secondary"]'],
  ['HeroUI Chip accent', '[data-canary="hero-chip"]'],
  ['HeroUI Chip accent soft', '[data-canary="hero-chip-soft"]'],
];

type Computed = {
  vars: Array<[string, string]>;
  boxes: Array<[string, Box | null]>;
};

function readBox(el: Element | null): Box | null {
  if (!el) return null;
  const cs = getComputedStyle(el);
  return {
    bg: cs.backgroundColor,
    color: cs.color,
    border: cs.borderTopColor,
    font: `${cs.fontSize}/${cs.fontWeight}`,
  };
}

function SectionHeading({ title, note }: { title: string; note: string }) {
  return (
    <div className="mb-3">
      <h2 className="text-[13.5px] font-semibold">{title}</h2>
      <p className="text-[13px] text-[var(--text-muted)]">{note}</p>
    </div>
  );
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

function RangeCalendarBody() {
  return (
    <>
      <RangeCalendar.Header>
        <RangeCalendar.NavButton slot="previous" />
        <RangeCalendar.Heading />
        <RangeCalendar.NavButton slot="next" />
      </RangeCalendar.Header>
      <RangeCalendar.Grid>
        <RangeCalendar.GridHeader>
          {(day) => <RangeCalendar.HeaderCell>{day}</RangeCalendar.HeaderCell>}
        </RangeCalendar.GridHeader>
        <RangeCalendar.GridBody>
          {(date) => <RangeCalendar.Cell date={date} />}
        </RangeCalendar.GridBody>
      </RangeCalendar.Grid>
    </>
  );
}

type Segment = ComponentProps<typeof DateField.Segment>['segment'];
const renderSegment = (segment: Segment) => <DateField.Segment segment={segment} />;

export function ControlsStudy() {
  const now = today(getLocalTimeZone());
  const [range, setRange] = useState<{ start: DateValue; end: DateValue } | null>({
    start: now.subtract({ days: 6 }),
    end: now,
  });
  const [start, setStart] = useState<DateValue | null>(now.add({ days: 1 }));
  const [agentKey, setAgentKey] = useState<Key | null>('a3');
  const [page, setPage] = useState(1);

  const canaryRef = useRef<HTMLDivElement>(null);
  const [computed, setComputed] = useState<Computed | null>(null);

  useEffect(() => {
    const root = document.documentElement;
    const rs = getComputedStyle(root);
    const scope = canaryRef.current;
    setComputed({
      vars: TRACKED_VARS.map((name) => [name, rs.getPropertyValue(name).trim() || '(unset)']),
      boxes: CANARIES.map(([label, sel]) => [label, readBox(scope?.querySelector(sel) ?? null)]),
    });
  }, []);

  const selectedAgent = AGENTS.find((a) => a.id === agentKey) ?? null;

  return (
    <div className="mx-auto max-w-[1040px] px-8 py-7">
      <ToastProvider />

      <header className="mb-8">
        <h1 className="text-[16px] font-semibold">Controls study</h1>
        <p className="text-[13px] text-[var(--text-muted)]">
          HeroUI v3 on Pineyard tokens, light only. Dev-only lab.
        </p>
      </header>

      <section id="calendar" className="mb-10">
        <SectionHeading
          title="Calendar"
          note="Single date on the left, range on the right. Selected day fills with --accent."
        />
        <div className="flex flex-wrap gap-6">
          <Calendar aria-label="Pick a date" defaultValue={now}>
            <CalendarBody />
          </Calendar>
          <RangeCalendar
            aria-label="Pick a range"
            defaultValue={{ start: now.subtract({ days: 6 }), end: now }}
          >
            <RangeCalendarBody />
          </RangeCalendar>
        </div>
      </section>

      <section id="daterange" className="mb-10">
        <SectionHeading
          title="Date pickers"
          note="Range defaults to the last 7 days; the third instance is pinned open so the popover is on screen."
        />
        <div className="flex flex-wrap items-start gap-6">
          <DateRangePicker value={range} onChange={setRange}>
            <Label>Analytics window</Label>
            <DateField.Group>
              <DateField.Input slot="start" data-testid="range-start">
                {renderSegment}
              </DateField.Input>
              <DateRangePicker.RangeSeparator>–</DateRangePicker.RangeSeparator>
              <DateField.Input slot="end" data-testid="range-end">
                {renderSegment}
              </DateField.Input>
              <DateField.Suffix>
                <DateRangePicker.Trigger>
                  <DateRangePicker.TriggerIndicator />
                </DateRangePicker.Trigger>
              </DateField.Suffix>
            </DateField.Group>
            <DateRangePicker.Popover>
              <RangeCalendar>
                <RangeCalendarBody />
              </RangeCalendar>
            </DateRangePicker.Popover>
          </DateRangePicker>

          <DatePicker value={start} onChange={setStart}>
            <Label>Campaign start</Label>
            <DateField.Group>
              <DateField.Input data-testid="start-date">
                {renderSegment}
              </DateField.Input>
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
        </div>

        <div className="mt-4 min-h-[380px]" data-testid="pinned-open">
          <DatePicker defaultValue={now} isOpen>
            <Label>Campaign start (popover pinned open)</Label>
            <DateField.Group>
              <DateField.Input>
                {renderSegment}
              </DateField.Input>
              <DateField.Suffix>
                <DatePicker.Trigger>
                  <DatePicker.TriggerIndicator />
                </DatePicker.Trigger>
              </DateField.Suffix>
            </DateField.Group>
            <DatePicker.Popover isNonModal shouldFlip={false} placement="bottom start">
              <Calendar>
                <CalendarBody />
              </Calendar>
            </DatePicker.Popover>
          </DatePicker>
        </div>
      </section>

      <section id="combobox" className="mb-10">
        <SectionHeading
          title="ComboBox"
          note="HeroUI ships both ComboBox (typeahead input) and Autocomplete (select with a filter); this is ComboBox, the searchable select."
        />
        <div className="flex flex-wrap items-end gap-6">
          <ComboBox
            defaultItems={AGENTS}
            selectedKey={agentKey}
            onSelectionChange={setAgentKey}
            className="w-72"
          >
            <Label>Agent</Label>
            <ComboBox.InputGroup>
              <Input placeholder="Search agents" />
              <ComboBox.Trigger />
            </ComboBox.InputGroup>
            <ComboBox.Popover>
              <ListBox>
                {(agent: Agent) => (
                  <ListBox.Item id={agent.id} textValue={agent.name}>
                    <span className="flex flex-col">
                      <span>{agent.name}</span>
                      <span className="text-[12px] text-[var(--text-muted)]">{agent.type}</span>
                    </span>
                    <ListBox.ItemIndicator />
                  </ListBox.Item>
                )}
              </ListBox>
            </ComboBox.Popover>
          </ComboBox>
          <p className="text-[13px] text-[var(--text-muted)]" data-testid="combobox-selection">
            Selected: {selectedAgent ? `${selectedAgent.name} (${selectedAgent.type})` : 'none'}
          </p>
        </div>
      </section>

      <section id="toast" className="mb-10">
        <SectionHeading
          title="Toast"
          note="Region is mounted at the top of this page; success and danger variants."
        />
        <div className="flex gap-3">
          <HeroButton
            variant="primary"
            onPress={() => toast.success('Campaign started', { description: 'Dialling begins in a moment.' })}
          >
            Start campaign
          </HeroButton>
          <HeroButton
            variant="danger"
            onPress={() => toast.danger('Number release failed', { description: 'The carrier rejected the request.' })}
          >
            Release number
          </HeroButton>
        </div>
      </section>

      <section id="pagination" className="mb-10">
        <SectionHeading title="Pagination" note={`${PAGE_COUNT} pages, controlled; page ${page} is current.`} />
        <Pagination aria-label="Pages">
          <Pagination.Content>
            <Pagination.Item>
              <Pagination.Previous isDisabled={page === 1} onPress={() => setPage((p) => Math.max(1, p - 1))}>
                <Pagination.PreviousIcon />
                Previous
              </Pagination.Previous>
            </Pagination.Item>
            {Array.from({ length: PAGE_COUNT }, (_, i) => i + 1).map((n) => (
              <Pagination.Item key={n}>
                <Pagination.Link
                  isActive={n === page}
                  aria-label={`Page ${n}`}
                  aria-current={n === page ? 'page' : undefined}
                  onPress={() => setPage(n)}
                >
                  {n}
                </Pagination.Link>
              </Pagination.Item>
            ))}
            <Pagination.Item>
              <Pagination.Next
                isDisabled={page === PAGE_COUNT}
                onPress={() => setPage((p) => Math.min(PAGE_COUNT, p + 1))}
              >
                Next
                <Pagination.NextIcon />
              </Pagination.Next>
            </Pagination.Item>
          </Pagination.Content>
        </Pagination>
      </section>

      <div ref={canaryRef}>
        <section id="buttons" className="mb-10">
          <SectionHeading
            title="Buttons and chips"
            note="HeroUI on the left, Pineyard's own Button on the right. Pineyard's must look exactly as it does everywhere else."
          />
          <div className="grid gap-6 md:grid-cols-[1fr_auto]">
            <div className="flex flex-col gap-3">
              {(['sm', 'md', 'lg'] as const).map((size) => (
                <div key={size} className="flex flex-wrap items-center gap-2">
                  <span className="w-6 text-[12px] text-[var(--text-faint)]">{size}</span>
                  <HeroButton size={size} variant="primary" data-canary={size === 'md' ? 'hero-primary' : undefined}>
                    Primary
                  </HeroButton>
                  <HeroButton size={size} variant="secondary" data-canary={size === 'md' ? 'hero-secondary' : undefined}>
                    Secondary
                  </HeroButton>
                  <HeroButton size={size} variant="tertiary">
                    Tertiary
                  </HeroButton>
                  <HeroButton size={size} variant="danger">
                    Danger
                  </HeroButton>
                </div>
              ))}
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <span className="w-6 text-[12px] text-[var(--text-faint)]">chip</span>
                <Chip color="accent" data-canary="hero-chip">
                  Accent
                </Chip>
                <Chip color="default">Default</Chip>
                <Chip color="success">Success</Chip>
                <Chip color="warning">Warning</Chip>
                <Chip color="danger">Danger</Chip>
                <Chip color="accent" variant="tertiary" data-canary="hero-chip-soft">
                  Accent on transparent
                </Chip>
              </div>
            </div>
            <div className="flex flex-col items-start gap-2">
              <span className="text-[12px] text-[var(--text-faint)]">Pineyard Button</span>
              <Button variant="primary" data-canary="pineyard-primary">
                Primary
              </Button>
              <Button variant="secondary" data-canary="pineyard-secondary">
                Secondary
              </Button>
              <Button variant="ghost">Ghost</Button>
              <Button variant="danger">Danger</Button>
            </div>
          </div>
        </section>

        <section id="existing" className="mb-10">
          <SectionHeading
            title="Existing Pineyard components"
            note="StatusPill and AvatarBadge, untouched by HeroUI. Canaries for the before/after screenshot."
          />
          <div className="flex flex-wrap items-center gap-3" data-canary="status-pill">
            {['ACTIVE', 'INACTIVE', 'DRAFT', 'COMPLETED', 'FAILED'].map((s) => (
              <StatusPill key={s} status={s} />
            ))}
            <span className="ml-4 flex items-center gap-2">
              <AvatarBadge name="Acme Dental" />
              <AvatarBadge name="Bright Loans" color="#f59e0b" size={24} />
              <AvatarBadge name="Zed" color="#4f46e5" size={28} />
            </span>
          </div>
        </section>
      </div>

      <section id="computed" className="mb-10">
        <SectionHeading
          title="Computed"
          note="Read on mount from getComputedStyle. Shared names must show Pineyard's hex; HeroUI names must resolve to Pineyard tokens."
        />
        {computed ? (
          <div className="grid gap-6 md:grid-cols-2">
            <ul className="font-mono text-[12px] leading-5" data-testid="computed-vars">
              {computed.vars.map(([name, value]) => (
                <li key={name}>
                  <span className="text-[var(--text-muted)]">{name}</span> → {value}
                </li>
              ))}
            </ul>
            <ul className="font-mono text-[12px] leading-5" data-testid="computed-canaries">
              {computed.boxes.map(([label, box]) => (
                <li key={label}>
                  <span className="text-[var(--text-muted)]">{label}</span> →{' '}
                  {box
                    ? `bg ${box.bg} / color ${box.color} / border ${box.border} / font ${box.font}`
                    : '(not found)'}
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <p className="text-[13px] text-[var(--text-muted)]">Reading…</p>
        )}
      </section>
    </div>
  );
}
