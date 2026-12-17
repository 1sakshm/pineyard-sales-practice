'use client';

import { Fragment, type KeyboardEvent, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import type { InsightTier, LeadRow, WhatsappStatus } from '@/lib/types';
import { duration } from '@/lib/format';
import { LeadDetailView, type LeadDetailState } from './lead-detail';
import { whatsappLine, whatsappWord } from './format';

/**
 * One row per lead. Fixed layout, because the page is scanned down a column
 * — "which of these businesses are in Pune" — and columns that change width
 * as a page of results arrives move the thing the eye was following.
 *
 * A row opens in place on click, Enter or Space. The detail is fetched by the
 * page, once per lead, and only when a row is first opened.
 */

const COLUMNS = 11;

function Faint({ children = '–' }: { children?: ReactNode }) {
  return <span className="text-[var(--text-faint)]">{children}</span>;
}

/** Sent, skipped and failed each say so in words; colour only reinforces. */
function WhatsappCell({ message }: { message: LeadRow['whatsapp'] }) {
  if (!message) return <Faint />;
  const tone: Record<WhatsappStatus, string> = {
    sent: 'font-medium text-[var(--success)]',
    skipped: 'text-[var(--text-faint)]',
    failed: 'font-medium text-[var(--danger)]',
  };
  return (
    <span
      title={whatsappLine(message) ?? undefined}
      className={`text-[11.5px] ${tone[message.status] ?? 'text-[var(--text-muted)]'}`}
    >
      {message.status === 'sent' ? `✓ ${whatsappWord('sent')}` : whatsappWord(message.status)}
    </span>
  );
}

function Cell({ value }: { value: string | null | undefined }) {
  return value ? <span title={value}>{value}</span> : <Faint />;
}

export function LeadsTable({
  workspaceId,
  rows,
  offset,
  tiers,
  expanded,
  details,
  panelId,
  labelledBy,
  onToggle,
  onRetry,
  busy,
}: {
  workspaceId: string;
  rows: LeadRow[];
  /** How many leads precede this page, for the # column. */
  offset: number;
  tiers: readonly Pick<InsightTier, 'key'>[];
  expanded: ReadonlySet<string>;
  details: Readonly<Record<string, LeadDetailState>>;
  panelId: string;
  labelledBy?: string;
  onToggle: (id: string) => void;
  onRetry: (id: string) => void;
  busy: boolean;
}) {
  const onKeyDown = (event: KeyboardEvent<HTMLTableRowElement>, id: string) => {
    if (event.target !== event.currentTarget) return;
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    onToggle(id);
  };

  return (
    <div
      id={panelId}
      role="tabpanel"
      aria-labelledby={labelledBy}
      aria-busy={busy || undefined}
      className={`overflow-x-auto rounded-[var(--radius-lg)] border border-[var(--border)] transition-opacity ${
        busy ? 'opacity-60' : ''
      }`}
    >
      <table className="w-full min-w-[1060px] table-fixed text-[13px]">
        <colgroup>
          <col className="w-[44px]" />
          <col className="w-[160px]" />
          <col className="w-[170px]" />
          <col className="w-[100px]" />
          <col className="w-[120px]" />
          <col className="w-[110px]" />
          <col className="w-[80px]" />
          <col className="w-[76px]" />
          <col className="w-[88px]" />
          <col className="w-[160px]" />
          <col className="w-[36px]" />
        </colgroup>
        <thead>
          <tr className="border-b border-[var(--border)] bg-[var(--surface)] text-left text-[12px] text-[var(--text-muted)]">
            <th className="px-3 py-2 font-medium">#</th>
            <th className="px-3 py-2 font-medium">Contact</th>
            <th className="px-3 py-2 font-medium">Business</th>
            <th className="px-3 py-2 font-medium">City</th>
            <th className="px-3 py-2 font-medium">Category</th>
            <th className="px-3 py-2 font-medium">Volume</th>
            <th className="px-3 py-2 text-right font-medium">Longest</th>
            <th className="px-3 py-2 text-right font-medium">Attempts</th>
            <th className="px-3 py-2 font-medium">WhatsApp</th>
            <th className="px-3 py-2 font-medium">Campaign</th>
            <th className="px-2 py-2">
              <span className="sr-only">Details</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => {
            const open = expanded.has(row.id);
            const fields = row.fields ?? {};
            const longest = duration(row.longestCallSecs ?? null);
            const detailId = `lead-detail-${row.id}`;

            return (
              <Fragment key={row.id}>
                <tr
                  tabIndex={0}
                  aria-expanded={open}
                  aria-controls={open ? detailId : undefined}
                  onClick={() => onToggle(row.id)}
                  onKeyDown={(event) => onKeyDown(event, row.id)}
                  className={`cursor-pointer border-b border-[var(--border)] last:border-0 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--accent)] [&>td]:overflow-hidden [&>td]:text-ellipsis [&>td]:whitespace-nowrap ${
                    open
                      ? 'border-b-transparent bg-[var(--surface)]'
                      : 'hover:bg-[var(--surface)]'
                  }`}
                >
                  <td className="px-3 py-2.5 text-[12px] tabular-nums text-[var(--text-faint)]">
                    {offset + index + 1}
                  </td>
                  <td className="px-3 py-2">
                    <span className="block truncate" title={fields.name ?? undefined}>
                      {fields.name ?? row.phone ?? <Faint>Unnamed</Faint>}
                    </span>
                    {fields.name && row.phone ? (
                      <span className="block truncate font-mono text-[11px] text-[var(--text-faint)]">
                        {row.phone}
                      </span>
                    ) : null}
                  </td>
                  <td className="px-3 py-2.5">
                    <Cell value={fields.business} />
                  </td>
                  <td className="px-3 py-2.5">
                    <Cell value={fields.city} />
                  </td>
                  <td className="px-3 py-2.5">
                    <Cell value={fields.category} />
                  </td>
                  <td className="px-3 py-2.5">
                    <Cell value={fields.volume} />
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{longest ?? <Faint />}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">
                    {row.attempts ?? <Faint />}
                  </td>
                  <td className="px-3 py-2.5">
                    <WhatsappCell message={row.whatsapp} />
                  </td>
                  <td className="px-3 py-2.5 text-[var(--text-muted)]">
                    <Cell value={row.campaign?.name} />
                  </td>
                  <td className="px-2 py-2.5 text-right">
                    <ChevronRight
                      aria-hidden
                      size={14}
                      className={`inline text-[var(--text-faint)] transition-transform motion-reduce:transition-none ${
                        open ? 'rotate-90' : ''
                      }`}
                    />
                  </td>
                </tr>
                {open ? (
                  <tr id={detailId} className="border-b border-[var(--border)] last:border-0">
                    <td colSpan={COLUMNS} className="bg-[var(--surface)] px-3.5 pb-4 pt-1">
                      <LeadDetailView
                        workspaceId={workspaceId}
                        row={row}
                        tiers={tiers}
                        state={details[row.id]}
                        onRetry={() => onRetry(row.id)}
                      />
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
