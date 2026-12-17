'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { EmptyTableRow } from '@/components/ui/empty-state';
import { Button, FieldError, Value } from '@/components/ui/primitives';
import { StatusPill } from '@/components/ui/status-pill';
import { TableFrame, Td, Th, Tr } from '@/components/ui/table';
import { clock, credits, date, duration } from '@/lib/format';
import { PAUSED_REASON, plural } from '@/lib/practice';
import type {
  PracticeBilling,
  PracticeHealth,
  PracticeLiveCall,
  PracticePersonaSummary,
} from '@/lib/types';
import { readPracticeLiveCalls, rescoreUnscoredPractice } from './practice-actions';
import { PracticeBackfillControl } from './practice-backfill';

/** How often the live-call table re-reads, per the contract (§6). */
export const LIVE_POLL_MS = 15_000;

/**
 * What practice has cost this workspace, and whether it is paused for a reason
 * a lead cannot see from the dashboard. Credits are the API's decimal strings,
 * formatted and never parsed.
 */
export function PracticeBillingPanel({ billing }: { billing: PracticeBilling }) {
  const windows: Array<{ key: keyof PracticeBilling['windows']; label: string }> = [
    { key: 'd1', label: 'Last 24 hours' },
    { key: 'd7', label: 'Last 7 days' },
    { key: 'd30', label: 'Last 30 days' },
  ];

  return (
    <div className="space-y-2">
      {billing.paused_reason ? (
        <p
          className={`text-[12.5px] ${billing.paused_reason === 'SETUP' ? 'text-[var(--text-muted)]' : 'font-medium text-[var(--warning)]'}`}
        >
          {PAUSED_REASON[billing.paused_reason] ?? billing.paused_reason}
        </p>
      ) : null}
      <dl className="grid grid-cols-1 gap-3 rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] p-4 text-[13px] sm:grid-cols-4">
        {windows.map(({ key, label }) => {
          const w = billing.windows[key];
          return (
            <div key={key} className="min-w-0">
              <dt className="text-[12px] text-[var(--text-muted)]">{label}</dt>
              <dd className="mt-0.5 tabular-nums">
                <span className="text-[15px] font-semibold">{credits(w.credits)}</span>{' '}
                <span className="text-[12px] text-[var(--text-muted)]">credits</span>
                <span className="block text-[12px] text-[var(--text-faint)]">
                  {plural(w.calls, 'call')} · {plural(w.minutes, 'minute')}
                </span>
              </dd>
            </div>
          );
        })}
        <div className="min-w-0">
          <dt className="text-[12px] text-[var(--text-muted)]">Owner balance</dt>
          <dd className="mt-0.5 tabular-nums">
            {billing.owner_balance === null ? (
              <span className="text-[var(--text-faint)]">Could not be read</span>
            ) : (
              <span className="text-[15px] font-semibold">{credits(billing.owner_balance)}</span>
            )}
            <span className="block text-[12px] text-[var(--text-faint)]">Net of calls in progress</span>
          </dd>
        </div>
      </dl>
    </div>
  );
}

/**
 * Whether practice is working, in five numbers, and the one fix staff can make
 * from here: send every call that failed to score back through scoring.
 */
export function PracticeHealthPanel({
  workspaceId,
  health,
}: {
  workspaceId: string;
  health: PracticeHealth;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  async function rescore() {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      const result = await rescoreUnscoredPractice(workspaceId);
      if (!result.ok) setError(result.message);
      else {
        setNote(result.message);
        router.refresh();
      }
    } catch {
      setError('The request failed before the API answered, so nothing was queued.');
    } finally {
      setBusy(false);
    }
  }

  const figures: Array<{ label: string; value: string; hint: string; bad: boolean }> = [
    {
      label: 'Failed starts (24 h)',
      value: String(health.failed_starts_24h),
      hint: 'Calls that never connected',
      bad: health.failed_starts_24h > 0,
    },
    {
      label: 'Refused starts (24 h)',
      value: String(health.refused_starts_24h),
      hint: 'Caps, limits or credits said no',
      bad: health.refused_starts_24h > 0,
    },
    {
      label: 'Dropped (24 h)',
      value: String(health.dropped_24h),
      hint: 'Ended by an error mid-call',
      bad: health.dropped_24h > 0,
    },
    {
      label: 'Unscored',
      value: String(health.unscored),
      hint: 'Ended calls with no score',
      bad: health.unscored > 0,
    },
    {
      label: 'Time to score (7 d median)',
      value:
        health.median_secs_to_score_7d === null
          ? 'No calls'
          : duration(health.median_secs_to_score_7d) ?? '—',
      hint: 'From call end to score',
      bad: false,
    },
  ];

  return (
    <div className="space-y-2">
      <dl className="grid grid-cols-2 gap-3 rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] p-4 text-[13px] sm:grid-cols-5">
        {figures.map((figure) => (
          <div key={figure.label} className="min-w-0">
            <dt className="text-[12px] text-[var(--text-muted)]">{figure.label}</dt>
            <dd
              className={`mt-0.5 text-[15px] font-semibold tabular-nums ${figure.bad ? 'text-[var(--warning)]' : ''}`}
            >
              {figure.value}
            </dd>
            <p className="text-[11.5px] text-[var(--text-faint)]">{figure.hint}</p>
          </div>
        ))}
      </dl>
      {health.unscored > 0 ? (
        <Button type="button" size="sm" loading={busy} disabled={busy} onClick={() => void rescore()}>
          Retry scoring for {plural(health.unscored, 'unscored call')}
        </Button>
      ) : null}
      <FieldError>{error}</FieldError>
      {note ? (
        <p role="status" className="text-[12.5px] text-[var(--success)]">
          {note}
        </p>
      ) : null}
      <PracticeBackfillControl workspaceId={workspaceId} />
    </div>
  );
}

