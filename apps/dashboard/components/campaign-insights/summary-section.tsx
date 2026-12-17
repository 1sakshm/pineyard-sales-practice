import Link from 'next/link';
import type { CampaignInsights, InsightTier } from '@/lib/types';
import { tierColors } from '@/lib/campaigns/tiers';
import { fmt, fmtCredits, fmtPer, share } from './format';
import { ReportSection } from './report-section';

type Kpis = NonNullable<CampaignInsights['kpis']>;

/**
 * Section 1. Every lead counted once, at its best-ever bucket — which is not
 * what the Overview chips count (the latest reached call), so the subtitle
 * says which reading this is.
 */
export function SummarySection({
  kpis,
  tiers,
  bucketed,
  uploadDays,
  importedHistory,
  campaignId,
  canEdit,
}: {
  kpis: Kpis | null;
  tiers: readonly InsightTier[];
  /** False when the campaign has no lead-bucket key: every tier figure is meaningless. */
  bucketed: boolean;
  /** Dated cohort rows, for the Leads caption. Null when the cohorts block is absent. */
  uploadDays: number | null;
  importedHistory: boolean;
  campaignId: string;
  /** ADMIN. Only an admin is pointed at Settings: a MEMBER cannot change it. */
  canEdit: boolean;
}) {
  return (
    <ReportSection
      id="summary"
      available={kpis !== null}
      sub="Every lead enrolled in this campaign, each counted once at its best-ever bucket. The Overview chips show each lead's latest call instead."
    >
      {kpis ? (
        <SummaryBody
          kpis={kpis}
          tiers={tiers}
          bucketed={bucketed}
          uploadDays={uploadDays}
          importedHistory={importedHistory}
          campaignId={campaignId}
          canEdit={canEdit}
        />
      ) : null}
    </ReportSection>
  );
}

function SummaryBody({
  kpis,
  tiers,
  bucketed,
  uploadDays,
  importedHistory,
  campaignId,
  canEdit,
}: {
  kpis: Kpis;
  tiers: readonly InsightTier[];
  bucketed: boolean;
  uploadDays: number | null;
  importedHistory: boolean;
  campaignId: string;
  canEdit: boolean;
}) {
  const colors = tierColors(tiers);
  const byKey = new Map(tiers.map((t) => [t.key, t]));
  const top = tiers[0] ?? null;
  const counts = kpis.tierCounts ?? [];
  const wonTiles = bucketed
    ? counts.filter((c) => byKey.get(c.key)?.won).map((c) => ({ tier: byKey.get(c.key)!, count: c.count }))
    : [];
  const wonNames = tiers.filter((t) => t.won).map((t) => t.name);

  const leadsNote =
    uploadDays === null
      ? 'enrolled in this campaign'
      : [
          uploadDays > 0 ? `${fmt(uploadDays)} upload ${uploadDays === 1 ? 'day' : 'days'}` : null,
          importedHistory ? 'imported history' : null,
        ]
          .filter(Boolean)
          .join(' + ') || 'enrolled in this campaign';

  return (
    <>
      <div className="grid grid-cols-2 overflow-hidden rounded-[var(--radius-lg)] border border-[var(--border)] md:grid-cols-4 xl:grid-cols-8">
        <Kpi label="Leads" value={fmt(kpis.leads)} note={leadsNote} />
        <Kpi
          label="Calls placed"
          value={fmt(kpis.calls)}
          note={kpis.avgAttempts === null ? 'no lead dialled yet' : `${fmtPer(kpis.avgAttempts)} attempts per lead`}
        />
        <Kpi label="Picked up" value={fmt(kpis.pickedUp)} note={`${share(kpis.pickedUp, kpis.leads)} of leads`} />
        {wonTiles.map(({ tier, count }) => (
          <Kpi
            key={tier.key}
            label={tier.name}
            value={fmt(count)}
            note={`${share(count, kpis.leads)} of leads`}
            dot={colors.get(tier.key)?.fill}
            ink={tier.key === top?.key ? colors.get(tier.key)?.ink : undefined}
          />
        ))}
        {bucketed ? (
          <Kpi
            label="Won"
            value={fmt(kpis.won)}
            note={[
              share(kpis.won, kpis.leads),
              wonTiles.map((w) => `${fmt(w.count)} ${w.tier.name.toLowerCase()}`).join(' + ') || null,
            ]
              .filter(Boolean)
              .join(' · ')}
            ink="var(--success)"
          />
        ) : null}
        <Kpi label="Spend" value={fmtCredits(kpis.spendCredits)} note={`credits · ${fmt(kpis.calls)} calls`} />
        {bucketed ? (
          <Kpi
            label="Per won lead"
            value={fmtPer(kpis.perWonCredits)}
            note={
              top && kpis.perTopTierCredits !== null
                ? `credits · ${fmtPer(kpis.perTopTierCredits)} per ${top.name}`
                : 'credits'
            }
          />
        ) : null}
      </div>

      {bucketed ? (
        <p className="mt-3 rounded-[var(--radius)] bg-[var(--surface)] px-3.5 py-2.5 text-[13.5px]">
          <b className="tabular-nums">{fmt(kpis.won)}</b> of <b className="tabular-nums">{fmt(kpis.leads)}</b>{' '}
          leads landed in {wonNames.length ? wonNames.join(' or ') : 'a won bucket'} (
          <b className="tabular-nums">{share(kpis.won, kpis.leads)}</b> of the full list)
          {kpis.perWonCredits !== null ? (
            <>
              , at <b className="tabular-nums">{fmtPer(kpis.perWonCredits)} credits</b> per won lead
            </>
          ) : null}
          .
        </p>
      ) : !canEdit ? (
        <p className="mt-3 rounded-[var(--radius)] bg-[var(--surface)] px-3.5 py-2.5 text-[13px] text-[var(--text-muted)]">
          Lead buckets aren’t set up for this campaign yet; an admin can choose one in Settings.
        </p>
      ) : (
        <p className="mt-3 rounded-[var(--radius)] bg-[var(--surface)] px-3.5 py-2.5 text-[13px] text-[var(--text-muted)]">
          Choose a lead-bucket key in{' '}
          <Link
            href={`/campaigns/${campaignId}?tab=settings`}
            scroll={false}
            className="font-medium text-[var(--accent)] underline-offset-2 hover:underline"
          >
            Settings
          </Link>{' '}
          to see how leads were qualified.
        </p>
      )}
    </>
  );
}

/**
 * One figure. A group named by its label, so "353" and "16% of leads" are
 * read as one statement about HOT rather than two loose numbers in a grid.
 * The right and bottom hairlines are shadows, clipped at the grid's edge, so
 * a row that does not fill every column leaves no grey gap behind it.
 */
function Kpi({
  label,
  value,
  note,
  dot,
  ink,
}: {
  label: string;
  value: string;
  note: string;
  dot?: string;
  ink?: string;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className="min-w-0 bg-[var(--bg)] px-3.5 py-3 shadow-[1px_0_0_var(--border),0_1px_0_var(--border)]"
    >
      <p className="flex items-center gap-1.5 truncate text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[var(--text-faint)]">
        {dot ? <i aria-hidden className="inline-block h-[7px] w-[7px] shrink-0 rounded-[2px]" style={{ background: dot }} /> : null}
        {label}
      </p>
      <p
        className="mt-1 text-[22px] font-semibold leading-[1.2] tracking-[-0.02em] tabular-nums"
        style={ink ? { color: ink } : undefined}
      >
        {value}
      </p>
      <p className="mt-0.5 text-[11.5px] text-[var(--text-muted)]">{note}</p>
    </div>
  );
}
