/**
 * A knowledge source's indexing state.
 *
 * The state that matters is **failed**, and it is the one a careless rendering
 * loses: a source the agent cannot read looks exactly like one it can if the
 * column is blank or optimistic. So `null` — the platform did not say — reads
 * as "Unknown", never as synced, and a failure carries its reason.
 *
 * Colour reinforces, never carries: the label is always present, so someone
 * who cannot separate the hues still reads the word.
 */

const TONES = {
  positive: 'border-[var(--success)] text-[var(--success)]',
  working: 'border-[var(--warning)] text-[var(--warning)]',
  failed: 'border-[var(--danger)] text-[var(--danger)]',
  muted: 'border-[var(--border-strong)] text-[var(--text-muted)]',
} as const;

const KNOWN: Record<string, { label: string; tone: keyof typeof TONES }> = {
  synced: { label: 'Ready', tone: 'positive' },
  pending: { label: 'Queued', tone: 'working' },
  syncing: { label: 'Indexing', tone: 'working' },
  failed: { label: 'Failed', tone: 'failed' },
  deleted: { label: 'Removed', tone: 'muted' },
};

function humanise(status: string): string {
  return status
    .replace(/[_-]+/g, ' ')
    .trim()
    .replace(/^./, (c) => c.toUpperCase());
}

/**
 * An error that names the platform's own infrastructure: a Google API host, a
 * cloud console link or a resource path. It says nothing the customer can act
 * on and exposes another company's project ids. A link of the customer's own,
 * such as a web source that could not be fetched, is theirs to fix and stays.
 */
const INTERNAL_DETAIL = /googleapis\.com|console\.cloud\.google\.com|projects\/[^/\s]+\/locations\//i;

const INTERNAL_ERROR_SENTENCE = 'The voice platform could not index this source.';

function isInternal(error: string): boolean {
  return INTERNAL_DETAIL.test(error);
}

export function SyncStatusPill({ status, error }: { status: string | null; error?: string | null }) {
  const known = status ? KNOWN[status.trim().toLowerCase()] : undefined;
  const label = known?.label ?? (status ? humanise(status) : 'Unknown');
  const tone = known?.tone ?? 'muted';

  // The platform can report "synced" beside an error from its Vertex store,
  // which knowledge-base retrieval does not use, so the source still answers
  // and stays Ready. Beside Ready an infrastructure error is noise — a
  // "could not index" sentence would contradict the pill — so it is dropped;
  // under any other status it becomes that sentence.
  let shownError: string | null = null;
  if (error) {
    if (!isInternal(error)) shownError = error;
    else if (tone !== 'positive') shownError = INTERNAL_ERROR_SENTENCE;
  }

  return (
    <span className="inline-flex min-w-0 items-center gap-1.5">
      <span
        className={`inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-[12px] font-medium whitespace-nowrap ${TONES[tone]}`}
      >
        {label}
      </span>
      {shownError ? (
        <span className="truncate text-[12px] text-[var(--text-faint)]" title={shownError}>
          {shownError}
        </span>
      ) : null}
    </span>
  );
}
