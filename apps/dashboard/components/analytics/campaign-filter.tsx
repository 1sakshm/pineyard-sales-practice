'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, X } from 'lucide-react';

/**
 * Which campaigns the page is about.
 *
 * A multi-select rather than a dropdown of one, because the question an
 * operator actually has is "how are these three doing" and answering it one
 * campaign at a time means holding two numbers in their head.
 *
 * **Selecting nothing is not the same as selecting everything, and the control
 * says so.** With no chips the button reads "All campaigns" and the page is
 * unfiltered; the moment a chip exists the page is narrowed. There is no way to
 * reach an empty *filter* from this control — removing the last chip returns to
 * unfiltered — because a page showing zero calls under a filter row showing
 * nothing is indistinguishable from a quiet month.
 *
 * The chips live outside the menu, so the filter is legible with the menu shut.
 * A filter you can only see by reopening the control that set it is a filter
 * people forget is on, and every number under it is then wrong in a way that
 * looks fine.
 */
export interface FilterCampaign {
  id: string;
  name: string;
}

export function CampaignFilter({
  campaigns,
  selected,
  onChange,
  loading,
}: {
  /** Every campaign in the workspace, not only those with calls in range. */
  campaigns: FilterCampaign[];
  selected: string[];
  onChange: (next: string[]) => void;
  loading?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;

    const onDown = (event: MouseEvent) => {
      if (!box.current?.contains(event.target as Node)) setOpen(false);
    };
    // Escape as well as a click outside: a menu that can only be dismissed by
    // aiming at the page is a trap for anyone driving this from the keyboard.
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };

    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);

    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const chosen = new Set(selected);
  const byId = new Map(campaigns.map((campaign) => [campaign.id, campaign]));

  const toggle = (id: string) => {
    onChange(chosen.has(id) ? selected.filter((value) => value !== id) : [...selected, id]);
  };

  const summary =
    selected.length === 0
      ? 'All campaigns'
      : selected.length === 1
        ? // The name itself, not "1 campaign". A reader who filtered to one
          // campaign wants to see which one without opening anything.
          (byId.get(selected[0]!)?.name ?? '1 campaign')
        : `${selected.length} campaigns`;

  return (
    <div className="flex flex-wrap items-center gap-2">
      <div ref={box} className="relative">
        <button
          type="button"
          onClick={() => setOpen((value) => !value)}
          aria-expanded={open}
          aria-haspopup="listbox"
          disabled={loading}
          className="inline-flex h-8 max-w-[240px] items-center gap-1.5 rounded-[var(--radius)] border border-[var(--border-control)] bg-[var(--bg)] px-2.5 text-[12.5px] hover:bg-[var(--surface)] disabled:opacity-60"
        >
          <span className="truncate">{summary}</span>
          <ChevronDown size={13} aria-hidden className="shrink-0 text-[var(--text-faint)]" />
        </button>

        {open ? (
          <div
            role="listbox"
            aria-multiselectable
            aria-label="Filter by campaign"
            className="absolute left-0 top-[calc(100%+4px)] z-20 max-h-[280px] w-[280px] overflow-y-auto rounded-[var(--radius)] border border-[var(--border-strong)] bg-[var(--bg)] p-1 shadow-[var(--shadow-menu)]"
          >
            {campaigns.length === 0 ? (
              <p className="px-2.5 py-3 text-[12.5px] text-[var(--text-muted)]">
                This workspace has no campaigns yet.
              </p>
            ) : (
              campaigns.map((campaign) => {
                const active = chosen.has(campaign.id);

                return (
                  <button
                    key={campaign.id}
                    type="button"
                    role="option"
                    aria-selected={active}
                    onClick={() => toggle(campaign.id)}
                    className="flex w-full items-center gap-2 rounded-[5px] px-2 py-1.5 text-left text-[12.5px] hover:bg-[var(--surface-hover)]"
                  >
                    <span
                      aria-hidden
                      className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[3px] border ${
                        active
                          ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-fg)]'
                          : 'border-[var(--border-control)]'
                      }`}
                    >
                      {active ? <Check size={10} strokeWidth={3.5} /> : null}
                    </span>
                    <span className="truncate">{campaign.name}</span>
                  </button>
                );
              })
            )}
          </div>
        ) : null}
      </div>

      {/* Outside the menu on purpose: a filter visible only when the control
          that set it is reopened is one people forget is on. */}
      {selected.map((id) => (
        <span
          key={id}
          className="inline-flex max-w-[200px] items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--surface)] py-0.5 pl-2.5 pr-1 text-[12px]"
        >
          <span className="truncate">{byId.get(id)?.name ?? 'Unknown campaign'}</span>
          <button
            type="button"
            aria-label={`Remove ${byId.get(id)?.name ?? 'campaign'} from the filter`}
            onClick={() => toggle(id)}
            className="rounded-full p-0.5 text-[var(--text-faint)] hover:bg-[var(--bg)] hover:text-[var(--text)]"
          >
            <X size={12} aria-hidden />
          </button>
        </span>
      ))}

      {selected.length > 1 ? (
        <button
          type="button"
          onClick={() => onChange([])}
          className="text-[12px] text-[var(--text-faint)] underline-offset-2 hover:text-[var(--text)] hover:underline"
        >
          Clear
        </button>
      ) : null}
    </div>
  );
}
