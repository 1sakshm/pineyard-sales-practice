'use client';

import { type ComponentProps, useMemo, useState } from 'react';
import { type DateValue } from '@internationalized/date';
import {
  DateField,
  DateRangePicker,
  Label,
  Pagination,
  RangeCalendar,
} from '@heroui/react';
import BillingPage from '@/app/(dash)/settings/billing/page';
import { BalanceCard } from '@/app/(dash)/settings/billing/balance-card';
import { PlanCard } from '@/app/(dash)/settings/billing/plan-card';
import { UpcomingCharges } from '@/app/(dash)/settings/billing/upcoming-charges';
import { TYPES } from '@/app/(dash)/settings/billing/transactions-table';
import { TypeBadge } from '@/app/(dash)/settings/billing/type-badge';
import { Button } from '@/components/ui/primitives';
import { absoluteTime, billedDuration, relativeTime } from '@/lib/format';
import { creditUnits, signedCredits } from '@/lib/credits';
import type { LedgerRow } from '@/lib/types';
import {
  BILLING,
  DecisionList,
  LEDGER,
  LabFrame,
  LabGroup,
  LabHeader,
  NUMBERS,
  PLAN,
  useLabFetch,
} from './ops-fixtures';

/**
 * Lab: billing, ADMIN and MEMBER, Current beside Proposed. Dev only.
 *
 * Proposed swaps two controls in the transaction history — the From / To
 * date inputs for one DateRangePicker, the Previous / Next pair for
 * Pagination — and nothing else. The balance, the upcoming charges and the
 * plan are the shipped cards. The MEMBER view is the shipped gate, rendered
 * again under Proposed so it is on record that it gains no control.
 */

const HEADERS = ['Date', 'Type', 'Amount', 'Call', 'Reference'];
const PAGE_SIZE = 25;
const FIELD =
  'h-9 rounded-[var(--radius)] border border-[var(--border-control)] bg-[var(--bg)] px-2.5 text-[13px]';

type Segment = ComponentProps<typeof DateField.Segment>['segment'];
const renderSegment = (segment: Segment) => <DateField.Segment segment={segment} />;

function Call({ call }: { call?: LedgerRow['call'] }) {
  if (!call) return <span className="text-[var(--text-faint)]">—</span>;
  const phrase = billedDuration(call.duration_secs, call.billed_secs);
  if (phrase === null) return <span className="text-[var(--text-faint)]">Not recorded</span>;
  return <span className="tabular-nums whitespace-nowrap">{phrase}</span>;
}

function Reference({ row }: { row: LedgerRow }) {
  if (row.note || row.reference) {
    return (
      <>
        {row.note ? <span>{row.note}</span> : null}
        {row.reference ? (
          <span className={`block text-[12px] text-[var(--text-faint)] ${row.note ? 'mt-0.5' : ''}`}>
            {row.reference}
          </span>
        ) : null}
      </>
    );
  }
  if (row.phone_number) return <span className="tabular-nums">{row.phone_number.did}</span>;
  return <span className="text-[var(--text-faint)]">—</span>;
}

const iso = (d: DateValue) => d.toString().slice(0, 10);

