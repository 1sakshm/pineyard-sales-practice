'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Loader2 } from 'lucide-react';
import { useApi } from '@/lib/api';
import { userMessage } from '@/lib/errors';
import { absoluteTime } from '@/lib/format';
import { StatusPill } from '@/components/ui/status-pill';
import { TabError } from '@/components/agents/tab-state';
import type { ActionRun, CallActions } from '@/lib/types';

/**
 * The actions that ran around one call.
 *
 * This panel answers one question — *did the sheet get written?* — and the
 * whole of its design is about the three ways it can have nothing to show,
 * which are three different answers and must never share a rendering:
 *
 * - the platform could not be reached — an error, with a retry;
 * - there was nothing to look up — the call was never placed, is not tracked
 *   (an inbound call, or a 404 from a backend that predates the reason), or
 *   is older than the log — a quiet sentence, with no retry;
 * - the call ran and no action fired.
 *
 * Collapsing any of these into an empty list states something false about the
 * customer's own integration, and they would act on it: "no actions ran" on a
 * call that was never dialled sends somebody to debug a Sheets connection that
 * was never reached.
 *
 * Read separately from the call detail on purpose. These rows come from the
 * platform's own log store over a second hop, and a slow or pruned window must
 * not hold the transcript behind a spinner — the rule the rest of this page
 * already keeps.
 */

/**
 * The action names this build knows, keyed by the function the platform logs.
 *
 * A name rather than the raw token: `append_extraction` is what the wire says
 * and "Append the extraction" is what the operator configured. Anything absent
 * falls through to `humanise`, because the platform's catalogue grows on its
 * own release train — an unknown function still ran on this customer's call
 * and printing its own name is far better than printing nothing.
 */
const NAMES: Record<string, string> = {
  lookup_row: 'Look up a row',
  append_row: 'Append a row',
  append_extraction: 'Append the extraction',
  create_event: 'Create a calendar event',
  send_email: 'Send an email',
};

/** The stage prefixes the platform stamps onto `fn`, longest first so
 *  `post_call_` is never matched as far as `pre_call_` would reach. */
const STAGES: { prefix: string; group: Group }[] = [
  { prefix: 'pre_call_', group: 'before' },
  { prefix: 'post_call_', group: 'after' },
];

type Group = 'before' | 'after' | 'other';

/** The suffix the platform stamps onto a run that stood down, removed so the
 *  name still reads as the action. The status pill already says "Skipped";
 *  a name that says it again names nothing. */
const SKIPPED_SUFFIX = '_skipped';

function stripSkipped(token: string): string {
  return token.endsWith(SKIPPED_SUFFIX) ? token.slice(0, -SKIPPED_SUFFIX.length) : token;
}

function humanise(token: string): string {
  return token
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^./, (c) => c.toUpperCase());
}

const UNNAMED = 'Unnamed action';

/**
 * What to call the action once its stage is off: the known name, else the
 * function's own words, else "Unnamed action". A token that is nothing but a
 * prefix or the skip suffix (`pre_call_`, `_skipped`) leaves nothing to
 * humanise, and a blank name column reads as a rendering fault.
 */
function nameOf(rest: string): string {
  const key = stripSkipped(rest);
  return NAMES[key] ?? (humanise(key) || UNNAMED);
}

/**
 * Which group a run belongs to, and what to call it.
 *
 * A run whose stage this build cannot read goes to `other` rather than being
 * dropped. The platform's stage vocabulary grows without this dashboard
 * deploying, and a filtered-away run would vanish from a panel whose entire
 * claim is *this is what ran* — the quiet version of the empty-list lie this
 * file exists to prevent.
 */
export function describeRun(fn: string | null): { group: Group; name: string } {
  const token = fn?.trim() ?? '';
  if (!token) return { group: 'other', name: UNNAMED };

  for (const { prefix, group } of STAGES) {
    if (token.startsWith(prefix)) return { group, name: nameOf(token.slice(prefix.length)) };
  }

  return { group: 'other', name: nameOf(token) };
}

/**
 * How long a run took, as a person reads it.
 *
 * Sub-second in milliseconds, because that is the range these live in and
 * `0.2 s` throws away the digit that matters; a second or more in seconds,
 * because `4300 ms` is a number to be converted rather than read.
 *
 * `null` in, `null` out — deliberately never `0 ms`. A run the platform did
 * not time is not a run that took no time, and the caller renders the
 * difference by printing nothing at all.
 */
