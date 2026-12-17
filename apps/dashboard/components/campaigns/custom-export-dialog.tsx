'use client';

import { useId, useRef, useState } from 'react';
import { useAuth } from '@clerk/nextjs';
import { Button, Checkbox } from '@/components/ui/primitives';
import { PendingNotice } from '@/components/agents/tab-state';
import { useModalFocus } from '@/components/ui/use-modal-focus';
import { downloadCsv, downloadStamp, filenameSafe } from '@/lib/download-csv';
import { rangeParams, rangeSummary, type LocalRange } from '@/lib/analytics-range';

/**
 * The custom export: one row per dial, the columns the reader ticks.
 *
 * The two fixed sheets reproduce a reference file column for column, which is
 * why neither can carry a transcript or a recording. This dialog is the way to
 * those: each box is a column GROUP the backend lays out in a fixed order, so
 * two readers ticking the same boxes in a different order get the same file.
 *
 * **The extraction box says what it does**, because it is the one group whose
 * meaning differs from the leads sheet. That sheet prints the one extraction
 * that speaks for a lead, suppressing what a voicemail wrote; this file is per
 * dial and prints what each call wrote. A reader who does not know that would
 * read a voicemail's filled-in answers as a conversation.
 *
 * The range is the caller's — the Analytics tab passes the one its picker
 * shows, the header menu passes none and the whole campaign is walked. Either
 * way the dialog says which, since a file silently narrower than the campaign
 * is the outcome a reader discovers last.
 */

export interface ExportGroup {
  key: string;
  label: string;
  hint: string;
}

/** Mirrors the backend's `CUSTOM_EXPORT_GROUPS`, in the order the file lays them out. */
export const EXPORT_GROUPS: readonly ExportGroup[] = [
  { key: 'attempts', label: 'Attempt outcome', hint: 'Status, disposition, reached, timestamps, duration, who hung up, end reason.' },
  { key: 'credits', label: 'Credits', hint: 'What each dial cost, billed seconds, rate and tier.' },
  { key: 'variables', label: 'Pre-call variables', hint: 'The lead details from your sheet that the agent was given on this dial.' },
  { key: 'extractions', label: 'Extractions', hint: 'One column per key, as written by each call — voicemails included.' },
  { key: 'transcript', label: 'Transcript', hint: 'The conversation, one turn per line, in a single cell.' },
  { key: 'recording', label: 'Recording link', hint: 'A link to the call page for dials that have audio.' },
  { key: 'session', label: 'Session metadata', hint: 'Platform call and session ids, answered-by, hangup cause and source, error message.' },
];

const DEFAULT_SELECTED = new Set(['attempts', 'credits']);

export function CustomExportDialog({
  workspaceId,
  campaignId,
  campaignName,
  range,
  onClose,
}: {
  workspaceId: string;
  campaignId: string;
  campaignName: string;
  /** Bounds on when each dial started. Absent walks the whole campaign. */
  range?: LocalRange;
  onClose: () => void;
}) {
  const { getToken } = useAuth();
  const panel = useRef<HTMLDivElement>(null);
  const titleId = useId();

  const [selected, setSelected] = useState<Set<string>>(() => new Set(DEFAULT_SELECTED));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Escape and the backdrop are refused mid-download: a stray key must not
  // leave the reader unsure whether the file is still coming.
  useModalFocus(panel, pending ? null : onClose);

  const toggle = (key: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const download = async () => {
    setPending(true);
    setError(null);

    try {
      const search = new URLSearchParams();
      // Canonical order, not tick order: the file is the same whichever way
      // the boxes were ticked, and so is the request.
      search.set('fields', EXPORT_GROUPS.filter((g) => selected.has(g.key)).map((g) => g.key).join(','));
      if (range) {
        for (const [key, value] of Object.entries(rangeParams(range))) search.set(key, value);
      }

      await downloadCsv({
        path: `/api/workspaces/${workspaceId}/campaigns/${campaignId}/export/custom?${search}`,
        token: await getToken(),
        filename: `${filenameSafe(campaignName)}_custom_${downloadStamp()}.csv`,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The export could not be downloaded.');
    } finally {
      setPending(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/20 p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !pending) onClose();
      }}
    >
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="w-full max-w-[460px] rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--bg)] p-5 shadow-[var(--shadow-menu)] outline-none"
      >
        <h2 id={titleId} className="text-[15px] font-semibold tracking-[-0.01em]">
          Custom export
        </h2>
        <p className="mt-1 text-[12.5px] text-[var(--text-muted)]">
          One row per dial.{' '}
          {range ? `Dials started ${rangeSummary(range)}.` : 'Every dial this campaign has placed.'}
        </p>

        <fieldset className="mt-4 space-y-2.5" disabled={pending}>
          <legend className="sr-only">Columns to include</legend>
          {EXPORT_GROUPS.map((group) => (
            <label key={group.key} className="flex cursor-pointer items-start gap-2.5">
              <Checkbox
                className="mt-0.5"
                checked={selected.has(group.key)}
                onChange={() => toggle(group.key)}
              />
              <span className="min-w-0">
                <span className="block text-[13px] text-[var(--text)]">{group.label}</span>
                <span className="block text-[11.5px] leading-snug text-[var(--text-faint)]">{group.hint}</span>
              </span>
            </label>
          ))}
        </fieldset>

        {error ? (
          <p role="alert" className="mt-3.5 text-[12.5px] text-[var(--danger)]">
            {error}
          </p>
        ) : null}

        {/* Every transcript of a campaign can be in this file; the greyed
            boxes and the spinning button say it is busy, this says the wait
            is expected. */}
        {pending ? (
          <PendingNotice className="mt-3.5">
            Preparing the CSV. A large campaign can take a minute.
          </PendingNotice>
        ) : null}

        <div className="mt-5 flex items-center justify-between gap-2">
          <span className="text-[11.5px] text-[var(--text-faint)]">
            Lead, phone, attempt and start time are always included.
          </span>
          <div className="flex gap-2">
            <Button variant="ghost" onClick={onClose} disabled={pending}>
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={pending}
              disabled={selected.size === 0}
              onClick={() => void download()}
              title={selected.size === 0 ? 'Tick at least one group.' : undefined}
            >
              Download CSV
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
