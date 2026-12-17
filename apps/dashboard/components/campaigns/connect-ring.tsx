import type { CampaignConnect } from '@/lib/types';

/**
 * Whether a campaign has got hold of its leads, as a ring.
 *
 * ## Why this replaced a bar, and why it says something different
 *
 * The column drew `outcomes`' disposition bar, which partitions the roster by
 * **where each contact stands now** — the right question for a progress bar and
 * the wrong one for the question an operator actually scans this column for.
 * A lead that had a real conversation on Tuesday and was re-armed for a
 * Thursday follow-up is mid-journey, so it left the reached tier and reappeared
 * under "In flight": the row printed *450 reached a person* beside a Leads
 * column whose chips summed to 1114, and nothing on the page said which to
 * believe. `connect` counts the call a lead took rather than the state it ended
 * in, so it cannot fall while the campaign works.
 *
 * ## Three slices, and the third is the point
 *
 * **`notConnected` means we rang and nobody picked up.** Folding a contact
 * nobody has dialled into it would report a campaign on its first morning as
 * one that fifteen hundred people had refused — the single most misreadable
 * thing a list of campaigns could say. The pale slice disappears on its own
 * once the roster has all been dialled, so a campaign in flight shows exactly
 * the two categories it is judged on.
 *
 * ## The drawing rules
 *
 * Both are `donut.tsx`'s, restated here rather than imported because that
 * component is a 132px chart with a legend beside it and a centre figure, and
 * this is a 34px mark in a table row twelve of which are on screen at once.
 * What is shared is the reasoning:
 *
 * - **`stroke-dasharray` on one circle per slice**, not arc paths. The
 *   arithmetic is a running offset instead of trigonometry, and a rounding
 *   error can only ever open a gap — never an overlap, where one slice paints
 *   over another's share.
 * - **the ring never speaks alone.** Every slice has its word and its count in
 *   the rows beside it, and the ring itself carries the sentence it makes. A
 *   coloured mark with no words is a chart a colour-blind reader cannot read
 *   and a screen-reader user cannot reach.
 */

const SIZE = 34;
const THICKNESS = 7;
const RADIUS = (SIZE - THICKNESS) / 2;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;
/** The surface gap between neighbours, in user units along the circumference. */
const GAP = 1.5;

interface Slice {
  key: keyof CampaignConnect;
  label: string;
  count: number;
  fill: string;
  /** A pale fill needs an edge, or the ring looks like it stopped drawing. */
  ring?: boolean;
}

/**
 * The slices, in the order a contact moves through them.
 *
 * Zero-count slices are dropped rather than drawn at nothing: a zero-width arc
 * still costs a gap, so three of them shift a ring that has one real value.
 * Dropping them is also what makes the third slice honest — a campaign whose
 * roster has all been dialled simply has no "Not dialed yet" row, rather than
 * one reading nought.
 */
export function connectSlices(connect: CampaignConnect): Slice[] {
  return [
    {
      key: 'connected',
      label: 'Connected',
      count: connect.connected,
      fill: 'var(--outcome-reached)',
    },
    {
      key: 'notConnected',
      label: 'Not connected',
      count: connect.notConnected,
      fill: 'var(--outcome-none)',
    },
    {
      key: 'notDialed',
      label: 'Not dialed yet',
      count: connect.notDialed,
      fill: 'var(--outcome-undialed)',
      ring: true,
    },
  ].filter((slice) => slice.count > 0) as Slice[];
}

/** What the ring says, as a sentence — the accessible name, not a note that a
 *  chart exists. */
export function connectSentence(slices: Slice[], total: number): string {
  if (total === 0 || slices.length === 0) return 'No contacts on this campaign yet.';

  const parts = slices.map(
    (slice) => `${slice.count.toLocaleString()} ${slice.label.toLowerCase()}`,
  );

  return `${parts.join(', ')} — of ${total.toLocaleString()} contact${total === 1 ? '' : 's'}.`;
}

export function ConnectRing({
  connect,
  /**
   * The roster the ring is drawn against.
   *
   * The three counts partition it server-side, in one statement, so in the
   * ordinary case they sum to exactly this. They are still measured against it
   * rather than against their own sum: a roster that has moved between the two
   * reads should leave a gap in the ring, which is visible, rather than
   * silently rescale the arcs to hide it.
   */
  total,
}: {
  connect: CampaignConnect;
  total: number;
}) {
  const slices = connectSlices(connect);
  const drawn = slices.reduce((sum, slice) => sum + slice.count, 0);

  /**
   * Never more ring than there is roster.
   *
   * The counts come from one snapshot and `total` from the campaign row beside
   * it, so a contact added between them makes the sum exceed the denominator —
   * arithmetic, not a fault. Left alone, arcs summing past the circumference
   * wrap and paint over one another, which reads as a slice that is not there.
   */
  const denominator = Math.max(total, drawn, 1);

  let offset = 0;

  return (
    <div className="flex items-center gap-2.5">
      <div className="shrink-0" style={{ width: SIZE, height: SIZE }}>
        <svg width={SIZE} height={SIZE} role="img" aria-label={connectSentence(slices, total)}>
          {/* The track, so a ring with one small slice still reads as a ring
              with a small slice rather than as a mark that failed to draw. */}
          <circle
            cx={SIZE / 2}
            cy={SIZE / 2}
            r={RADIUS}
            fill="none"
            stroke="var(--chart-track)"
            strokeWidth={THICKNESS}
          />
          {slices.map((slice) => {
            const length = (slice.count / denominator) * CIRCUMFERENCE;
            // Never below zero: a slice thinner than the gap would otherwise
            // take a negative dash and paint the whole ring.
            const arc = Math.max(length - GAP, 0.5);
            const rotation = (offset / CIRCUMFERENCE) * 360 - 90;
            offset += length;

            return (
              <circle
                key={slice.key}
                cx={SIZE / 2}
                cy={SIZE / 2}
                r={RADIUS}
                fill="none"
                stroke={slice.fill}
                strokeWidth={THICKNESS}
                strokeDasharray={`${arc} ${CIRCUMFERENCE - arc}`}
                transform={`rotate(${rotation} ${SIZE / 2} ${SIZE / 2})`}
              />
            );
          })}
        </svg>
      </div>

      {slices.length === 0 ? (
        <span className="text-[12.5px] text-[var(--text-faint)]">No contacts yet</span>
      ) : (
        // A definition list, because that is what these rows are — a word and
        // the figure it counts — and because in a table cell an unlabelled
        // <ul> tells a screen-reader user "list, 3 items" and nothing else.
        <dl className="min-w-0 space-y-0.5 text-[12.5px]">
          {slices.map((slice) => (
            <div key={slice.key} className="flex items-center gap-1.5">
              <span
                aria-hidden
                className={`h-2 w-2 shrink-0 rounded-full ${
                  slice.ring ? 'ring-1 ring-inset ring-[var(--outcome-undialed-ring)]' : ''
                }`}
                style={{ background: slice.fill }}
              />
              <dt className="truncate text-[var(--text-muted)]">{slice.label}</dt>
              <dd className="ml-auto pl-1.5 font-medium tabular-nums">
                {slice.count.toLocaleString()}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}
