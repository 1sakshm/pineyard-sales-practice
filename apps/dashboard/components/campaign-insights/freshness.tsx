'use client';

import { useCallback, useRef, useState } from 'react';
import type { CampaignInsights } from '@/lib/types';
import { Button } from '@/components/ui/primitives';
import { useModalFocus } from '@/components/ui/use-modal-focus';

type Freshness = NonNullable<CampaignInsights['freshness']>;
type Status = Freshness['status'];

const STATE: Record<Status, { label: string; color: string }> = {
  on_track: { label: 'On track', color: 'var(--success)' },
  window_open: { label: 'Upload window open', color: 'var(--warning)' },
  missed: { label: 'No upload today', color: 'var(--danger)' },
};

export const freshnessKey = (campaignId: string) => `pineyard:freshness:${campaignId}`;

// Storage can throw — a private window, a full quota, a blocked site. It is a
// convenience here, never a store of record, so a failure is swallowed and
// the in-memory set below carries the dismissal for the life of the tab.
function readSeen(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeSeen(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* see readSeen */
  }
}

/**
 * Whether today's upload landed, against the campaign's upload window.
 *
 * The banner is always drawn when there is a window; the popup appears once
 * per calendar day **per state**, keyed `<date>|<status>`, so dismissing the
 * morning's "window open" does not swallow the noon "no upload today". The
 * date is the campaign's own (`freshness.today`), not the browser's.
 */
export function FreshnessBanner({ campaignId, freshness }: { campaignId: string; freshness: Freshness }) {
  const state = STATE[freshness.status] ?? STATE.on_track;
  const key = freshnessKey(campaignId);
  const tag = `${freshness.today}|${freshness.status}`;
  const [dismissed, setDismissed] = useState<readonly string[]>([]);

  const show =
    freshness.status !== 'on_track' && !dismissed.includes(tag) && readSeen(key) !== tag;

  const dismiss = useCallback(() => {
    writeSeen(key, tag);
    setDismissed((d) => [...d, tag]);
  }, [key, tag]);

  return (
    <>
      <div
        role="status"
        className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-[var(--radius)] border px-3 py-2 text-[12.5px]"
        style={{
          borderColor: `color-mix(in srgb, ${state.color} 32%, transparent)`,
          background: `color-mix(in srgb, ${state.color} 7%, transparent)`,
        }}
      >
        <span
          className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.06em]"
          style={{ color: state.color }}
        >
          <span aria-hidden className="h-2 w-2 rounded-full bg-current" />
          {state.label}
        </span>
        <span>{freshness.message}</span>
        <span className="text-[var(--text-muted)] sm:ml-auto">Expected upload window: {freshness.window}</span>
      </div>
      {show ? <FreshnessDialog state={state} freshness={freshness} onDismiss={dismiss} /> : null}
    </>
  );
}

function FreshnessDialog({
  state,
  freshness,
  onDismiss,
}: {
  state: { label: string; color: string };
  freshness: Freshness;
  onDismiss: () => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  useModalFocus(panel, onDismiss);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onDismiss();
      }}
    >
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby="freshness-title"
        aria-describedby="freshness-body"
        tabIndex={-1}
        className="flex w-full max-w-[420px] flex-col gap-2.5 rounded-[var(--radius-lg)] border-t-4 bg-[var(--bg)] p-5 shadow-[var(--shadow-menu)] outline-none"
        style={{ borderTopColor: state.color }}
      >
        <h2 id="freshness-title" className="text-[15px] font-semibold">
          {state.label}
        </h2>
        <p id="freshness-body" className="text-[13px] text-[var(--text-muted)]">
          {freshness.message}
        </p>
        <p className="text-[12px] text-[var(--text-faint)]">
          Expected upload window: {freshness.window}. This shows once a day for each state, so a later
          warning still appears if you dismiss this one.
        </p>
        <div className="mt-2 flex justify-end">
          <Button variant="primary" onClick={onDismiss}>
            Dismiss
          </Button>
        </div>
      </div>
    </div>
  );
}
