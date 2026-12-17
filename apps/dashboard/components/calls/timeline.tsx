import type { CallTimelineEvent } from '@/lib/types';
import { absoluteTime, relativeTime } from '@/lib/format';

/**
 * What happened to this call, in order.
 *
 * The backend assembles this from the attempt it recorded when it dialled —
 * there is no stored webhook log to build it from — which has a consequence
 * this component exists to state rather than hide: **a call this platform did
 * not dial for a campaign has no timeline at all.** An inbound call and a
 * hand-placed one are the ordinary cases.
 *
 * So an empty list is never rendered as one. Three different absences get three
 * different sentences, because they are three different facts:
 *
 * - `source: 'none'` — nothing recorded this call. Not a fault, not a call that
 *   did nothing.
 * - `source: 'attempt'` with no events — the dial is recorded but not yet
 *   stamped, which is a call in flight.
 * - events — the call's actual progression.
 */

const LABELS: Record<CallTimelineEvent['kind'], string> = {
  dialed: 'Dialled',
  answered: 'Answered',
  ended: 'Ended',
  resolved: 'Outcome recorded',
  charged: 'Charged',
};

/**
 * The detail beside an event, in words.
 *
 * `shortfall` is the one value that must not pass through verbatim: rendered as
 * itself beside "Charged" it reads as a charge that succeeded and carries a
 * label nobody outside this codebase knows.
 */
function detailOf(event: CallTimelineEvent): string | null {
  if (event.kind === 'charged') {
    return event.detail === 'shortfall' ? 'the balance could not be covered' : null;
  }

  return event.detail;
}

function Absent({ children }: { children: React.ReactNode }) {
  return <p className="text-[12.5px] text-[var(--text-muted)]">{children}</p>;
}

export function CallTimeline({
  events,
  source,
}: {
  /** Tolerant of `undefined` on purpose. The dashboard and the backend deploy
   *  independently, so a dashboard that ships first receives a detail response
   *  with no timeline on it — and a side panel must not take the whole call
   *  down. Absent reads as "not recorded", which is the truth in that window. */
  events: CallTimelineEvent[] | undefined;
  source: 'attempt' | 'none' | undefined;
}) {
  if (!events || events.length === 0) {
    return source !== 'attempt' ? (
      <Absent>
        No timeline was recorded for this call. Only calls this workspace’s campaigns dialled
        carry one.
      </Absent>
    ) : (
      <Absent>This call was dialled, but nothing has been recorded yet.</Absent>
    );
  }

  return (
    <ol className="space-y-2.5">
      {events.map((event, index) => {
        const detail = detailOf(event);
        return (
          <li key={`${event.kind}-${index}`} className="flex flex-col gap-0.5">
            <div className="flex items-baseline gap-2">
              <span className="text-[12.5px] font-medium">{LABELS[event.kind]}</span>
              {/* Relative answers "how long ago", which is what a timeline is
                  read for; the exact instant is a title so it is available
                  without competing with the sequence. */}
              <span
                title={absoluteTime(event.at)}
                className="text-[11.5px] text-[var(--text-faint)] tabular-nums"
              >
                {relativeTime(event.at)}
              </span>
            </div>
            {detail ? (
              <span className="text-[11.5px] text-[var(--text-muted)] break-words">{detail}</span>
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}
