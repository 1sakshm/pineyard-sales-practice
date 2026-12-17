'use client';

import { useEffect, useState, type ComponentProps } from 'react';
import Link from 'next/link';
import { parseDate, type DateValue } from '@internationalized/date';
import type { Key } from 'react-aria-components';
import {
  Bell,
  Bot,
  ChevronDown,
  CreditCard,
  ExternalLink,
  Hash,
  LayoutDashboard,
  Megaphone,
  PhoneCall,
  Users,
} from 'lucide-react';
import {
  ComboBox,
  DateField,
  DateRangePicker,
  Input as HeroInput,
  Label as HeroLabel,
  ListBox,
  Pagination,
  RangeCalendar,
} from '@heroui/react';
import type { CallSummary, Campaign, Workspace } from '@/lib/types';
import { absoluteTime, relativeTime } from '@/lib/format';
import { AvatarBadge } from '@/components/ui/avatar-badge';
import { Button, Label } from '@/components/ui/primitives';
import { StatusPill } from '@/components/ui/status-pill';
import {
  CallFilters,
  EMPTY_FILTERS,
  KNOWN_DISPOSITIONS,
  KNOWN_STATUSES,
  hasAnyFilter,
  mergeOptions,
  type CallFilterValues,
} from '@/components/calls/call-filters';
import { CallsTable } from '@/components/calls/calls-table';
import { ComboFilter } from '@/components/calls/combo-filter';
import { counterparty, duration } from '@/components/calls/format';
import { LAB_WORKSPACE } from './fixtures';
import { LAB_AGENTS, LAB_CALLS, LAB_CALLS_PAGE, LAB_CAMPAIGNS } from './calls-fixtures';

/**
 * Surface lab: the calls list. "Current" is app/(dash)/calls/page.tsx composed
 * from its real parts — CallFilters, CallsTable, the Previous/Next pager — over
 * fixture rows; "Proposed" swaps the two date inputs for a HeroUI
 * DateRangePicker, the twelve-option campaign select for a ComboBox, and the
 * pager for HeroUI Pagination. The table stays a table.
 *
 * The page itself is not mounted: it reads the workspace provider's private
 * context and fetches through useApi, and neither can be pointed at fixtures
 * from a lab page. So the page's markup around those parts is mirrored here
 * and the parts are the real components.
 */

// ---- shared lab chrome (used by call.tsx and analytics.tsx too) --------------

/**
 * Client-only, like the pages themselves: the dash pages fetch after mount
 * and never server-render a row, so their locale-formatted times
 * (absoluteTime, rangeSummary) never meet a hydration check. Here the rows
 * are fixtures, so the same formatting would be rendered twice in two
 * locales — gated instead.
 */
function ClientOnly({ children }: { children: React.ReactNode }) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  return mounted ? <>{children}</> : null;
}

/** A labelled frame, max 1100px, around one composition. */
export function SurfaceFrame({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <section className="mb-4 w-full max-w-[1100px]" data-lab-frame={label}>
      <h2 className="mb-2 text-[12px] font-medium uppercase tracking-wide text-[var(--text-faint)]">
        {label}
      </h2>
      <div className="min-h-[120px] overflow-hidden rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--bg)]">
        <ClientOnly>{children}</ClientOnly>
      </div>
    </section>
  );
}

/** The decision list under a Proposed frame. */
export function SurfaceDecisions({
  components,
  changes,
  stays,
}: {
  components: React.ReactNode;
  changes: React.ReactNode;
  stays: React.ReactNode;
}) {
  return (
    <dl
      data-testid="lab-decisions"
      className="mb-10 grid w-full max-w-[1100px] grid-cols-[140px_1fr] gap-x-4 gap-y-1.5 text-[13px]"
    >
      <dt className="text-[var(--text-faint)]">Components used</dt>
      <dd className="m-0 text-[var(--text)]">{components}</dd>
      <dt className="text-[var(--text-faint)]">What changes</dt>
      <dd className="m-0 text-[var(--text)]">{changes}</dd>
      <dt className="text-[var(--text-faint)]">What stays</dt>
      <dd className="m-0 text-[var(--text)]">{stays}</dd>
    </dl>
  );
}

