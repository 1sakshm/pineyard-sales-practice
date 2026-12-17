'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { CircleCheck, Clock, Coins, PhoneCall, Percent } from 'lucide-react';
import { fromDate, getLocalTimeZone, toCalendarDate, type DateValue } from '@internationalized/date';
import { BarChart } from '@/components/analytics/bar-chart';
import { CampaignFilter } from '@/components/analytics/campaign-filter';
import { Donut } from '@/components/analytics/donut';
import { RangePicker } from '@/components/analytics/range-picker';
import { StatTile } from '@/components/analytics/stat-tile';
import { ExportButton } from '@/components/analytics/export-button';
import { changeBetween, type Delta } from '@/components/analytics/delta-pill';
import { formatShare, share, slotColor } from '@/lib/analytics-palette';
import {
  DEFAULT_DAYS,
  PRESETS,
  previousLabel,
  rangeSummary,
  resolveRange,
  type LocalRange,
  type PresetDays,
} from '@/lib/analytics-range';
import type { WorkspaceAnalytics } from '@/lib/types';
import { LAB_ANALYTICS, LAB_ANALYTICS_PRIOR, LAB_CAMPAIGNS } from './calls-fixtures';
import { LabDateRangePicker, SurfaceDecisions, SurfaceFrame, SurfacePage, SurfaceShell } from './calls';

/**
 * Surface lab: analytics. "Current" is app/(dash)/analytics/page.tsx from its
 * real parts — RangePicker (7/30/90 presets + the resolved window in words),
 * CampaignFilter, ExportButton, StatTile, BarChart, Donut and the two tables —
 * over a fixture payload. "Proposed" changes the date control only: the
 * presets stay as quick picks and a HeroUI DateRangePicker sits beside them
 * for a custom window. The series is bucketed by day (the payload's `bucket`)
 * and that does not change. There is no compare-period control on this page —
 * the delta pills compare against the window before, implicitly — so there is
 * no second picker.
 */

const percent = (rate: number): string => `${Math.round(rate * 100)}%`;

