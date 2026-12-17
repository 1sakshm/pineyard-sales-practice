import type { CampaignInsights, InsightTier, InsightTierCount } from '@/lib/types';
import { tierColors, UNBUCKETED_COLOR } from '@/lib/campaigns/tiers';
import { fmt, fmtPct, hourLabel, mmss, rate } from './format';
import { PENDING, ReportSection, ViewError, type ViewFailure } from './report-section';

type Retry = NonNullable<CampaignInsights['retry']>;
type Rung = Retry['ladder'][number];
type Hour = Retry['hourly'][number];

/**
 * Section 6. When leads are first reached — by attempt and by hour — which is
 * what a retry ladder and a dialling window are tuned on. The category picker
 * scopes this section only, and lives in the tab's query so a change refetches.
 */
export function RetrySection({
  retry,
  tiers,
  bucketed,
  timezone,
  category,
  onPickCategory,
  pending = false,
  failure = null,
}: {
  retry: Retry | null;
  tiers: readonly InsightTier[];
  bucketed: boolean;
  timezone: string | null;
  /** What the reader picked, ahead of the server's echo of it; null = never picked. */
  category: string | null;
  onPickCategory: (category: string) => void;
  /** The figures on screen are for the previous category; the new one is being read. */
  pending?: boolean;
  /** The read for the category now picked failed. */
  failure?: ViewFailure | null;
}) {
  const categories = retry?.categories ?? [];
  const current = category ?? retry?.category ?? '';
  const options = current && !categories.includes(current) ? [current, ...categories] : categories;

  return (
    <ReportSection
      id="retry"
      available={retry !== null}
      busy={pending}
      sub="Attempt numbers are counted from each lead’s own dials in order, not read from a stored field."
      right={
        options.length > 0 ? (
          <select
            aria-label="Category"
            value={current}
            onChange={(e) => onPickCategory(e.target.value)}
            className="h-8 rounded-[var(--radius)] border border-[var(--border-control)] bg-[var(--bg)] px-2 text-[12.5px]"
          >
            <option value="">All categories</option>
            {options.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        ) : null
      }
    >
      {failure ? (
        <ViewError failure={failure} />
      ) : retry ? (
        <div className={pending ? PENDING : undefined}>
          <h3 className="mb-2 text-[12.5px] font-semibold">When leads were first reached</h3>
          <Ladder rungs={retry.ladder ?? []} tiers={tiers} bucketed={bucketed} />
          <h3 className="mb-2 mt-6 text-[12.5px] font-semibold">
            By hour of day{timezone ? ` (${timezone})` : ''}
          </h3>
          <HourGrid hours={retry.hourly ?? []} tiers={tiers} bucketed={bucketed} />
        </div>
      ) : null}
    </ReportSection>
  );
}

const countOf = (list: InsightTierCount[] | undefined, key: string) =>
  list?.find((c) => c.key === key)?.count ?? 0;

function Ladder({ rungs, tiers, bucketed }: { rungs: Rung[]; tiers: readonly InsightTier[]; bucketed: boolean }) {
  if (rungs.length === 0) {
    return <p className="text-[13px] text-[var(--text-muted)]">Nobody has been reached yet.</p>;
  }

  const colors = tierColors(tiers);
  const max = Math.max(...rungs.map((r) => r.firstReached), 0);
  // Bottom to top: unbucketed at the foot, the top tier on the crown — the
  // column reads upward toward the outcome that matters most.
  const stack = bucketed ? [...tiers].reverse() : [];

  return (
    <>
      <div className="grid max-w-[620px] grid-cols-5 items-end gap-3.5">
        {rungs.map((r) => {
          const height = max > 0 ? (r.firstReached / max) * 100 : 0;
          const parts = stack
            .map((t) => ({ label: t.name, count: countOf(r.byTier, t.key), fill: colors.get(t.key)!.fill }))
            .filter((p) => p.count > 0);
          const unbucketed = bucketed ? r.unbucketed : r.firstReached;
          const described = [
            `Attempt ${r.attempt}: ${fmt(r.firstReached)} leads first reached`,
            ...(bucketed ? [...parts].reverse().map((p) => `${fmt(p.count)} ${p.label}`) : []),
            ...(bucketed && r.unbucketed > 0 ? [`${fmt(r.unbucketed)} with no bucket yet`] : []),
            `${fmtPct(r.cumulativePct)} cumulative`,
          ].join(', ');

          return (
            <div key={r.attempt} className="flex flex-col items-center gap-1.5">
              <div
                role="img"
                aria-label={described}
                className="flex h-40 w-11 flex-col-reverse overflow-hidden rounded-t-[6px] rounded-b-[2px] bg-[var(--chart-track)]"
              >
                <div className="flex w-full flex-col-reverse" style={{ height: `${height}%` }}>
                  {unbucketed > 0 ? (
                    <span
                      className="block w-full"
                      style={{
                        height: `${r.firstReached > 0 ? (unbucketed / r.firstReached) * 100 : 0}%`,
                        background: bucketed ? UNBUCKETED_COLOR.fill : 'var(--accent)',
                      }}
                    />
                  ) : null}
                  {parts.map((p) => (
                    <span
                      key={p.label}
                      className="block w-full"
                      style={{ height: `${(p.count / r.firstReached) * 100}%`, background: p.fill }}
                    />
                  ))}
                </div>
              </div>
              <span className="text-[17px] font-semibold leading-none tabular-nums">{fmt(r.firstReached)}</span>
              <span className="text-[11.5px] text-[var(--text-muted)]">Attempt {r.attempt}</span>
              <span className="text-[11.5px] font-semibold tabular-nums text-[var(--accent)]">
                {fmtPct(r.cumulativePct)} cumulative
              </span>
            </div>
          );
        })}
      </div>
      {bucketed ? (
        <ul className="mt-3 flex flex-wrap gap-x-3.5 gap-y-1.5 text-[12px] text-[var(--text-muted)]">
          {tiers.map((t) => (
            <li key={t.key} className="inline-flex items-center gap-1.5">
              <i aria-hidden className="inline-block h-[9px] w-[9px] rounded-[2px]" style={{ background: colors.get(t.key)!.fill }} />
              {t.name}
            </li>
          ))}
          <li className="inline-flex items-center gap-1.5">
            <i aria-hidden className="inline-block h-[9px] w-[9px] rounded-[2px]" style={{ background: UNBUCKETED_COLOR.fill }} />
            Reached, no bucket yet
          </li>
        </ul>
      ) : null}
    </>
  );
}

/**
 * A heat cell: the colour mixed into the page at the cell's share of its
 * row's peak, so the eye finds the peak hour without reading a number — and
 * the number is still printed, because shade is not a value.
 *
 * The mix is capped so the ink stays `--text` at every step: white on the
 * amber and grey tier fills falls well short of AA, and a heat grid whose
 * hottest cell is its least legible has its priorities backwards. The peak
 * is set in bold instead.
 */
const HEAT_FLOOR = 0.08;
const HEAT_CEIL = 0.6;

function Cell({ value, frac, color, title }: { value: string; frac: number; color: string; title: string }) {
  const f = Math.max(0, Math.min(1, Number.isFinite(frac) ? frac : 0));
  const mix = HEAT_FLOOR + f * (HEAT_CEIL - HEAT_FLOOR);
  return (
    <td
      title={title}
      className={`h-[30px] min-w-[54px] rounded-[4px] px-1 text-center text-[11.5px] tabular-nums text-[var(--text)] ${
        f === 1 ? 'font-semibold' : ''
      }`}
      style={{ background: `color-mix(in srgb, ${color} ${Math.round(mix * 100)}%, var(--bg))` }}
    >
      {value}
    </td>
  );
}

function Plain({ children }: { children: string }) {
  return (
    <td className="h-[30px] min-w-[54px] rounded-[4px] bg-[var(--surface)] px-1 text-center text-[11.5px] tabular-nums">
      {children}
    </td>
  );
}

function RowHead({ label, swatch }: { label: string; swatch?: string }) {
  return (
    <th scope="row" className="whitespace-nowrap pr-2 text-left text-[12px] font-normal text-[var(--text-muted)]">
      <span className="inline-flex items-center gap-1.5">
        {swatch ? <i aria-hidden className="inline-block h-2 w-2 rounded-[2px]" style={{ background: swatch }} /> : null}
        {label}
      </span>
    </th>
  );
}

function HourGrid({ hours, tiers, bucketed }: { hours: Hour[]; tiers: readonly InsightTier[]; bucketed: boolean }) {
  if (hours.length === 0) {
    return <p className="text-[13px] text-[var(--text-muted)]">No dials placed yet.</p>;
  }

  const sorted = [...hours].sort((a, b) => a.hour - b.hour);
  const colors = tierColors(tiers);
  const bestRate = Math.max(...sorted.map((h) => h.pickupRate ?? 0), 0);
  const busiest = sorted.reduce((a, b) => (b.dials > a.dials ? b : a));

  return (
    <>
      <div className="overflow-x-auto">
        <table
          aria-label="Dials, pickups and outcomes by hour of day"
          className="border-separate border-spacing-0.5 tabular-nums"
        >
          <thead>
            <tr>
              <td />
              {sorted.map((h) => (
                <th key={h.hour} scope="col" className="pb-1 text-center text-[11px] font-normal text-[var(--text-faint)]">
                  {hourLabel(h.hour)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr>
              <RowHead label="Dials" />
              {sorted.map((h) => (
                <Plain key={h.hour}>{fmt(h.dials)}</Plain>
              ))}
            </tr>
            <tr>
              <RowHead label="Picked up" swatch="var(--accent)" />
              {sorted.map((h) => (
                <Cell
                  key={h.hour}
                  value={rate(h.pickupRate)}
                  frac={bestRate > 0 ? (h.pickupRate ?? 0) / bestRate : 0}
                  color="var(--accent)"
                  title={`${hourLabel(h.hour)} · ${fmt(h.pickedUp)} of ${fmt(h.dials)} picked up`}
                />
              ))}
            </tr>
            {bucketed
              ? tiers.map((t) => {
                  const peak = Math.max(...sorted.map((h) => countOf(h.byTier, t.key)), 0);
                  const fill = colors.get(t.key)!.fill;
                  return (
                    <tr key={t.key}>
                      <RowHead label={t.name} swatch={fill} />
                      {sorted.map((h) => {
                        const n = countOf(h.byTier, t.key);
                        return (
                          <Cell
                            key={h.hour}
                            value={fmt(n)}
                            frac={peak > 0 ? n / peak : 0}
                            color={fill}
                            title={`${hourLabel(h.hour)} · ${fmt(n)} ${t.name}`}
                          />
                        );
                      })}
                    </tr>
                  );
                })
              : null}
            <tr>
              <RowHead label="Avg call length" />
              {sorted.map((h) => (
                <Plain key={h.hour}>{mmss(h.avgConnectedSecs)}</Plain>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
      <p className="mt-2.5 text-[12px] text-[var(--text-muted)]">
        Picked up is shaded against the best hour for pickup.
        {bucketed
          ? ' Each bucket row is shaded against its own peak hour, so a row answers when that outcome is most common.'
          : ''}{' '}
        Hours with no dials are left out. Busiest hour: {hourLabel(busiest.hour)}, with {fmt(busiest.dials)} dials.
      </p>
    </>
  );
}