export function SurfacePage({
  title,
  note,
  children,
}: {
  title: string;
  note: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <main className="mx-auto max-w-[1180px] px-8 py-7 text-[var(--text)]">
      <h1 className="mb-1 text-[16px] font-semibold tracking-[-0.01em]">{title}</h1>
      <p className="mb-8 max-w-[80ch] text-[13px] text-[var(--text-muted)]">{note}</p>
      {children}
    </main>
  );
}

const NAV = [
  { href: '/', label: 'Overview', icon: LayoutDashboard },
  { href: '/agents', label: 'Agents', icon: Bot },
  { href: '/campaigns', label: 'Campaigns', icon: Megaphone },
  { href: '/calls', label: 'Calls', icon: PhoneCall },
];

const SETTINGS_NAV = [
  { href: '/settings/members', label: 'Members', icon: Users },
  { href: '/settings/phone-numbers', label: 'Phone numbers', icon: Hash },
  { href: '/settings/billing', label: 'Billing', icon: CreditCard, adminOnly: true },
];

const NAV_ITEM =
  'flex items-center gap-2.5 rounded-[var(--radius)] px-2 py-1.5 text-[13.5px] transition-colors';
const NAV_ACTIVE = 'bg-[var(--surface-hover)] text-[var(--text)]';
const NAV_IDLE =
  'text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]';

/**
 * app/(dash)/layout.tsx and components/shell/sidebar.tsx, mirrored with a
 * fixture workspace. The real Sidebar, WorkspaceSwitcher and NotificationBell
 * read the provider's private context and useApi, so they cannot be given
 * fixtures from here; the markup and classes are theirs verbatim.
 */
