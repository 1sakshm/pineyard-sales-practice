import {
  NO_OUTCOME_SENTENCE,
  dispositionLabel,
  dispositionTone,
  type Tone,
} from '@/lib/campaigns/presentation';

/**
 * What the last dial reported — a *disposition*, never a status.
 *
 * **Outlined: a square-cornered badge on a transparent ground.** The status
 * pill beside it is a filled capsule, and the difference is load-bearing. The
 * two sit in adjacent columns and answer different questions: the pill says
 * where the contact is in the campaign's queue, this says what the telephone
 * network said happened. A contact whose status reads Completed may have
 * reached voicemail, and a reader who takes one badge for the other concludes
 * a campaign spoke to people it never spoke to.
 *
 * Colour follows the tier and never carries the meaning alone — the label is
 * always present, and an outcome outside the nine renders itself in neutral
 * styling rather than being forced into a bucket it may not belong in.
 */
const TONE: Record<Tone, string> = {
  neutral: 'border-[var(--border-strong)] text-[var(--text-muted)]',
  accent: 'border-[var(--accent)] text-[var(--accent)]',
  success: 'border-[var(--success)] text-[var(--success)]',
  warning: 'border-[var(--warning)] text-[var(--warning)]',
  danger: 'border-[var(--danger)] text-[var(--danger)]',
  faint: 'border-[var(--border-strong)] text-[var(--text-faint)]',
};

export function DispositionBadge({ disposition }: { disposition: string | null }) {
  /**
   * No outcome is a sentence, not an empty badge.
   *
   * Every contact is in this state until its first call resolves, so it is the
   * common case rather than an edge one — and an empty bordered box reads as a
   * rendering fault, which sends the reader looking for a bug instead of
   * telling them the call has not happened yet.
   */
  if (!disposition?.trim()) {
    return <span className="text-[12.5px] text-[var(--text-faint)]">{NO_OUTCOME_SENTENCE}</span>;
  }

  const value = disposition.trim();

  return (
    <span
      className={`inline-flex items-center whitespace-nowrap rounded-[var(--radius)] border bg-transparent px-1.5 py-px text-[11.5px] ${TONE[dispositionTone(value)]}`}
    >
      {dispositionLabel(value)}
    </span>
  );
}
