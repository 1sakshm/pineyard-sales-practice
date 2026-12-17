'use client';

import { useState } from 'react';
import { useAuth } from '@clerk/nextjs';
import { Download } from 'lucide-react';
import { Button } from '@/components/ui/primitives';
import { downloadCsv, downloadStamp } from '@/lib/download-csv';
import { usePracticeApi } from '@/lib/practice/api';
import type { CallsQuery, ExportKind } from '@/lib/practice/types';

/**
 * An authenticated CSV export. The route needs the session token, so the file
 * is fetched and saved through `downloadCsv` rather than linked. A failure is
 * said beside the button, never swallowed.
 *
 * Every filter the page applies goes with it — the calls export carries the
 * score status, result, score range, duration and the rest (B7), so the file
 * holds what the table shows. `count` labels the button with what will be
 * exported ("Export 37 calls") when the page knows it.
 */

export type ExportQuery = CallsQuery & { groupBy?: 'persona' | 'question' };

const NOUN: Record<ExportKind, [string, string]> = {
  calls: ['call', 'calls'],
  agents: ['agent', 'agents'],
  leaderboard: ['agent', 'agents'],
  gaps: ['point', 'points'],
  agent: ['call', 'calls'],
};

export function exportLabel(kind: ExportKind, count: number | null | undefined, fallback: string): string {
  if (count === null || count === undefined) return fallback;
  const [one, many] = NOUN[kind];
  return `Export ${count.toLocaleString()} ${count === 1 ? one : many}`;
}

export function ExportButton({
  kind,
  query,
  label,
  count,
}: {
  kind: ExportKind;
  query?: ExportQuery;
  label: string;
  /** What the export will hold, when the page knows it. */
  count?: number | null;
}) {
  const api = usePracticeApi();
  const { getToken } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const empty = count === 0;

  const run = async () => {
    if (!api.workspaceId) return;
    setBusy(true);
    setError(null);
    try {
      await downloadCsv({
        path: api.exportUrl(kind, query),
        token: await getToken(),
        filename: `sales_practice_${kind}_${downloadStamp()}.csv`,
      });
    } catch (err) {
      // The server's own sentence when it sent one (a refused filter, the
      // export limit); never a stack or a status line.
      const message = err instanceof Error ? err.message.trim() : '';
      setError(message && !/^HTTP|fetch/i.test(message) ? message : 'The export failed. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col items-end gap-1">
      <Button
        onClick={() => void run()}
        loading={busy}
        disabled={empty}
        title={empty ? 'Nothing to export with these filters' : undefined}
      >
        {busy ? null : <Download size={14} aria-hidden />}
        {exportLabel(kind, count, label)}
      </Button>
      {error ? (
        <p role="alert" className="text-[12px] text-[var(--danger)]">
          {error}
        </p>
      ) : null}
    </div>
  );
}