/**
 * Calls running right now, re-read every 15 seconds while the tab is visible.
 * A failed poll keeps the last table and says it is stale, rather than
 * emptying it — an empty table would claim nobody is on a call.
 */
export function PracticeLiveCalls({
  workspaceId,
  initial,
  readAt,
}: {
  workspaceId: string;
  initial: PracticeLiveCall[];
  readAt: string;
}) {
  const [calls, setCalls] = useState(initial);
  const [at, setAt] = useState(readAt);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);

  const poll = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      const result = await readPracticeLiveCalls(workspaceId);
      if (result.ok) {
        setCalls(result.calls);
        setAt(result.at);
        setError(null);
      } else {
        setError(result.message);
      }
    } catch {
      setError('The live calls could not be re-read.');
    } finally {
      inFlight.current = false;
    }
  }, [workspaceId]);

  useEffect(() => {
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void poll();
    }, LIVE_POLL_MS);
    function onVisible() {
      if (document.visibilityState === 'visible') void poll();
    }
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [poll]);

  return (
    <div className="space-y-1.5">
      <TableFrame>
        <thead>
          <tr>
            <Th>Who</Th>
            <Th>Persona</Th>
            <Th>Started (UTC)</Th>
            <Th align="right">Running</Th>
          </tr>
        </thead>
        <tbody>
          {calls.length === 0 ? (
            <EmptyTableRow
              colSpan={4}
              title="No practice calls are live"
              hint="Calls appear here while they run, including sales leads testing a persona."
            />
          ) : (
            calls.map((call) => (
              <Tr key={call.id}>
                <Td>
                  {call.is_lead_test ? (
                    <StatusPill tone="accent">Lead test call</StatusPill>
                  ) : call.agent ? (
                    <>
                      {call.agent.name ? (
                        <span className="block font-medium">{call.agent.name}</span>
                      ) : null}
                      <span className={call.agent.name ? 'block text-[12px] text-[var(--text-muted)]' : ''}>
                        {call.agent.email}
                      </span>
                    </>
                  ) : (
                    <Value>{null}</Value>
                  )}
                </Td>
                <Td>{call.persona_name}</Td>
                <Td className="whitespace-nowrap">{date(call.started_at)}</Td>
                <Td align="right">
                  {duration(call.elapsed_secs)}
                  {call.call_cap_secs ? (
                    <span className="text-[var(--text-faint)]"> of {duration(call.call_cap_secs)}</span>
                  ) : null}
                </Td>
              </Tr>
            ))
          )}
        </tbody>
      </TableFrame>
      <p className="text-[12px] text-[var(--text-faint)]" aria-live="polite">
        <span className="sr-only">{plural(calls.length, 'live call')}. </span>
        Updated {clock(new Date(at))} UTC · refreshes every {LIVE_POLL_MS / 1000} s while this tab is open.
        {error ? <span className="ml-1 text-[var(--warning)]">Last refresh failed: {error} Showing the previous read.</span> : null}
      </p>
    </div>
  );
}

const DIFFICULTY: Record<string, string> = { EASY: 'Easy', MEDIUM: 'Medium', HARD: 'Hard' };

/** The personas, read-only — enough to answer "what are they practising" without the dashboard. */
export function PracticePersonas({ personas }: { personas: PracticePersonaSummary[] }) {
  return (
    <TableFrame>
      <thead>
        <tr>
          <Th>Persona</Th>
          <Th>Difficulty</Th>
          <Th align="right">Pass score</Th>
          <Th>Published</Th>
          <Th align="right">Calls (30 d)</Th>
        </tr>
      </thead>
      <tbody>
        {personas.length === 0 ? (
          <EmptyTableRow
            colSpan={5}
            title="No personas yet"
            hint="Sales leads create them in the dashboard, usually by copying one from the library."
          />
        ) : (
          personas.map((persona) => (
            <Tr key={persona.id}>
              <Td className="font-medium">{persona.name}</Td>
              <Td>{DIFFICULTY[persona.difficulty] ?? persona.difficulty}</Td>
              <Td align="right">{persona.pass_score}</Td>
              <Td>
                {persona.published ? (
                  <StatusPill tone="positive">Published</StatusPill>
                ) : (
                  <StatusPill tone="quiet">Draft</StatusPill>
                )}
              </Td>
              <Td align="right">{persona.calls_30d}</Td>
            </Tr>
          ))
        )}
      </tbody>
    </TableFrame>
  );
}
