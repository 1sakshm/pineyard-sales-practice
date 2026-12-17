import type { Transcript } from '@/lib/types';
import { absoluteTime } from '@/lib/format';
import { CopyButton } from './copy-button';

/**
 * A call's conversation, or an honest statement that there is not one.
 *
 * The component switches on a union rather than on `transcript?.length`,
 * because the platform's transcript field is not always a transcript — a call
 * that never connected sends an object describing the failure. Rendered
 * loosely, that becomes a pane of carrier diagnostics laid out as things the
 * customer said.
 *
 * There is no branch that renders nothing. Four different absences get four
 * different sentences, because they are four different facts and the reader
 * acts on them differently: still processing means come back, did not connect
 * means the call never happened, no transcript means it happened and was not
 * recorded in text.
 */

/** Speaker labels. An unknown role is shown as itself rather than assigned a
 *  side — attributing a supervisor's words to the caller is a fabrication. */
const SPEAKERS: Record<string, string> = {
  bot: 'Agent',
  assistant: 'Agent',
  user: 'Caller',
  customer: 'Caller',
};

function speakerOf(role: string): string {
  return SPEAKERS[role.toLowerCase()] ?? role.replace(/^./, (c) => c.toUpperCase());
}

/**
 * Which side a turn sits on.
 *
 * Alignment is the **redundant** cue, not the only one. A reader who cannot
 * distinguish the two backgrounds still has the side; a screen reader has
 * neither and reads the label, which is why every turn is labelled as well.
 * A role nobody recognises gets neither side — putting a supervisor's words on
 * the caller's side is a fabrication, and a third position says plainly that
 * this was somebody else.
 */
function sideOf(role: string): 'agent' | 'caller' | 'other' {
  const speaker = SPEAKERS[role.toLowerCase()];
  if (speaker === 'Agent') return 'agent';
  if (speaker === 'Caller') return 'caller';
  return 'other';
}

const ALIGNMENT: Record<'agent' | 'caller' | 'other', string> = {
  agent: 'items-start',
  caller: 'items-end',
  other: 'items-center',
};

/**
 * The conversation as plain text, which is what somebody pasting it into a
 * ticket wants. Speaker-labelled, because a transcript stripped of who said
 * what is a wall of sentences nobody can act on.
 */
function asText(turns: { role: string; content: string }[]): string {
  return turns.map((turn) => `${speakerOf(turn.role)}: ${turn.content}`).join('\n');
}

function Absent({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-[var(--radius)] border border-dashed border-[var(--border-strong)] px-4 py-6 text-center">
      <p className="text-[13px] text-[var(--text-muted)]">{children}</p>
    </div>
  );
}

/**
 * A turn's text with the quoted fragment marked, when it can be found.
 *
 * Matched case-insensitively on the exact characters. A quote that does not
 * appear verbatim leaves the turn unmarked inside: the whole turn is already
 * highlighted, and marking the wrong words would be worse than marking none.
 */
function withMark(content: string, quote: string | undefined) {
  if (!quote) return content;
  const at = content.toLowerCase().indexOf(quote.trim().toLowerCase());
  if (at === -1 || !quote.trim()) return content;
  const end = at + quote.trim().length;
  return (
    <>
      {content.slice(0, at)}
      <mark className="rounded-[3px] bg-[color-mix(in_srgb,var(--accent)_18%,transparent)] px-0.5 text-[var(--text)]">
        {content.slice(at, end)}
      </mark>
      {content.slice(end)}
    </>
  );
}

export function CallTranscript({
  transcript,
  processingComplete,
  highlight,
  turnIdPrefix,
  scrollClassName = 'max-h-[min(60vh,640px)]',
}: {
  transcript: Transcript;
  processingComplete: boolean;
  /**
   * A turn to draw attention to, and the words in it, for a surface that
   * points into the conversation (an evaluation's evidence). Absent, the
   * transcript renders exactly as it always has.
   */
  highlight?: { index: number; quote?: string } | null;
  /** Gives every turn an id (`<prefix>-<index>`), so a caller can scroll to one. */
  turnIdPrefix?: string;
  /** The scroll pane's height rule; a side-by-side layout wants it taller. */
  scrollClassName?: string;
}) {
  if (transcript.kind === 'turns' && transcript.turns.length > 0) {
    const turns = transcript.turns;
    return (
      <div>
        <div className="mb-2 flex justify-end">
          <CopyButton value={asText(turns)} label="Copy transcript" />
        </div>
        {/* Scrolls inside its own panel: an hour-long call must not push the
            details rail off the bottom of the page. */}
        <div
          data-testid="transcript-scroll"
          className={`${scrollClassName} overflow-y-auto pr-1`}
        >
      <ol className="space-y-3">
        {turns.map((turn, index) => {
          const side = sideOf(turn.role);
          const agent = side === 'agent';
          const lit = highlight?.index === index;
          return (
            <li
              key={index}
              id={turnIdPrefix ? `${turnIdPrefix}-${index}` : undefined}
              data-highlighted={lit || undefined}
              data-turn
              data-testid="turn"
              data-speaker={side}
              className={`flex flex-col gap-1 ${ALIGNMENT[side]}`}
            >
              <div className="flex items-baseline gap-2">
                {/* The speaker is named, not implied by which side the bubble
                    sits on — alignment alone is unreadable to a screen reader
                    and ambiguous in a narrow pane. */}
                <span className="text-[12px] font-medium text-[var(--text-muted)]">
                  {speakerOf(turn.role)}
                </span>
                {turn.timestamp ? (
                  <span className="text-[11.5px] text-[var(--text-faint)] tabular-nums">
                    {absoluteTime(turn.timestamp)}
                  </span>
                ) : null}
              </div>
              <p
                className={`max-w-[68ch] rounded-[var(--radius)] px-3 py-2 text-[13px] whitespace-pre-wrap transition-shadow ${
                  agent
                    ? 'bg-[var(--surface)] text-[var(--text)]'
                    : 'bg-[var(--surface-hover)] text-[var(--text)]'
                } ${lit ? 'shadow-[0_0_0_2px_var(--accent)]' : ''}`}
              >
                {lit ? withMark(turn.content, highlight?.quote) : turn.content}
              </p>
            </li>
          );
        })}
      </ol>
        </div>
      </div>
    );
  }

  // Still working: the transcript may yet arrive, so saying there is none
  // would send the reader away for good.
  if (!processingComplete) {
    return <Absent>This call is still being processed. The transcript may appear shortly.</Absent>;
  }

  if (transcript.kind === 'unavailable' && transcript.reason === 'not_connected') {
    return <Absent>This call did not connect, so there is no transcript.</Absent>;
  }

  return <Absent>No transcript is available for this call.</Absent>;
}
