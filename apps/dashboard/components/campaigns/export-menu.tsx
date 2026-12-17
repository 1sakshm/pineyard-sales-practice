'use client';

import { useState } from 'react';
import { useAuth } from '@clerk/nextjs';
import { Download } from 'lucide-react';
import { Spinner } from '@/components/ui/primitives';
import { OverflowMenu } from '@/components/ui/overflow-menu';
import { CustomExportDialog } from '@/components/campaigns/custom-export-dialog';
import { downloadCsv, downloadStamp, filenameSafe } from '@/lib/download-csv';

/**
 * The campaign's reports, as one `Reports` menu.
 *
 * Three exports, and they were three buttons across two places on the page —
 * a choice nobody could make without reading three tooltips. One menu, each
 * item saying what it contains:
 *
 * - **Leads CSV** — one row per person: where they stand, what the
 *   conversation extracted, the variables the dial went out with. The
 *   worklist.
 * - **Call detail CSV** — one row per dial, at parity with the file it
 *   replaces. What reconciles against the carrier.
 * - **Custom export…** — one row per dial with the columns the reader ticks,
 *   including the transcript, recording link, credits and session ids the
 *   other two cannot carry. Opens a dialog; from here it walks the whole
 *   campaign, where the Analytics tab's copy is bounded by its range.
 *
 * The fetch-and-click mechanics are shared with the analytics export
 * (`lib/download-csv.ts`), including the revoke timing that was a bug there.
 */

type Kind = 'leads' | 'calls';

export function CampaignExportMenu({
  workspaceId,
  campaignId,
  campaignName,
  inboundOnly = false,
}: {
  workspaceId: string;
  campaignId: string;
  campaignName: string;
  /**
   * A campaign that only receives calls. The two fixed sheets read the dial
   * log and would hand it an empty file, so they stay in the menu, disabled,
   * with the reason — and the custom export, which carries inbound calls, is
   * the item that works.
   */
  inboundOnly?: boolean;
}) {
  const { getToken } = useAuth();
  const [running, setRunning] = useState<Kind | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [custom, setCustom] = useState(false);

  const run = async (kind: Kind) => {
    setRunning(kind);
    setError(null);

    try {
      await downloadCsv({
        path: `/api/workspaces/${workspaceId}/campaigns/${campaignId}/export/${kind}`,
        token: await getToken(),
        filename:
          kind === 'leads'
            ? `${filenameSafe(campaignName)}_leads_${downloadStamp()}.csv`
            : `ai_call_detail_${campaignId}_${downloadStamp()}.csv`,
      });
    } catch (err) {
      // Reported, never swallowed. This download gives the reader no browser
      // progress of its own, so a control that silently does nothing reads as
      // a broken browser and they retry the wrong thing.
      setError(err instanceof Error ? err.message : 'The export could not be downloaded.');
    } finally {
      setRunning(null);
    }
  };

  // Both fixed sheets are disabled while either runs — the two are the same
  // walk over the same campaign, and starting the second while the first is
  // in flight doubles the work for a reader who can see neither. The hint says
  // why, so a greyed item is a fact rather than a fault.
  const busy = running !== null;
  const sheetHint = inboundOnly
    ? 'Inbound campaigns have no dial log. Use Custom export.'
    : busy
      ? 'Another export is downloading.'
      : null;

  return (
    <div className="flex items-center gap-2.5">
      {error ? (
        <span role="status" className="text-[12.5px] text-[var(--danger)]">
          {error}
        </span>
      ) : null}
      {busy ? (
        <span role="status" className="flex items-center gap-1.5 text-[12.5px] text-[var(--text-muted)]">
          <Spinner />
          {running === 'leads' ? 'Preparing leads CSV…' : 'Preparing call detail CSV…'}
        </span>
      ) : null}
      <OverflowMenu
        label="Reports"
        trigger={{ label: 'Reports', icon: <Download size={14} aria-hidden /> }}
        items={[
          {
            key: 'leads',
            label: 'Leads CSV',
            hint: sheetHint ?? 'One row per lead: status, bucket, extraction, variables.',
            disabled: busy || inboundOnly,
            onSelect: () => void run('leads'),
          },
          {
            key: 'calls',
            label: 'Call detail CSV',
            hint: sheetHint ?? 'One row per dial: outcome, duration, billing pulse, who hung up.',
            disabled: busy || inboundOnly,
            onSelect: () => void run('calls'),
          },
          { key: 'sep', separator: true },
          {
            key: 'custom',
            label: 'Custom export…',
            hint: inboundOnly
              ? 'One row per call received: outcome, duration, credits, extractions, platform ids.'
              : 'Pick columns: transcript, recording, credits, extractions, session metadata.',
            onSelect: () => setCustom(true),
          },
        ]}
      />
      {custom ? (
        <CustomExportDialog
          workspaceId={workspaceId}
          campaignId={campaignId}
          campaignName={campaignName}
          onClose={() => setCustom(false)}
        />
      ) : null}
    </div>
  );
}
