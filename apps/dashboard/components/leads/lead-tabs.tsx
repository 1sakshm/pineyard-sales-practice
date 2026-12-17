'use client';

import { useMemo, useRef, type KeyboardEvent } from 'react';
import type { LeadTab } from '@/lib/types';
import { tierColors, UNBUCKETED_COLOR } from '@/lib/campaigns/tiers';
import { isTierTab, leadTabId, tierKey, tiersOf } from './format';

/**
 * One tab per bucket, in the order the server sent them: the won tiers, then
 * the rest by rank, then the three lead states.
 *
 * A tier tab takes its tier's colour — the underline, and the count pill once
 * selected — and the lead-state tabs stay grey: they are not buckets anybody
 * sorted a lead into, and colouring them would make "not dialled yet" read as
 * a fourth temperature. The colour never carries the meaning alone; every tab
 * prints its name and the won ones say WON in words.
 *
 * Arrow keys move and select (automatic activation, per the tabs pattern);
 * only the selected tab is in the tab order.
 */
export function LeadTabs({
  tabs,
  selected,
  panelId,
  onSelect,
}: {
  tabs: readonly LeadTab[];
  /** The bucket the server served. May name no tab (a tier another campaign
   *  has and this one does not); then no tab is selected. */
  selected: string | null;
  panelId: string;
  onSelect: (key: string) => void;
}) {
  const colours = useMemo(() => tierColors(tiersOf(tabs)), [tabs]);
  const refs = useRef<(HTMLButtonElement | null)[]>([]);

  const focusable = tabs.some((tab) => tab.key === selected) ? selected : (tabs[0]?.key ?? null);

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const last = tabs.length - 1;
    const next =
      event.key === 'ArrowRight'
        ? index === last
          ? 0
          : index + 1
        : event.key === 'ArrowLeft'
          ? index === 0
            ? last
            : index - 1
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? last
              : null;
    if (next === null) return;
    event.preventDefault();
    refs.current[next]?.focus();
    onSelect(tabs[next].key);
  };

  return (
    <div
      role="tablist"
      aria-label="Buckets"
      className="mb-3 flex gap-0.5 overflow-x-auto border-b border-[var(--border)]"
    >
      {tabs.map((tab, index) => {
        const active = tab.key === selected;
        const colour = isTierTab(tab.key)
          ? (colours.get(tierKey(tab.key)) ?? UNBUCKETED_COLOR)
          : null;

        return (
          <button
            key={tab.key}
            ref={(el) => {
              refs.current[index] = el;
            }}
            type="button"
            role="tab"
            id={leadTabId(tab.key)}
            aria-selected={active}
            aria-controls={panelId}
            tabIndex={tab.key === focusable ? 0 : -1}
            onClick={() => onSelect(tab.key)}
            onKeyDown={(event) => onKeyDown(event, index)}
            className={`-mb-px inline-flex h-[38px] shrink-0 items-center gap-[7px] whitespace-nowrap border-b-[3px] px-3 text-[13px] font-medium transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--accent)] ${
              active
                ? 'text-[var(--text)]'
                : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text)]'
            }`}
            style={
              active
                ? { borderBottomColor: colour ? colour.fill : 'var(--border-strong)' }
                : undefined
            }
          >
            {tab.name}
            <span
              className="min-w-[22px] rounded-full px-[7px] py-px text-center text-[11px] font-semibold tabular-nums"
              style={
                active && colour
                  ? // The ink shade, not the fill: white on the amber fill is
                    // under 3:1, and on every ink it clears 4.5.
                    { background: colour.ink, color: '#fff' }
                  : { background: 'var(--surface-hover)', color: 'var(--text-muted)' }
              }
            >
              {(tab.count ?? 0).toLocaleString('en-IN')}
            </span>
            {tab.won ? (
              <span className="text-[10px] font-semibold tracking-[0.04em] text-[var(--success)]">
                WON
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
