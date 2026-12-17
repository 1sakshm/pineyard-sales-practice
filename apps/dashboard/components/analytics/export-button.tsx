'use client';

import { useState } from 'react';
import { useAuth } from '@clerk/nextjs';
import { Download } from 'lucide-react';
import { Button } from '@/components/ui/primitives';
import { PendingNotice } from '@/components/agents/tab-state';
import { downloadCsv } from '@/lib/download-csv';
import { rangeParams, type LocalRange } from '@/lib/analytics-range';

/**
 * Downloads the workspace's call facts as CSV.
 *
 * The fetch-and-click mechanics live in `lib/download-csv.ts`, shared with the
 * campaign exports — including the two timing rules that were each a bug. What
 * is here is this button's own concerns: the range, the campaign filter, and
 * the note below.
 *
 * **A failure is reported, never swallowed.** A button that silently does
 * nothing reads as a broken browser and the reader retries the wrong thing.
 */
export function ExportButton({
  workspaceId,
  range,
  campaignId,
  note,
}: {
  workspaceId: string;
  range: LocalRange;
  /** Present on a campaign's tab; the export is still workspace-scoped. */
  campaignId?: string;
  /**
   * What this download will contain, when that is not what the page shows.
   *
   * The export route takes at most ONE campaign, so a page filtered to several
   * cannot be exported as filtered — the file would be the whole workspace
   * under a button sitting beside a chip row naming three campaigns, and
   * nothing about the CSV would say it was wider than the screen. Rather than
   * rewire the download, the button says so.
   */
  note?: string;
}) {
  const { getToken } = useAuth();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const download = async () => {
    setPending(true);
    setError(null);

    try {
      const search = new URLSearchParams(rangeParams(range));
      if (campaignId) search.set('campaignId', campaignId);

      await downloadCsv({
        path: `/api/workspaces/${workspaceId}/analytics/export?${search}`,
        token: await getToken(),
        filename: `calls-${range.from.toISOString().slice(0, 10)}-to-${range.to
          .toISOString()
          .slice(0, 10)}.csv`,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The export could not be downloaded.');
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="flex items-center gap-2.5">
      {error ? (
        <span role="status" className="text-[12.5px] text-[var(--danger)]">
          {error}
        </span>
      ) : null}
      {/* The download gives no browser progress of its own until the file
          is complete, so the wait is said beside the button. */}
      {pending ? (
        <PendingNotice className="text-[12.5px]">Preparing the CSV.</PendingNotice>
      ) : null}
      {note ? (
        <span className="max-w-[200px] text-right text-[11.5px] leading-tight text-[var(--text-faint)]">
          {note}
        </span>
      ) : null}
      <Button loading={pending} onClick={() => void download()} title={note}>
        {pending ? null : <Download size={14} />}
        Export CSV
      </Button>
    </div>
  );
}