/** The transaction section with the two swaps; rows and cells as shipped. */
function ProposedHistory() {
  const [type, setType] = useState('');
  const [range, setRange] = useState<{ start: DateValue; end: DateValue } | null>(null);
  const [page, setPage] = useState(1);

  const rows = useMemo(
    () =>
      LEDGER.filter(
        (row) =>
          (!type || row.type === type) &&
          (!range || (row.created_at.slice(0, 10) >= iso(range.start) && row.created_at.slice(0, 10) <= iso(range.end))),
      ),
    [type, range],
  );
  const total = rows.length;
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const current = Math.min(page, pageCount);
  const items = rows.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);
  const first = items.length === 0 ? 0 : (current - 1) * PAGE_SIZE + 1;
  const last = items.length === 0 ? 0 : first + items.length - 1;
  const filtered = Boolean(type || range);

  return (
    <section aria-labelledby="lab-history-heading">
      <h2 id="lab-history-heading" className="mb-2 text-[13.5px] font-semibold">
        Transactions
      </h2>

      <div className="mb-3 flex flex-wrap items-end gap-3">
        <div>
          <label htmlFor="lab-filter-type" className="mb-1 block text-[12px] font-medium text-[var(--text-muted)]">
            Type
          </label>
          {/* Stays native: six options. */}
          <select
            id="lab-filter-type"
            className={FIELD}
            value={type}
            onChange={(event) => {
              setType(event.target.value);
              setPage(1);
            }}
          >
            {TYPES.map(({ value, label }) => (
              <option key={value || 'all'} value={value}>
                {label}
              </option>
            ))}
          </select>
        </div>

        {/* The swap: one range picker where From and To were. A backwards
            range is unreachable by construction, which is what the `min` /
            `max` pair on the two inputs was for. */}
        <DateRangePicker
          value={range}
          onChange={(next) => {
            setRange(next);
            setPage(1);
          }}
        >
          <Label>Dates (UTC days)</Label>
          <DateField.Group>
            <DateField.Input slot="start" data-testid="history-from">
              {renderSegment}
            </DateField.Input>
            <DateRangePicker.RangeSeparator>–</DateRangePicker.RangeSeparator>
            <DateField.Input slot="end" data-testid="history-to">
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
            </RangeCalendar>
          </DateRangePicker.Popover>
        </DateRangePicker>

        {filtered ? (
          <Button
            variant="ghost"
            onClick={() => {
              setType('');
              setRange(null);
              setPage(1);
            }}
          >
            Clear filters
          </Button>
        ) : null}
      </div>

      {items.length === 0 ? (
        <div className="rounded-[var(--radius-lg)] border border-[var(--border)] px-5 py-8 text-center">
          <p className="text-[13.5px] font-medium">No transactions</p>
          <p className="mx-auto mt-1 max-w-[52ch] text-[13px] text-[var(--text-muted)]">
            Nothing matches these filters. Clear them to see the full history.
          </p>
        </div>
      ) : (
        <>
          <div className="overflow-x-auto rounded-[var(--radius-lg)] border border-[var(--border)]">
            <table className="w-full min-w-[790px] text-left">
              <caption className="sr-only">Credit transactions for this workspace, newest first.</caption>
              <thead>
                <tr className="border-b border-[var(--border)] bg-[var(--surface)]">
                  {HEADERS.map((header) => (
                    <th
                      key={header}
                      scope="col"
                      className="px-3.5 py-2 text-[11.5px] font-medium uppercase tracking-[0.06em] text-[var(--text-faint)]"
                    >
                      {header}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {items.map((row) => (
                  <tr key={row.id} className="border-b border-[var(--border)] last:border-b-0 hover:bg-[var(--surface)]">
                    <td className="px-3.5 py-2.5 text-[13px] whitespace-nowrap text-[var(--text-muted)]">
                      <time dateTime={row.created_at} title={absoluteTime(row.created_at)} aria-label={absoluteTime(row.created_at)}>
                        {relativeTime(row.created_at)}
                      </time>
                    </td>
                    <td className="px-3.5 py-2.5">
                      <TypeBadge type={row.type} amount={row.amount} />
                    </td>
                    <td
                      className={`px-3.5 py-2.5 text-[13.5px] font-medium tabular-nums whitespace-nowrap ${
                        creditUnits(row.amount) > BigInt(0) ? 'text-[var(--success)]' : ''
                      }`}
                    >
                      {signedCredits(row.amount)}
                    </td>
                    <td className="px-3.5 py-2.5 text-[13px] text-[var(--text-muted)]">
                      <Call call={row.call} />
                    </td>
                    <td className="px-3.5 py-2.5 text-[13px] text-[var(--text-muted)]">
                      <Reference row={row} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* The swap: Pagination where Previous / Next sat; the readout stays. */}
          <div className="mt-3 flex items-center justify-between gap-3">
            <p aria-live="polite" className="text-[12.5px] text-[var(--text-muted)]">
              Showing {first}–{last} of {total}
            </p>
            <Pagination aria-label="Transaction pages">
              <Pagination.Content>
                <Pagination.Item>
                  <Pagination.Previous isDisabled={current === 1} onPress={() => setPage((p) => Math.max(1, p - 1))}>
                    <Pagination.PreviousIcon />
                    Previous
                  </Pagination.Previous>
                </Pagination.Item>
                {Array.from({ length: pageCount }, (_, i) => i + 1).map((n) => (
                  <Pagination.Item key={n}>
                    <Pagination.Link
                      isActive={n === current}
                      aria-label={`Page ${n}`}
                      aria-current={n === current ? 'page' : undefined}
                      onPress={() => setPage(n)}
                    >
                      {n}
                    </Pagination.Link>
                  </Pagination.Item>
                ))}
                <Pagination.Item>
                  <Pagination.Next
                    isDisabled={current === pageCount}
                    onPress={() => setPage((p) => Math.min(pageCount, p + 1))}
                  >
                    Next
                    <Pagination.NextIcon />
                  </Pagination.Next>
                </Pagination.Item>
              </Pagination.Content>
            </Pagination>
          </div>
        </>
      )}

      <p className="mt-3 max-w-[70ch] text-[12.5px] text-[var(--text-faint)]">
        This history covers charges made by this workspace and credits added to the owner’s
        account. It does not include activity in the owner’s other workspaces, so it will not
        always add up to the balance above.
      </p>
    </section>
  );
}

function ProposedBilling() {
  return (
    <div className="px-8 py-7">
      <header className="mb-6">
        <h1 className="text-[17px] font-semibold tracking-[-0.01em]">Billing</h1>
        <p className="mt-1 max-w-[62ch] text-[13px] text-[var(--text-muted)]">
          Credits pay for the phone numbers this workspace rents. They are added by the Pineyard
          team — there is nothing to buy here.
        </p>
      </header>
      <div className="flex flex-col gap-7">
        <BalanceCard balance={BILLING.balance} loading={false} error={null} onRetry={() => {}} />
        <UpcomingCharges numbers={NUMBERS} upcoming={BILLING.upcoming} loading={false} error={null} />
        <PlanCard plan={PLAN} loading={false} error={null} onRetry={() => {}} />
        <ProposedHistory />
      </div>
    </div>
  );
}

export function BillingSurface() {
  useLabFetch();

  return (
    <div className="px-8 py-7">
      <LabHeader
        title="Surface: billing"
        note="ADMIN-gated. The shipped page for an ADMIN and for a MEMBER, then the history with a DateRangePicker and Pagination. The balance and projection come from fixtures."
      />

      <LabGroup title="Current" note="app/(dash)/settings/billing/page.tsx as shipped. Thirty fixture transactions, so the history has two pages." />

      <LabFrame label="Current — ADMIN" pathname="/settings/billing">
        <BillingPage />
      </LabFrame>
      <LabFrame label="Current — MEMBER (gated; the sidebar hides the link)" pathname="/settings/billing" role="MEMBER">
        <BillingPage />
      </LabFrame>

      <LabGroup title="Proposed" note="Two swaps in the transaction history. Nothing new for a MEMBER." />

      <LabFrame label="Proposed — ADMIN: DateRangePicker and Pagination in the history" pathname="/settings/billing">
        <ProposedBilling />
      </LabFrame>
      <LabFrame label="Proposed — MEMBER: unchanged, still read-only" pathname="/settings/billing" role="MEMBER">
        <BillingPage />
      </LabFrame>

      <DecisionList
        used={[
          'HeroUI DateRangePicker with RangeCalendar for the history’s date filter.',
          'HeroUI Pagination for the history’s pages.',
          'BalanceCard, UpcomingCharges, PlanCard and TypeBadge — the shipped components.',
        ]}
        changes={[
          'From / To date inputs become one range picker; the "backwards range" guard the two inputs needed (min / max on each other) is inherent to the control.',
          'Previous / Next become numbered Pagination. The "Showing x–y of N" readout stays beside it.',
          'The filters still belong in the URL when built (type, from, to, page); the lab holds them in state.',
        ]}
        stays={[
          'The balance card, the upcoming-charges projection and its shortfall line, the plan card — untouched.',
          'The type select (six options) stays native.',
          'The "Date filters are UTC days" fact moves into the picker’s label rather than a separate line.',
          'MEMBER: the gate copy and nothing else. No control is added to a read-only surface, and the sidebar still hides Billing for a MEMBER.',
          'No purchase control — credits are granted by the Pineyard team.',
        ]}
      />
    </div>
  );
}
