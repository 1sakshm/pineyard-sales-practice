'use client';

import Link from 'next/link';
import { Eye, Flag, PencilLine, ShieldAlert } from 'lucide-react';
import { GridCell, GridList, GridRow, RowLink, type GridColumn } from '@/components/agents/grid-list';
import { Pill } from '@/components/evals/score';
import { Checkbox } from '@/components/ui/primitives';
import { DifficultyBadge, PassedPill, ScoreCell } from './marks';
import { REVIEW_REASON_LABEL, TOO_SHORT_REASON_LABEL, agentName } from '@/lib/practice/calls';
import { formatDuration } from '@/lib/practice/format';
import { practicePath } from '@/lib/practice/api';
import { absoluteTime } from '@/lib/format';
import type { CallRow, ReviewRow } from '@/lib/practice/types';

/**
 * Practice calls as rows, each linking to its call view. Shared by Calls, the
 * review queue and the agent report.
 *
 * - A FAILED row carries its own "Retry scoring" (inline, no detour), and is
 *   selectable for the bulk retry when the page offers one.
 * - A must-pass miss says so as the result's reason, not just "Not passed".
 * - TOO_SHORT rows are greyed: they count as calls and are in no average.
 * - Marks for a call needing review, changed by a lead, flagged by the agent,
 *   or a lead's own test call — each a word for screen readers, not an icon
 *   alone.
 */

const COLUMNS: GridColumn[] = [
  { key: 'agent', label: 'Rep' },
  { key: 'persona', label: 'Persona' },
  { key: 'difficulty', label: 'Difficulty' },
  { key: 'started', label: 'Started' },
  { key: 'duration', label: 'Duration', align: 'end' },
  { key: 'score', label: 'Score', align: 'end' },
  { key: 'passed', label: 'Result' },
];
const WIDTHS = ['minmax(170px,1.4fr)', 'minmax(140px,1.2fr)', '90px', '150px', '70px', '130px', 'minmax(160px,auto)'];

/** "24 Nov, 10:04", with the year when it is not this year's. */
export function startedText(iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString(undefined, {
    day: 'numeric',
    month: 'short',
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
    hour: 'numeric',
    minute: '2-digit',
  });
}

function ResultCell({
  call,
  onRetry,
  retrying,
}: {
  call: CallRow;
  onRetry?: (id: string) => void;
  retrying: boolean;
}) {
  if (call.scoreStatus === 'FAILED' && onRetry) {
    return (
      <button
        type="button"
        onClick={() => onRetry(call.id)}
        disabled={retrying}
        className="rounded-[var(--radius)] border border-[var(--border-control)] px-2 py-0.5 text-[12px] font-medium hover:bg-[var(--surface-hover)] disabled:opacity-60"
      >
        {retrying ? 'Retrying…' : 'Retry scoring'}
        <span className="sr-only"> for this call</span>
      </button>
    );
  }
  if (call.scoreStatus === 'TOO_SHORT') {
    return (
      <span className="text-[12px] text-[var(--text-faint)]">
        {call.tooShortReason ? TOO_SHORT_REASON_LABEL[call.tooShortReason] ?? 'Too short' : 'Too short'}
      </span>
    );
  }
  if (call.scoreStatus === 'SCORED' && call.passed === false && call.fatalFailed) {
    return (
      <Pill tone="negative">
        <ShieldAlert size={12} aria-hidden />
        Must-pass missed
      </Pill>
    );
  }
  return <PassedPill passed={call.scoreStatus === 'SCORED' ? call.passed : null} />;
}

function Marks({ call }: { call: CallRow }) {
  const marks: Array<{ key: string; icon: React.ReactNode; words: string }> = [];
  if (call.needsReview && !call.reviewed)
    marks.push({ key: 'review', icon: <Eye size={12} aria-hidden />, words: 'Needs review' });
  if (call.overridden) marks.push({ key: 'override', icon: <PencilLine size={12} aria-hidden />, words: 'Changed by a lead' });
  if (call.repFlagged) marks.push({ key: 'flag', icon: <Flag size={12} aria-hidden />, words: 'Flagged by the rep' });
  if (marks.length === 0) return null;
  return (
    <span className="ml-1.5 inline-flex items-center gap-1 align-middle text-[var(--warning)]">
      {marks.map((m) => (
        <span key={m.key} title={m.words} className="inline-flex">
          {m.icon}
          <span className="sr-only">{m.words}</span>
        </span>
      ))}
    </span>
  );
}

