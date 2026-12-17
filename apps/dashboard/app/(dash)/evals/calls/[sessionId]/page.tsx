'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ArrowLeft, ExternalLink, Loader2, RefreshCw, ShieldAlert } from 'lucide-react';
import { Panel, PanelHeader } from '@/components/agents/panel';
import { Button } from '@/components/ui/primitives';
import { toast } from '@/components/ui/toast';
import { CallTranscript } from '@/components/calls/transcript';
import { RecordingPlayer } from '@/components/calls/recording-player';
import { useLoad } from '@/components/evals/use-load';
import { LoadError, Skeleton } from '@/components/evals/states';
import { ResultPill, ReviewedMark } from '@/components/evals/score';
import { CriterionRow } from '@/components/evals/criterion-row';
import { ApiError, useApi } from '@/lib/api';
import { userMessage } from '@/lib/errors';
import { useCanManageEvals, useEvalsApi } from '@/lib/evals/api';
import {
  callTime,
  findEvidenceLine,
  percent,
  scoreText,
  scoreTone,
  sectionPoints,
} from '@/lib/evals/format';
import { duration } from '@/lib/format';
import type { Answer, CriterionResult, EvaluationDetail } from '@/lib/evals/types';
import type { Transcript } from '@/lib/types';

/**
 * One scored call: the score, the scorecard answer by answer with the proof
 * behind each, and the conversation beside it.
 *
 * Evidence is a link into the transcript. Clicking a quote highlights the line
 * it came from and scrolls it into view, so a reviewer checks the claim
 * against what was actually said rather than taking the reason on trust.
 */

const TURN_PREFIX = 'eval-turn';

const SCORE_INK: Record<string, string> = {
  positive: 'text-[var(--success)]',
  caution: 'text-[var(--warning)]',
  negative: 'text-[var(--danger)]',
  muted: 'text-[var(--text-muted)]',
};

function BackLink() {
  return (
    <Link
      href="/evals/calls"
      className="inline-flex items-center gap-1.5 text-[12.5px] text-[var(--text-muted)] hover:text-[var(--text)]"
    >
      <ArrowLeft size={14} aria-hidden />
      Scored calls
    </Link>
  );
}

function DetailSkeleton() {
  return (
    <div role="status" aria-label="Loading the scored call" className="mt-4">
      <div className="flex gap-6">
        <Skeleton className="h-[84px] w-[120px] rounded-[var(--radius-lg)]" />
        <div className="flex-1 space-y-2 pt-2">
          <Skeleton className="h-5 w-56" />
          <Skeleton className="h-3.5 w-80" />
        </div>
      </div>
      <div className="mt-6 grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(340px,440px)]">
        <Skeleton className="h-[420px] rounded-[var(--radius-lg)]" />
        <Skeleton className="h-[420px] rounded-[var(--radius-lg)]" />
      </div>
    </div>
  );
}

function groupBySection(results: CriterionResult[]) {
  const sections: { name: string; results: CriterionResult[] }[] = [];
  for (const result of results) {
    const name = result.section || 'Questions';
    let group = sections.find((s) => s.name === name);
    if (!group) {
      group = { name, results: [] };
      sections.push(group);
    }
    group.results.push(result);
  }
  return sections;
}