export function latencyLabel(ms: number | null | undefined): string | null {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return null;
  if (ms < 1000) return `${Math.round(ms)} ms`;

  const seconds = ms / 1000;
  return `${Number.isInteger(seconds) ? seconds : seconds.toFixed(1)} s`;
}

/**
 * What a run has to say for itself beyond its status.
 *
 * Printed as given, never rewritten. The backend authors the sentence for a
 * skip — "Skipped: <path> was empty", or the platform's own message when it
 * wrote one — so a prefix added here would print "Skipped: Skipped: …" on
 * every row that stood down. With no message the pill has already said
 * "Skipped", and nothing is printed under it.
 */
export function runNote(error: string | null): string | null {
  return error?.trim() ? error.trim() : null;
}

/**
 * What to say when the backend had nothing it could look up for this call.
 *
 * The backend answers 200 with an empty list and a `reason` for a call the
 * platform's log cannot be asked about. Each is a fact about the call, not a
 * fault, so each is a quiet sentence and never an error with a retry — a
 * retry can only fetch the same answer back.
 *
 * An unknown reason gets a neutral sentence: the set is the backend's and
 * grows without this app deploying, and "no actions ran" would be a claim
 * about the customer's integration that nothing here supports.
 */
const NOT_TRACKED = 'Actions aren’t recorded for this call.';

export function reasonSentence(reason: string): string {
  switch (reason) {
    case 'not_placed':
      return 'This call was never placed, so no actions ran.';
    case 'not_tracked':
      return NOT_TRACKED;
    case 'outside_window':
      return 'This call is older than the actions log goes back, so its actions can’t be shown.';
    default:
      return 'Actions can’t be shown for this call.';
  }
}

function statusOf(err: unknown): number | null {
  const status = (err as { status?: unknown } | null)?.status;
  return typeof status === 'number' ? status : null;
}

function RunRow({ row }: { row: ActionRun }) {
  const { name } = describeRun(row.fn);
  const took = latencyLabel(row.latency_ms);
  const note = runNote(row.error);

  return (
    <li className="flex flex-col gap-1 py-2.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="min-w-[18ch] text-[13px] font-medium">{name}</span>
        <StatusPill status={row.status} />
        {took ? (
          <span className="text-[12px] tabular-nums text-[var(--text-muted)]">{took}</span>
        ) : null}
        {/* When it ran, in the reader's own timezone — the page's other times
            use the same helper. A post-call run can land up to an hour after
            the call, so the call's start does not say when the sheet was
            written. Nothing at all when the platform did not stamp it. */}
        {row.created_at ? (
          <time
            dateTime={row.created_at}
            className="text-[12px] tabular-nums text-[var(--text-faint)]"
          >
            {absoluteTime(row.created_at)}
          </time>
        ) : null}
      </div>
      {note || row.upstream_code ? (
        <p className="flex flex-wrap items-baseline gap-x-2 text-[12.5px] text-[var(--text-muted)]">
          {note ? <span>{note}</span> : null}
          {row.upstream_code ? (
            <span className="font-mono text-[11.5px] text-[var(--text-faint)]">
              {row.upstream_code}
            </span>
          ) : null}
        </p>
      ) : null}
    </li>
  );
}

function RunGroup({ label, rows }: { label: string; rows: ActionRun[] }) {
  // No heading over an empty group. It reads as an action that ran and
  // produced no row, which is a claim about the integration rather than about
  // this panel having nothing to draw.
  if (rows.length === 0) return null;

  return (
    <div>
      <h3 className="mb-1 text-[11.5px] tracking-wide text-[var(--text-muted)] uppercase">
        {label}
      </h3>
      <ul
        aria-label={label}
        className="flex flex-col divide-y divide-[var(--border)] border-t border-[var(--border)]"
      >
        {rows.map((row, index) => (
          <RunRow key={row.id ?? `${row.fn ?? 'run'}-${index}`} row={row} />
        ))}
      </ul>
    </div>
  );
}

