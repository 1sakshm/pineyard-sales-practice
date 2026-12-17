'use client';

import { useId, useState } from 'react';
import type { CampaignInsights, InsightSegmentRow, InsightSegmentTable } from '@/lib/types';
import { fmt, share } from './format';
import { PENDING, ReportSection, Sub, TABLE_WRAP, TD, TH, ViewError, type ViewFailure } from './report-section';

type Segments = NonNullable<CampaignInsights['segments']>;

/**
 * Section 4. Who converts, grouped by two lead fields the reader picks. The
 * backend folds everything past the six largest groups into one Other row;
 * that row opens in place to show what it folded, so a long tail is one click
 * away rather than hidden.
 */
export function SegmentsSection({
  segments,
  bucketed,
  fieldA,
  fieldB,
  onPickA,
  onPickB,
  pending = false,
  failure = null,
}: {
  segments: Segments | null;
  bucketed: boolean;
  /** What the reader picked, ahead of the server's echo of it; null = never picked. */
  fieldA: string | null;
  fieldB: string | null;
  onPickA: (field: string) => void;
  onPickB: (field: string) => void;
  /** The tables on screen are for the previous fields; the new ones are being read. */
  pending?: boolean;
  /** The read for the fields now picked failed. The pickers stay, the tables do not. */
  failure?: ViewFailure | null;
}) {
  return (
    <ReportSection
      id="segments"
      available={segments !== null}
      busy={pending}
      sub="Grouped by lead fields. Values are normalised before counting; the six largest groups show and the rest fold into Other."
    >
      {segments && failure ? (
        <div className="mb-3.5">
          <ViewError failure={failure} />
        </div>
      ) : null}
      {segments ? (
        <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-2">
          <SegmentBlock
            label="First grouping field"
            table={segments.a}
            picked={fieldA}
            fields={segments.availableFields ?? []}
            bucketed={bucketed}
            onPick={onPickA}
            pending={pending}
            failed={failure !== null}
          />
          <SegmentBlock
            label="Second grouping field"
            table={segments.b}
            picked={fieldB}
            fields={segments.availableFields ?? []}
            bucketed={bucketed}
            onPick={onPickB}
            pending={pending}
            failed={failure !== null}
          />
        </div>
      ) : null}
    </ReportSection>
  );
}

function SegmentBlock({
  label,
  table,
  picked,
  fields,
  bucketed,
  onPick,
  pending,
  failed,
}: {
  label: string;
  table: InsightSegmentTable | null;
  picked: string | null;
  fields: string[];
  bucketed: boolean;
  onPick: (field: string) => void;
  pending: boolean;
  failed: boolean;
}) {
  const current = picked ?? table?.field ?? '';
  const options = current && !fields.includes(current) ? [current, ...fields] : fields;

  return (
    <div className="min-w-0">
      <p className="mb-2 flex items-center gap-2 text-[12.5px] font-semibold">
        By
        <select
          aria-label={label}
          value={current}
          onChange={(e) => onPick(e.target.value)}
          disabled={options.length === 0}
          className="h-[26px] max-w-full rounded-[6px] border border-[var(--border-control)] bg-[var(--bg)] px-1.5 text-[12px] font-normal"
        >
          {current === '' ? <option value="">Choose a field</option> : null}
          {options.map((f) => (
            <option key={f} value={f}>
              {f}
            </option>
          ))}
        </select>
      </p>
      {failed ? null : table ? (
        <div className={pending ? PENDING : undefined}>
          <SegmentTable table={table} bucketed={bucketed} />
        </div>
      ) : (
        <p className="rounded-[var(--radius)] border border-dashed border-[var(--border-strong)] px-3 py-4 text-center text-[12.5px] text-[var(--text-muted)]">
          No field to group by. Map lead fields in the campaign’s Insights settings.
        </p>
      )}
    </div>
  );
}

function SegmentTable({ table, bucketed }: { table: InsightSegmentTable; bucketed: boolean }) {
  const [open, setOpen] = useState(false);
  const breakdownId = useId();
  const rows = table.rows ?? [];
  const other = table.other ?? null;

  const cells = (r: InsightSegmentRow) => (
    <>
      <td className={`${TD} text-right`}>{fmt(r.leads)}</td>
      <td className={`${TD} text-right`}>
        {fmt(r.reached)}
        <Sub>{share(r.reached, r.leads)}</Sub>
      </td>
      {bucketed ? (
        <td className={`${TD} text-right font-semibold text-[var(--success)]`}>
          {fmt(r.won)}
          <Sub>{share(r.won, r.reached)}</Sub>
          <span
            aria-hidden
            className="ml-2 inline-block h-1.5 w-16 overflow-hidden rounded-full bg-[var(--chart-track)] align-middle"
          >
            <span
              className="block h-full bg-[var(--success)]"
              style={{ width: `${r.reached > 0 ? Math.min(100, (r.won / r.reached) * 100) : 0}%` }}
            />
          </span>
        </td>
      ) : null}
    </>
  );

  const toggle = () => setOpen((v) => !v);

  return (
    <div className={TABLE_WRAP}>
      <table className="w-full border-collapse text-[13px] tabular-nums [&_tbody_tr:last-child_td]:border-b-0 [&_tbody_tr:last-child_th]:border-b-0">
        <thead>
          <tr>
            <th scope="col" className={TH}>
              {table.field || 'Segment'}
            </th>
            <th scope="col" className={`${TH} text-right`}>
              Leads
            </th>
            <th scope="col" className={`${TH} text-right`}>
              Reached
            </th>
            {bucketed ? (
              <th scope="col" className={`${TH} text-right`}>
                Won
              </th>
            ) : null}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && !other ? (
            <tr>
              <td colSpan={4} className={`${TD} text-center text-[var(--text-muted)]`}>
                No values recorded for this field yet.
              </td>
            </tr>
          ) : null}
          {rows.map((r) => (
            <tr key={r.name}>
              <th scope="row" className={`${TD} max-w-[220px] truncate text-left font-normal`} title={r.name}>
                {r.name}
              </th>
              {cells(r)}
            </tr>
          ))}
          {/* The row is clickable for a pointer; the button inside it is
              what a keyboard and a screen reader reach, so the row keeps its
              cells readable as a row of the table. A click on the button
              bubbles to the row, which does the one toggle. */}
          {other ? (
            <tr onClick={toggle} className="cursor-pointer hover:bg-[var(--surface)]">
              <th scope="row" className={`${TD} text-left font-normal`}>
                <button
                  type="button"
                  aria-expanded={open}
                  aria-controls={breakdownId}
                  className="inline-flex items-center rounded-[4px] text-left"
                >
                  <span
                    aria-hidden
                    className={`mr-1 inline-block w-3 text-[var(--text-faint)] transition-transform motion-reduce:transition-none ${
                      open ? 'rotate-90' : ''
                    }`}
                  >
                    ▸
                  </span>
                  Other ({fmt(other.breakdown?.length ?? 0)} types)
                </button>
              </th>
              {cells(other)}
            </tr>
          ) : null}
        </tbody>
        {/* Its own body, so the button has one element to point at. */}
        {other ? (
          <tbody id={breakdownId} hidden={!open}>
            {open
              ? (other.breakdown ?? []).map((r) => (
                  <tr key={`other-${r.name}`} className="bg-[var(--surface)] text-[12px]">
                    <th scope="row" className={`${TD} max-w-[220px] truncate pl-7 text-left font-normal`} title={r.name}>
                      {r.name}
                    </th>
                    {cells(r)}
                  </tr>
                ))
              : null}
          </tbody>
        ) : null}
      </table>
    </div>
  );
}
