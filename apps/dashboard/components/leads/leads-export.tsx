'use client';

import { useState } from 'react';
import { useAuth } from '@clerk/nextjs';
import { Download } from 'lucide-react';
import { Button } from '@/components/ui/primitives';
import { PendingNotice } from '@/components/agents/tab-state';
import { downloadCsv, filenameSafe } from '@/lib/download-csv';
import { ANY_DURATION, setDurationParams, type DurationRange } from '@/lib/duration-filter';

/**
 * The two exports: the tab on screen, and every bucket.
 *
 * Downloaded through `downloadCsv`, not an `<a href>`: the route is
 * authenticated by the Clerk session token, which an anchor cannot carry.
 * Both send the page's own search, campaign and call length, so the tab export is the list
 * the reader is looking at and the other drops only the bucket. That is why it
 * says "all buckets" and not "all leads": under a search or a campaign filter
 * it is not every lead in the workspace, and a label that said so would hand
 * the reader a file smaller than they were promised.
 *
 * Both are disabled while either runs — they walk the same leads, and a
 * spinner on both would not say which file is coming — and a failure is
 * said beside them, never swallowed.
 */
export function LeadsExport({
  workspaceId,
  bucket,
  bucketName,
  bucketCount,
  totalCount,
  q,
  campaignId,
  duration = ANY_DURATION,
}: {
  workspaceId: string;
  /** The served tab's key, or null when the served bucket names no tab. */
  bucket: string | null;
  bucketName: string;
  bucketCount: number;
  totalCount: number;
  q: string;
  campaignId: string;
  /** The longest-call bounds on screen; the export carries them like the search. */
  duration?: DurationRange;
}) {
  const { getToken } = useAuth();
  const [pending, setPending] = useState<'tab' | 'all' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const download = async (which: 'tab' | 'all') => {
    const key = which === 'all' ? 'all' : bucket;
    if (!key) return;

    setPending(which);
    setError(null);
    try {
      const search = new URLSearchParams({ bucket: key });
      if (q) search.set('q', q);
      if (campaignId) search.set('campaignId', campaignId);
      setDurationParams(search, duration);

      await downloadCsv({
        path: `/api/workspaces/${workspaceId}/leads/export?${search}`,
        token: await getToken(),
        filename: `leads-${which === 'all' ? 'all' : filenameSafe(bucketName)}-${new Date()
          .toISOString()
          .slice(0, 10)}.csv`,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The export could not be downloaded.');
    } finally {
      setPending(null);
    }
  };

  return (
    <div className="flex flex-col items-end gap-1.5">
      <div className="flex flex-wrap justify-end gap-2">
        <Button
          loading={pending === 'tab'}
          disabled={pending !== null || !bucket || bucketCount <= 0}
          onClick={() => void download('tab')}
        >
          {pending === 'tab' ? null : <Download size={14} aria-hidden />}
          {`Export ${bucketName} CSV`}
        </Button>
        <Button
          loading={pending === 'all'}
          disabled={pending !== null || totalCount <= 0}
          onClick={() => void download('all')}
        >
          {pending === 'all' ? null : <Download size={14} aria-hidden />}
          Export all buckets
        </Button>
      </div>
      {pending ? (
        <PendingNotice className="text-[12.5px]">Preparing the CSV.</PendingNotice>
      ) : error ? (
        <p role="status" className="text-[12.5px] text-[var(--danger)]">
          {error}
        </p>
      ) : null}
    </div>
  );
}