export function CallActionsPanel({
  workspaceId,
  callId,
  agentId,
}: {
  workspaceId: string;
  callId: string;
  agentId: string | null;
}) {
  const api = useApi();

  const [actions, setActions] = useState<CallActions | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ message: string; retryable: boolean } | null>(null);

  /**
   * What a response must still be for to be painted — both ids.
   *
   * The same guard the detail fetch on this page keeps. Comparing only the
   * call id would let a slow response for the same id under the workspace
   * just left paint one customer's integration log under another's.
   */
  const wanted = useRef({ workspaceId, callId });
  wanted.current = { workspaceId, callId };

  const load = useCallback(async () => {
    const requested = { workspaceId, callId };

    // A retry is a load, not a resolved one: without this the failed attempt's
    // `actions === null` and the freshly cleared error fall through to the
    // empty state, and "Try again" answers an unreachable platform with
    // "no actions ran around this call".
    setLoading(true);
    setError(null);

    const current = () =>
      wanted.current.workspaceId === requested.workspaceId &&
      wanted.current.callId === requested.callId;

    try {
      const data = await api<CallActions>(
        `/api/workspaces/${encodeURIComponent(requested.workspaceId)}/calls/${encodeURIComponent(requested.callId)}/actions`,
      );
      if (!current()) return;
      setActions(data);
    } catch (err) {
      if (!current()) return;
      const status = statusOf(err);
      // A 404 is deploy skew: a backend from before inbound and untracked
      // calls were answered with a reason, or one with no such route at all
      // (an HTML 404 that `useApi` reports as INTERNAL_ERROR with the status).
      // The status is the fact; the code is a guess. It is the same answer the
      // current backend gives as `not_tracked`, so it gets the same sentence.
      if (status === 404) {
        setActions({ runs: [], reason: 'not_tracked' });
        return;
      }
      setError({
        message: userMessage(err, 'Could not load the actions for this call.'),
        // Only an outage is worth retrying. A 4xx is a refusal a second read
        // gets back unchanged; a network failure or timeout (status 0) and a
        // 5xx may clear.
        retryable: status === null || status === 0 || status >= 500,
      });
    } finally {
      if (current()) setLoading(false);
    }
  }, [api, workspaceId, callId]);

  useEffect(() => {
    void load();
  }, [load]);

  const rows = actions?.runs ?? [];
  const before = rows.filter((row) => describeRun(row.fn).group === 'before');
  const after = rows.filter((row) => describeRun(row.fn).group === 'after');
  const other = rows.filter((row) => describeRun(row.fn).group === 'other');

  return (
    <section className="rounded-[var(--radius-lg)] border border-[var(--border)] p-4">
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <h2 className="text-[12px] font-medium text-[var(--text-muted)]">Actions</h2>
        {/* Where these are configured. A reader who finds a failed run here
            has exactly one next question, and this is its answer. Omitted
            rather than rendered dead when the call carries no agent — a link
            to `/agents/null` is worse than no link. */}
        {agentId ? (
          <Link
            href={`/agents/${encodeURIComponent(agentId)}?tab=variables`}
            className="text-[12px] text-[var(--text-muted)] hover:text-[var(--accent)]"
          >
            Agent actions
          </Link>
        ) : null}
      </div>

      {loading ? (
        <p className="flex items-center gap-2 py-4 text-[13px] text-[var(--text-muted)]">
          <Loader2 size={14} className="animate-spin" /> Loading actions…
        </p>
      ) : /* Before the rows, and that ordering is load-bearing: a failed
             reload leaves the previous call's runs in state, and drawing them
             under the new call attributes one call's integration log to
             another. The error outranks whatever is still held. */
      error ? (
        <TabError
          title="Could not load this call’s actions"
          message={error.message}
          onRetry={error.retryable ? () => void load() : undefined}
        />
      ) : rows.length > 0 ? (
        <div className="flex flex-col gap-4">
          <RunGroup label="Before the call" rows={before} />
          <RunGroup label="After the call" rows={after} />
          {/* A stage this build does not describe. Named vaguely on purpose:
              claiming it ran before or after the call would be a guess. */}
          <RunGroup label="Around the call" rows={other} />
        </div>
      ) : actions?.reason ? (
        <p className="text-[12.5px] text-[var(--text-muted)]">{reasonSentence(actions.reason)}</p>
      ) : (
        <p className="text-[12.5px] text-[var(--text-muted)]">
          No actions ran around this call.
        </p>
      )}
    </section>
  );
}