/**
 * Why a review-queue row is in the queue, as labelled chips (words, not
 * colour). A reason this build does not know prints as sent rather than
 * vanishing. Renders nothing for an ordinary call row.
 */
export function ReviewReasons({ reasons }: { reasons?: ReviewRow['reviewReasons'] }) {
  if (!reasons || reasons.length === 0) return null;
  return (
    <span className="mt-1 flex flex-wrap gap-1">
      <span className="sr-only">In the queue because: </span>
      {reasons.map((r) => (
        <span
          key={r}
          className="inline-flex items-center rounded-full border border-[var(--border)] bg-[var(--surface-hover)] px-2 py-px text-[11px] font-medium text-[var(--text)]"
        >
          {REVIEW_REASON_LABEL[r] ?? r}
        </span>
      ))}
    </span>
  );
}

function CallCard({
  call,
  href,
  who,
  hideAgent,
  onRetry,
  retrying,
  selectable,
  selected,
  onToggle,
}: {
  call: CallRow & Pick<ReviewRow, 'reviewReasons'>;
  href: string;
  who: string;
  hideAgent: boolean;
  onRetry?: (id: string) => void;
  retrying: boolean;
  selectable: boolean;
  selected: boolean;
  onToggle?: (id: string, on: boolean) => void;
}) {
  const tooShort = call.scoreStatus === 'TOO_SHORT';
  const title = hideAgent ? call.personaName : who;
  return (
    <li
      className={`rounded-[var(--radius-lg)] border border-[var(--border)] px-3.5 py-3 text-[13px] ${
        tooShort ? 'text-[var(--text-muted)] opacity-70' : ''
      }`}
    >
      <div className="flex items-start gap-2.5">
        {selectable && call.scoreStatus === 'FAILED' ? (
          <Checkbox
            aria-label={`Select the call by ${who} on ${startedText(call.startedAt)} for retry`}
            checked={selected}
            onChange={(event) => onToggle?.(call.id, event.target.checked)}
            className="mt-0.5"
          />
        ) : null}
        <div className="min-w-0 flex-1">
          <Link href={href} className="block truncate font-medium hover:underline">
            {title}
          </Link>
          <span className="block truncate text-[12px] text-[var(--text-muted)]">
            {hideAgent ? null : <>{call.personaName} · </>}
            <span title={absoluteTime(call.startedAt)}>{startedText(call.startedAt)}</span>
          </span>
        </div>
        <Marks call={call} />
      </div>
      {call.missed ? (
        <span className="mt-1 block text-[11.5px] text-[var(--danger)]">Missed: {call.missed.question}</span>
      ) : null}
      <ReviewReasons reasons={call.reviewReasons} />
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[12px]">
        <DifficultyBadge difficulty={call.difficulty} />
        <span className="tabular-nums text-[var(--text-muted)]">{formatDuration(call.durationSecs)}</span>
        <ScoreCell score={call.score} status={call.scoreStatus} />
        <ResultCell call={call} onRetry={onRetry} retrying={retrying} />
      </div>
    </li>
  );
}

