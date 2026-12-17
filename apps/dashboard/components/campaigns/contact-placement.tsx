import Link from 'next/link';
import { Panel, PanelBody, PanelHeader } from '@/components/agents/panel';
import {
  DISPOSITION_TIERS,
  contactStatusMeta,
  dispositionLabel,
} from '@/lib/campaigns/presentation';
import type { Campaign, CampaignContactStatus, CampaignStats } from '@/lib/types';

/**
 * Two panels that answer two questions, and **deliberately do not sum to each
 * other**.
 *
 * They replaced one partitioning bar, and the reason is the bug that bar could
 * not survive. A goal campaign re-arms every successful conversation back to
 * PENDING, so a contact can be spoken to four times and still be waiting; the
 * "settled contacts" partition the bar was drawn from counted 30 of one
 * campaign's 126 dialed contacts and reported the other 96 as never touched.
 * The better the campaign performed, the worse the page made it look.
 *
 * Nothing can fix that inside one bar, because the two facts genuinely do not
 * partition the same set:
 *
 * - **where the contacts are** partitions the roster. Every contact is in
 *   exactly one of its rows, and the rows sum to the contact count;
 * - **how calls landed** counts every contact whose most recent call reported
 *   an outcome. Not every contact that has been dialed: `/stats` drops the
 *   dials that reported none before it sums the rest, so a contact whose only
 *   call recorded nothing is in neither this panel's population nor its
 *   `settledUnknown` row. On a campaign that re-arms, it is still routinely
 *   several times the settled half of the panel beside it.
 *
 * So they are two panels, each with its own caption saying what it counts,
 * rather than one drawing that has to lie to close. Both read figures
 * `/stats` already sends — there is no new endpoint behind this, only a page
 * that stopped preferring an aggregate that could not see re-armed contacts.
 *
 * **No colour on either.** The bar earned its palette by being a proportion;
 * a definition list of counts does not, and two symmetric panels of plain rows
 * are the drawing that says "these are not shares of one another". Colour
 * still does its work on the campaigns list, where the bar stays.
 */

/**
 * Where every contact stands, as a partition of the roster.
 *
 * Seven rows where the status enum has seven values, but not the same seven.
 * Two of the deviations are the point of the panel:
 *
 * - **PENDING is split in two.** It is the one status that means two
 *   unrelated things — nobody has dialed this person, versus this person has
 *   been dialed and is cooling down, owed a callback, or going back for the
 *   rest of a goal. Read as one number it made a working campaign look idle.
 *   The split comes from the backend, which is the only place all three
 *   dial counters are visible;
 * - **QUEUED and CALLING are one row.** They are two moments of the same
 *   thing and no reader acts differently on either.
 *
 * The settled four keep the words `presentation.ts` holds for them, so
 * "Removed" here and "Removed" on a contact row are the same claim.
 *
 * **The caption follows the rows.** It is split-conditional: with no
 * `waiting` on the payload there is no "waiting between calls" row on screen,
 * and a caption defining that term would explain something the reader cannot
 * see — the state the split exists to end, described as though the split had
 * happened. The fallback names what the one row conflates instead, the way the
 * card this panel replaced did.
 *
 * The follow-up clauses are not decoration. `betweenCalls` is
 * `attempts > 0 OR callbackCount > 0 OR followUpCount > 0`, and the third
 * counter is a follow-up — the commonest of the three, because every
 * conversation the agent leaves unfinished re-arms the contact into it.
 * Naming only cooldowns and callbacks would mislabel exactly the population
 * this panel exists to stop mislabelling. It used to be conditional on the
 * goal switch; every campaign follows up now, so it is simply said.
 *
 * **The link to the Queue tab is not conditional on anything.** The panel says
 * what the two waiting rows mean; the queue is where an individual contact's
 * own reason and its promised instant are. The card this panel replaced
 * carried that route in its caption, and the Overview's only other one sits
 * on the retry card — so gating this one would leave a campaign holding no
 * route to the queue at all, which is exactly what deleting the old caption
 * did.
 */
