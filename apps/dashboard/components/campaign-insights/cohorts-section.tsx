'use client';

import { useState, type ReactNode } from 'react';
import type { CampaignInsights, InsightCohortRow, InsightDayRow } from '@/lib/types';
import { dayLabel, fmt, fmtCredits, fmtPer, share } from './format';
import { ReportSection, Sub, TABLE_WRAP, TD, TH } from './report-section';

type View = 'cohort' | 'date';

const DURATIONS = ['≤30s', '30s–1m', '1–2m', '2–3m', '3m+'] as const;

/**
 * Section 3. The same leads read two ways: by the day they were uploaded
 * (each batch followed to today), and by the day calls were placed. The
 * toggle lives in the section rather than the URL — nobody links to it.
 */
export function CohortsSection({
  cohorts,
  days,
  bucketed,
}: {
  cohorts: CampaignInsights['cohorts'] | null;
  days: CampaignInsights['days'] | null;
  bucketed: boolean;
}) {
  const [view, setView] = useState<View>('cohort');
  const block = view === 'cohort' ? cohorts : days;

  return (
    <ReportSection
      id="cohorts"
      available={cohorts !== null || days !== null}
      sub={
        view === 'cohort'
          ? 'One row per upload day. Each batch is followed from enrollment to today, whichever days it was dialled.'
          : 'One row per day calls were placed, in the campaign’s own time zone. Fresh is a lead’s first-ever dial; old is a retry.'
      }
      right={
        <div role="group" aria-label="Table" className="inline-flex overflow-hidden rounded-[var(--radius)] border border-[var(--border-strong)]">
          {(['cohort', 'date'] as const).map((v, i) => (
            <button
              key={v}
              type="button"
              aria-pressed={view === v}
              onClick={() => setView(v)}
              className={`px-2.5 py-1 text-[12.5px] ${i ? 'border-l border-[var(--border-strong)]' : ''} ${
                view === v
                  ? 'bg-[var(--surface-hover)] font-medium text-[var(--text)]'
                  : 'bg-[var(--bg)] text-[var(--text-muted)] hover:text-[var(--text)]'
              }`}
            >
              {v === 'cohort' ? 'Cohort view' : 'Date view'}
            </button>
          ))}
        </div>
      }
    >
      {block === null ? (
        <p className="text-[13px] text-[var(--text-muted)]">Not available from this server yet</p>
      ) : view === 'cohort' ? (
        <CohortTable block={cohorts!} bucketed={bucketed} />
      ) : (
        <DateTable block={days!} bucketed={bucketed} />
      )}
    </ReportSection>
  );
}

function Head({ first, lead, bucketed }: { first: string; lead: ReactNode; bucketed: boolean }) {
  return (
    <thead>
      <tr>
        <th scope="col" rowSpan={2} className={TH}>
          {first}
        </th>
        {lead}
        <th scope="colgroup" colSpan={5} className={`${TH} border-l text-center`}>
          Connected calls by length
        </th>
        <th scope="col" rowSpan={2} className={`${TH} border-l text-right`}>
          WhatsApp sent
        </th>
        {bucketed ? (
          <>
            <th scope="col" rowSpan={2} className={`${TH} text-right`}>
              Won
            </th>
            <th scope="col" rowSpan={2} className={`${TH} text-right`}>
              Disqualified
            </th>
          </>
        ) : null}
        <th scope="col" rowSpan={2} className={`${TH} border-l text-right`}>
          Credits
        </th>
        {bucketed ? (
          <th scope="col" rowSpan={2} className={`${TH} text-right`}>
            Per won
          </th>
        ) : null}
      </tr>
      <tr>
        {DURATIONS.map((d, i) => (
          <th key={d} scope="col" className={`${TH} text-right ${i === 0 ? 'border-l' : ''}`}>
            {d}
          </th>
        ))}
      </tr>
    </thead>
  );
}

/** The columns every row shares, after its own leading ones. */
function Tail({
  row,
  base,
  bucketed,
  waBase,
}: {
  row: InsightCohortRow | InsightDayRow;
  /** What Won is a share of: leads for a cohort, leads dialled for a day. */
  base: number;
  waBase: number;
  bucketed: boolean;
}) {
  const durations = row.durations ?? [0, 0, 0, 0, 0];
  return (
    <>
      {durations.map((d, i) => (
        <td key={i} className={`${TD} text-right ${i === 0 ? 'border-l' : ''}`}>
          {fmt(d)}
        </td>
      ))}
      <td className={`${TD} border-l text-right text-[var(--accent)]`}>
        {fmt(row.whatsappSent)}
        <Sub>{share(row.whatsappSent, waBase)}</Sub>
      </td>
      {bucketed ? (
        <>
          <td className={`${TD} text-right font-semibold text-[var(--success)]`}>
            {fmt(row.won)}
            <Sub>{share(row.won, base)}</Sub>
          </td>
          <td className={`${TD} text-right text-[var(--danger)]`}>
            {fmt(row.disqualified)}
            <Sub>{share(row.disqualified, base)}</Sub>
          </td>
        </>
      ) : null}
      <td className={`${TD} border-l text-right`}>{fmtCredits(row.spendCredits)}</td>
      {bucketed ? <td className={`${TD} text-right`}>{fmtPer(row.perWonCredits)}</td> : null}
    </>
  );
}

