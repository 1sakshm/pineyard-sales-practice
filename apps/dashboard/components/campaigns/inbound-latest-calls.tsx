import { ArrowRight } from 'lucide-react';
import { callOutcomeLabel, formatTalkTime } from '@/lib/campaigns/inbound';
import { formatInstant } from '@/lib/campaigns/presentation';
import type { CampaignInboundCall } from '@/lib/types';

/**
 * The last handful of calls this campaign took.
 *
 * The Overview's answer to "what just happened", beside the banner's "is it
 * working". Everything else on this page is an aggregate, and an aggregate
 * cannot tell an operator that the last four callers all hung up in under ten
 * seconds — which is the shape of a broken greeting and is visible here in one
 * glance.
 *
 * Deliberately **not** a second Calls tab: no paging, no filters, no columns
 * for cost or carrier disposition. Seven rows and a way through to the list
 * that has all of it.
 */

/** The verdict's colour, fixed by the verdict and never by its rank — matching
 *  the Analytics tab's ring, so a reader who has learned which hue "asked not
 *  to be called" is has learned it once. */
const OUTCOME_COLOR: Record<string, string> = {
  completed: 'var(--chart-1)',
  incomplete: 'var(--chart-2)',
  stop: 'var(--chart-3)',
};

export function InboundLatestCalls({
  calls,
  total,
  onOpenCall,
  onSeeAll,
}: {
  calls: CampaignInboundCall[];
  /** Every call the campaign has taken, for the link's own label. */
  total: number;
  /** Opens one call beside the page, the way the Calls tab does. Rows without
   *  an upstream id are not clickable rather than dead. */
  onOpenCall: (callId: string) => void;
  onSeeAll: () => void;
}) {
  return (
    <section className="overflow-hidden rounded-[var(--radius-lg)] border border-[var(--border)]">
      <div className="flex items-center justify-between gap-3 px-4 py-3">
        <h3 className="text-[13px] font-medium">Latest calls</h3>
        <button
          type="button"
          onClick={onSeeAll}
          className="flex items-center gap-1 text-[12.5px] font-medium text-[var(--accent)] hover:text-[var(--accent-hover)]"
        >
          See all {total.toLocaleString()}
          <ArrowRight size={13} aria-hidden />
        </button>
      </div>

      {calls.length === 0 ? (
        <p className="border-t border-[var(--border)] px-4 py-5 text-center text-[13px] text-[var(--text-muted)]">
          No calls yet. The first one shows up here within a few seconds of the caller hanging up.
        </p>
      ) : (
        <ul>
          {calls.map((call) => (
            <li key={call.id} className="border-t border-[var(--border)]">
              <Row call={call} onOpenCall={onOpenCall} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Row({
  call,
  onOpenCall,
}: {
  call: CampaignInboundCall;
  onOpenCall: (callId: string) => void;
}) {
  const id = call.upstreamCallId;
  const outcome = callOutcomeLabel(call.callOutcome);
  // `endedAt === null` is a call still on the line. Its duration is not zero,
  // it is unmeasured, and `formatTalkTime` takes the null natively.
  const live = call.endedAt === null;

  const body = (
    <div className="flex w-full items-center gap-3 px-4 py-2 text-left">
      <span className="w-[136px] shrink-0 truncate text-[13px] font-medium">
        {call.contact?.name ?? <span className="text-[var(--text-muted)]">Not yet a contact</span>}
      </span>
      <span className="min-w-0 flex-1 truncate text-[12.5px] tabular-nums text-[var(--text-faint)]">
        {call.fromNumber}
      </span>
      <span className="w-[112px] shrink-0 text-right text-[12.5px] text-[var(--text-muted)]">
        {formatInstant(call.arrivedAt)}
      </span>
      <span className="w-[58px] shrink-0 text-right text-[12.5px] tabular-nums text-[var(--text-muted)]">
        {live ? '—' : (formatTalkTime(call.durationSecs) ?? '—')}
      </span>
      <span className="flex w-[148px] shrink-0 justify-end">
        {live ? (
          <span className="flex items-center gap-1.5 text-[12px] text-[var(--success)]">
            <span className="block h-[7px] w-[7px] rounded-full bg-[var(--success)]" />
            On the line
          </span>
        ) : outcome ? (
          <span className="flex items-center gap-1.5 text-[12px]">
            <span
              className="block h-[7px] w-[7px] shrink-0 rounded-full"
              style={{ background: OUTCOME_COLOR[call.callOutcome ?? ''] ?? 'var(--chart-4)' }}
            />
            {outcome}
          </span>
        ) : (
          // A real group, not a gap: the agent left no note, or left one this
          // build cannot read. Both mean we do not know how it went.
          <span className="flex items-center gap-1.5 text-[12px] text-[var(--text-faint)]">
            <span className="block h-[7px] w-[7px] shrink-0 rounded-full bg-[var(--chart-4)]" />
            No note
          </span>
        )}
      </span>
    </div>
  );

  // Withheld rather than offered dead: a call the platform gave no id for has
  // no page to open, and a button that does nothing is worse than a row that
  // is plainly not a link.
  if (!id) return body;

  return (
    <button
      type="button"
      onClick={() => onOpenCall(id)}
      className="w-full hover:bg-[var(--surface)]"
    >
      {body}
    </button>
  );
}
