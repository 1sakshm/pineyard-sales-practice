'use client';

import Link from 'next/link';
import { Button, buttonClass } from '@/components/ui/primitives';
import type { FactValue, HomeFacts } from './use-home-facts';

const nf = new Intl.NumberFormat('en-US');

function factText(fact: FactValue): string {
  if (fact === 'loading') return '…';
  if (fact === 'error') return '—';
  return `${nf.format(fact.value)}${fact.atLeast ? '+' : ''}`;
}

function Fact({ fact, label }: { fact: FactValue; label: string }) {
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-0.5 px-5 py-3.5 first:pl-5">
      <span
        aria-busy={fact === 'loading' || undefined}
        className="text-[20px] font-semibold leading-none tabular-nums tracking-[-0.01em] text-[var(--text)]"
      >
        {factText(fact)}
      </span>
      <span className="text-[12px] text-[var(--text-muted)]">{label}</span>
    </div>
  );
}

/**
 * The overview page's status strip: three facts in one dense row on
 * --surface, divided by --border hairlines, with one next-step line and one
 * action on a --bg footer. The lab composition in
 * components/labs/surfaces/home.tsx is the reference; this is the same markup
 * with the numbers wired to the list endpoints.
 *
 * The empty workspace is the same strip at zero, not a different surface: the
 * next-step line points at the first agent and the action becomes primary.
 * Until the agents count has arrived the working copy is shown, so a loading
 * strip never flashes the "create your first agent" prompt at a workspace
 * that has four.
 */
export function StatusStrip({
  facts,
  error,
  onRetry,
}: {
  facts: HomeFacts;
  error: string | null;
  onRetry: () => void;
}) {
  const empty = typeof facts.agents === 'object' && facts.agents.value === 0;

  return (
    <div
      data-testid="status-strip"
      className="overflow-hidden rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)]"
    >
      <div className="flex divide-x divide-[var(--border)]">
        <Fact fact={facts.agents} label="Agents" />
        <Fact fact={facts.activeCampaigns} label="Active campaigns" />
        <Fact fact={facts.callsThisWeek} label="Calls this week" />
      </div>
      <div className="flex items-center justify-between gap-4 border-t border-[var(--border)] bg-[var(--bg)] px-5 py-2.5">
        {error ? (
          <>
            <p role="alert" className="text-[13px] text-[var(--text-muted)]">
              <span className="font-medium text-[var(--text)]">Could not load this workspace.</span>{' '}
              {error}
            </p>
            <Button className="shrink-0" onClick={onRetry}>
              Try again
            </Button>
          </>
        ) : empty ? (
          <>
            <p className="text-[13px] text-[var(--text-muted)]">
              <span className="font-medium text-[var(--text)]">Next step:</span> create your first
              agent, then attach it to a campaign to start calling.
            </p>
            <Link href="/agents/new" className={`${buttonClass('primary')} shrink-0`}>
              Create an agent
            </Link>
          </>
        ) : (
          <>
            <p className="text-[13px] text-[var(--text-muted)]">
              <span className="font-medium text-[var(--text)]">Next step:</span> review this
              week&apos;s calls, or invite your team from Members.
            </p>
            <Link href="/calls" className={`${buttonClass('secondary')} shrink-0`}>
              Open calls
            </Link>
          </>
        )}
      </div>
    </div>
  );
}
