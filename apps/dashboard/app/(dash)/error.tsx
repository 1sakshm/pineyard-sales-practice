'use client';

import { useEffect } from 'react';
import { RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/primitives';

/**
 * Contains a render-time throw to the dashboard shell.
 *
 * Fetch failures are handled where they happen; this is for the other kind —
 * a payload that is not the shape its type claimed, a field the API stopped
 * sending — which throws during render, where a try/catch cannot reach it.
 * Without a boundary React unmounts the whole tree, so one malformed row on
 * one tab blanks the entire dashboard. That is the failure the agents surface
 * is most exposed to, because three of its tabs render whatever the voice
 * platform hands back.
 */
export default function DashboardError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    // The reader gets fixed copy; the detail belongs in the console.
    console.error('[dashboard] render failed:', error);
  }, [error]);

  return (
    <div className="px-8 py-7">
      <div className="rounded-[var(--radius-lg)] border border-[var(--border)] px-5 py-10 text-center">
        <p className="text-[13.5px] font-medium">Something went wrong on this page</p>
        <p className="mx-auto mt-1 max-w-[52ch] text-[13px] text-[var(--text-muted)]">
          The rest of the dashboard is unaffected. Retrying reloads just this
          view.
        </p>
        <Button className="mt-4" onClick={reset}>
          <RotateCcw size={14} /> Try again
        </Button>
      </div>
    </div>
  );
}
