import Link from 'next/link';
import { ExternalLink } from 'lucide-react';
import type { CallSummary } from '@/lib/types';
import { StatusPill } from '@/components/ui/status-pill';
import { absoluteTime, relativeTime } from '@/lib/format';
import { counterparty, duration } from './format';

/**
 * The call list.
 *
 * Dense and scannable rather than carded: the question this table answers is
 * "which of these do I want to open", and that is a scanning task.
 *
 * A row opens a button, not a link. There is no page to navigate to — the
 * detail is a panel over this list, because reaching a filtered result can
 * cost the backend a walk of two thousand calls and a navigation would spend
 * it twice.
 *
 * That button is a real one, in the first cell. A `<tr>` carrying an `onClick`
 * is reachable by pointer and by nothing else, and opening a call is the only
 * interaction this page has — so the whole surface was unusable from the
 * keyboard. The row stays clickable as a convenience for pointer users; the
 * button is what makes it operable.
 *
 * A **second** affordance links the same call as a page, and the two are not
 * redundant. The panel is the cheap one: reaching a filtered result can cost
 * the backend a walk of two thousand rows, and closing a panel spends none of
 * it again. The page is the addressable one — a URL to send, and the target
 * anything linking to a call from elsewhere in the product points at. A reader
 * who arrives there by link never pays for the walk at all.
 */

/** Statuses under which a call is still running. Its duration is not unknown
 *  the way a missing value is unknown — it is not finished being measured. */
const LIVE = new Set(['in_progress', 'in-progress', 'ringing', 'initiating']);

/** A value that is absent, said out loud. Never an empty cell, which reads as
 *  a rendering fault rather than as "we do not know". */
function Unset() {
  return <span className="text-[var(--text-faint)]">Not set</span>;
}

export function CallsTable({
  calls,
  selectedId,
  onSelect,
}: {
  calls: CallSummary[];
  selectedId: string | null;
  onSelect: (callId: string) => void;
}) {
  return (
    <div className="overflow-x-auto rounded-[var(--radius-lg)] border border-[var(--border)]">
      <table className="w-full text-[13px]">
        <thead>
          <tr className="border-b border-[var(--border)] bg-[var(--surface)] text-left text-[12px] text-[var(--text-muted)]">
            <th className="px-3.5 py-2 font-medium">When</th>
            <th className="px-3.5 py-2 font-medium">Number</th>
            <th className="px-3.5 py-2 font-medium">Agent</th>
            <th className="px-3.5 py-2 font-medium">Campaign</th>
            <th className="px-3.5 py-2 font-medium">Status</th>
            <th className="px-3.5 py-2 font-medium">Outcome</th>
            <th className="px-3.5 py-2 text-right font-medium">Duration</th>
            {/* The page link's column. Named for a screen reader, since the
                control in it is an icon. */}
            <th className="px-2 py-2 font-medium">
              <span className="sr-only">Open as a page</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {calls.map((call, index) => {
            const length = duration(call.durationSeconds);
            const when = call.startedAt ? relativeTime(call.startedAt) : null;
            const live = LIVE.has((call.status ?? '').toLowerCase());
            return (
              <tr
                key={call.id ?? `unidentified-${index}`}
                onClick={() => call.id && onSelect(call.id)}
                className={`border-b border-[var(--border)] last:border-0 hover:bg-[var(--surface)] ${
                  call.id ? 'cursor-pointer' : ''
                } ${call.id === selectedId ? 'bg-[var(--surface-hover)]' : ''}`}
              >
                <td className="px-3.5 py-2.5 whitespace-nowrap">
                  {call.id ? (
                    <button
                      type="button"
                      // The accessible name carries the row's own identity, or
                      // a screen reader hears "Open call" a hundred times with
                      // nothing to tell them apart.
                      aria-label={`Open call ${when ?? ''} ${counterparty(call) ?? ''}`.trim()}
                      aria-current={call.id === selectedId ? 'true' : undefined}
                      onClick={(event) => {
                        // The row handles it; without this the click runs twice.
                        event.stopPropagation();
                        onSelect(call.id!);
                      }}
                      onKeyDown={(event) => {
                        if (event.key !== 'Enter' && event.key !== ' ') return;
                        event.preventDefault();
                        onSelect(call.id!);
                      }}
                      className="rounded-[var(--radius)] text-left underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
                    >
                      {when ? (
                        // Relative answers "is this recent", which is the
                        // question a history is scanned for; the exact time is
                        // a tooltip.
                        <span title={absoluteTime(call.startedAt!)}>{when}</span>
                      ) : (
                        'Open'
                      )}
                    </button>
                  ) : when ? (
                    <span title={absoluteTime(call.startedAt!)}>{when}</span>
                  ) : (
                    <Unset />
                  )}
                </td>
                <td className="px-3.5 py-2.5 font-mono text-[12.5px] whitespace-nowrap">
                  {counterparty(call) ?? <Unset />}
                </td>
                <td className="px-3.5 py-2.5 text-[var(--text-muted)]">
                  {call.agent?.name ?? <Unset />}
                </td>
                <td className="px-3.5 py-2.5 text-[var(--text-muted)]">
                  {call.campaign?.name ?? <Unset />}
                </td>
                <td className="px-3.5 py-2.5">
                  <StatusPill status={call.status} />
                </td>
                <td className="px-3.5 py-2.5">
                  {/* Voicemail lives here, not in Status. Reading only the
                      status column would report every voicemail as
                      "completed". */}
                  <StatusPill status={call.disposition} />
                </td>
                <td className="px-3.5 py-2.5 text-right tabular-nums whitespace-nowrap">
                  {live ? (
                    // Text, not a visualizer: the list has no audio to drive
                    // one, and a fake one would animate a call the page cannot
                    // hear. The colour is decoration; the words are the signal.
                    <span
                      data-testid="in-progress-marker"
                      className="text-[12px] font-medium text-[var(--accent)]"
                    >
                      In progress
                    </span>
                  ) : (
                    (length ?? <Unset />)
                  )}
                </td>
                <td className="px-2 py-2.5 text-right">
                  {/* Absent for a row upstream gave no id: a link to
                      `/calls/null` is a broken promise, and the panel button
                      is already withheld from those rows for the same reason. */}
                  {call.id ? (
                    <Link
                      href={`/calls/${encodeURIComponent(call.id)}`}
                      aria-label={`Open call ${when ?? ''} ${counterparty(call) ?? ''} as a page`.replace(/\s+/g, ' ').trim()}
                      // The row's own click opens the panel; without this the
                      // link navigates and the panel opens behind it.
                      onClick={(event) => event.stopPropagation()}
                      className="inline-flex rounded-[var(--radius)] p-1 text-[var(--text-faint)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
                    >
                      <ExternalLink size={13} />
                    </Link>
                  ) : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
