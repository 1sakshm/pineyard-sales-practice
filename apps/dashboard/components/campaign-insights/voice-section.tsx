import type { CampaignInsights, InsightTier } from '@/lib/types';
import { TierBadge } from '@/components/campaigns/tier-badge';
import { fmt, fmtPct, resolveTier } from './format';
import { ReportSection, TABLE_WRAP, TD, TH } from './report-section';

type Voice = NonNullable<CampaignInsights['voice']>;

/**
 * A theme whose calls win this often is worth reading twice. Out of 100, like
 * `wonRate` itself: the backend sends whole percentages, not a 0–1 rate.
 */
const HIGH_WON_RATE = 60;

/**
 * Section 5. What customers said — themes matched against the customer's own
 * turns only, never the agent's — and verbatim quotes from won calls, in the
 * language they were spoken.
 */
export function VoiceSection({
  voice,
  tiers,
  bucketed,
}: {
  voice: Voice | null;
  tiers: readonly InsightTier[];
  bucketed: boolean;
}) {
  const themes = voice?.themes ?? [];
  const quotes = voice?.quotes ?? [];

  return (
    <ReportSection
      id="voice"
      available={voice !== null}
      sub="Themes are matched against what the customer said, never the agent. Quotes are verbatim from won calls, in the language they were spoken."
    >
      {themes.length === 0 ? (
        <p className="rounded-[var(--radius)] border border-dashed border-[var(--border-strong)] px-3 py-4 text-center text-[12.5px] text-[var(--text-muted)]">
          No themes set up. Add keywords in the campaign’s Insights settings to see what customers bring up.
        </p>
      ) : (
        <div className={TABLE_WRAP}>
          <table className="w-full border-collapse text-[13px] tabular-nums [&_tbody_tr:last-child_td]:border-b-0 [&_tbody_tr:last-child_th]:border-b-0">
            <thead>
              <tr>
                <th scope="col" className={TH}>
                  Theme
                </th>
                <th scope="col" className={`${TH} text-right`}>
                  Calls
                </th>
                {bucketed ? (
                  <th scope="col" className={`${TH} text-right`}>
                    Won rate
                  </th>
                ) : null}
                <th scope="col" className={TH}>
                  Flagged for action
                </th>
              </tr>
            </thead>
            <tbody>
              {themes.map((t) => {
                const high = t.wonRate !== null && t.wonRate >= HIGH_WON_RATE;
                return (
                  <tr key={t.id}>
                    <th scope="row" className={`${TD} text-left font-normal`}>
                      {t.label}
                    </th>
                    <td className={`${TD} text-right`}>{fmt(t.calls)}</td>
                    {bucketed ? (
                      <td className={`${TD} text-right`}>
                        <span
                          data-high={high ? 'true' : undefined}
                          className={high ? 'font-semibold text-[var(--success)]' : undefined}
                        >
                          {t.wonRate === null ? '—' : fmtPct(t.wonRate)}
                        </span>
                      </td>
                    ) : null}
                    <td className={TD}>
                      {t.action ? (
                        <span className="rounded-full border border-[var(--border-strong)] bg-[var(--bg)] px-2 text-[11.5px]">
                          Action list
                        </span>
                      ) : (
                        <span className="text-[var(--text-faint)]" aria-label="No">
                          –
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {quotes.length > 0 ? (
        <div className="mt-3.5 grid grid-cols-1 gap-2.5 md:grid-cols-2">
          {quotes.map((q, i) => (
            <figure
              key={i}
              className="m-0 flex flex-col gap-2 rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] px-3.5 py-3"
            >
              <blockquote className="m-0 text-[14px] leading-[1.55]">
                <p>
                  <span aria-hidden>“</span>
                  {q.text}
                  <span aria-hidden>”</span>
                </p>
              </blockquote>
              <figcaption className="flex flex-wrap items-center gap-1.5 text-[11.5px] text-[var(--text-muted)]">
                <span>{[q.name, q.business, q.city].filter(Boolean).join(' · ') || 'A won lead'}</span>
                {/* No bucket key, no tier: a tier sent beside a null key describes nothing. */}
                {bucketed && q.tier ? <TierBadge tier={resolveTier(q.tier, tiers)} tiers={tiers} /> : null}
              </figcaption>
            </figure>
          ))}
        </div>
      ) : themes.length > 0 ? (
        <p className="mt-3 text-[12px] text-[var(--text-muted)]">No quotes from won calls yet.</p>
      ) : null}
    </ReportSection>
  );
}
