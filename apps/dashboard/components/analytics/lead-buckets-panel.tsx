'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, Tags, Trophy } from 'lucide-react';
import { useApi } from '@/lib/api';
import { userMessage } from '@/lib/errors';
import { Button } from '@/components/ui/primitives';
import { Legend, type LegendRow } from './legend';
import { StackedBar, type StackedSegment } from './stacked-bar';
import { StatTile } from './stat-tile';
import { MAX_SLOTS, formatShare, share, slotColor } from '@/lib/analytics-palette';
import type { CampaignBuckets } from '@/lib/types';

/**
 * How this campaign's leads divided.
 *
 * The one panel on the analytics surfaces that is not about calls. A campaign's
 * calls are how hard it worked; its buckets are what it produced, and until now
 * nothing displayed them — the settings card has been able to configure a
 * bucket key since the campaign wave, and the answer has only ever been visible
 * as a chip on a list.
 *
 * **Not on the workspace page, at any filter width.** A bucket key is
 * per-campaign: this campaign's "Hot" is an answer its agent extracted to a
 * question another campaign never asked, so two campaigns' buckets cannot be
 * added and a workspace-wide bucket chart would be adding unlike things.
 *
 * **No range picker above it, and it ignores the tab's.** Which bucket a lead
 * is in is a fact about the campaign's whole history, re-derived on every read
 * out of what each call extracted. Slicing it by the tab's window would answer
 * "how did the leads we happened to call this month divide", which nobody asks
 * of a campaign whose point is the leads it produced. The panel says so, or the
 * picker above would be read as applying to it.
 *
 * ## The three states, which are three different facts
 *
 * - **Not configured.** The campaign sorts nothing. This is a real state, not a
 *   missing one, and the way out of it is a control on another tab — so the
 *   copy points there rather than rendering an empty chart. A MEMBER cannot set
 *   it, so they are told who can instead of being sent to a control they will
 *   not be shown.
 * - **Configured, nothing to show.** A key is set and no call has answered it.
 *   The key is named, so an operator who chose the wrong one can see that they
 *   did — which is the whole diagnosis, and it is invisible if this state and
 *   the one above render the same words.
 * - **The readout.** The bar, the legend and the won tiles.
 */

/**
 * The colour a bucket gets, fixed by its rank in the full list on first read.
 *
 * Rank *within the campaign's own descending list*, which is stable: the list
 * is the same order on every read of the same data, so "Hot is indigo" stays
 * true between visits. It is not re-derived from whatever subset is on screen —
 * there is no filter here, but the rule is the palette's and holds anyway.
 */
function bucketColor(index: number): string {
  return slotColor(index);
}

