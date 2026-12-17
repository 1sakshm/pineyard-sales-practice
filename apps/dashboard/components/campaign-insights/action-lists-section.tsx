'use client';

import { useId, useState } from 'react';
import { ChevronDown, Search } from 'lucide-react';
import type { CampaignInsights, InsightActionItem, InsightTier } from '@/lib/types';
import { TierBadge } from '@/components/campaigns/tier-badge';
import { tierColor } from '@/lib/campaigns/tiers';
import { fmt, resolveTier, when } from './format';
import { ReportSection } from './report-section';

type Lists = NonNullable<CampaignInsights['actionLists']>;

/**
 * Whether a lead's number matches what the reader typed, however either is
 * written. Only digits are compared, so `98260 41177`, `+91 98260-41177` and
 * the stored `+919826041177` are one number; a leading trunk zero (`098…`) is
 * also tried without it, the way numbers are commonly written in India. An
 * empty query matches everything.
 */
export function phoneMatches(phone: string | null | undefined, query: string): boolean {
  const wanted = query.replace(/\D/g, '');
  if (!wanted) return true;
  const have = (phone ?? '').replace(/\D/g, '');
  if (!have) return false;
  const bare = wanted.replace(/^0+/, '');
  return have.includes(wanted) || (bare.length > 0 && have.includes(bare));
}

/**
 * Section 8. The leads behind the signals: callbacks owed, do-not-call, and
 * one list per theme an operator flagged for action. Callbacks and
 * do-not-call are the dialler's own records; the theme lists are keyword
 * matching over what the customer said, and the section says so, because a
 * keyword match is a lead to read, not a verdict to act on blind.
 */
export function ActionListsSection({
  lists,
  tiers,
  bucketed,
  zone,
}: {
  lists: Lists | null;
  tiers: readonly InsightTier[];
  /** False when the campaign has no lead-bucket key: no item carries a tier, whatever the server sent. */
  bucketed: boolean;
  zone: string | undefined;
}) {
  const shownTiers = bucketed ? tiers : null;
  const themes = lists?.themes ?? [];
  const [query, setQuery] = useState('');
  const searchId = useId();

  return (
    <ReportSection id="actions" available={lists !== null} sub="The leads behind the signals above.">
      {lists ? (
        <>
          {themes.length > 0 ? (
            <p className="mb-3 rounded-[var(--radius)] border border-dashed border-[var(--border-strong)] px-3 py-2 text-[12px] text-[var(--text-muted)]">
              Callbacks and do-not-call come from the dialler’s own records. The theme lists are keyword
              matching over what the customer said, so read the quote before acting on it.
            </p>
          ) : null}
          <div className="mb-3 max-w-sm">
            <label htmlFor={searchId} className="sr-only">
              Search these lists by phone number
            </label>
            <div className="relative">
              <Search
                aria-hidden
                className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-[var(--text-faint)]"
              />
              <input
                id={searchId}
                type="search"
                inputMode="tel"
                autoComplete="off"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search by phone number"
                className="h-8 w-full rounded-[var(--radius)] border border-[var(--border-control)] bg-[var(--surface)] pr-2.5 pl-8 text-[13px] placeholder:text-[var(--text-faint)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--accent)]"
              />
            </div>
          </div>
          <div className="grid grid-cols-1 items-start gap-3 xl:grid-cols-3">
            <List title="Callbacks owed" source="From the callback schedule" items={lists.callbacks ?? []} query={query} tiers={shownTiers} zone={zone} />
            <List title="Do not call" source="From this campaign’s do-not-call list" items={lists.doNotCall ?? []} query={query} tiers={shownTiers} zone={zone} />
            {themes.map((t) => (
              <List
                key={t.themeId}
                title={t.label}
                source={`Theme: ${t.label}`}
                items={t.items ?? []}
                query={query}
                tiers={shownTiers}
                zone={zone}
              />
            ))}
          </div>
        </>
      ) : null}
    </ReportSection>
  );
}

