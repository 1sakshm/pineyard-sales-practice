'use client';

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import { ArrowLeft, ChevronLeft, ChevronRight, Flag, RefreshCw, ShieldAlert } from 'lucide-react';
import { Panel, PanelBody, PanelHeader } from '@/components/agents/panel';
import { EmptyRow } from '@/components/agents/grid-list';
import { AnswerChip, Pill } from '@/components/evals/score';
import { Skeleton } from '@/components/evals/states';
import { useLoad } from '@/components/evals/use-load';
import { Button } from '@/components/ui/primitives';
import { CallNotes } from '@/components/practice-admin/call-notes';
import { DeliveryMetrics } from '@/components/practice-admin/delivery-metrics';
import { EvidenceBlock } from '@/components/practice-admin/evidence';
import { readFilters } from '@/components/practice-admin/filters';
import { DifficultyBadge } from '@/components/practice-admin/marks';
import { OverrideControl } from '@/components/practice-admin/override-control';
import { PracticeRecording } from '@/components/practice-admin/practice-recording';
import { PracticeLoadError, practiceMessage } from '@/components/practice-admin/states';
import { useCallPolling } from '@/components/practice-admin/use-call-polling';
import {
  REP_FLAG_LABEL,
  REVIEW_REASON_LABEL,
  TOO_SHORT_REASON_LABEL,
  agentName,
  answerMissed,
  callSettling,
  callsQueryKey,
  canOverride,
  carriedSearch,
  findQuoteTurn,
  isAgentTurn,
  isPersonaTurn,
  parseMissed,
  readCallsQuery,
  statusMoved,
  transcriptTurns,
  turnClocks,
} from '@/lib/practice/calls';
import { routeNotServed } from '@/lib/errors';
import { practicePath, readIdParam, usePracticeApi } from '@/lib/practice/api';
import { formatDate, formatDuration, formatScore, rawText } from '@/lib/practice/format';
import type { AnsweredCriterion, CallDetail, CallNeighbors, TranscriptTurn } from '@/lib/practice/types';

/**
 * One practice call, as a lead coaches from it (PRD C6/C7, Top-10 #8).
 *
 * - Each scorecard point shows the AI's reason and the rep's own words that
 *   decided it; pressing the quote scrolls the transcript to that turn and
 *   highlights it. The raw extracted values sit behind "Show details", by
 *   question rather than by key.
 * - A lead can change an answer (the AI's stays beside it), mark the call
 *   reviewed, and leave coaching notes. None of it reaches the rep.
 * - The recording plays through the call-history player, with Download.
 * - Back returns to the list as it was filtered; Previous / Next walk the
 *   same filtered list. `?missed=` (from Gaps) highlights the point.
 * - A call still settling is re-read on a backing-off beat that pauses in a
 *   hidden tab and gives up after the score window (S23).
 */