export function LeadBucketsPanel({
  workspaceId,
  campaignId,
  canEdit,
}: {
  workspaceId: string;
  campaignId: string;
  /** Whether this reader can set the bucket key, which decides the CTA. */
  canEdit: boolean;
}) {
  const api = useApi();

  const [data, setData] = useState<CampaignBuckets | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  /**
   * The campaign AND workspace a response must still be for.
   *
   * Both, following the tab around it: switching workspaces does not navigate,
   * and comparing only the campaign id let the same id under the workspace just
   * left paint its numbers under the new one.
   */
  const token = `${workspaceId}/${campaignId}`;
  const current = useRef(token);
  current.current = token;

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);

    const requested = `${workspaceId}/${campaignId}`;
    try {
      const result = await api<CampaignBuckets>(
        `/api/workspaces/${workspaceId}/campaigns/${campaignId}/analytics/buckets`,
      );
      if (current.current !== requested) return;
      setData(result);
    } catch (err) {
      if (current.current !== requested) return;
      // Cleared, not left behind: a stale readout under a fresh error message
      // is an absence rendered as a measurement, which is the one thing these
      // surfaces may never do.
      setData(null);
      setError(userMessage(err, 'The lead buckets could not be loaded.'));
    } finally {
      if (current.current === requested) setLoading(false);
    }
  }, [api, workspaceId, campaignId]);

  useEffect(() => {
    void load();
  }, [load]);

  /**
   * The three groups a contact can be in, and the arithmetic behind the bar.
   *
   * The remainder is derived here rather than sent, because it is not a fact of
   * its own — it is what is left, and a backend returning it as well would give
   * this component two numbers that can disagree after a concurrent dial.
   * Clamped at zero for exactly that reason: the three counts are three
   * queries, and a dial that lands between them must make the bar slightly
   * stale rather than negative.
   */
  const model = useMemo(() => {
    if (!data) return null;

    const remainder = Math.max(data.contacts - data.bucketed - data.unreached, 0);

    const named = data.buckets.slice(0, MAX_SLOTS);
    const tail = data.buckets.slice(MAX_SLOTS);
    const tailCount = tail.reduce((sum, bucket) => sum + bucket.count, 0);

    const segments: StackedSegment[] = named.map((bucket, index) => ({
      id: bucket.name,
      label: bucket.name,
      count: bucket.count,
      color: bucketColor(index),
      outlined: bucket.won,
    }));

    const rows: LegendRow[] = named.map((bucket, index) => ({
      id: bucket.name,
      label: bucket.name,
      count: bucket.count,
      color: bucketColor(index),
      marked: bucket.won,
      markLabel: 'counted as a won lead',
    }));

    // Past the palette's eight slots the tail folds into one neutral segment
    // that says how many buckets it stands for. A ninth generated hue would be
    // indistinguishable from one of the eight above it.
    if (tailCount > 0) {
      const label = `${tail.length} smaller ${tail.length === 1 ? 'bucket' : 'buckets'}`;
      segments.push({ id: '__tail', label, count: tailCount, color: 'var(--chart-track)' });
      rows.push({ id: '__tail', label, count: tailCount, color: 'var(--chart-track)' });
    }

    if (remainder > 0) {
      // Its own neutral, not the track's. The segments here sum to the whole
      // bar, so there is no empty track to be confused with — a remainder in
      // the track colour reads as the bar failing to reach the end.
      segments.push({
        id: '__remainder',
        label: 'Reached, no answer to this question',
        count: remainder,
        color: 'var(--chart-none)',
      });
      rows.push({
        id: '__remainder',
        label: 'Reached, not recorded',
        count: remainder,
        color: 'var(--chart-none)',
      });
    }

    if (data.unreached > 0) {
      segments.push({
        id: '__unreached',
        label: 'Not yet dialled',
        count: data.unreached,
        color: 'var(--chart-unreached)',
        // Hatched, never a fill. "Nobody has called these" is an absence, and a
        // flat pale segment reads as one more bucket the leads landed in.
        hatched: true,
      });
      rows.push({
        id: '__unreached',
        label: 'Not yet dialled',
        count: data.unreached,
        color: 'var(--chart-unreached-ink)',
        hollow: true,
      });
    }

    return { segments, rows, remainder };
  }, [data]);

  if (loading) {
    return (
      <Panel>
        <div className="flex justify-center py-8 text-[var(--text-faint)]">
          <Loader2 size={16} className="animate-spin motion-reduce:animate-none" />
        </div>
      </Panel>
    );
  }

  if (error || !data) {
    return (
      <Panel>
        {/* A fact about the REQUEST. It never reads as "this campaign sorted no
            leads" — a failed read has no standing to make that claim. */}
        <p role="status" className="text-[13px] text-[var(--danger)]">
          {error}
        </p>
        <Button className="mt-3" onClick={() => void load()}>
          Try again
        </Button>
      </Panel>
    );
  }

  /* State one: the campaign sorts nothing. */
  if (!data.configured) {
    return (
      <Panel>
        <p className="max-w-[64ch] text-[13px] text-[var(--text-muted)]">
          This campaign does not sort its leads yet. Choose one of the answers its agent extracts
          — a lead stage, an interest level, a budget — and every call it has already made is
          sorted by it.
        </p>
        <p className="mt-2 max-w-[64ch] text-[12.5px] text-[var(--text-faint)]">
          {canEdit
            ? 'Set it under Settings on this campaign. It can be chosen at any time, including after the campaign has finished — which is usually when you know which answer mattered.'
            : /* No link to a control this reader will not be shown. Naming who
                 can is the actionable thing; a dead link is not. */
              'A workspace admin can set this under Settings on this campaign.'}
        </p>
        {data.contacts > 0 ? (
          <p className="mt-3 text-[12.5px] text-[var(--text-faint)]">
            {data.contacts.toLocaleString()} {data.contacts === 1 ? 'lead is' : 'leads are'} on this
            campaign, waiting to be sorted.
          </p>
        ) : null}
      </Panel>
    );
  }

  const sorted = data.bucketed;

  /* State two: configured, and no call has answered the key. */
  if (sorted === 0) {
    return (
      <Panel sortedBy={data.key}>
        <p className="max-w-[64ch] text-[13px] text-[var(--text-muted)]">
          No call has answered{' '}
          <span className="font-medium text-[var(--text)]">{data.key}</span> yet, so there is
          nothing to sort by.
        </p>
        <p className="mt-2 max-w-[64ch] text-[12.5px] text-[var(--text-faint)]">
          {data.unreached === data.contacts && data.contacts > 0
            ? 'None of these leads have been dialled yet. Buckets appear as calls complete.'
            : /* Named, so an operator who picked the wrong key can see that
                 they did. This is the whole diagnosis, and it is invisible if
                 this state reads the same as "not configured". */
              'Either the agent does not extract this answer, or the calls so far did not reach the question. Check the key on Settings if calls have completed.'}
        </p>
        {data.contacts > 0 ? (
          <p className="mt-3 text-[12.5px] text-[var(--text-faint)]">
            {data.contacts.toLocaleString()} {data.contacts === 1 ? 'lead' : 'leads'},{' '}
            {data.unreached.toLocaleString()} not yet dialled.
          </p>
        ) : null}
      </Panel>
    );
  }

  /* State three: the readout. */
  const wonRate = share(data.won, sorted);
  const declaresWon = data.wonBuckets.length > 0;

  return (
    <Panel sortedBy={data.key}>
      {declaresWon ? (
        <div className="mb-4 grid grid-cols-2 gap-px overflow-hidden rounded-[var(--radius)] border border-[var(--border)] bg-[var(--border)] sm:grid-cols-3">
          <StatTile
            label="Won rate"
            icon={Trophy}
            accent="var(--chart-6)"
            value={formatShare(wonRate)}
            // The denominator, named. "62% won" over an unnamed base is the
            // easiest number on this panel to misread as a share of the list.
            note={`${data.won.toLocaleString()} of ${sorted.toLocaleString()} sorted leads`}
          />
          <StatTile
            label="Won leads"
            icon={Trophy}
            accent="var(--chart-6)"
            value={data.won.toLocaleString()}
            note={`${formatShare(share(data.won, data.contacts))} of all ${data.contacts.toLocaleString()} leads`}
          />
          <StatTile
            label="Sorted"
            icon={Tags}
            accent="var(--chart-1)"
            value={sorted.toLocaleString()}
            note={`${formatShare(share(sorted, data.contacts))} of the list answered ${data.key}`}
          />
        </div>
      ) : null}

      <StackedBar
        segments={model!.segments}
        total={data.contacts}
        label={`How this campaign's ${data.contacts.toLocaleString()} leads divided by ${data.key}`}
      />

      <div className="mt-3.5 max-w-[440px]">
        <Legend rows={model!.rows} total={data.contacts} />
      </div>

      <p className="mt-3 text-[11.5px] text-[var(--text-faint)]">
        Shares are of all {data.contacts.toLocaleString()}{' '}
        {data.contacts === 1 ? 'lead' : 'leads'} on this campaign.
        {model!.remainder > 0
          ? ` ${model!.remainder.toLocaleString()} ${
              model!.remainder === 1 ? 'lead was' : 'leads were'
            } dialled without answering ${data.key} — they are counted, not bucketed.`
          : ''}
      </p>

      {!declaresWon ? (
        <p className="mt-2 text-[12.5px] text-[var(--text-faint)]">
          {/* Absent rather than a zero. "0% won" would say the campaign sorted
              its leads and won none of them, which is not what happened. */}
          This campaign does not mark any bucket as won, so there is no won rate to show.
          {canEdit ? ' Name the winning answers under Settings.' : ''}
        </p>
      ) : null}

      {data.truncated ? (
        <p className="mt-2 text-[12.5px] text-[var(--text-faint)]">
          {/* The cap is on the LIST and never on the totals, and saying so is
              what stops a reader adding the rows up and finding them short. */}
          This key has more distinct answers than can be listed. The buckets above are the
          largest; the counts beside Won and Sorted cover every one of them.
        </p>
      ) : null}
    </Panel>
  );
}

function Panel({ children, sortedBy }: { children: React.ReactNode; sortedBy?: string | null }) {
  return (
    <section className="rounded-[var(--radius-lg)] border border-[var(--border)] px-4 py-4">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 className="text-[13px] font-medium">Lead buckets</h3>
        {sortedBy ? (
          <p className="text-[11.5px] text-[var(--text-faint)]">
            Sorted by{' '}
            <span className="rounded-[4px] bg-[var(--surface)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--text-muted)]">
              {sortedBy}
            </span>
          </p>
        ) : null}
      </div>
      {children}
      {/*
        Said once, under the panel. The range picker at the top of this tab does
        not apply here, and a reader who has just changed it would otherwise
        assume these numbers moved with it.
      */}
      {sortedBy ? (
        <p className="mt-3 border-t border-[var(--border)] pt-2.5 text-[11.5px] text-[var(--text-faint)]">
          Every call this campaign has made, re-sorted on each read — the date range above does not
          apply to this panel.
        </p>
      ) : null}
    </section>
  );
}