/**
 * One list. Its header is a disclosure button: a campaign's theme lists can
 * each run to fifty leads, and the reader working one list should not have to
 * scroll past the other two. Collapsing is per list and kept for the page's
 * life; a poll re-renders the section without reopening anything.
 */
function List({
  title,
  source,
  items,
  query,
  tiers,
  zone,
}: {
  title: string;
  source: string;
  items: InsightActionItem[];
  /** The section's phone search; empty shows every lead. */
  query: string;
  /** Null when there is no bucket key. */
  tiers: readonly InsightTier[] | null;
  zone: string | undefined;
}) {
  const [open, setOpen] = useState(true);
  const bodyId = useId();
  const searching = query.replace(/\D/g, '') !== '';
  const shown = searching ? items.filter((item) => phoneMatches(item.phone, query)) : items;

  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] p-3">
      <h3 className="flex items-center justify-between gap-2 text-[13px] font-semibold">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => setOpen((o) => !o)}
          className="-m-1 flex min-w-0 items-center gap-1.5 rounded-[var(--radius)] p-1 text-left focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--accent)]"
        >
          <ChevronDown
            aria-hidden
            className={`size-3.5 shrink-0 text-[var(--text-faint)] transition-transform motion-reduce:transition-none ${
              open ? '' : '-rotate-90'
            }`}
          />
          <span className="min-w-0 truncate">{title}</span>
        </button>
        <span className="shrink-0 font-medium tabular-nums text-[var(--text-faint)]">
          {searching ? `${fmt(shown.length)} of ${fmt(items.length)}` : fmt(items.length)}
        </span>
      </h3>
      <p className="-mt-1 text-[11.5px] text-[var(--text-faint)]">{source}</p>
      {open ? (
        <div id={bodyId}>
          {items.length === 0 ? (
            <p className="px-2 py-5 text-center text-[13px] text-[var(--text-muted)]">None flagged.</p>
          ) : shown.length === 0 ? (
            <p className="px-2 py-5 text-center text-[13px] text-[var(--text-muted)]">
              No number in this list matches.
            </p>
          ) : (
            <ul className="flex flex-col gap-2">
              {shown.map((item) => (
                <Item key={item.campaignContactId} item={item} tiers={tiers} zone={zone} />
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  );
}

function Item({
  item,
  tiers,
  zone,
}: {
  item: InsightActionItem;
  tiers: readonly InsightTier[] | null;
  zone: string | undefined;
}) {
  const tier = tiers ? resolveTier(item.tier, tiers) : null;
  const at = when(item.at, zone);
  const who = [item.name, item.business].filter(Boolean).join(' · ') || 'Unnamed lead';

  return (
    <li
      className="flex flex-col gap-1 rounded-[var(--radius)] border border-l-[3px] border-[var(--border)] bg-[var(--bg)] px-2.5 py-2"
      style={{ borderLeftColor: tier ? tierColor(tier.key, tiers ?? []).fill : 'var(--border-strong)' }}
    >
      <div className="flex justify-between gap-2 text-[12.5px] font-medium">
        <span className="min-w-0 truncate">{who}</span>
        {at ? <span className="shrink-0 tabular-nums text-[var(--text-faint)]">{at}</span> : null}
      </div>
      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[11.5px] text-[var(--text-muted)]">
        <span className="font-mono text-[12px]">{item.phone}</span>
        {item.city ? (
          <>
            <span aria-hidden>·</span>
            <span>{item.city}</span>
          </>
        ) : null}
        {tier ? <TierBadge tier={tier} tiers={tiers ?? []} /> : null}
      </div>
      {item.quote ? (
        <blockquote className="m-0 text-[12.5px]">
          <span aria-hidden>“</span>
          {item.quote}
          <span aria-hidden>”</span>
        </blockquote>
      ) : null}
    </li>
  );
}