function duration(seconds: number | null): string | null {
  if (seconds === null) return null;
  const whole = Math.round(seconds);
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const s = whole % 60;
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m`;
  if (m > 0) return `${m}m ${String(s).padStart(2, '0')}s`;
  return `${s}s`;
}

function creditsValue(raw: string | null | undefined): number | null {
  if (raw === null || raw === undefined) return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

const OUTCOME_LABEL: Record<string, string> = {
  answered: 'Answered',
  voicemail: 'Voicemail',
  no_answer: 'No answer',
  busy: 'Busy',
  failed: 'Failed',
  abandoned: 'Outcome unknown',
  other: 'Other',
};

const OUTCOME_ORDER = ['answered', 'voicemail', 'no_answer', 'busy', 'failed', 'abandoned', 'other'] as const;

const outcomeColor = (outcome: string): string => {
  const index = OUTCOME_ORDER.indexOf(outcome as (typeof OUTCOME_ORDER)[number]);
  return slotColor(index === -1 ? OUTCOME_ORDER.length : index);
};

function AnalyticsHeader() {
  return (
    <header className="mb-5">
      <h1 className="text-[17px] font-semibold tracking-[-0.01em]">Analytics</h1>
      <p className="mt-1 text-[13px] text-[var(--text-muted)]">
        What this workspace&rsquo;s calls came to. Read-only — nothing on this page places a call.
      </p>
    </header>
  );
}

/** The filter console's shell: one row, above everything. */
function Console({ children, range, selected }: { children: React.ReactNode; range: LocalRange; selected: string[] }) {
  return (
    <div className="mb-5 flex flex-wrap items-start justify-between gap-3 rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] px-3.5 py-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5">{children}</div>
      {/* Renders as shipped; it fetches only when pressed. */}
      <ExportButton
        workspaceId="ws_lab"
        range={range}
        campaignId={selected.length === 1 ? selected[0] : undefined}
        note={selected.length > 1 ? 'Covers every call in this range, not only the campaigns filtered above.' : undefined}
      />
    </div>
  );
}

/** Everything under the console, from the page, over the fixture payload. */
function Body({ data, prior, days, selected }: { data: WorkspaceAnalytics; prior: WorkspaceAnalytics; days: PresetDays; selected: string[] }) {
  const totals = data.totals;
  const metered = data.metered === true;
  const filtered = data.scope === 'campaigns';
  const against = previousLabel(days);
  const delta = (current: number | null, previous: number | null): Delta | null => ({
    percent: changeBetween(current, previous),
    comparedTo: against,
  });

  const outcomeSegments = data.outcomes.map((entry) => ({
    id: entry.outcome,
    label: OUTCOME_LABEL[entry.outcome] ?? entry.outcome,
    count: entry.count,
    color: outcomeColor(entry.outcome),
  }));

  return (
    <>
      <div className="mb-5 grid grid-cols-2 gap-px overflow-hidden rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--border)] md:grid-cols-3 lg:grid-cols-5">
        <StatTile label="Calls" icon={PhoneCall} accent="var(--chart-1)" value={totals.calls.toLocaleString()} delta={delta(totals.calls, prior.totals.calls)} />
        <StatTile
          label="Connected"
          icon={CircleCheck}
          accent="var(--chart-3)"
          value={totals.connected.toLocaleString()}
          note={`${formatShare(share(totals.connected, totals.calls))} of calls`}
          delta={delta(totals.connected, prior.totals.connected)}
        />
        <StatTile
          label="Answer rate"
          icon={Percent}
          accent="var(--chart-6)"
          value={totals.answerRate === null ? null : percent(totals.answerRate)}
          note={totals.answerRate === null ? 'No calls to measure' : `${totals.connected.toLocaleString()} of ${totals.calls.toLocaleString()} calls`}
          delta={delta(totals.answerRate, prior.totals.answerRate)}
        />
        <StatTile
          label="Average duration"
          icon={Clock}
          accent="var(--chart-2)"
          value={duration(totals.avgDurationSecs)}
          note={totals.avgDurationSecs === null ? 'No calls with a recorded length' : `${duration(totals.totalDurationSecs)} in total`}
          deltaTone="neutral"
          delta={delta(totals.avgDurationSecs, prior.totals.avgDurationSecs)}
        />
        <StatTile
          label="Credits spent"
          icon={Coins}
          accent="var(--chart-4)"
          value={metered ? totals.creditsSpent : null}
          note={!metered ? 'Not billed on this deployment' : totals.creditsSpent === null ? 'No charges in this range' : undefined}
          deltaTone="neutral"
          delta={metered ? delta(creditsValue(totals.creditsSpent), creditsValue(prior.totals.creditsSpent)) : null}
        />
      </div>

      {!filtered && data.sources && data.sources.otherCalls > 0 ? (
        <p className="mb-5 text-[12.5px] text-[var(--text-faint)]">
          {data.sources.campaignCalls.toLocaleString()} campaign calls, recorded as they happen, and{' '}
          {data.sources.otherCalls.toLocaleString()} other calls, which sync periodically and may lag by a few minutes.
        </p>
      ) : null}

      {totals.unresolved !== undefined && totals.unresolved > 0 ? (
        <p className="mb-5 text-[12.5px] text-[var(--text-faint)]">
          {totals.unresolved.toLocaleString()} of these calls have no outcome we can read — the platform never reported
          one, or reported a value this dashboard does not recognise. They are counted in the totals above.
        </p>
      ) : null}

      <section className="mb-5 rounded-[var(--radius-lg)] border border-[var(--border)] px-4 py-4">
        <h2 className="text-[13px] font-medium">Calls per day</h2>
        <p className="mb-3 mt-0.5 text-[11.5px] text-[var(--text-faint)]">
          Each bar is a day&rsquo;s calls; the filled part is the ones that connected.
        </p>
        <BarChart points={data.series} label="Calls per day" />
        <p className="mt-2 text-[11.5px] text-[var(--text-faint)]">
          Days are {data.timezone} days, so a call late in the evening may fall on the next bar.
        </p>
      </section>

      <section className="mb-5 rounded-[var(--radius-lg)] border border-[var(--border)] px-4 py-4">
        <h2 className="mb-3 text-[13px] font-medium">Outcomes</h2>
        <Donut segments={outcomeSegments} total={totals.calls} centerLabel="calls" title="How these calls landed" legend={false} />
        <div className="mt-4 overflow-hidden rounded-[var(--radius)] border border-[var(--border)]">
          <table className="w-full text-[13px]">
            <thead>
              <tr className="border-b border-[var(--border)] bg-[var(--surface)] text-left text-[11px] uppercase tracking-[0.06em] text-[var(--text-faint)]">
                <th scope="col" className="px-3.5 py-2 font-medium">Outcome</th>
                <th scope="col" className="px-3.5 py-2 text-right font-medium">Calls</th>
                <th scope="col" className="px-3.5 py-2 text-right font-medium">Share</th>
              </tr>
            </thead>
            <tbody>
              {outcomeSegments.map((segment) => (
                <tr key={segment.id} className="border-b border-[var(--border)] last:border-0">
                  <td className="px-3.5 py-2">
                    <span className="flex items-center gap-2">
                      <span aria-hidden className="h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ background: segment.color }} />
                      {segment.label}
                    </span>
                  </td>
                  <td className="px-3.5 py-2 text-right tabular-nums">{segment.count.toLocaleString()}</td>
                  <td className="px-3.5 py-2 text-right tabular-nums text-[var(--text-faint)]">
                    {formatShare(share(segment.count, totals.calls))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section>
        <h2 className="mb-2 text-[13px] font-medium">Campaigns</h2>
        <div className="overflow-hidden rounded-[var(--radius-lg)] border border-[var(--border)]">
          <table className="w-full text-[13px]">
            <thead>
              <tr className="border-b border-[var(--border)] bg-[var(--surface)] text-left text-[11px] uppercase tracking-[0.06em] text-[var(--text-faint)]">
                <th scope="col" className="px-4 py-2 font-medium">Campaign</th>
                <th scope="col" className="px-4 py-2 text-right font-medium">Calls</th>
                <th scope="col" className="px-4 py-2 font-medium">Connected</th>
                <th scope="col" className="px-4 py-2 text-right font-medium">Answer rate</th>
                <th scope="col" className="px-4 py-2 text-right font-medium">Credits</th>
              </tr>
            </thead>
            <tbody>
              {data.campaigns.map((campaign) => (
                <tr key={campaign.id} className="border-b border-[var(--border)] last:border-0">
                  <td className="px-4 py-2.5">
                    <Link href={`/campaigns/${campaign.id}`} onClick={(e) => e.preventDefault()} className="text-[var(--accent)] hover:underline">
                      {campaign.name}
                    </Link>
                  </td>
                  <td className="px-4 py-2.5 text-right tabular-nums">{campaign.calls.toLocaleString()}</td>
                  <td className="w-[160px] px-4 py-2.5">
                    <span className="flex items-center gap-2">
                      <span className="h-1.5 w-[70px] shrink-0 overflow-hidden rounded-full bg-[var(--chart-track)]">
                        <span
                          className="block h-full rounded-full bg-[var(--chart-1)]"
                          style={{ width: `${share(campaign.connected, campaign.calls) ?? 0}%` }}
                        />
                      </span>
                      <span className="tabular-nums text-[var(--text-muted)]">{campaign.connected.toLocaleString()}</span>
                    </span>
                  </td>
                  <td className="px-4 py-2.5 text-right tabular-nums">
                    {campaign.answerRate === null ? '—' : percent(campaign.answerRate)}
                  </td>
                  <td className="px-4 py-2.5 text-right tabular-nums text-[var(--text-faint)]">
                    {metered ? (campaign.creditsSpent ?? '—') : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {selected.length === 1 ? (
        <p className="mt-4 text-[12.5px] text-[var(--text-faint)]">
          Lead buckets are per-campaign.{' '}
          <Link href={`/campaigns/${selected[0]}`} onClick={(e) => e.preventDefault()} className="text-[var(--accent)] hover:underline">
            See how this campaign&rsquo;s leads sorted
          </Link>
          .
        </p>
      ) : null}
    </>
  );
}

const FILTER_CAMPAIGNS = LAB_CAMPAIGNS.map((c) => ({ id: c.id, name: c.name }));

// ---- current -----------------------------------------------------------------

function CurrentAnalytics() {
  const [days, setDays] = useState<PresetDays>(DEFAULT_DAYS);
  const [selected, setSelected] = useState<string[]>([]);
  const range = useMemo(() => resolveRange(days), [days]);

  return (
    <div className="px-8 py-7">
      <AnalyticsHeader />
      <Console range={range} selected={selected}>
        <RangePicker days={days} range={range} onChange={setDays} />
        <CampaignFilter campaigns={FILTER_CAMPAIGNS} selected={selected} onChange={setSelected} />
      </Console>
      <Body data={LAB_ANALYTICS} prior={LAB_ANALYTICS_PRIOR} days={days} selected={selected} />
    </div>
  );
}

// ---- proposed ----------------------------------------------------------------

type Range = { start: DateValue; end: DateValue };

/** Calendar days, not instants: the field shows dates and no time segments. */
const toRange = (r: LocalRange): Range => {
  const tz = getLocalTimeZone();
  return { start: toCalendarDate(fromDate(r.from, tz)), end: toCalendarDate(fromDate(r.to, tz)) };
};

/** Back to the page's LocalRange: local midnight to the last millisecond of the end day. */
const toLocal = (r: Range): LocalRange => {
  const tz = getLocalTimeZone();
  const from = r.start.toDate(tz);
  const end = r.end.toDate(tz);
  return { from, to: new Date(end.getFullYear(), end.getMonth(), end.getDate(), 23, 59, 59, 999) };
};

/**
 * The presets kept as quick picks, the HeroUI range field beside them for a
 * custom window, and the resolved window in words as before. A preset sets
 * the field; editing the field clears the preset highlight.
 */
function ProposedRangeControl({
  days,
  range,
  onPreset,
  onRange,
}: {
  days: PresetDays | null;
  range: Range;
  onPreset: (days: PresetDays) => void;
  onRange: (next: Range | null) => void;
}) {
  const summary = rangeSummary(toLocal(range));
  return (
    <div className="flex flex-wrap items-end gap-3">
      <div role="radiogroup" aria-label="Date range presets" className="inline-flex rounded-[var(--radius)] border border-[var(--border-control)] p-0.5">
        {PRESETS.map((preset) => {
          const active = preset === days;
          return (
            <button
              key={preset}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => onPreset(preset)}
              className={`h-7 rounded-[5px] px-2.5 text-[12.5px] transition-colors ${
                active
                  ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                  : 'text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]'
              }`}
            >
              {preset} days
            </button>
          );
        })}
      </div>
      <LabDateRangePicker id="analytics-range" label="Window" value={range} onChange={onRange} />
      <p className="pb-2 text-[12.5px] text-[var(--text-faint)]">{summary}</p>
    </div>
  );
}

function ProposedAnalytics() {
  const [days, setDays] = useState<PresetDays | null>(DEFAULT_DAYS);
  const [range, setRange] = useState<Range>(() => toRange(resolveRange(DEFAULT_DAYS)));
  const [selected, setSelected] = useState<string[]>([]);
  const local = useMemo<LocalRange>(() => toLocal(range), [range]);

  return (
    <div className="px-8 py-7">
      <AnalyticsHeader />
      <Console range={local} selected={selected}>
        <ProposedRangeControl
          days={days}
          range={range}
          onPreset={(next) => {
            setDays(next);
            setRange(toRange(resolveRange(next)));
          }}
          onRange={(next) => {
            if (!next) return;
            setDays(null);
            setRange(next);
          }}
        />
        <CampaignFilter campaigns={FILTER_CAMPAIGNS} selected={selected} onChange={setSelected} />
      </Console>
      <Body data={LAB_ANALYTICS} prior={LAB_ANALYTICS_PRIOR} days={days ?? DEFAULT_DAYS} selected={selected} />
    </div>
  );
}

// ---- page --------------------------------------------------------------------

export function AnalyticsSurface() {
  return (
    <SurfacePage
      title="Surface: analytics"
      note="The analytics page as shipped over a thirty-day fixture series, then the same page with only the date control changed: the 7 / 30 / 90 presets stay, and a HeroUI DateRangePicker beside them opens a custom window. Charts, tables and the day bucket do not move."
    >
      <SurfaceFrame label="Current">
        <SurfaceShell pathname="/analytics">
          <CurrentAnalytics />
        </SurfaceShell>
      </SurfaceFrame>
      <SurfaceDecisions
        components="RangePicker (7/30/90 radiogroup + resolved window), CampaignFilter, ExportButton, StatTile ×5 with DeltaPill, BarChart, Donut + outcome table, campaigns table — all as shipped."
        changes="Nothing; this is the reference."
        stays="Everything."
      />

      <SurfaceFrame label="Proposed">
        <SurfaceShell pathname="/analytics">
          <ProposedAnalytics />
        </SurfaceShell>
      </SurfaceFrame>
      <SurfaceDecisions
        components="HeroUI DateRangePicker + RangeCalendar for the window; the preset radiogroup kept as quick picks; everything else unchanged."
        changes={
          <>
            Only the date control. A preset fills the range field; editing the field clears the preset highlight and the
            summary line follows the field. The URL would carry <code>from</code>/<code>to</code> as plain days alongside
            the existing <code>days</code>, resolved to local instants as today. No compare-period control exists on this
            page — the delta pills compare against the previous window implicitly — so there is no second picker.
          </>
        }
        stays="The stat tiles and their deltas, the day bucket and its UTC note, the bar chart, the donut and its table, the campaigns table, the campaign filter, the export button, and every empty / coverage / freshness sentence. Nothing else changes."
      />
    </SurfacePage>
  );
}