function ScoreHeader({
  data,
  onRetry,
  retrying,
  retryError,
}: {
  data: CallDetail;
  onRetry: () => void;
  retrying: boolean;
  retryError: string | null;
}) {
  const scored = data.scoreStatus === 'SCORED' && data.score !== null;
  const ink = !scored ? 'text-[var(--text-muted)]' : data.passed ? 'text-[var(--success)]' : 'text-[var(--danger)]';
  const aiDiffers =
    scored && data.aiScore !== null && data.aiScore !== undefined && Math.round(data.aiScore) !== Math.round(data.score ?? 0);
  return (
    <div className="flex flex-col gap-2">
      <div
        role="group"
        aria-label={scored ? `Score ${formatScore(data.score)} out of 100` : 'No score'}
        className="flex items-center gap-4 rounded-[var(--radius-lg)] border border-[var(--border)] px-5 py-3.5"
      >
        <p className={`text-[40px] leading-none font-semibold tabular-nums ${ink}`}>
          {scored ? formatScore(data.score) : '—'}
          {scored ? <span className="ml-0.5 text-[15px] font-medium text-[var(--text-faint)]">/100</span> : null}
        </p>
        <div className="flex flex-col items-start gap-1.5">
          {data.scoreStatus === 'PENDING' ? (
            <Pill tone="active">{data.status === 'LIVE' ? 'Call in progress' : 'Scoring…'}</Pill>
          ) : data.scoreStatus === 'TOO_SHORT' ? (
            <Pill tone="muted">Too short to score</Pill>
          ) : data.scoreStatus === 'FAILED' || !scored ? (
            <Pill tone="muted">Not scored</Pill>
          ) : data.fatalFailed ? (
            <Pill tone="negative">
              <ShieldAlert size={12} aria-hidden />
              Not passed — must-pass point missed
            </Pill>
          ) : data.passed ? (
            <Pill tone="positive">Passed</Pill>
          ) : (
            <Pill tone="negative">Not passed</Pill>
          )}
          {scored && data.passScore !== null ? (
            <span className="text-[12px] text-[var(--text-muted)]">Pass score {data.passScore}</span>
          ) : null}
          {aiDiffers ? (
            <span className="text-[12px] text-[var(--text-muted)]">
              AI scored {formatScore(data.aiScore)}
              {data.aiPassed === true ? ' (passed)' : data.aiPassed === false ? ' (not passed)' : ''} before your changes
            </span>
          ) : null}
          {scored && typeof data.coveragePct === 'number' && data.coveragePct < 100 ? (
            <span className="text-[12px] text-[var(--text-muted)]" title="Share of the scorecard's weight that applied to this call">
              {Math.round(data.coveragePct)}% of the scorecard applied
            </span>
          ) : null}
          {data.scoreStatus === 'FAILED' ? (
            <Button onClick={onRetry} loading={retrying}>
              {retrying ? null : <RefreshCw size={13} aria-hidden />}
              Retry
            </Button>
          ) : null}
        </div>
      </div>
      {data.scoreStatus === 'PENDING' ? (
        <p role="status" className="text-[12.5px] text-[var(--text-muted)]">
          {data.status === 'LIVE'
            ? 'The call is still going. It is scored once it ends; this page checks now and then.'
            : "Waiting for the call's answers. This page updates on its own."}
        </p>
      ) : null}
      {data.scoreStatus === 'TOO_SHORT' ? (
        <p className="text-[12.5px] text-[var(--text-muted)]">
          {data.tooShortReason ? `${TOO_SHORT_REASON_LABEL[data.tooShortReason] ?? 'Too short'}. ` : ''}
          The call was under 60 seconds, never connected, or the rep said nothing. It counts as a call but is left out
          of every average.
        </p>
      ) : null}
      {data.scoreStatus === 'FAILED' ? (
        <p className="text-[12.5px] text-[var(--text-muted)]">
          Scoring kept failing for 30 minutes after the call. Retry asks again.
        </p>
      ) : null}
      {retryError ? (
        <p role="alert" className="text-[12.5px] text-[var(--danger)]">
          {retryError}
        </p>
      ) : null}
    </div>
  );
}