export function PracticeCallsTable({
  rows,
  label,
  workspaceId,
  hideAgent = false,
  linkSearch = '',
  onRetry,
  retryingIds,
  selected,
  onToggle,
}: {
  /** Review-queue rows carry `reviewReasons`, shown under the persona. */
  rows: Array<CallRow & Pick<ReviewRow, 'reviewReasons'>>;
  label: string;
  workspaceId: string;
  hideAgent?: boolean;
  /** Appended to each call link so the call view can go Back to this list as filtered. */
  linkSearch?: string;
  /** Inline "Retry scoring" on FAILED rows. */
  onRetry?: (id: string) => void;
  retryingIds?: ReadonlySet<string>;
  /** Bulk selection of FAILED rows. */
  selected?: ReadonlySet<string>;
  onToggle?: (id: string, on: boolean) => void;
}) {
  const selectable = Boolean(selected && onToggle);
  const columns = [
    ...(selectable ? [{ key: 'select', label: '', srLabel: 'Select for retry' }] : []),
    ...(hideAgent ? COLUMNS.slice(1) : COLUMNS),
  ];
  const template = [...(selectable ? ['28px'] : []), ...(hideAgent ? WIDTHS.slice(1) : WIDTHS)].join(' ');
  const hrefOf = (call: CallRow) => `${practicePath(workspaceId, `calls/${encodeURIComponent(call.id)}`)}${linkSearch}`;
  const whoOf = (call: CallRow) => (call.isLeadTest || !call.agent ? 'Lead test call' : agentName(call.agent));
  return (
    <>
    {/* Below sm the rows are cards: the grid needs 800px+ and a phone would scroll sideways. */}
    <ul className="flex flex-col gap-2 p-3 sm:hidden" aria-label={label}>
      {rows.map((call) => (
        <CallCard
          key={call.id}
          call={call}
          href={hrefOf(call)}
          who={whoOf(call)}
          hideAgent={hideAgent}
          onRetry={onRetry}
          retrying={retryingIds?.has(call.id) ?? false}
          selectable={selectable}
          selected={selected?.has(call.id) ?? false}
          onToggle={onToggle}
        />
      ))}
    </ul>
    <div className="hidden overflow-x-auto sm:block">
      <div className={hideAgent ? 'min-w-[800px]' : 'min-w-[980px]'}>
        <GridList columns={columns} template={template} label={label}>
          {rows.map((call) => {
            const href = hrefOf(call);
            const tooShort = call.scoreStatus === 'TOO_SHORT';
            const who = whoOf(call);
            const persona = (
              <span className="font-medium">
                {call.personaName}
                {call.missed ? (
                  <span className="sr-only">, missed “{call.missed.question}”</span>
                ) : null}
              </span>
            );
            return (
              <GridRow
                key={call.id}
                template={template}
                interactive
                className={tooShort ? 'text-[var(--text-muted)] opacity-70' : ''}
              >
                {selectable ? (
                  <GridCell raised>
                    {call.scoreStatus === 'FAILED' ? (
                      <Checkbox
                        aria-label={`Select the call by ${who} on ${startedText(call.startedAt)} for retry`}
                        checked={selected!.has(call.id)}
                        onChange={(event) => onToggle!(call.id, event.target.checked)}
                      />
                    ) : null}
                  </GridCell>
                ) : null}
                {hideAgent ? null : (
                  <GridCell>
                    <RowLink href={href}>
                      <span className="font-medium">{who}</span>
                    </RowLink>
                    <Marks call={call} />
                  </GridCell>
                )}
                <GridCell>
                  {hideAgent ? (
                    <>
                      <RowLink href={href}>{persona}</RowLink>
                      <Marks call={call} />
                    </>
                  ) : (
                    persona
                  )}
                  {call.missed ? (
                    <span className="mt-0.5 block truncate text-[11.5px] text-[var(--danger)]" aria-hidden>
                      Missed: {call.missed.question}
                    </span>
                  ) : null}
                  <ReviewReasons reasons={call.reviewReasons} />
                </GridCell>
                <GridCell>
                  <DifficultyBadge difficulty={call.difficulty} />
                </GridCell>
                <GridCell className="text-[var(--text-muted)]">
                  <span title={absoluteTime(call.startedAt)}>{startedText(call.startedAt)}</span>
                </GridCell>
                <GridCell align="end" className="tabular-nums">
                  {formatDuration(call.durationSecs)}
                </GridCell>
                <GridCell align="end">
                  <ScoreCell score={call.score} status={call.scoreStatus} />
                </GridCell>
                <GridCell raised={call.scoreStatus === 'FAILED' && Boolean(onRetry)}>
                  <ResultCell call={call} onRetry={onRetry} retrying={retryingIds?.has(call.id) ?? false} />
                </GridCell>
              </GridRow>
            );
          })}
        </GridList>
      </div>
    </div>
    </>
  );
}
