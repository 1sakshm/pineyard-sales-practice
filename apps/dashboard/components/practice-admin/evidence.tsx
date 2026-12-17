'use client';

import { Quote } from 'lucide-react';
import type { Evidence } from '@/lib/practice/types';

/**
 * Why the AI answered a scorecard point the way it did (Top-10 #8): one
 * sentence of reason and the agent's own words that decided it.
 *
 * The quote is a button when the transcript has the turn it came from —
 * pressing it scrolls the transcript to that turn and highlights it — and
 * plain text when it does not (a pruned transcript, or a quote the model
 * paraphrased beyond matching). It is never a guess at a turn.
 */
export function EvidenceBlock({
  evidence,
  onQuote,
  pruned = false,
}: {
  evidence: Evidence | null | undefined;
  /** Set when the quote was found in the transcript. */
  onQuote?: () => void;
  /** The call's content was removed under the retention rule. */
  pruned?: boolean;
}) {
  if (!evidence || (!evidence.reason?.trim() && !evidence.quote?.trim())) {
    return pruned ? (
      <p className="mt-1 text-[12px] text-[var(--text-faint)]">Evidence was removed with this call&apos;s transcript.</p>
    ) : null;
  }
  const quote = evidence.quote?.trim();
  const reason = evidence.reason?.trim();
  return (
    <div className="mt-1.5 flex flex-col gap-1 text-[12.5px]">
      {reason ? <p className="text-[var(--text-muted)]">{reason}</p> : null}
      {quote ? (
        onQuote ? (
          <button
            type="button"
            onClick={onQuote}
            className="group inline-flex max-w-full items-start gap-1.5 self-start rounded-[var(--radius)] border-l-2 border-[var(--border-control)] py-0.5 pr-1 pl-2 text-left italic text-[var(--text)] hover:border-[var(--accent)] hover:bg-[var(--surface-hover)] focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
          >
            <Quote size={12} aria-hidden className="mt-0.5 shrink-0 text-[var(--text-faint)]" />
            <span className="min-w-0 break-words">“{quote}”</span>
            <span className="sr-only">Show this in the transcript</span>
          </button>
        ) : (
          <blockquote className="inline-flex max-w-full items-start gap-1.5 self-start border-l-2 border-[var(--border-control)] py-0.5 pl-2 italic">
            <Quote size={12} aria-hidden className="mt-0.5 shrink-0 text-[var(--text-faint)]" />
            <span className="min-w-0 break-words">“{quote}”</span>
          </blockquote>
        )
      ) : null}
    </div>
  );
}
