'use client';

import { Fragment, useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import type { CallLogDetail, CallLogRow, WhatsappStatus } from '@/lib/types';
import { StatusPill } from '@/components/ui/status-pill';
import { Button, Spinner } from '@/components/ui/primitives';
import { TierBadge } from '@/components/campaigns/tier-badge';
import { DispositionBadge } from '@/components/campaigns/disposition-badge';
import { CallLogDetailPanel } from '@/components/call-log/call-log-detail-panel';
import { duration } from '@/lib/format';

/**
 * The Calls log as a table: one row per dial or inbound call, newest first,
 * each opening in place onto its summary, recording and transcript.
 *
 * **Fixed layout, fixed widths.** The page polls, and an auto-sized table
 * re-measures its columns on every refresh — a new row with a longer business
 * name would shove every column sideways under the reader's eye. Widths are
 * set once in the `colgroup`; a long value truncates with an ellipsis and
 * keeps its full text in `title`.
 *
 * **Status and Outcome are separate columns.** Status is this platform's dial
 * state; the outcome is what the call reported. A voicemail is a *completed*
 * dial, so a table showing Status alone reads every voicemail as a finished
 * call — the rule the attempts feed already holds.
 *
 * **The row is the control.** A click, Enter or Space anywhere on it opens
 * the detail, and `aria-expanded` says which state it is in. A link or button
 * inside the row is its own control and never also toggles the row.
 *
 * The detail is fetched by the page, not here, so a poll that re-renders this
 * table with fresh rows never re-requests what an open row already shows.
 */

/** A row's detail as the page holds it: asked for once, then kept. */
export type DetailState =
  | { status: 'loading' }
  | { status: 'error' }
  | {
      status: 'ready';
      detail: CallLogDetail;
      /** Read while the call was still in flight: no transcript or summary
       *  yet, so it is read again once the listing shows the call ended. */
      live?: boolean;
    };

/** Statuses under which a call has not finished; its length is not known yet. */
const IN_FLIGHT = new Set(['queued', 'initiating', 'ringing', 'in_progress', 'in-progress']);

export function isInFlight(status: string | null | undefined): boolean {
  return IN_FLIGHT.has((status ?? '').toLowerCase());
}

const WHEN = new Intl.DateTimeFormat(undefined, {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
});

/** "28 Sep, 15:30" in the reader's own zone, or null for an unreadable stamp. */
export function whenLabel(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const at = new Date(iso);
  return Number.isFinite(at.getTime()) ? WHEN.format(at) : null;
}

function Dash() {
  return <span className="text-[var(--text-faint)]">–</span>;
}

/** Text that may be longer than its column: truncated, whole in the tooltip. */
function Clip({ value, className = '' }: { value: string | null | undefined; className?: string }) {
  const text = value?.trim();
  if (!text) return <Dash />;
  return (
    <span title={text} className={`block truncate ${className}`}>
      {text}
    </span>
  );
}

function WhatsappCell({ status }: { status: WhatsappStatus | null | undefined }) {
  if (status === 'sent') {
    return <span className="text-[11.5px] font-medium text-[var(--success)]">✓ Sent</span>;
  }
  if (status === 'skipped') return <span className="text-[11.5px] text-[var(--text-faint)]">Skipped</span>;
  if (status === 'failed') return <span className="text-[11.5px] text-[var(--danger)]">Failed</span>;
  return <Dash />;
}

/** The fixed widths, in column order. They sum past the minimum table width on purpose. */
const COLUMNS: { label: ReactNode; width: number; align?: 'right' }[] = [
  { label: '#', width: 44 },
  { label: 'When', width: 132 },
  { label: 'Contact', width: 150 },
  { label: 'Business', width: 150 },
  { label: 'City', width: 100 },
  { label: 'Attempt', width: 72, align: 'right' },
  { label: 'Duration', width: 88, align: 'right' },
  { label: 'Status', width: 110 },
  // Wide enough for the longest outcome label, "Hung up before speaking".
  { label: 'Outcome', width: 172 },
  { label: 'Bucket', width: 106 },
  { label: 'WhatsApp', width: 88 },
  { label: <span className="sr-only">Details</span>, width: 32 },
];

/** The scroller's visible width, kept current as the window resizes. */
function useVisibleWidth(ref: { current: HTMLElement | null }): number | null {
  const [width, setWidth] = useState<number | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => setWidth(el.clientWidth || null);
    read();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(read);
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return width;
}

/** True when the event started on a control inside the row rather than on the row. */
function fromInnerControl(event: MouseEvent<HTMLElement> | KeyboardEvent<HTMLElement>): boolean {
  const target = event.target as HTMLElement | null;
  const control = target?.closest('a, button, input, select, textarea, [role="button"]');
  return Boolean(control && control !== event.currentTarget && event.currentTarget.contains(control));
}

export function CallLogTable({
  workspaceId,
  rows,
  firstIndex,
  expanded,
  details,
  onToggle,
  onRetryDetail,
  busy = false,
}: {
  workspaceId: string;
  rows: CallLogRow[];
  /** The 1-based number of the first row on this page. */
  firstIndex: number;
  expanded: ReadonlySet<string>;
  details: Readonly<Record<string, DetailState | undefined>>;
  onToggle: (id: string) => void;
  onRetryDetail: (id: string) => void;
  /** A newer page is on its way; the rows stay, dimmed, until it lands. */
  busy?: boolean;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const visibleWidth = useVisibleWidth(scroller);
  return (
    <div
      ref={scroller}
      aria-busy={busy || undefined}
      className={`overflow-x-auto rounded-[var(--radius-lg)] border border-[var(--border)] transition-opacity ${
        busy ? 'opacity-60' : ''
      }`}
    >
      <table className="w-full min-w-[1188px] table-fixed border-collapse text-[13px]">
        <colgroup>
          {COLUMNS.map((column, i) => (
            <col key={i} style={{ width: column.width }} />
          ))}
        </colgroup>
        <thead>
          <tr className="border-b border-[var(--border)] bg-[var(--surface)] text-left text-[12px] text-[var(--text-muted)]">
            {COLUMNS.map((column, i) => (
              <th
                key={i}
                scope="col"
                className={`px-3 py-2 font-medium ${column.align === 'right' ? 'text-right' : ''}`}
              >
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => {
            const open = expanded.has(row.id);
            const detailId = `call-log-detail-${i}`;
            const fields = row.fields ?? null;
            const when = whenLabel(row.startedAt);
            const live = isInFlight(row.status);

            const toggle = () => onToggle(row.id);

            return (
              <Fragment key={row.id}>
                <tr
                  tabIndex={0}
                  aria-expanded={open}
                  aria-controls={open ? detailId : undefined}
                  onClick={(event) => {
                    if (fromInnerControl(event)) return;
                    toggle();
                  }}
                  onKeyDown={(event) => {
                    if (event.key !== 'Enter' && event.key !== ' ') return;
                    if (fromInnerControl(event)) return;
                    event.preventDefault();
                    toggle();
                  }}
                  className={`group cursor-pointer border-b border-[var(--border)] outline-none last:border-0 hover:bg-[var(--surface)] focus-visible:bg-[var(--surface)] focus-visible:shadow-[inset_2px_0_0_var(--accent)] ${
                    open ? 'border-transparent bg-[var(--surface)]' : ''
                  }`}
                >
                  <td className="px-3 py-2.5 tabular-nums text-[var(--text-faint)]">{firstIndex + i}</td>
                  <td className="px-3 py-2.5 whitespace-nowrap tabular-nums">
                    {when ? <span title={row.startedAt ?? undefined}>{when}</span> : <Dash />}
                  </td>
                  <td className="px-3 py-2.5">
                    {fields?.name?.trim() ? (
                      <Clip value={fields.name} />
                    ) : (
                      <Clip value={row.phone} className="font-mono text-[12px]" />
                    )}
                  </td>
                  <td className="px-3 py-2.5">
                    <Clip value={fields?.business} />
                  </td>
                  <td className="px-3 py-2.5">
                    <Clip value={fields?.city} />
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums">
                    {row.attemptOrdinal != null ? row.attemptOrdinal : <Dash />}
                  </td>
                  <td className="px-3 py-2.5 text-right whitespace-nowrap tabular-nums">
                    {live ? (
                      <span className="text-[12px] font-medium text-[var(--accent)]">In progress</span>
                    ) : duration(row.durationSecs ?? null) ? (
                      duration(row.durationSecs ?? null)
                    ) : (
                      <Dash />
                    )}
                  </td>
                  <td className="overflow-hidden px-3 py-2.5">
                    {row.status ? <StatusPill status={row.status} /> : <Dash />}
                  </td>
                  <td className="overflow-hidden px-3 py-2.5">
                    {/* Nothing reported yet is a dash here: the column is too
                        narrow for a sentence, and the detail says it in words. */}
                    {row.disposition?.trim() ? <DispositionBadge disposition={row.disposition} /> : <Dash />}
                  </td>
                  <td className="overflow-hidden px-3 py-2.5">
                    <TierBadge tier={row.tier ?? null} />
                  </td>
                  <td className="px-3 py-2.5 whitespace-nowrap">
                    <WhatsappCell status={row.whatsapp} />
                  </td>
                  <td className="px-2 py-2.5 text-[var(--text-faint)]">
                    <ChevronRight
                      size={14}
                      aria-hidden
                      className={`transition-transform duration-150 motion-reduce:transition-none ${
                        open ? 'rotate-90 text-[var(--text)]' : 'group-hover:text-[var(--text-muted)]'
                      }`}
                    />
                  </td>
                </tr>

                {open ? (
                  <tr id={detailId} className="border-b border-[var(--border)] bg-[var(--surface)] last:border-0">
                    <td colSpan={COLUMNS.length} className="px-0 pt-1 pb-4">
                      {/* Pinned to the visible part of the scroller: the cell is
                          as wide as the whole table, so on a screen narrower
                          than the columns the transcript's caller side and its
                          copy button would sit past the right edge. */}
                      <div
                        className="sticky left-0 px-3.5"
                        style={visibleWidth ? { width: visibleWidth } : undefined}
                      >
                        <RowDetail
                          workspaceId={workspaceId}
                          row={row}
                          state={details[row.id]}
                          onRetry={() => onRetryDetail(row.id)}
                        />
                      </div>
                    </td>
                  </tr>
                ) : null}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function RowDetail({
  workspaceId,
  row,
  state,
  onRetry,
}: {
  workspaceId: string;
  row: CallLogRow;
  state: DetailState | undefined;
  onRetry: () => void;
}) {
  const length = duration(row.durationSecs ?? null);
  const inbound = row.direction === 'inbound';

  return (
    <section
      aria-label={`Call detail${row.fields?.name ? ` for ${row.fields.name}` : ''}`}
      className="grid gap-4 md:grid-cols-[250px_minmax(0,1fr)]"
    >
      <dl className="grid grid-cols-[96px_minmax(0,1fr)] content-start gap-x-2.5 gap-y-1.5 text-[12.5px]">
        <Fact label="Phone">
          {row.phone ? <span className="font-mono text-[12px]">{row.phone}</span> : <Dash />}
        </Fact>
        <Fact label="Category">{row.fields?.category?.trim() || <Dash />}</Fact>
        <Fact label="Attempt">
          {inbound ? (
            'Inbound call'
          ) : row.attemptOrdinal != null ? (
            <span className="tabular-nums">{row.attemptOrdinal}</span>
          ) : (
            <Dash />
          )}
        </Fact>
        <Fact label="Duration">
          {isInFlight(row.status) ? 'In progress' : length ? <span className="tabular-nums">{length}</span> : <Dash />}
        </Fact>
        <Fact label="Status">{row.status ? <StatusPill status={row.status} /> : <Dash />}</Fact>
        <Fact label="Outcome">
          {row.disposition?.trim() ? (
            <DispositionBadge disposition={row.disposition} />
          ) : (
            <span className="text-[var(--text-faint)]">
              {isInFlight(row.status) ? 'Not known until the call ends' : 'Not reported'}
            </span>
          )}
        </Fact>
        {row.tier ? (
          <Fact label="Bucket">
            <TierBadge tier={row.tier} />
          </Fact>
        ) : null}
        <Fact label="Campaign">
          {row.campaign?.id ? (
            <Link
              href={`/campaigns/${encodeURIComponent(row.campaign.id)}`}
              onClick={(event) => event.stopPropagation()}
              className="text-[var(--accent)] hover:underline"
            >
              {row.campaign.name || 'Open campaign'}
            </Link>
          ) : (
            <Dash />
          )}
        </Fact>
        {row.agent?.name ? <Fact label="Agent">{row.agent.name}</Fact> : null}
      </dl>

      <div className="min-w-0">
        {!state || state.status === 'loading' ? (
          <p className="flex items-center gap-2 py-2 text-[12.5px] text-[var(--text-muted)]" role="status">
            <Spinner />
            Loading call detail…
          </p>
        ) : state.status === 'error' ? (
          <div className="flex flex-wrap items-center gap-3 py-1">
            <p role="alert" className="text-[12.5px] text-[var(--danger)]">
              The call detail didn&rsquo;t load.
            </p>
            <Button
              className="h-8 px-2.5 text-[12.5px]"
              onClick={(event) => {
                event.stopPropagation();
                onRetry();
              }}
            >
              Try again
            </Button>
          </div>
        ) : (
          <CallLogDetailPanel workspaceId={workspaceId} detail={state.detail} />
        )}
      </div>
    </section>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-[var(--text-faint)]">{label}</dt>
      <dd className="m-0 min-w-0 [overflow-wrap:anywhere]">{children}</dd>
    </>
  );
}