function prefersReducedMotion(): boolean {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

export default function EvaluationDetailPage() {
  const evals = useEvalsApi();
  const api = useApi();
  const canManage = useCanManageEvals();
  const params = useParams<{ sessionId: string }>();
  const sessionId = Array.isArray(params.sessionId) ? params.sessionId[0] : params.sessionId;

  const key = evals.workspaceId && sessionId ? `evaluation|${evals.workspaceId}|${sessionId}` : null;
  const detail = useLoad<EvaluationDetail>(key, () => evals.getEvaluation(sessionId));
  const data = detail.data;

  const [highlight, setHighlight] = useState<{ id: string; index: number; quote: string } | null>(null);
  const [rerunning, setRerunning] = useState(false);

  /* Recording: the calls page's own token route, keyed on the call id. */
  const [token, setToken] = useState<string | null>(null);
  const [tokenFailed, setTokenFailed] = useState(false);
  const wanted = useRef<string | null>(null);
  const callId = data?.call_id ?? null;
  const playable = Boolean(data?.has_recording && callId);
  wanted.current = playable ? `${evals.workspaceId}|${callId}` : null;

  const mint = useCallback(async () => {
    const requested = wanted.current;
    if (!requested || !evals.workspaceId || !callId) return;
    setTokenFailed(false);
    try {
      const minted = await api<{ token: string }>(
        `/api/workspaces/${evals.workspaceId}/calls/${encodeURIComponent(callId)}/recording-token`,
      );
      if (wanted.current === requested) setToken(minted.token);
    } catch {
      if (wanted.current !== requested) return;
      setToken(null);
      setTokenFailed(true);
    }
  }, [api, evals.workspaceId, callId]);

  useEffect(() => {
    setToken(null);
    setTokenFailed(false);
    if (playable) void mint();
  }, [playable, mint]);

  useEffect(() => setHighlight(null), [key]);

  const transcript: Transcript = useMemo(
    () =>
      data && data.transcript.length > 0
        ? { kind: 'turns', turns: data.transcript }
        : { kind: 'unavailable', reason: null },
    [data],
  );

  const sections = useMemo(() => (data ? groupBySection(data.results) : []), [data]);
  const evidenceLines = useMemo(() => {
    const lines = new Map<string, (number | null)[]>();
    for (const result of data?.results ?? []) {
      lines.set(
        result.key,
        result.evidence.map((evidence) => findEvidenceLine(data?.transcript ?? [], evidence)),
      );
    }
    return lines;
  }, [data]);

  const openEvidence = (result: CriterionResult, index: number) => {
    const line = evidenceLines.get(result.key)?.[index];
    if (line === null || line === undefined) return;
    setHighlight({ id: `${result.key}:${index}`, index: line, quote: result.evidence[index]?.quote ?? '' });
    requestAnimationFrame(() => {
      document
        .getElementById(`${TURN_PREFIX}-${line}`)
        ?.scrollIntoView({ block: 'center', behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
    });
  };

  const override = async (result: CriterionResult, answer: Answer, note: string) => {
    if (!data) return;
    const before = data.score;
    try {
      const next = await evals.overrideEvaluation(data.session_id, [
        { key: result.key, answer, ...(note ? { note } : {}) },
      ]);
      detail.set(next);
      const after = scoreText(next.score);
      toast.success(
        'Answer changed',
        after !== null && next.score !== before ? `The call now scores ${after}.` : 'The score is unchanged.',
      );
    } catch (err) {
      throw new Error(userMessage(err, 'The answer could not be changed. Try again.'));
    }
  };

  const rerun = async () => {
    if (!data) return;
    setRerunning(true);
    try {
      const next = await evals.rerunEvaluation(data.session_id);
      detail.set(next);
      toast.success('Scoring requested', 'The score updates here when it is ready.');
    } catch (err) {
      toast.danger(
        'Could not request scoring',
        userMessage(err, 'Try again in a moment.', {
          NO_SCORECARD: 'This agent has no scorecard attached. Attach one in Scorecards, then try again.',
        }),
      );
    } finally {
      setRerunning(false);
    }
  };

  if (detail.error instanceof ApiError && detail.error.status === 404) {
    return (
      <div>
        <BackLink />
        <div className="mt-6 rounded-[var(--radius-lg)] border border-dashed border-[var(--border-strong)] px-5 py-12 text-center">
          <p className="text-[13.5px] font-medium">That scored call is not in this workspace</p>
          <p className="mx-auto mt-1 max-w-[52ch] text-[13px] text-[var(--text-muted)]">
            It may belong to another workspace, or the call has not been scored. Only calls by this
            workspace&rsquo;s agents are shown here.
          </p>
        </div>
      </div>
    );
  }

  if (detail.error) {
    return (
      <div>
        <BackLink />
        <div className="mt-4">
          <LoadError error={detail.error} what="this scored call" onRetry={detail.reload} />
        </div>
      </div>
    );
  }

  if (detail.loading || !data) {
    return (
      <div>
        <BackLink />
        <DetailSkeleton />
      </div>
    );
  }

  const tone = scoreTone({ score: data.score, passed: data.passed, fatal: data.fatal_failed });
  const score = scoreText(data.score);
  const fatalMisses = data.results.filter((r) => r.fatal && r.answer === 'no');
  const pending = data.status === 'pending';
  const scoreFailed = data.status === 'failed';

  return (
    <div>
      <BackLink />

      <header className="mt-4 flex flex-col gap-5 sm:flex-row sm:items-start">
        <div
          className="flex shrink-0 items-center gap-4 rounded-[var(--radius-lg)] border border-[var(--border)] px-5 py-3.5"
          aria-label={score === null ? 'Not scored yet' : `Score ${score} out of 100`}
          role="group"
        >
          <p className={`text-[44px] leading-none font-semibold tracking-[-0.03em] tabular-nums ${SCORE_INK[tone]}`}>
            {score ?? '—'}
            {score !== null ? (
              <span className="ml-0.5 text-[15px] font-medium tracking-normal text-[var(--text-faint)]">/100</span>
            ) : null}
          </p>
          <div className="flex flex-col items-start gap-1.5">
            <ResultPill row={data} />
            <ReviewedMark reviewed={data.reviewed} />
          </div>
        </div>

        <div className="min-w-0 flex-1">
          <h2 className="text-[17px] font-semibold tracking-[-0.01em]">
            {data.agent_name ?? 'Unknown agent'}
          </h2>
          <p className="mt-1 flex flex-wrap gap-x-1.5 text-[13px] text-[var(--text-muted)]">
            <span>{data.scorecard_name ?? 'Scorecard'}</span>
            <span aria-hidden>·</span>
            <span>{callTime(data.started_at ?? data.created_at) ?? 'Time not recorded'}</span>
            {duration(data.duration_seconds) ? (
              <>
                <span aria-hidden>·</span>
                <span className="tabular-nums">{duration(data.duration_seconds)}</span>
              </>
            ) : null}
          </p>
          {data.reviewed && data.reviewed_by ? (
            <p className="mt-1 text-[12px] text-[var(--text-faint)]">
              Reviewed by {data.reviewed_by}
              {data.reviewed_at ? `, ${callTime(data.reviewed_at)}` : ''}
            </p>
          ) : null}
        </div>

        <div className="flex shrink-0 flex-wrap gap-2">
          {callId ? (
            <Link
              href={`/calls/${encodeURIComponent(callId)}`}
              className="inline-flex h-9 items-center gap-1.5 rounded-[var(--radius)] border border-[var(--border-control)] px-3 text-[13px] font-medium hover:bg-[var(--surface-hover)]"
            >
              Open call
              <ExternalLink size={13} aria-hidden />
            </Link>
          ) : null}
          {scoreFailed || data.results.length === 0 ? (
            <Button onClick={() => void rerun()} loading={rerunning}>
              {rerunning ? null : <RefreshCw size={14} aria-hidden />}
              Score again
            </Button>
          ) : null}
        </div>
      </header>

      {data.fatal_failed ? (
        <div
          role="note"
          className="mt-5 flex gap-3 rounded-[var(--radius-lg)] border border-[var(--danger)]/40 bg-[var(--danger)]/[0.06] px-4 py-3"
        >
          <ShieldAlert size={17} className="mt-0.5 shrink-0 text-[var(--danger)]" aria-hidden />
          <div className="text-[13px]">
            <p className="font-medium text-[var(--danger)]">A must-pass question failed, so this call scores 0.</p>
            {fatalMisses.length ? (
              <ul className="mt-1 list-disc pl-4 text-[var(--text)]">
                {fatalMisses.map((miss) => (
                  <li key={miss.key}>{miss.question}</li>
                ))}
              </ul>
            ) : null}
          </div>
        </div>
      ) : null}

      {pending ? (
        <p role="status" className="mt-5 flex items-center gap-2 rounded-[var(--radius-lg)] border border-[var(--border)] px-4 py-3 text-[13px] text-[var(--text-muted)]">
          <Loader2 size={14} className="animate-spin" aria-hidden />
          This call is being scored. Answers appear here when it finishes.
        </p>
      ) : null}

      {data.summary ? (
        <section className="mt-5 max-w-[80ch]">
          <h3 className="text-[11.5px] font-medium tracking-[0.06em] text-[var(--text-faint)] uppercase">
            Call summary
          </h3>
          <p className="mt-1.5 text-[13.5px] leading-[1.6]">{data.summary}</p>
        </section>
      ) : null}

      <div className="mt-6 grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(340px,440px)] lg:items-start">
        <div className="flex min-w-0 flex-col gap-4">
          {sections.length === 0 ? (
            <div className="rounded-[var(--radius-lg)] border border-dashed border-[var(--border-strong)] px-5 py-10 text-center text-[13px] text-[var(--text-muted)]">
              {pending
                ? 'The scorecard answers appear here once scoring finishes.'
                : 'No answers were recorded for this call.'}
            </div>
          ) : (
            sections.map((section) => {
              const { earned, possible } = sectionPoints(section.results);
              return (
                <Panel key={section.name}>
                  <PanelHeader
                    title={section.name}
                    meta={
                      possible > 0
                        ? `${Math.round(earned * 10) / 10} of ${possible} points · ${percent(earned / possible)}`
                        : 'Not applicable on this call'
                    }
                  />
                  <ul className="divide-y divide-[var(--border)]">
                    {section.results.map((result) => (
                      <CriterionRow
                        key={result.key}
                        result={result}
                        evidenceLines={evidenceLines.get(result.key) ?? []}
                        activeEvidence={highlight?.id.startsWith(`${result.key}:`) ? highlight.id : null}
                        onEvidence={(index) => openEvidence(result, index)}
                        canOverride={canManage && !pending}
                        reviewer={data.reviewed_by}
                        onOverride={(answer, note) => override(result, answer, note)}
                      />
                    ))}
                  </ul>
                </Panel>
              );
            })
          )}
        </div>

        <aside className="flex min-w-0 flex-col gap-4 lg:sticky lg:top-4">
          {playable && evals.workspaceId && callId ? (
            <Panel>
              <PanelHeader title="Recording" />
              <div className="p-3">
                <RecordingPlayer
                  workspaceId={evals.workspaceId}
                  callId={callId}
                  available
                  processingComplete
                  token={token}
                  unauthorized={tokenFailed}
                  onRenew={() => void mint()}
                />
              </div>
            </Panel>
          ) : null}
          <Panel>
            <PanelHeader
              title="Transcript"
              meta={highlight ? 'Highlighted: the line the answer quotes' : 'Click a quote to find it here'}
            />
            <div className="p-3">
              <CallTranscript
                transcript={transcript}
                processingComplete
                highlight={highlight}
                turnIdPrefix={TURN_PREFIX}
                scrollClassName="max-h-[min(72vh,760px)]"
              />
            </div>
          </Panel>
        </aside>
      </div>
    </div>
  );
}
