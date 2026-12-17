'use client';

import type { LucideIcon } from 'lucide-react';

export interface TabDef {
  id: string;
  label: string;
  icon: LucideIcon;
}

/**
 * The four questions this page answers, as one control.
 *
 * A tablist rather than four links: the range and the campaign filter apply
 * to all four, and a link would re-mount the filter card on every switch.
 * The active tab is still in the URL — see the page shell — so a filtered
 * view stays linkable, which is the property the campaign filter already has
 * and for the same reason.
 */
export function TabBar({
  tabs,
  active,
  onChange,
}: {
  tabs: TabDef[];
  active: string;
  onChange: (id: string) => void;
}) {
  return (
    <div
      role="tablist"
      aria-label="Analytics views"
      className="mb-5 grid grid-cols-2 gap-1 rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--bg)] p-1 sm:grid-cols-4"
    >
      {tabs.map((tab) => {
        const selected = tab.id === active;
        const Icon = tab.icon;

        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={selected}
            onClick={() => onChange(tab.id)}
            className={`inline-flex items-center justify-center gap-2 rounded-[var(--radius)] px-3 py-2 text-[13px] transition-colors ${
              selected
                ? 'bg-[var(--accent)] font-medium text-[var(--accent-fg)]'
                : 'text-[var(--text-muted)] hover:bg-[var(--surface-hover)]'
            }`}
          >
            <Icon size={14} aria-hidden />
            {tab.label}
          </button>
        );
      })}
    </div>
  );
}