const TABLE = 'w-full border-collapse text-[13px] tabular-nums [&_tbody_tr:last-child_td]:border-b-0';
const FOOT = '[&_td]:border-t-2 [&_td]:border-b-0 [&_td]:border-t-[var(--text)] [&_td]:bg-[var(--surface)] [&_td]:font-semibold';

function CohortTable({ block, bucketed }: { block: NonNullable<CampaignInsights['cohorts']>; bucketed: boolean }) {
  // Newest upload first; the imported history — calls that predate
  // enrollment — sits last, since it is no upload day at all.
  const rows = [...(block.rows ?? [])].sort((a, b) =>
    a.date === null ? 1 : b.date === null ? -1 : b.date.localeCompare(a.date),
  );

  const row = (r: InsightCohortRow, label: ReactNode) => (
    <>
      <th scope="row" className={`${TD} text-left font-normal`}>
        {label}
      </th>
      <td className={`${TD} text-right`}>{fmt(r.leads)}</td>
      <td className={`${TD} text-right`}>
        {fmt(r.dialled)}
        <Sub>{share(r.dialled, r.leads)}</Sub>
      </td>
      <td className={`${TD} text-right`}>
        {fmt(r.pickedUp)}
        <Sub>{share(r.pickedUp, r.dialled)}</Sub>
      </td>
      <Tail row={r} base={r.leads} waBase={r.pickedUp} bucketed={bucketed} />
    </>
  );

  return (
    <div className={TABLE_WRAP}>
      <table className={TABLE}>
        <Head
          first="Uploaded"
          bucketed={bucketed}
          lead={
            <>
              <th scope="col" rowSpan={2} className={`${TH} text-right`}>
                Leads
              </th>
              <th scope="col" rowSpan={2} className={`${TH} text-right`}>
                Dialled
              </th>
              <th scope="col" rowSpan={2} className={`${TH} text-right`}>
                Picked up
              </th>
            </>
          }
        />
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={20} className={`${TD} text-center text-[var(--text-muted)]`}>
                No leads uploaded yet.
              </td>
            </tr>
          ) : (
            rows.map((r) => (
              <tr key={r.date ?? 'imported'}>
                {row(
                  r,
                  r.date === null ? (
                    <span className="inline-flex items-center gap-1.5">
                      Imported history
                      <i className="rounded-full border border-dashed border-[var(--border-strong)] px-1.5 text-[10.5px] not-italic text-[var(--text-muted)]">
                        calls predate enrollment
                      </i>
                    </span>
                  ) : (
                    dayLabel(r.date)
                  ),
                )}
              </tr>
            ))
          )}
        </tbody>
        {block.totals ? (
          <tfoot className={FOOT}>
            <tr>{row(block.totals, 'Total')}</tr>
          </tfoot>
        ) : null}
      </table>
    </div>
  );
}

function DateTable({ block, bucketed }: { block: NonNullable<CampaignInsights['days']>; bucketed: boolean }) {
  const rows = block.rows ?? [];

  const row = (r: InsightDayRow, label: ReactNode) => (
    <>
      <th scope="row" className={`${TD} text-left font-normal`}>
        {label}
      </th>
      <td className={`${TD} text-right`}>{fmt(r.leadsDialled)}</td>
      <td className={`${TD} border-l text-right`}>{fmt(r.fresh)}</td>
      <td className={`${TD} text-right`}>{fmt(r.old)}</td>
      <td className={`${TD} border-l text-right`}>{fmt(r.attempts)}</td>
      <td className={`${TD} text-right`}>
        {fmt(r.pickedUp)}
        <Sub>{share(r.pickedUp, r.leadsDialled)}</Sub>
      </td>
      <Tail row={r} base={r.leadsDialled} waBase={r.pickedUp} bucketed={bucketed} />
    </>
  );

  return (
    <>
      <div className={TABLE_WRAP}>
        <table className={TABLE}>
          <Head
            first="Date"
            bucketed={bucketed}
            lead={
              <>
                <th scope="col" rowSpan={2} className={`${TH} text-right`}>
                  Leads dialled
                </th>
                <th scope="col" rowSpan={2} className={`${TH} border-l text-right`}>
                  Fresh
                </th>
                <th scope="col" rowSpan={2} className={`${TH} text-right`}>
                  Old
                </th>
                <th scope="col" rowSpan={2} className={`${TH} border-l text-right`}>
                  Attempts
                </th>
                <th scope="col" rowSpan={2} className={`${TH} text-right`}>
                  Picked up
                </th>
              </>
            }
          />
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={20} className={`${TD} text-center text-[var(--text-muted)]`}>
                  No calls placed yet.
                </td>
              </tr>
            ) : (
              rows.map((r) => <tr key={r.date}>{row(r, dayLabel(r.date))}</tr>)
            )}
          </tbody>
          {block.totals ? (
            <tfoot className={FOOT}>
              <tr>{row(block.totals, 'Total')}</tr>
            </tfoot>
          ) : null}
        </table>
      </div>
      <p className="mt-2.5 text-[12px] text-[var(--text-muted)]">
        Fresh means that day was the lead’s first dial in its whole history, not just the first inside
        this table’s dates. Days with no dials are left out; the table covers the last 60 that had any.
      </p>
    </>
  );
}