function ReviewBar({ data, onChanged }: { data: CallDetail; onChanged: (call: CallDetail) => void }) {
  const api = usePracticeApi();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const review = data.review;
  if (!review || data.scoreStatus !== 'SCORED') return null;
  const reviewed = review.reviewedAt !== null;

  const mark = async (next: boolean) => {
    setBusy(true);
    setError(null);
    try {
      onChanged(await api.markReviewed(data.id, next));
    } catch (err) {
      setError(practiceMessage(err, 'The review mark could not be saved. Try again.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className={`flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[var(--radius-lg)] border px-4 py-2.5 text-[13px] ${
        review.needsReview && !reviewed
          ? 'border-[var(--warning)]/50 bg-[var(--warning)]/[0.06]'
          : 'border-[var(--border)]'
      }`}
    >
      {reviewed ? (
        <span className="text-[var(--text-muted)]">
          Reviewed by {review.reviewedByEmail ?? 'a lead'} · {formatDate(review.reviewedAt)}
        </span>
      ) : review.needsReview ? (
        <span>
          <span className="font-medium">Needs review</span>
          {review.reasons.length > 0 ? (
            <span className="text-[var(--text-muted)]">
              {' '}
              — {review.reasons.map((r) => REVIEW_REASON_LABEL[r] ?? r).join(' · ')}
            </span>
          ) : null}
        </span>
      ) : (
        <span className="text-[var(--text-muted)]">Not reviewed yet</span>
      )}
      <span className="ml-auto">
        <Button onClick={() => void mark(!reviewed)} loading={busy} variant={reviewed ? 'ghost' : 'secondary'}>
          {reviewed ? 'Mark not reviewed' : 'Mark reviewed'}
        </Button>
      </span>
      {error ? (
        <p role="alert" className="w-full text-[12px] text-[var(--danger)]">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function RepFlagNotice({ flag }: { flag: CallDetail['repFlag'] }) {
  if (!flag) return null;
  return (
    <div role="note" className="flex gap-2.5 rounded-[var(--radius-lg)] border border-[var(--border)] px-4 py-2.5 text-[13px]">
      <Flag size={14} aria-hidden className="mt-0.5 shrink-0 text-[var(--warning)]" />
      <div>
        <p>
          <span className="font-medium">The rep reported a problem</span>
          {flag.at && !Number.isNaN(new Date(flag.at).getTime()) ? (
            <span className="text-[var(--text-muted)]"> · {formatDate(flag.at)}</span>
          ) : null}
        </p>
        <p className="text-[var(--text-muted)]">{flag.reasons.map((r) => REP_FLAG_LABEL[r] ?? r).join(' · ')}</p>
        {flag.note ? <p className="mt-0.5">“{flag.note}”</p> : null}
      </div>
    </div>
  );
}

/** Extracted keys mapped to the questions they answer; anything else keeps its key. */
function extractedRows(data: CallDetail): Array<{ id: string; label: string; value: unknown; mono: boolean }> {
  const questions = new Map<string, string>();
  for (const c of [...(data.scorecard ?? []), ...(data.answers ?? [])]) if (c.key) questions.set(c.key, c.question);
  return Object.entries(data.extracted ?? {}).map(([name, value]) => {
    if (name.endsWith('__ev')) {
      const base = name.slice(0, -4);
      const q = questions.get(base);
      return { id: name, label: q ? `Evidence for “${q}”` : name, value, mono: !q };
    }
    const q = questions.get(name);
    return { id: name, label: q ?? name, value, mono: !q };
  });
}

function ScorecardPoint({
  data,
  answer,
  highlighted,
  quoteTurn,
  onQuote,
  onChanged,
}: {
  data: CallDetail;
  answer: AnsweredCriterion;
  highlighted: boolean;
  quoteTurn: number | null;
  onQuote: (turn: number) => void;
  onChanged: (call: CallDetail) => void;
}) {
  const ref = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (highlighted) ref.current?.scrollIntoView?.({ block: 'center' });
  }, [highlighted]);
  return (
    <li
      ref={ref}
      id={`point-${answer.key}`}
      className={`flex items-start gap-3 px-4 py-3 ${highlighted ? 'bg-[var(--warning)]/[0.08] ring-1 ring-[var(--warning)]/50 ring-inset' : ''}`}
    >
      <AnswerChip answer={answer.answer} type={answer.type} />
      <div className="min-w-0 flex-1">
        <p className="text-[13px]">
          {answer.question}
          {highlighted && answerMissed(answer.answer) ? (
            <span className="ml-2 align-middle">
              <Pill tone="caution">The point you followed</Pill>
            </span>
          ) : null}
        </p>
        <p className="mt-0.5 text-[12px] text-[var(--text-muted)]">
          Weight {answer.weight}
          {answer.fatal ? ' · must-pass' : ''}
          {answer.appliesWhen ? ` · only when ${answer.appliesWhen}` : ''}
          {answer.answer === 'na' ? ' · did not apply, left out of the score' : ''}
        </p>
        <EvidenceBlock
          evidence={answer.evidence}
          pruned={data.contentPruned}
          onQuote={quoteTurn !== null ? () => onQuote(quoteTurn) : undefined}
        />
        <OverrideControl callId={data.id} criterion={answer} enabled={canOverride(data)} onChanged={onChanged} />
      </div>
    </li>
  );
}

function Transcript({
  turns,
  personaName,
  agentLabel,
  startedAt,
  highlighted,
  turnRefs,
  pruned,
}: {
  turns: TranscriptTurn[] | null;
  personaName: string;
  agentLabel: string;
  startedAt: string;
  highlighted: number | null;
  turnRefs: React.MutableRefObject<Array<HTMLLIElement | null>>;
  pruned: boolean;
}) {
  if (!turns) {
    return (
      <EmptyRow>
        {pruned ? "This call's transcript was removed under the workspace's retention rule." : 'No transcript was kept for this call.'}
      </EmptyRow>
    );
  }
  if (turns.length === 0) return <EmptyRow>Nothing was said on this call.</EmptyRow>;
  const clocks = turnClocks(turns, startedAt);
  return (
    <ol
      role="region"
      aria-label="Transcript"
      tabIndex={0}
      className="flex max-h-[min(72vh,760px)] flex-col gap-2 overflow-y-auto p-3 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--accent)]"
    >
      {turns.map((turn, index) => {
        const agent = isAgentTurn(turn);
        const persona = isPersonaTurn(turn);
        // The platform's transcript is untyped JSON: a non-string role or
        // content rendered as a React child would throw and blank the page.
        const speaker = agent ? agentLabel : persona ? personaName : String(turn.role ?? 'Unknown');
        const content = typeof turn.content === 'string' ? turn.content : rawText(turn.content);
        const lit = highlighted === index;
        return (
          <li
            key={index}
            id={`turn-${index}`}
            ref={(node) => {
              turnRefs.current[index] = node;
            }}
            tabIndex={-1}
            className={`flex flex-col outline-none ${agent ? 'items-end' : persona ? 'items-start' : 'items-center'}`}
          >
            <span className="text-[11.5px] font-medium text-[var(--text-faint)]">
              {speaker}
              {clocks[index] ? <span className="ml-1.5 font-normal tabular-nums">{clocks[index]}</span> : null}
            </span>
            <p
              className={`max-w-[85%] rounded-[var(--radius)] border px-3 py-2 text-[13px] whitespace-pre-wrap transition-colors ${
                lit
                  ? 'border-[var(--accent)] bg-[var(--accent)]/[0.08] ring-2 ring-[var(--accent)]/40'
                  : `border-[var(--border)] ${agent ? 'bg-[var(--surface)]' : ''}`
              }`}
            >
              {content}
              {lit ? <span className="sr-only"> (the quoted turn)</span> : null}
            </p>
          </li>
        );
      })}
    </ol>
  );
}

function CallBody() {
  const api = usePracticeApi();
  const workspaceId = api.workspaceId ?? '';
  const params = useParams<{ callId?: string | string[] }>();
  const callId = readIdParam(params?.callId) ?? '';
  const search = useSearchParams();
  const searchText = search?.toString() ?? '';
  const listSearch = useMemo(() => carriedSearch(new URLSearchParams(searchText)), [searchText]);
  const missed = useMemo(() => parseMissed(new URLSearchParams(searchText).get('missed')), [searchText]);

  const key = api.workspaceId && callId ? `practice-call|${api.workspaceId}|${callId}` : null;
  const detail = useLoad<CallDetail>(key, () => api.call(callId));
  const data = detail.data;
  const refreshDetail = detail.refresh;

  // Previous / Next walk the list exactly as it was filtered.
  const neighborQuery = useMemo(() => {
    return { ...readFilters(searchText).query, ...readCallsQuery(new URLSearchParams(searchText)) };
  }, [searchText]);
  const neighbors = useLoad<CallNeighbors>(
    key ? `practice-call-neighbors|${key}|${callsQueryKey(neighborQuery)}` : null,
    () => api.callNeighbors(callId, neighborQuery),
  );

  const [retrying, setRetrying] = useState(false);
  const [retryError, setRetryError] = useState<string | null>(null);
  const [showDetails, setShowDetails] = useState(false);
  const [highlightedTurn, setHighlightedTurn] = useState<number | null>(null);
  const turnRefs = useRef<Array<HTMLLIElement | null>>([]);

  // S23: the beat reads the cheap status endpoint (its own rate budget) and
  // re-reads the whole call only when that says something moved. An older
  // backend without the route falls back to the full read.
  const dataRef = useRef<CallDetail | null>(null);
  dataRef.current = data ?? null;
  const statusServed = useRef(true);
  const pollCall = useCallback(async () => {
    if (statusServed.current) {
      try {
        const status = await api.callStatus(callId);
        if (!statusMoved(dataRef.current, status)) return;
      } catch (err) {
        if (!routeNotServed(err)) throw err;
        statusServed.current = false;
      }
    }
    await refreshDetail();
  }, [api, callId, refreshDetail]);
  const polling = useCallPolling(callSettling(data), pollCall, { live: data?.status === 'LIVE' });

  useEffect(() => {
    setHighlightedTurn(null);
    setShowDetails(false);
    turnRefs.current = [];
  }, [callId]);

  const turns = useMemo(() => transcriptTurns(data?.transcript), [data?.transcript]);
  const quoteTurns = useMemo(() => {
    const map = new Map<string, number | null>();
    for (const answer of data?.answers ?? []) map.set(answer.key, turns ? findQuoteTurn(turns, answer.evidence?.quote) : null);
    return map;
  }, [data?.answers, turns]);

  const showTurn = (index: number) => {
    setHighlightedTurn(index);
    const node = turnRefs.current[index];
    node?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
    node?.focus({ preventScroll: true });
  };

  const retry = async () => {
    if (!data) return;
    setRetrying(true);
    setRetryError(null);
    try {
      detail.set(await api.rescore(data.id));
      polling.restart();
    } catch (err) {
      setRetryError(practiceMessage(err, 'Scoring could not be retried. Try again.'));
    } finally {
      setRetrying(false);
    }
  };

  const listHref = `${practicePath(workspaceId, 'calls')}${listSearch}`;
  const callHref = (id: string) => `${practicePath(workspaceId, `calls/${encodeURIComponent(id)}`)}${listSearch}`;

  const nav = (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <Link
        href={listHref}
        className="inline-flex items-center gap-1.5 text-[12.5px] text-[var(--text-muted)] hover:text-[var(--text)]"
      >
        <ArrowLeft size={14} aria-hidden />
        Practice calls
      </Link>
      <nav aria-label="Other calls in this list" className="flex items-center gap-1">
        {neighbors.data?.prevId ? (
          <Link
            href={callHref(neighbors.data.prevId)}
            rel="prev"
            className="inline-flex h-8 items-center gap-1 rounded-[var(--radius)] px-2 text-[12.5px] text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
          >
            <ChevronLeft size={14} aria-hidden />
            Previous call
          </Link>
        ) : (
          <span aria-disabled className="inline-flex h-8 items-center gap-1 px-2 text-[12.5px] text-[var(--text-faint)]">
            <ChevronLeft size={14} aria-hidden />
            Previous call
          </span>
        )}
        {neighbors.data?.nextId ? (
          <Link
            href={callHref(neighbors.data.nextId)}
            rel="next"
            className="inline-flex h-8 items-center gap-1 rounded-[var(--radius)] px-2 text-[12.5px] text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
          >
            Next call
            <ChevronRight size={14} aria-hidden />
          </Link>
        ) : (
          <span aria-disabled className="inline-flex h-8 items-center gap-1 px-2 text-[12.5px] text-[var(--text-faint)]">
            Next call
            <ChevronRight size={14} aria-hidden />
          </span>
        )}
      </nav>
    </div>
  );

  if (detail.error) {
    return (
      <div className="flex flex-col gap-4">
        {nav}
        <PracticeLoadError error={detail.error} what="this call" onRetry={detail.reload} />
      </div>
    );
  }
  if (detail.loading || !data) {
    return (
      <div role="status" aria-label="Loading the call" className="flex flex-col gap-3">
        {nav}
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-24 w-full" />
      </div>
    );
  }

  const answers = data.answers ?? [];
  const extracted = extractedRows(data);
  const highlightKey = missed && missed.personaId === data.personaId ? missed.key : null;
  const agentLabel = data.isLeadTest || !data.agent ? 'Lead (test call)' : agentName(data.agent);
  const settled = data.status !== 'LIVE' && data.scoreStatus !== 'PENDING';
  const credits = data.credits !== null && data.credits !== undefined && data.credits !== '' ? String(data.credits) : null;

  return (
    <div className="flex flex-col gap-5">
      {nav}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 className="flex flex-wrap items-center gap-2 text-[17px] font-semibold">
            {data.agent && !data.isLeadTest ? (
              <Link
                href={practicePath(workspaceId, `agents/${encodeURIComponent(data.agent.id)}`)}
                className="hover:underline"
              >
                {agentName(data.agent)}
              </Link>
            ) : (
              <span>Test call</span>
            )}
            {data.isLeadTest ? <Pill tone="muted">Lead test · left out of reports</Pill> : null}
            {data.repFlagged || data.repFlag ? (
              <Pill tone="caution">
                <Flag size={11} aria-hidden />
                Rep flagged
              </Pill>
            ) : null}
          </h2>
          {data.agent?.name && !data.isLeadTest ? (
            <p className="text-[12.5px] text-[var(--text-muted)]">{data.agent.email}</p>
          ) : null}
          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-[var(--text-muted)]">
            <span className="font-medium text-[var(--text)]">{data.personaName}</span>
            <DifficultyBadge difficulty={data.difficulty} />
            <span>· {formatDate(data.startedAt)}</span>
            <span>· {formatDuration(data.durationSecs)}</span>
            {data.scorecardVersion !== null && data.scorecardVersion !== undefined ? (
              <span>· scorecard v{data.scorecardVersion}</span>
            ) : null}
            {credits ? <span>· {credits} credits</span> : null}
            {data.assignmentId ? (
              <span>
                ·{' '}
                <Link
                  href={`${practicePath(workspaceId, 'calls')}?assignment=${encodeURIComponent(data.assignmentId)}`}
                  className="hover:underline"
                >
                  part of an assignment
                </Link>
              </span>
            ) : null}
          </p>
        </div>
        <ScoreHeader data={data} onRetry={() => void retry()} retrying={retrying} retryError={retryError} />
      </div>

      {polling.gaveUp ? (
        <p role="status" className="flex flex-wrap items-center gap-2 text-[12.5px] text-[var(--text-muted)]">
          Stopped checking for a score after 45 minutes.
          <Button
            onClick={() => {
              void detail.refresh();
              polling.restart();
            }}
          >
            <RefreshCw size={13} aria-hidden />
            Check again
          </Button>
        </p>
      ) : null}

      <ReviewBar data={data} onChanged={detail.set} />
      <RepFlagNotice flag={data.repFlag} />

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-5">
          <Panel>
            <PanelHeader
              title="Scorecard"
              meta={
                <span className="flex items-center gap-3">
                  <span>{answers.length === 1 ? '1 point' : `${answers.length} points`}</span>
                  {answers.length > 0 || extracted.length > 0 ? (
                    <button
                      type="button"
                      aria-expanded={showDetails}
                      onClick={() => setShowDetails((v) => !v)}
                      className="rounded-[var(--radius)] px-1 text-[12px] font-medium text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
                    >
                      {showDetails ? 'Hide details' : 'Show details'}
                    </button>
                  ) : null}
                </span>
              }
            />
            {answers.length === 0 ? (
              <EmptyRow>
                {data.scoreStatus === 'SCORED' ? 'No scorecard answers were recorded.' : 'No answers yet.'}
              </EmptyRow>
            ) : (
              <ul className="divide-y divide-[var(--border)]">
                {answers.map((answer) => (
                  <ScorecardPoint
                    key={answer.key}
                    data={data}
                    answer={answer}
                    highlighted={highlightKey === answer.key}
                    quoteTurn={quoteTurns.get(answer.key) ?? null}
                    onQuote={showTurn}
                    onChanged={detail.set}
                  />
                ))}
              </ul>
            )}
            {showDetails ? (
              <div className="border-t border-[var(--border)]">
                <PanelBody>
                  <p className="mb-2 text-[12px] font-medium text-[var(--text-muted)]">What the AI extracted</p>
                  {extracted.length === 0 ? (
                    <p className="text-[13px] text-[var(--text-faint)]">
                      {data.contentPruned ? 'Removed under the retention rule.' : 'Nothing was extracted from this call.'}
                    </p>
                  ) : (
                    <dl className="grid grid-cols-1 gap-x-4 gap-y-1.5 text-[13px] sm:grid-cols-[minmax(160px,auto)_1fr]">
                      {extracted.map((row) => (
                        <div key={row.id} className="contents">
                          <dt className={row.mono ? 'font-mono text-[12px] text-[var(--text-muted)]' : 'text-[var(--text-muted)]'}>
                            {row.label}
                          </dt>
                          <dd className="break-words font-mono text-[12px]">{rawText(row.value)}</dd>
                        </div>
                      ))}
                    </dl>
                  )}
                  {data.scoringRulesVersion ? (
                    <p className="mt-2 text-[11.5px] text-[var(--text-faint)]">Scored with rules v{data.scoringRulesVersion}.</p>
                  ) : null}
                </PanelBody>
              </div>
            ) : null}
          </Panel>

          <Panel>
            <PanelHeader title="Delivery" />
            <DeliveryMetrics delivery={data.delivery} />
          </Panel>

          <section id="notes" aria-label="Coaching notes" className="scroll-mt-4">
            <Panel>
              <PanelHeader title="Coaching notes" meta={data.notes?.length ? `${data.notes.length}` : undefined} />
              <CallNotes
                callId={data.id}
                notes={data.notes ?? []}
                onNotesChange={(notes) => detail.set({ ...data, notes })}
              />
            </Panel>
          </section>
        </div>

        <div className="flex min-w-0 flex-col gap-5">
          <Panel>
            <PanelHeader title="Recording" />
            <PanelBody>
              <PracticeRecording
                workspaceId={workspaceId}
                callId={data.id}
                available={Boolean(data.recording?.available) && !data.contentPruned}
                settled={settled}
              />
            </PanelBody>
          </Panel>
          <Panel>
            <PanelHeader title="Transcript" meta={highlightedTurn !== null ? 'Quoted turn highlighted' : undefined} />
            <Transcript
              turns={turns}
              personaName={data.personaName}
              agentLabel={agentLabel}
              startedAt={data.startedAt}
              highlighted={highlightedTurn}
              turnRefs={turnRefs}
              pruned={Boolean(data.contentPruned)}
            />
          </Panel>
        </div>
      </div>
    </div>
  );
}

export default function PracticeCallPage() {
  return (
    <Suspense
      fallback={
        <div role="status" aria-label="Loading the call" className="flex flex-col gap-3">
          <Skeleton className="h-8 w-64" />
          <Skeleton className="h-24 w-full" />
        </div>
      }
    >
      <CallBody />
    </Suspense>
  );
}
