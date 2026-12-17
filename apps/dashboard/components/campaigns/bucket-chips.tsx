import { bucketChips } from '@/lib/campaigns/lead-buckets';
import type { CampaignLeadBuckets } from '@/lib/types';

/**
 * Where a campaign's leads landed, as a row of chips.
 *
 * The counts come from the backend, computed at read time out of what each
 * call extracted. What is decided here is only what a reader is shown — and
 * the distinctions that matter are all about honesty. Three states look
 * similar and are not:
 *
 * - **The campaign does not sort its leads.** Nothing is drawn. A campaign
 *   nobody chose to sort is not one whose leads went nowhere.
 * - **It sorts, and no call has answered the key yet.** Said in a sentence.
 *   Drawn as an empty row it would read as a rendering fault.
 * - **The backend sent no readout.** Nothing is drawn, for the reason
 *   `outcomes` gives: a row of zeroes claims a measurement we do not have.
 *
 * The **label carries the meaning** and colour only reinforces it — the rule
 * `status-pill.tsx` sets. A won bucket says so in words, so the distinction
 * survives a screen reader and a monochrome screen alike.
 */
export function BucketChips({
  leadBuckets,
  wonBuckets,
  className,
}: {
  leadBuckets: CampaignLeadBuckets | undefined;
  /** The campaign's own setting, which decides which chips read as won. */
  wonBuckets: readonly string[];
  className?: string;
}) {
  if (!leadBuckets || leadBuckets.key === null) return null;

  const chips = bucketChips(leadBuckets, wonBuckets);

  if (chips.length === 0) {
    return (
      <p className={`text-[12.5px] text-[var(--text-muted)] ${className ?? ''}`}>
        No calls have answered {leadBuckets.key} yet.
      </p>
    );
  }

  return (
    // Named, because in a table cell it is one of several unlabelled lists on
    // the page and "list, 3 items" tells a screen-reader user nothing.
    <ul
      aria-label="Lead buckets"
      className={`flex flex-wrap items-center gap-1.5 ${className ?? ''}`}
    >
      {chips.map((chip) => (
        <li
          key={chip.name}
          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[12.5px] ${
            chip.won
              ? 'border-[var(--success)] bg-[var(--surface)] text-[var(--text)]'
              : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)]'
          }`}
        >
          <span className="max-w-[16ch] truncate">{chip.name}</span>
          {/* In words, not only in colour. */}
          {chip.won ? <span className="sr-only">won</span> : null}
          <span className="tabular-nums text-[var(--text)]">{chip.count}</span>
        </li>
      ))}

      {/* The cap is on the LIST and never on the totals, so a reader adding
          the chips up must be told the rest exist rather than concluding the
          remaining leads vanished. */}
      {leadBuckets.truncated ? (
        <li className="text-[12px] text-[var(--text-faint)]">
          and more, out of {leadBuckets.bucketed} sorted
        </li>
      ) : null}
    </ul>
  );
}