export function WhereContactsAre({
  stats,
  campaign,
}: {
  /** The two fields this panel reads, named — the house shape for a component
   *  given a slice of a payload (`RetryPolicyDetail`, `DialerNote`,
   *  `BucketChips`). It also keeps the fixtures in its tests to what the
   *  assertions are about. */
  stats: Pick<CampaignStats, 'byStatus' | 'waiting'>;
  /** Only what the panel reads off the campaign: the id the queue link is
   *  built from. Every count is `/stats`. The `goalEnabled` column went with
   *  the caption's conditional — every campaign follows conversations up. */
  campaign: Pick<Campaign, 'id'>;
}) {
  const at = (status: CampaignContactStatus) => stats.byStatus[status];
  const waiting = stats.waiting;

  return (
    <Panel>
      <PanelHeader title="Where contacts are" />
      <PanelBody>
        <dl className="text-[13px]">
          {/**
           * One row, not two, when the backend sends no split. An older build
           * sends neither half, and absent is not zero: guessing — calling all
           * of PENDING never-called, say — would report every contact cooling
           * down between dials as one nobody has ever rung, which is the exact
           * misreading the split exists to end. One honest row beats two
           * guesses.
           */}
          {waiting ? (
            <>
              <Row label="Not called yet" value={waiting.neverCalled} />
              <Row label="Waiting between calls" value={waiting.betweenCalls} />
            </>
          ) : (
            <Row label="Waiting to be called" value={at('PENDING')} />
          )}

          {/* QUEUED and CALLING are summed on purpose: they are two moments of
              the same thing — handed to the dialer, and ringing — and no
              reader does anything different about either. */}
          <Row label="On a call now" value={at('QUEUED') + at('CALLING')} />
          <Row label={contactStatusMeta('COMPLETED').label} value={at('COMPLETED')} />
          <Row label={contactStatusMeta('FAILED').label} value={at('FAILED')} />
          <Row label={contactStatusMeta('SKIPPED').label} value={at('SKIPPED')} />

          {/* Only when somebody removed somebody. Removed is something a
              *person* did, and on the great majority of campaigns nobody did
              it — a permanent "Removed 0" sends an operator looking for the
              colleague who took contacts off their list. Every other row is
              kept at zero, because zero of those is a measurement. */}
          {at('EXCLUDED') > 0 ? (
            <Row label={contactStatusMeta('EXCLUDED').label} value={at('EXCLUDED')} />
          ) : null}
        </dl>

        <p className="mt-2.5 max-w-[52ch] text-[12px] text-[var(--text-faint)]">
          {waiting
            ? `A contact waiting between calls has already been dialed — it is ${WAITING_REASONS}.`
            : `Waiting to be called covers a contact nobody has dialed and one that has been dialed already — ${WAITING_REASONS}. The campaign does not report which.`}
        </p>

        {/* A plain address rather than the page's `hrefWith`: this link leaves
            the report for the queue, and carrying the contacts filter across
            would be carrying a setting from a table the reader is not going
            to. */}
        <p className="mt-1.5 max-w-[52ch] text-[12px] text-[var(--text-faint)]">
          <Link
            href={`/campaigns/${campaign.id}?tab=queue`}
            className="text-[var(--accent)] hover:underline"
          >
            The Queue tab
          </Link>{' '}
          lists what each waiting contact is waiting for, and when it is promised.
        </p>
      </PanelBody>
    </Panel>
  );
}

/**
 * What the telephone network said, over every contact whose last call said
 * anything at all.
 *
 * Read from `/stats`, which groups dispositions with **no status filter** —
 * so a contact re-armed after a conversation is counted here even though its
 * status is back to PENDING. That is what makes this panel larger than the
 * settled rows beside it, and the caption says so rather than leaving a
 * reader to find two numbers that will not reconcile.
 *
 * The caption is careful about the other edge too. `/stats` drops the
 * null-disposition group before it sums the leftovers into `settledUnknown`,
 * so this panel is *not* every contact that has been dialed — a dial that
 * recorded no outcome at all appears in no row here. Saying "every contact
 * that has been dialed" invited the reader to subtract this panel from the
 * dials and read the difference as a bug in one of them.
 *
 * Three rules, each of which was a wrong rendering before it was a rule:
 *
 * - **tier order, from `presentation.ts`.** Reached first, then the calls
 *   worth another dial, then the ones that are over. The vocabulary lives in
 *   one file and is not restated here;
 * - **zero rows are dropped.** The wire payload is zero-filled, so an
 *   unfiltered render is nine rows of which six read zero;
 * - **an outcome outside the nine renders itself**, after the tiered ones.
 *   The enum grows without this dashboard deploying, and dropping a real
 *   count would quietly shrink the panel. The ones `/stats` has already
 *   summed away into `settledUnknown` get the last row, named as an outcome
 *   rather than as a missing one.
 */
