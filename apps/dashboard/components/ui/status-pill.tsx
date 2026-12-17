/**
 * A status shown as a label, with a colour behind it.
 *
 * **Colour reinforces the meaning; it never carries it.** Somebody who cannot
 * separate the hues still reads "Failed" or "No answer", which is why the text
 * is always present and never replaced by a dot or a bare swatch. Every tone
 * below is a token that already meets AA against `--bg` and `--surface`, and
 * the tint is the same hue at low alpha so the text keeps its contrast.
 *
 * **An unrecognised value stays neutral.** The status and disposition on a call
 * come from whichever carrier placed it and the published set grows without
 * this dashboard deploying — so a value this file does not know renders its own
 * text in neutral styling rather than being forced into a bucket. Guessing
 * would misreport it, and misreporting it *in colour* is worse than not
 * colouring it: a reader scanning a list for red would act on the guess.
 */

const TONES = {
  /** It connected, or the answer was the one you wanted. */
  positive: 'border-[var(--success)]/35 bg-[var(--success)]/10 text-[var(--success)]',
  /** It did not connect, or the answer was no. Routine, not alarming. */
  caution: 'border-[var(--warning)]/35 bg-[var(--warning)]/10 text-[var(--warning)]',
  /** Something went wrong, or the answer closes the lead. */
  negative: 'border-[var(--danger)]/35 bg-[var(--danger)]/10 text-[var(--danger)]',
  /** Still happening. Not an outcome yet. */
  active: 'border-[var(--accent)]/35 bg-[var(--accent)]/10 text-[var(--accent)]',
  /** Known, and deliberately quiet. */
  muted: 'border-[var(--border-strong)] text-[var(--text-muted)]',
  /** Not recognised. */
  neutral: 'border-[var(--border-strong)] text-[var(--text)]',
} as const;

type Tone = keyof typeof TONES;

const KNOWN: Record<string, { label: string; tone: Tone }> = {
  // Agent lifecycle — the agents surface depends on these.
  active: { label: 'Active', tone: 'positive' },
  inactive: { label: 'Inactive', tone: 'muted' },
  removed: { label: 'Removed', tone: 'muted' },
  draft: { label: 'Draft', tone: 'muted' },

  // Call status. In-flight is deliberately its own tone: a call still ringing
  // is not an outcome, and colouring it like one invites a reader to act on a
  // result that does not exist yet.
  queued: { label: 'Queued', tone: 'muted' },
  initiating: { label: 'Initiating', tone: 'active' },
  ringing: { label: 'Ringing', tone: 'active' },
  in_progress: { label: 'In progress', tone: 'active' },
  'in-progress': { label: 'In progress', tone: 'active' },
  completed: { label: 'Completed', tone: 'positive' },
  // Nobody picked up: routine, and NOT the same fact as the carrier refusing
  // the call. Amber rather than red, or every unanswered dial reads as a fault.
  no_answer: { label: 'No answer', tone: 'caution' },
  'no-answer': { label: 'No answer', tone: 'caution' },
  busy: { label: 'Busy', tone: 'caution' },
  canceled: { label: 'Canceled', tone: 'muted' },
  cancelled: { label: 'Cancelled', tone: 'muted' },
  failed: { label: 'Failed', tone: 'negative' },

  // Disposition — a different vocabulary from status, sharing some words.
  // Voicemail lives here and never in status.
  voicemail: { label: 'Voicemail', tone: 'caution' },
  answered: { label: 'Answered', tone: 'positive' },
  human: { label: 'Human', tone: 'positive' },
  machine: { label: 'Machine', tone: 'caution' },
  interested: { label: 'Interested', tone: 'positive' },
  hot: { label: 'Hot', tone: 'positive' },
  warm: { label: 'Warm', tone: 'caution' },
  cold: { label: 'Cold', tone: 'muted' },
  callback: { label: 'Callback', tone: 'active' },
  not_interested: { label: 'Not interested', tone: 'negative' },
  wrong_number: { label: 'Wrong number', tone: 'caution' },
  dnc: { label: 'Do not call', tone: 'negative' },
  hung_up: { label: 'Hung up', tone: 'caution' },

  // How a pre- or post-call action run ended. A third vocabulary, and it
  // shares no word with the two above — a call is never `ok` and an action is
  // never `answered` — so one map can hold all three without a collision
  // silently recolouring somebody else's value.
  //
  // `ok` is spelled out rather than left to `humanise`, which would render the
  // platform's `OK` as "Ok" and read as a typo in a column of pills.
  ok: { label: 'OK', tone: 'positive' },
  // Not a fault. The action was configured to stand down when a value it
  // needs is empty, and colouring that like a failure sends somebody hunting
  // a broken integration that is working as it was set up to.
  skipped: { label: 'Skipped', tone: 'muted' },
  // Routine: the platform throttled this run and the next one will go.
  rate_limited: { label: 'Rate limited', tone: 'caution' },
  upstream_error: { label: 'Upstream error', tone: 'negative' },
  denied: { label: 'Denied', tone: 'negative' },
  missing_required_fields: { label: 'Missing required fields', tone: 'negative' },
};

/** Turns snake_case or lowercase into something readable for an unknown value. */
function humanise(status: string): string {
  return status
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^./, (c) => c.toUpperCase());
}

export function StatusPill({ status }: { status: string | null }) {
  if (!status?.trim()) {
    return <span className="text-[var(--text-faint)]">—</span>;
  }

  // Case-insensitively, because carriers are not consistent about it and
  // "COMPLETED" arriving uncoloured beside "completed" reads as two states.
  const known = KNOWN[status.trim().toLowerCase()];
  const label = known?.label ?? humanise(status);
  const tone: Tone = known?.tone ?? 'neutral';

  return (
    <span
      data-tone={tone}
      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[12px] font-medium whitespace-nowrap ${TONES[tone]}`}
    >
      {label}
    </span>
  );
}

/** The tone classes, for a badge that is not a status word but must look like one. */
export const PILL_TONES = TONES;
export type PillTone = Tone;

/** The tones, for a caller that needs to key off the same vocabulary. */
export function toneOfStatus(status: string | null): Tone | null {
  if (!status?.trim()) return null;
  return KNOWN[status.trim().toLowerCase()]?.tone ?? 'neutral';
}
