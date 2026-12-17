'use client';

import { FileSpreadsheet } from 'lucide-react';
import { ExportButton } from '@/components/analytics/export-button';
import type { LocalRange } from '@/lib/analytics-range';

/**
 * What this file does NOT honour, in one sentence, or nothing to say.
 *
 * Both halves matter and only one of them existed: the campaign filter has
 * always been named, and the other four were dropped in silence.
 */
function exportNote(campaigns: string[], narrowedBy: string[]): string | undefined {
  const parts: string[] = [];

  if (campaigns.length > 1) parts.push('every campaign in the range');
  if (narrowedBy.length) parts.push(`every ${narrowedBy.join(', ').toLowerCase()}`);

  if (parts.length === 0) return undefined;

  return `This file covers ${parts.join(' and ')}, not only what is filtered above.`;
}

/**
 * The downloads this surface can honestly offer.
 *
 * **One, and that is the whole point of the restraint.** The reference
 * product lists seven CSVs; six of them — call latency, telephony error
 * logs, tool executions, two WhatsApp dumps, per-lead spend — have no route
 * on this backend and no data behind them. A card that produced an empty
 * file, or no file, would be worse than an absent one: a reader who
 * downloads a report and gets nothing concludes their calls are missing.
 *
 * Listed here as they are built, never before.
 */
export function ReportsTab({
  workspaceId,
  range,
  campaigns,
  narrowedBy,
}: {
  workspaceId: string;
  range: LocalRange;
  /** The applied campaign filter, so the note can say what the file covers. */
  campaigns: string[];
  /**
   * The other applied filters the export route cannot carry, by name.
   *
   * The filter card sits above this tab with six controls and the export takes
   * two of them, so narrowing to one lead state and pressing Download produced
   * a file covering every lead state — silently, under a caption that said
   * "everything here covers the range set above", which is true and beside the
   * point. Naming them is the minimum; the alternative is a reader
   * reconciling a spreadsheet against a screen that never agreed with it.
   */
  narrowedBy: string[];
}) {
  return (
    <section className="rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--bg)] px-4 py-4">
      <h2 className="text-[13px] font-medium">Download reports</h2>
      <p className="mb-4 mt-0.5 text-[11.5px] text-[var(--text-faint)]">
        Everything here covers the range set above.
      </p>

      <div className="flex flex-wrap items-start justify-between gap-4 rounded-[var(--radius)] border border-[var(--border)] px-3.5 py-3">
        <div className="flex min-w-0 items-start gap-2.5">
          <span
            aria-hidden
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] bg-[var(--surface)]"
          >
            <FileSpreadsheet size={15} className="text-[var(--text-muted)]" />
          </span>
          <div className="min-w-0">
            <p className="text-[13px] font-medium">Call detail report</p>
            <p className="mt-0.5 text-[12.5px] text-[var(--text-muted)]">
              Every call in this range, one row each, with its outcome, duration and charge.
            </p>
          </div>
        </div>

        <ExportButton
          workspaceId={workspaceId}
          range={range}
          /*
            The export route takes at most ONE campaign. Filtered to exactly
            one we can honour it; filtered to several we cannot, and the
            button says so rather than handing over a wider file than the
            page beside it shows.
          */
          campaignId={campaigns.length === 1 ? campaigns[0] : undefined}
          note={exportNote(campaigns, narrowedBy)}
        />
      </div>

      <p className="mt-3 text-[11.5px] text-[var(--text-faint)]">
        Per-lead exports live on each campaign, under its own Export menu — a lead belongs to one
        campaign, and its bucket and variables only mean anything against that campaign&rsquo;s
        configuration.
      </p>
    </section>
  );
}