export function HowCallsLanded({
  stats,
}: {
  stats: Pick<CampaignStats, 'dispositions' | 'settledUnknown'>;
}) {
  const rows = landedRows(stats);

  return (
    <Panel>
      <PanelHeader title="How calls landed" />
      <PanelBody>
        {/* A sentence, never an empty list and never a list of zeroes — the
            second reads as a campaign that failed every call it placed. */}
        {rows.length === 0 ? (
          <p className="text-[13px] text-[var(--text-muted)]">No call has landed yet.</p>
        ) : (
          <dl className="text-[13px]">
            {rows.map((entry) => (
              <Row key={entry.key} label={entry.label} value={entry.count} />
            ))}
          </dl>
        )}

        <p className="mt-2.5 max-w-[52ch] text-[12px] text-[var(--text-faint)]">
          One entry per contact, from its most recent call. Counts every contact whose last call
          reported an outcome, so it does not sum to the panel beside it.
        </p>
      </PanelBody>
    </Panel>
  );
}

/** The nine in tier order, then anything the platform reported that this build
 *  has no tier for, then the contacts nothing was recorded about. */
function landedRows(
  stats: Pick<CampaignStats, 'dispositions' | 'settledUnknown'>,
): { key: string; label: string; count: number }[] {
  const dispositions = stats.dispositions;
  const tiered = Object.values(DISPOSITION_TIERS).flat();
  const known = new Set<string>(tiered);

  const rows = [
    ...tiered,
    ...Object.keys(dispositions).filter((key) => !known.has(key)),
  ].map((key) => ({ key, label: dispositionLabel(key), count: dispositions[key] ?? 0 }));

  /**
   * A carrier word this build has no name for — **not** a call nothing was
   * recorded about. `/stats` drops the null dispositions before it sums the
   * leftovers, so every contact counted here was dialed and did report
   * something, which is what puts it in this panel's population rather than
   * beside it.
   *
   * Named rather than folded into a tier: a count in the wrong tier is wrong
   * in a way nothing on the page could reveal. Last, because it is the row a
   * reader can do least with.
   */
  const unknown = stats.settledUnknown;
  if (unknown > 0) {
    rows.push({ key: 'settled-unknown', label: 'Another outcome', count: unknown });
  }

  return rows.filter((entry) => entry.count > 0);
}

/**
 * Why a contact that has been dialed is still waiting, as one clause list.
 *
 * Shared by both captions on purpose. The split state and the fallback
 * describe the same population — the fallback merely cannot separate it out —
 * so two hand-written lists would eventually come to name different reasons
 * for the same rows.
 *
 * The follow-up arms are the third and fourth. `betweenCalls` is
 * `attempts OR callbackCount OR followUpCount`, and the follow-up is the
 * commonest of the three: every conversation the agent leaves unfinished
 * re-arms the contact into it.
 */
const WAITING_REASONS =
  'cooling down before its next attempt, waiting on a callback somebody asked for, going back for ' +
  'the rest of an unfinished conversation, or being picked back up after a call that cut out';

/** One term and its figure. The same row in both panels, so a reader compares
 *  two lists of the same shape rather than two different drawings.
 *
 *  Grouped, like every other count on this surface — the lead buckets, the
 *  importer's summary, the contacts picker. A roster of `12480` beside a
 *  bucket chip reading `12,480` reads as two different kinds of quantity. */
function Row({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-[var(--border)] py-1 last:border-0">
      <dt className="text-[var(--text-muted)]">{label}</dt>
      <dd className="tabular-nums">{value.toLocaleString()}</dd>
    </div>
  );
}
