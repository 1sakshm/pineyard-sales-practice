'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Button, FieldError } from '@/components/ui/primitives';
import { StatusPill } from '@/components/ui/status-pill';
import {
  plural,
  readinessItems,
  STATUS_COPY,
  type PracticeView,
  type ReadinessItem,
} from '@/lib/practice';
import type { PracticePlatform, PracticeStatus } from '@/lib/types';
import { setPracticeStatus } from './practice-actions';

/**
 * Off, Setup or Live, and what each move does before it is made.
 *
 * Starting setup takes nothing from anybody and is one click. Every other move
 * confirms, because each one reaches people who are not on this page: going
 * live emails every agent whose invite was held, going back to setup stops
 * agents mid-week, and turning it off takes the pages away from the leads too.
 * The turn-off dialog names how many calls, agents and leads that is.
 */
export function PracticeStatusControl({
  workspaceId,
  view,
}: {
  workspaceId: string;
  view: PracticeView;
}) {
  const router = useRouter();
  const [target, setTarget] = useState<PracticeStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);

  const { status } = view;
  const copy = STATUS_COPY[status];
  const readiness = readinessItems(view);
  const legacy = !view.statusReported;

  async function apply(next: PracticeStatus) {
    setBusy(true);
    setError(null);
    setDone(null);
    setWarnings([]);
    try {
      const result = await setPracticeStatus(workspaceId, next, { legacy });
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setTarget(null);
      setDone(result.message);
      setWarnings(result.warnings);
      router.refresh();
    } catch {
      setError('The request failed before the API answered, so the change was not applied.');
    } finally {
      setBusy(false);
    }
  }

  function begin(next: PracticeStatus) {
    setDone(null);
    setError(null);
    setWarnings([]);
    // Setup from Off takes nothing from anybody: no agent can call yet and no
    // invite goes out. Everything else confirms.
    if (status === 'OFF' && next === 'SETUP') void apply(next);
    else setTarget(next);
  }

  const moves: Array<{ to: PracticeStatus; label: string; variant: 'primary' | 'secondary' }> =
    status === 'OFF'
      ? [
          ...(legacy ? [] : [{ to: 'SETUP' as const, label: 'Start setup', variant: 'primary' as const }]),
          {
            to: 'LIVE' as const,
            label: legacy ? 'Turn on Sales Practice' : 'Go live',
            variant: legacy ? ('primary' as const) : ('secondary' as const),
          },
        ]
      : status === 'SETUP'
        ? [
            { to: 'LIVE', label: 'Go live', variant: 'primary' },
            { to: 'OFF', label: 'Turn off Sales Practice', variant: 'secondary' },
          ]
        : [
            ...(legacy ? [] : [{ to: 'SETUP' as const, label: 'Back to setup', variant: 'secondary' as const }]),
            { to: 'OFF' as const, label: 'Turn off Sales Practice', variant: 'secondary' as const },
          ];

  return (
    <div className="space-y-3">
      <p className="flex flex-wrap items-center gap-2 text-[13px]">
        <StatusPill tone={copy.tone}>{copy.label}</StatusPill>
        <span className="min-w-0 text-[var(--text-muted)]">{copy.sentence}</span>
      </p>

      {view.platform ? <PlatformLine platform={view.platform} /> : null}

      {legacy ? (
        <p className="text-[12.5px] text-[var(--text-faint)]">
          This API reports Sales Practice as on or off only. Setup, readiness and seat limits need
          a newer backend.
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        {moves.map((move) => (
          <Button
            key={move.to}
            type="button"
            variant={move.variant}
            loading={busy && target === null && move.to === 'SETUP'}
            disabled={busy}
            onClick={() => begin(move.to)}
          >
            {move.label}
          </Button>
        ))}
      </div>

      {done ? (
        <div role="status" className="text-[12.5px] text-[var(--text-muted)]">
          <p>{done}</p>
          {warnings.map((warning) => (
            <p key={warning} className="mt-0.5 text-[var(--warning)]">
              {warning}
            </p>
          ))}
        </div>
      ) : null}
      {target === null ? <FieldError>{error}</FieldError> : null}

      {readiness && status !== 'LIVE' ? <Readiness items={readiness} /> : null}

      <ConfirmDialog
        open={target !== null}
        title={target ? DIALOG[target].title : ''}
        consequence={target ? DIALOG[target].consequence(status) : null}
        detail={
          target === 'LIVE' ? (
            readiness ? (
              <Readiness items={readiness} compact />
            ) : null
          ) : target ? (
            <Impact view={view} target={target} />
          ) : null
        }
        confirmLabel={target ? DIALOG[target].confirm : ''}
        destructive={target === 'OFF'}
        busy={busy}
        error={error}
        onConfirm={() => {
          if (target) void apply(target);
        }}
        onCancel={() => {
          setTarget(null);
          setError(null);
        }}
      />
    </div>
  );
}

const DIALOG: Record<
  PracticeStatus,
  { title: string; confirm: string; consequence: (from: PracticeStatus) => React.ReactNode }
> = {
  OFF: {
    title: 'Turn off Sales Practice',
    confirm: 'Turn off',
    consequence: () => (
      <>
        Sales agents can&apos;t start new calls and sales leads lose the Sales Practice pages until
        it&apos;s turned back on. Calls in progress finish. Nothing is deleted.
      </>
    ),
  },
  SETUP: {
    title: 'Move Sales Practice back to setup',
    confirm: 'Back to setup',
    consequence: () => (
      <>
        Sales agents can&apos;t start new calls until it goes live again. Sales leads keep the
        dashboard and can keep editing and testing personas. Calls in progress finish.
      </>
    ),
  },
  LIVE: {
    title: 'Make Sales Practice live',
    confirm: 'Go live',
    consequence: (from) =>
      from === 'OFF' ? (
        <>
          Sales leads get the Sales Practice pages and sales agents can start calls straight away.
          Any invites waiting are sent now.
        </>
      ) : (
        <>
          Sales agents can start calls straight away, and every invite held during setup is
          emailed now. Check the list below first — a gap here is a dead end on an agent&apos;s
          first call.
        </>
      ),
  },
};

/** Who a move reaches, in counts. */
function Impact({ view, target }: { view: PracticeView; target: PracticeStatus }) {
  const lines = [
    view.liveCalls > 0
      ? `${plural(view.liveCalls, 'call is', 'calls are')} live now; ${view.liveCalls === 1 ? 'it finishes' : 'they finish'}.`
      : 'No calls are live now.',
    `${plural(view.agents, 'sales agent')} can't start new calls.`,
  ];
  if (target === 'OFF') {
    lines.push(`${plural(view.leads, 'sales lead')} lose the Sales Practice pages.`);
  }

  return (
    <ul className="space-y-1 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-[12.5px]">
      {lines.map((line) => (
        <li key={line}>{line}</li>
      ))}
    </ul>
  );
}

/**
 * What going live depends on. Each item is a word as well as a mark, so the
 * list reads the same without colour.
 */
export function Readiness({ items, compact = false }: { items: ReadinessItem[]; compact?: boolean }) {
  const gaps = items.filter((item) => !item.ok).length;

  return (
    <div
      className={
        compact
          ? ''
          : 'rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--surface)] p-3'
      }
    >
      {compact ? null : (
        <p className="text-[12.5px] font-medium">
          Ready to go live?{' '}
          <span className="font-normal text-[var(--text-muted)]">
            {gaps === 0 ? 'Everything is in place.' : `${plural(gaps, 'gap')} left.`}
          </span>
        </p>
      )}
      <ul className={`${compact ? '' : 'mt-2'} space-y-1.5 text-[12.5px]`} aria-label="Readiness">
        {items.map((item) => (
          <li key={item.key} className="flex items-start gap-2">
            <span
              aria-hidden
              className={`mt-[1px] inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[10px] font-bold ${
                item.ok
                  ? 'bg-[var(--success)] text-white'
                  : 'border border-[var(--warning)] text-[var(--warning)]'
              }`}
            >
              {item.ok ? '✓' : '!'}
            </span>
            <span className="min-w-0">
              <span className="font-medium">{item.label}</span>
              <span className="sr-only">{item.ok ? ': done.' : ': missing.'}</span>{' '}
              <span className="text-[var(--text-muted)]">{item.detail}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The platform-wide state next to the pill: a workspace can be Live and still
 *  refuse every call when the kill switch is on. */
function PlatformLine({ platform }: { platform: PracticePlatform }) {
  const throttled = platform.starts_last_minute >= platform.starts_per_minute;
  const full = platform.live_total >= platform.max_concurrent;

  return (
    <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px] text-[var(--text-muted)]">
      <span>Platform:</span>
      {platform.kill_switch_on ? (
        <StatusPill tone="danger">Kill switch on — every practice call is refused</StatusPill>
      ) : (
        <span>kill switch off</span>
      )}
      <span className={throttled ? 'font-medium text-[var(--warning)]' : ''}>
        {platform.starts_last_minute} of {platform.starts_per_minute} starts this minute
        {throttled ? ' (throttled)' : ''}
      </span>
      <span className={full ? 'font-medium text-[var(--warning)]' : ''}>
        {platform.live_total} of {platform.max_concurrent} live calls platform-wide
      </span>
    </p>
  );
}
