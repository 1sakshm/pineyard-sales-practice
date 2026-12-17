import type { ReactNode } from 'react';
import type { InsightSignal, InsightTier } from '@/lib/types';
import { fmt, fmtPct, hourLabel, mmss, rate } from './format';
import { ReportSection } from './report-section';
import { sectionAnchor } from './sections';

type Tone = 'hot' | 'warm' | 'good' | 'accent';

interface Card {
  key: string;
  tone: Tone;
  eyebrow: string;
  title: ReactNode;
  body: string;
  href: string;
}

const TONE: Record<Tone, string> = {
  hot: 'var(--tier-1-ink)',
  warm: 'var(--tier-2-ink)',
  good: 'var(--success)',
  accent: 'var(--accent)',
};

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

/**
 * One card per rule that fired. The backend sends only the rules that found
 * something, and a kind this build does not know is skipped rather than drawn
 * as a card with no words — the rule set grows on the server's schedule.
 */
function cardFor(signal: InsightSignal, index: number, topTier: InsightTier | null, bucketed: boolean): Card | null {
  const s = signal as Record<string, unknown> & { kind: string };
  const num = (k: string) => (typeof s[k] === 'number' ? (s[k] as number) : null);

  switch (s.kind) {
    case 'action_theme': {
      const count = num('count');
      if (count === null) return null;
      return {
        key: `theme-${String(s.themeId ?? index)}`,
        tone: 'hot',
        eyebrow: 'Unprompted intent',
        title: (
          <>
            <b className="tabular-nums">{fmt(count)}</b> {plural(count, 'lead', 'leads')} flagged for “
            {String(s.label ?? 'a theme')}”
          </>
        ),
        body: 'Customers raised this without being asked. Route these leads to the team that handles it, not the standard follow-up.',
        href: `#${sectionAnchor('actions')}`,
      };
    }
    case 'callbacks_owed': {
      const count = num('count');
      if (count === null) return null;
      return {
        key: 'callbacks',
        tone: 'warm',
        eyebrow: 'Follow-up backlog',
        title: (
          <>
            <b className="tabular-nums">{fmt(count)}</b> {plural(count, 'callback', 'callbacks')} owed
          </>
        ),
        body: 'The dialler will ring these at the promised time. Reach out directly for any that are high value.',
        href: `#${sectionAnchor('actions')}`,
      };
    }
    case 'do_not_call': {
      const count = num('count');
      if (count === null) return null;
      return {
        key: 'dnc',
        tone: 'warm',
        eyebrow: 'Compliance',
        title: (
          <>
            <b className="tabular-nums">{fmt(count)}</b> do-not-call {plural(count, 'request', 'requests')}
          </>
        ),
        body: 'Already blocked in this campaign. Remove them from the source sheet before the next upload.',
        href: `#${sectionAnchor('actions')}`,
      };
    }
    case 'retry_by_2': {
      const pct = num('pct');
      if (pct === null) return null;
      return {
        key: 'retry',
        tone: 'good',
        eyebrow: 'Retry economics',
        title: (
          <>
            <b className="tabular-nums">{fmtPct(pct)}</b> of reached leads connect by attempt 2
          </>
        ),
        body: 'Compare the spend on attempts 3 and later with the reach they add in the ladder above.',
        href: `#${sectionAnchor('retry')}`,
      };
    }
    case 'best_hour': {
      // The backend ranks hours by the share of their picked-up calls that
      // land in the top tier — not by call length — so that share leads. The
      // campaign-wide rate it beat is not on the payload, so nothing here
      // compares against one.
      const hour = num('hour');
      // Every word of it is about the top tier, which a campaign with no
      // bucket key does not have.
      if (hour === null || !bucketed) return null;
      const secs = num('avgConnectedSecs');
      const top = num('topTierRate');
      const name = topTier?.name ?? 'the top bucket';
      return {
        key: 'hour',
        tone: 'accent',
        eyebrow: 'Best hour',
        title: (
          <>
            Calls at <b className="tabular-nums">{hourLabel(hour)}</b> land in {name} most often
            {top !== null ? (
              <>
                : <b className="tabular-nums">{rate(top)}</b> of picked-up calls
              </>
            ) : null}
          </>
        ),
        body: [
          // Zero is what the backend sends when no call in the hour was timed.
          secs !== null && secs > 0 ? `Average call length in that hour: ${mmss(secs)}.` : null,
          'Consider weighting the dialling window toward it if your team can take the leads.',
        ]
          .filter(Boolean)
          .join(' '),
        href: `#${sectionAnchor('retry')}`,
      };
    }
    default:
      return null;
  }
}

/** Section 7. Rules over this campaign's data, each pointing at the section with the detail. */
export function SignalsSection({
  signals,
  tiers,
  bucketed,
}: {
  signals: InsightSignal[] | null;
  tiers: readonly InsightTier[];
  /** False when the campaign has no lead-bucket key: tier-shaped cards are skipped. */
  bucketed: boolean;
}) {
  const cards = (signals ?? [])
    .map((s, i) => cardFor(s, i, tiers[0] ?? null, bucketed))
    .filter((c): c is Card => c !== null);

  return (
    <ReportSection
      id="signals"
      available={signals !== null}
      sub="Each card is a rule over this campaign’s data. A rule that finds nothing shows no card."
    >
      {cards.length === 0 ? (
        <p className="rounded-[var(--radius)] border border-dashed border-[var(--border-strong)] px-3 py-4 text-center text-[12.5px] text-[var(--text-muted)]">
          No signals fired. Nothing in this campaign’s data crossed a rule worth flagging.
        </p>
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(230px,1fr))] gap-2.5">
          {cards.map((c) => (
            <article
              key={c.key}
              className="flex flex-col gap-1.5 rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--bg)] px-3.5 py-3"
            >
              <p
                className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-[0.06em]"
                style={{ color: TONE[c.tone] }}
              >
                <span aria-hidden className="h-[7px] w-[7px] rounded-full bg-current" />
                {c.eyebrow}
              </p>
              <h3 className="text-[14px] font-semibold leading-[1.35]">{c.title}</h3>
              <p className="text-[12.5px] text-[var(--text-muted)]">{c.body}</p>
              <a href={c.href} className="mt-auto pt-0.5 text-[12px] text-[var(--accent)] hover:underline">
                See the detail <span aria-hidden>→</span>
              </a>
            </article>
          ))}
        </div>
      )}
    </ReportSection>
  );
}