export function SurfaceShell({
  pathname,
  workspace = LAB_WORKSPACE,
  children,
}: {
  pathname: string;
  workspace?: Workspace;
  children: React.ReactNode;
}) {
  const settingsNav = SETTINGS_NAV.filter((e) => !e.adminOnly || workspace.role === 'ADMIN');
  const role = workspace.isOwner ? 'Owner' : workspace.role === 'ADMIN' ? 'Admin' : 'Member';
  return (
    <div className="flex min-h-[520px] bg-[var(--bg)]">
      <aside className="flex w-[240px] shrink-0 flex-col border-r border-[var(--border)] bg-[var(--surface)]">
        <div className="p-2.5">
          <button
            type="button"
            aria-haspopup="menu"
            aria-expanded={false}
            className="flex w-full items-center gap-2 rounded-[var(--radius)] px-2 py-1.5 text-left transition-colors hover:bg-[var(--surface-hover)]"
          >
            <AvatarBadge name={workspace.name} color={workspace.color} size={22} />
            <span className="min-w-0 flex-1 truncate text-[13.5px] font-medium">{workspace.name}</span>
            <ChevronDown size={14} className="shrink-0 text-[var(--text-faint)]" />
          </button>
        </div>
        <nav className="flex-1 px-2.5">
          <ul className="space-y-0.5">
            {NAV.map(({ href, label, icon: Icon }) => (
              <li key={href}>
                <a
                  href={href}
                  aria-current={href === pathname ? 'page' : undefined}
                  onClick={(e) => e.preventDefault()}
                  className={`${NAV_ITEM} ${href === pathname ? NAV_ACTIVE : NAV_IDLE}`}
                >
                  <Icon size={15} className="shrink-0" />
                  {label}
                </a>
              </li>
            ))}
          </ul>
          <div className="my-3 h-px bg-[var(--border)]" />
          <ul className="space-y-0.5">
            {settingsNav.map(({ href, label, icon: Icon }) => (
              <li key={href}>
                <a href={href} onClick={(e) => e.preventDefault()} className={`${NAV_ITEM} ${NAV_IDLE}`}>
                  <Icon size={15} className="shrink-0" />
                  {label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
        <div className="border-t border-[var(--border)] px-3.5 py-2.5">
          <p className="text-[11.5px] text-[var(--text-faint)]">{role}</p>
        </div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex h-11 shrink-0 items-center justify-end border-b border-[var(--border)] px-8">
          <button
            type="button"
            aria-label="Notifications"
            className="relative flex h-8 w-8 items-center justify-center rounded-[var(--radius)] text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
          >
            <Bell size={16} />
          </button>
        </div>
        <main className="min-w-0 flex-1">{children}</main>
      </div>
    </div>
  );
}

// ---- the page's own markup, mirrored ----------------------------------------

function CallsHeader() {
  return (
    <header className="mb-6">
      <h1 className="text-[17px] font-semibold tracking-[-0.01em]">Calls</h1>
      <p className="mt-1 text-[13px] text-[var(--text-muted)]">
        Calls placed and received by this workspace&rsquo;s agents, with transcripts and recordings.
        This is a record of what happened — nothing here places a call.
      </p>
      <p className="mt-1 text-[12.5px] text-[var(--text-faint)]">
        Phone calls only — voice tests taken from an agent&rsquo;s sandbox do not appear here.
      </p>
    </header>
  );
}

/** The shipped pager: Previous/Next on `hasMore`, no total, no page count. */
function ShippedPager({ page, hasMore, onPage }: { page: number; hasMore: boolean; onPage: (p: number) => void }) {
  return (
    <div className="mt-4 flex items-center gap-2">
      <Button disabled={page <= 1} onClick={() => onPage(page - 1)}>
        Previous
      </Button>
      <Button disabled={!hasMore} onClick={() => onPage(page + 1)}>
        Next
      </Button>
      <span className="text-[12.5px] text-[var(--text-muted)]">Page {page}</span>
    </div>
  );
}

function EmptyState({ filtered }: { filtered: boolean }) {
  return (
    <div className="rounded-[var(--radius-lg)] border border-dashed border-[var(--border-strong)] px-5 py-10 text-center">
      <p className="text-[13.5px] font-medium">{filtered ? 'No calls match these filters' : 'No calls yet'}</p>
      <p className="mx-auto mt-1 max-w-[52ch] text-[13px] text-[var(--text-muted)]">
        {filtered
          ? 'Try widening the date range, or clearing a filter.'
          : 'Calls placed or received by this workspace’s agents will appear here.'}
      </p>
    </div>
  );
}

// ---- current -----------------------------------------------------------------

function CurrentCalls() {
  const [filters, setFilters] = useState<CallFilterValues>(EMPTY_FILTERS);
  const [selected, setSelected] = useState<string | null>(null);
  const [page, setPage] = useState(1);

  return (
    <div className="px-8 py-7">
      <CallsHeader />
      <CallFilters
        values={filters}
        agents={LAB_AGENTS}
        campaigns={LAB_CAMPAIGNS}
        statusOptions={LAB_CALLS.map((c) => c.status)}
        dispositionOptions={LAB_CALLS.map((c) => c.disposition)}
        onChange={setFilters}
        onClear={() => setFilters(EMPTY_FILTERS)}
      />
      <CallsTable calls={LAB_CALLS} selectedId={selected} onSelect={setSelected} />
      <ShippedPager page={page} hasMore={LAB_CALLS_PAGE.hasMore} onPage={setPage} />
    </div>
  );
}

// ---- proposed ----------------------------------------------------------------

type Segment = ComponentProps<typeof DateField.Segment>['segment'];
const renderSegment = (segment: Segment) => <DateField.Segment segment={segment} />;

function RangeCalendarBody() {
  return (
    <>
      <RangeCalendar.Header>
        <RangeCalendar.NavButton slot="previous" />
        <RangeCalendar.Heading />
        <RangeCalendar.NavButton slot="next" />
      </RangeCalendar.Header>
      <RangeCalendar.Grid>
        <RangeCalendar.GridHeader>{(day) => <RangeCalendar.HeaderCell>{day}</RangeCalendar.HeaderCell>}</RangeCalendar.GridHeader>
        <RangeCalendar.GridBody>{(date) => <RangeCalendar.Cell date={date} />}</RangeCalendar.GridBody>
      </RangeCalendar.Grid>
    </>
  );
}

/** The HeroUI range field, with Pineyard's Label so the bar keeps one label style. */
export function LabDateRangePicker({
  id,
  label,
  value,
  onChange,
}: {
  id: string;
  label: string;
  value: { start: DateValue; end: DateValue } | null;
  onChange: (next: { start: DateValue; end: DateValue } | null) => void;
}) {
  return (
    <DateRangePicker value={value} onChange={onChange} aria-label={label} className="min-w-0 flex-[1.4]">
      <HeroLabel className="text-[12px] font-medium text-[var(--text-muted)]">{label}</HeroLabel>
      <DateField.Group>
        <DateField.Input slot="start" data-testid={`${id}-start`}>
          {renderSegment}
        </DateField.Input>
        <DateRangePicker.RangeSeparator>–</DateRangePicker.RangeSeparator>
        <DateField.Input slot="end" data-testid={`${id}-end`}>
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
  );
}

const SELECT_CLASS =
  'h-9 w-full rounded-[var(--radius)] border border-[var(--border-control)] bg-[var(--bg)] px-2.5 text-[13.5px] focus:border-[var(--accent)] focus:outline-none';

function ProposedFilters({
  values,
  onChange,
  onClear,
}: {
  values: CallFilterValues;
  onChange: (next: CallFilterValues) => void;
  onClear: () => void;
}) {
  const set = (key: keyof CallFilterValues) => (value: string) => onChange({ ...values, [key]: value });
  const range =
    values.from && values.to ? { start: parseDate(values.from), end: parseDate(values.to) } : null;

  return (
    <div className="mb-4 rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] px-4 py-3">
      <div className="flex flex-wrap items-end gap-3">
        {/* Five agents: under the ComboBox line, so the native select stays. */}
        <div className="min-w-0 flex-1">
          <Label htmlFor="proposed-agent">Agent</Label>
          <select
            id="proposed-agent"
            className={SELECT_CLASS}
            value={values.agentId}
            onChange={(e) => set('agentId')(e.target.value)}
          >
            <option value="">All agents</option>
            {LAB_AGENTS.map((agent) => (
              <option key={agent.id} value={agent.id}>
                {agent.name}
              </option>
            ))}
          </select>
        </div>

        {/* Twelve campaigns: a typeahead earns its place. */}
        <ComboBox
          defaultItems={LAB_CAMPAIGNS}
          selectedKey={values.campaignId || null}
          onSelectionChange={(key: Key | null) => set('campaignId')(key ? String(key) : '')}
          className="min-w-0 flex-1"
        >
          <HeroLabel className="text-[12px] font-medium text-[var(--text-muted)]">Campaign</HeroLabel>
          <ComboBox.InputGroup>
            <HeroInput placeholder="All campaigns" />
            <ComboBox.Trigger />
          </ComboBox.InputGroup>
          <ComboBox.Popover>
            <ListBox>
              {(campaign: Campaign) => (
                <ListBox.Item id={campaign.id} textValue={campaign.name}>
                  {campaign.name}
                  <ListBox.ItemIndicator />
                </ListBox.Item>
              )}
            </ListBox>
          </ComboBox.Popover>
        </ComboBox>

        <LabDateRangePicker
          id="proposed-range"
          label="Dates"
          value={range}
          onChange={(next) =>
            onChange({
              ...values,
              from: next ? next.start.toString() : '',
              to: next ? next.end.toString() : '',
            })
          }
        />

        <ComboFilter
          id="proposed-status"
          label="Status"
          value={values.status}
          options={mergeOptions(KNOWN_STATUSES, LAB_CALLS.map((c) => c.status))}
          onCommit={set('status')}
        />
        <ComboFilter
          id="proposed-disposition"
          label="Outcome"
          value={values.disposition}
          options={mergeOptions(KNOWN_DISPOSITIONS, LAB_CALLS.map((c) => c.disposition))}
          onCommit={set('disposition')}
        />
      </div>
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

const LIVE = new Set(['in_progress', 'in-progress', 'ringing', 'initiating']);

function Unset() {
  return <span className="text-[var(--text-faint)]">Not set</span>;
}

/**
 * components/calls/calls-table.tsx with one change: a live row's Duration cell
 * carries a text-only "In progress" marker instead of "Not set". No Bar
 * Visualizer — the list has no audio signal to drive one, and a fake one
 * would animate a call the page cannot hear.
 */
function ProposedCallsTable({
  calls,
  selectedId,
  onSelect,
}: {
  calls: CallSummary[];
  selectedId: string | null;
  onSelect: (callId: string) => void;
}) {
  return (
    <div className="overflow-x-auto rounded-[var(--radius-lg)] border border-[var(--border)]">
      <table className="w-full text-[13px]">
        <thead>
          <tr className="border-b border-[var(--border)] bg-[var(--surface)] text-left text-[12px] text-[var(--text-muted)]">
            <th className="px-3.5 py-2 font-medium">When</th>
            <th className="px-3.5 py-2 font-medium">Number</th>
            <th className="px-3.5 py-2 font-medium">Agent</th>
            <th className="px-3.5 py-2 font-medium">Campaign</th>
            <th className="px-3.5 py-2 font-medium">Status</th>
            <th className="px-3.5 py-2 font-medium">Outcome</th>
            <th className="px-3.5 py-2 text-right font-medium">Duration</th>
            <th className="px-2 py-2 font-medium">
              <span className="sr-only">Open as a page</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {calls.map((call, index) => {
            const length = duration(call.durationSeconds);
            const when = call.startedAt ? relativeTime(call.startedAt) : null;
            const live = LIVE.has((call.status ?? '').toLowerCase());
            return (
              <tr
                key={call.id ?? `unidentified-${index}`}
                onClick={() => call.id && onSelect(call.id)}
                className={`border-b border-[var(--border)] last:border-0 hover:bg-[var(--surface)] ${
                  call.id ? 'cursor-pointer' : ''
                } ${call.id === selectedId ? 'bg-[var(--surface-hover)]' : ''}`}
              >
                <td className="px-3.5 py-2.5 whitespace-nowrap">
                  {call.id ? (
                    <button
                      type="button"
                      aria-label={`Open call ${when ?? ''} ${counterparty(call) ?? ''}`.trim()}
                      aria-current={call.id === selectedId ? 'true' : undefined}
                      onClick={(event) => {
                        event.stopPropagation();
                        onSelect(call.id!);
                      }}
                      className="rounded-[var(--radius)] text-left underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
                    >
                      {when ? <span title={absoluteTime(call.startedAt!)}>{when}</span> : 'Open'}
                    </button>
                  ) : when ? (
                    <span title={absoluteTime(call.startedAt!)}>{when}</span>
                  ) : (
                    <Unset />
                  )}
                </td>
                <td className="px-3.5 py-2.5 font-mono text-[12.5px] whitespace-nowrap">
                  {counterparty(call) ?? <Unset />}
                </td>
                <td className="px-3.5 py-2.5 text-[var(--text-muted)]">{call.agent?.name ?? <Unset />}</td>
                <td className="px-3.5 py-2.5 text-[var(--text-muted)]">{call.campaign?.name ?? <Unset />}</td>
                <td className="px-3.5 py-2.5">
                  <StatusPill status={call.status} />
                </td>
                <td className="px-3.5 py-2.5">
                  <StatusPill status={call.disposition} />
                </td>
                <td className="px-3.5 py-2.5 text-right tabular-nums whitespace-nowrap">
                  {live ? (
                    // The marker. Text, not a visualizer: the duration is
                    // unknown because the call is still running, and that is
                    // the fact worth stating in the cell that would hold it.
                    <span data-testid="in-progress-marker" className="text-[12px] font-medium text-[var(--accent)]">
                      In progress
                    </span>
                  ) : (
                    (length ?? <Unset />)
                  )}
                </td>
                <td className="px-2 py-2.5 text-right">
                  {call.id ? (
                    <Link
                      href={`/calls/${encodeURIComponent(call.id)}`}
                      aria-label={`Open call ${when ?? ''} ${counterparty(call) ?? ''} as a page`.replace(/\s+/g, ' ').trim()}
                      onClick={(event) => event.stopPropagation()}
                      className="inline-flex rounded-[var(--radius)] p-1 text-[var(--text-faint)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
                    >
                      <ExternalLink size={13} />
                    </Link>
                  ) : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/**
 * HeroUI Pagination over a set the backend does not count: the pages seen so
 * far are numbered, Next is gated by `hasMore`, and there is no last page to
 * jump to because there is no total to jump from.
 */
function ProposedPager({ page, hasMore, onPage }: { page: number; hasMore: boolean; onPage: (p: number) => void }) {
  const known = Array.from({ length: page }, (_, i) => i + 1);
  return (
    <div className="mt-4 flex items-center gap-3">
      <Pagination aria-label="Pages">
        <Pagination.Content>
          <Pagination.Item>
            <Pagination.Previous isDisabled={page === 1} onPress={() => onPage(page - 1)}>
              <Pagination.PreviousIcon />
              Previous
            </Pagination.Previous>
          </Pagination.Item>
          {known.map((n) => (
            <Pagination.Item key={n}>
              <Pagination.Link
                isActive={n === page}
                aria-label={`Page ${n}`}
                aria-current={n === page ? 'page' : undefined}
                onPress={() => onPage(n)}
              >
                {n}
              </Pagination.Link>
            </Pagination.Item>
          ))}
          {hasMore ? (
            <Pagination.Item>
              <Pagination.Ellipsis />
            </Pagination.Item>
          ) : null}
          <Pagination.Item>
            <Pagination.Next isDisabled={!hasMore} onPress={() => onPage(page + 1)}>
              Next
              <Pagination.NextIcon />
            </Pagination.Next>
          </Pagination.Item>
        </Pagination.Content>
      </Pagination>
    </div>
  );
}

function ProposedCalls() {
  const [filters, setFilters] = useState<CallFilterValues>({
    ...EMPTY_FILTERS,
    from: '2026-08-27',
    to: '2026-09-02',
  });
  const [selected, setSelected] = useState<string | null>(null);
  const [page, setPage] = useState(1);

  return (
    <div className="px-8 py-7">
      <CallsHeader />
      <ProposedFilters values={filters} onChange={setFilters} onClear={() => setFilters(EMPTY_FILTERS)} />
      <ProposedCallsTable calls={LAB_CALLS} selectedId={selected} onSelect={setSelected} />
      <ProposedPager page={page} hasMore={LAB_CALLS_PAGE.hasMore} onPage={setPage} />
    </div>
  );
}

// ---- page --------------------------------------------------------------------

export function CallsSurface() {
  return (
    <SurfacePage
      title="Surface: calls"
      note="The call list as shipped, then the same list with HeroUI's DateRangePicker, ComboBox and Pagination in place of the native date inputs, the campaign select and the Previous/Next pager. Eight fixture calls; nothing here reaches the backend."
    >
      <SurfaceFrame label="Current">
        <SurfaceShell pathname="/calls">
          <CurrentCalls />
        </SurfaceShell>
      </SurfaceFrame>
      <SurfaceDecisions
        components="CallFilters (native selects, two date inputs, two ComboFilters), CallsTable, StatusPill, Button pager — all as shipped."
        changes="Nothing; this is the reference."
        stays="Everything."
      />

      <SurfaceFrame label="Proposed">
        <SurfaceShell pathname="/calls">
          <ProposedCalls />
        </SurfaceShell>
      </SurfaceFrame>
      <SurfaceDecisions
        components="HeroUI DateRangePicker + RangeCalendar (replaces From/To), HeroUI ComboBox (campaign filter only), HeroUI Pagination (replaces the Button pager); CallsTable markup, StatusPill, ComboFilter unchanged."
        changes={
          <>
            One range field instead of two date inputs; the URL keeps <code>from</code>/<code>to</code> as plain days and
            the page still resolves them to local instants. The campaign select becomes a ComboBox because it has twelve
            options; the agent select has five and stays a native select. The pager becomes Pagination with numbered
            pages seen so far, an ellipsis while <code>hasMore</code>, and no last page — the backend does not count the
            set. The in-progress row carries a text-only &ldquo;In progress&rdquo; in the Duration cell (no Bar
            Visualizer: the list has no live audio signal, and a visualizer on static data would be decoration
            pretending to be a measurement).
          </>
        }
        stays="The table itself, its columns and density; Status and Outcome ComboFilters and their open vocabulary; the header copy; the empty, error and truncated states; row → panel and the open-as-page link."
      />

      <SurfaceFrame label="Empty state — unchanged in both">
        <div className="px-8 py-7">
          <EmptyState filtered={false} />
        </div>
      </SurfaceFrame>
    </SurfacePage>
  );
}
