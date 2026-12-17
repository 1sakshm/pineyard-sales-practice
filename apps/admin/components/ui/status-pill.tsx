/**
 * A status, as a word first.
 *
 * The pill's content is the status written out; the tone is a second signal
 * layered on top of it. Nothing on this console is distinguished by colour
 * alone — a reader who cannot see the difference between the amber pill and the
 * red one still reads "Past due" and "Released", and so does a reader looking
 * at a printout.
 *
 * The geometry is deliberately unlike the buttons around it: a fully rounded
 * fill reads as a label, a squarer one reads as something to click, and in a
 * dense table that difference is the whole of the affordance.
 */
export type Tone = 'neutral' | 'positive' | 'warning' | 'danger' | 'accent' | 'quiet';

const TONES: Record<Tone, string> = {
  neutral: 'bg-[var(--surface)] text-[var(--text)] ring-[var(--border-strong)]',
  positive: 'bg-[var(--surface)] text-[var(--success)] ring-[var(--success)]/35',
  warning: 'bg-[var(--warning-soft)] text-[var(--warning)] ring-[var(--warning)]/35',
  danger: 'bg-[var(--surface)] text-[var(--danger)] ring-[var(--danger)]/35',
  accent: 'bg-[var(--accent-soft)] text-[var(--accent)] ring-[var(--accent)]/25',
  /** For a state that is unremarkable — "in the pool", "no longer offered".
   *  It should recede, not compete with the rows that need acting on. */
  quiet: 'bg-transparent text-[var(--text-faint)] ring-[var(--border)]',
};

export function StatusPill({
  tone = 'neutral',
  children,
}: {
  tone?: Tone;
  children: React.ReactNode;
}) {
  return (
    <span
      className={`inline-flex items-center rounded-full px-2 py-[1px] text-[12px] leading-[18px] font-medium whitespace-nowrap ring-1 ring-inset ${TONES[tone]}`}
    >
      {children}
    </span>
  );
}

/**
 * A platform status string turned into words and a tone.
 *
 * The mapping is by meaning, not by spelling: an unrecognised status still
 * renders — as itself, in the neutral tone — because a status this console has
 * not been taught about is a thing staff need to see, not a blank cell. That is
 * the same reason the overview counts every campaign status the API sends
 * rather than the ones it happens to know.
 */
const KNOWN: Record<string, { label: string; tone: Tone }> = {
  ACTIVE: { label: 'Active', tone: 'positive' },
  RUNNING: { label: 'Running', tone: 'positive' },
  COMPLETED: { label: 'Completed', tone: 'neutral' },
  ASSIGNED: { label: 'Assigned', tone: 'neutral' },
  DRAFT: { label: 'Draft', tone: 'quiet' },
  SCHEDULED: { label: 'Scheduled', tone: 'accent' },
  UNASSIGNED: { label: 'Unassigned', tone: 'quiet' },
  PAUSED: { label: 'Paused', tone: 'warning' },
  PAST_DUE: { label: 'Past due', tone: 'warning' },
  STOPPED: { label: 'Stopped', tone: 'danger' },
  REMOVED: { label: 'No longer offered', tone: 'quiet' },
  RELEASED_NONPAYMENT: { label: 'Released — not paid', tone: 'danger' },
  RELEASED_UPSTREAM: { label: 'Released by carrier', tone: 'danger' },
};

export function PlatformStatus({ status }: { status: string | null }) {
  if (!status) return <span className="text-[var(--text-faint)]">Not set</span>;

  const known = KNOWN[status.toUpperCase()];

  return <StatusPill tone={known?.tone ?? 'neutral'}>{known?.label ?? status}</StatusPill>;
}
