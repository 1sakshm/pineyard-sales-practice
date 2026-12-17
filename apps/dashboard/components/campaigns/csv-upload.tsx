'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { FileUp, Upload } from 'lucide-react';
import { ApiError, useApi, useUpload } from '@/lib/api';
import { userMessage } from '@/lib/errors';
import { Button } from '@/components/ui/primitives';
import { FormModal } from '@/components/agents/form-modal';
import { PendingNotice } from '@/components/agents/tab-state';
import { CsvColumnMapper } from '@/components/campaigns/csv-column-mapper';
import {
  CsvImportError,
  UPLOAD_PART_BYTES,
  UPLOAD_PART_ROWS,
  buildHeadline,
  findVariableMappingConflicts,
  deriveVariableMap,
  guessColumnMapping,
  parseCsv,
  previewRows,
  serialiseMappedCsvParts,
  translateRows,
  type ColumnMapping,
  type ParsedCsv,
  type RowProblem,
} from '@/lib/campaigns/csv-import';
import type { Campaign } from '@/lib/types';

/**
 * A CSV, mapped and imported, in two stages that are reported separately.
 *
 * **There are two stages, not three, because the endpoint does two things in
 * one call.** `contacts:upload` upserts each row into the workspace's contact
 * library *and* links it to this campaign inside one transaction, so there is
 * no "in your library but not on this campaign" outcome to report — that split
 * belongs to a two-endpoint design this backend does not have, and a sentence
 * describing it would send an operator hunting a library tab for contacts that
 * are on the campaign in front of them.
 *
 * The second stage is the campaign's variable map, and it is genuinely
 * separate: it is a PATCH, it happens after the contacts have landed, and it
 * can be refused on its own. **A refusal there is a report, never a rollback.**
 * The contacts are already assigned by then, and un-assigning them to keep a
 * mapping would be the worse of the two failures.
 *
 * Dismissal is refused while either stage is in flight. Unmounting mid-import
 * discards the result while the requests still complete, and the operator would
 * never learn which stage failed — which is the only thing this dialog is for.
 */

const PROBLEM_LIMIT = 100;
/** The upload route's own multer limit (`campaigns.routes.ts`, `fileSize: 10 MB`). */
const MAX_CONTACT_CSV_BYTES = 10 * 1024 * 1024;

/**
 * Whether sending the same file again could get further than this attempt did.
 *
 * Only an outage or a lost connection clears by itself. A refusal — a stopped
 * campaign, a file too large to send — refuses the same file the same way, so
 * advising a retry there sends the operator round the same failure.
 */
function retryable(error: unknown): boolean {
  if (!(error instanceof ApiError)) return true;
  return (
    error.code === 'NETWORK_ERROR' ||
    error.code === 'TIMEOUT' ||
    error.status === 429 ||
    error.status >= 500
  );
}

interface Stage {
  /** What the upload returned, or `null` when it never landed. */
  result: { added: number; duplicates: number; reopened: boolean; invalid: RowProblem[] } | null;
  uploadError: string | null;
  /** Pairs the mapping derived from this file. */
  mappingCount: number;
  /** `null` when there was nothing to save. */
  mappingSaved: boolean | null;
  mappingError: string | null;
  skippedBeforeUpload: number;
}

interface Totals {
  files: number;
  skipped: number;
  added: number;
  duplicates: number;
  rejected: number;
  failed: number;
}

const NO_TOTALS: Totals = { files: 0, skipped: 0, added: 0, duplicates: 0, rejected: 0, failed: 0 };

export function CsvUpload({
  campaign,
  workspaceId,
  agentVariables,
  variablesUnavailable = false,
  onClose,
  onImported,
}: {
  campaign: Campaign;
  workspaceId: string;
  agentVariables: string[];
  variablesUnavailable?: boolean;
  onClose: () => void;
  onImported: () => void;
}) {
  const api = useApi();
  const upload = useUpload();
  const fileRef = useRef<HTMLInputElement>(null);

  const [queue, setQueue] = useState<File[]>([]);
  const [index, setIndex] = useState(0);
  const [step, setStep] = useState<'file' | 'map' | 'review' | 'result'>('file');
  const [parsed, setParsed] = useState<ParsedCsv | null>(null);
  const [mapping, setMapping] = useState<ColumnMapping | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  /** Which request of a file sent in parts is in flight; `null` for one part. */
  const [progress, setProgress] = useState<{ part: number; parts: number } | null>(null);
  const [stage, setStage] = useState<Stage | null>(null);
  /** Deliberately survives picking a new set of files: a second queue does not
   *  un-import what this dialog already sent. Only closing clears it. */
  const [totals, setTotals] = useState<Totals>(NO_TOTALS);
  /** Which campaign `saved` below currently describes; a different one starts
   *  over rather than carrying another campaign's keys into its first PATCH. */
  const savedFor = useRef(campaign.id);

  const campaignId = campaign.id;
  const base = `/api/workspaces/${workspaceId}/campaigns/${campaignId}`;
  const remaining = queue.length - index - 1;
  const current = queue[index];

  /**
   * What this dialog is currently *for*.
   *
   * Switching workspaces does not close it, and the tab underneath is keyed by
   * the campaign id — which two workspaces can share only by coincidence, but
   * the same id under a different workspace is exactly the case a guard on the
   * id alone misses. An import that lands after the switch must not report its
   * result over a campaign nobody asked it about.
   */
  const showing = useRef({ workspaceId, campaignId });
  showing.current = { workspaceId, campaignId };

  /**
   * The `variableMap` entries this dialog has itself PATCHed, keyed the way the
   * campaign stores them.
   *
   * `campaign` is a page-load snapshot: the detail page reloads only through
   * `onImported`, and a reload is async besides — the next file in a queue
   * opens long before one could land. Seeding stage two from the prop alone
   * therefore built every PATCH in a queue on the map as it was before the
   * queue started, *dropping* the keys earlier files added; the backend
   * refuses a dropped key exactly as firmly as a re-pointed one, so a second
   * file failed with `CAMPAIGN_CONFIG_LOCKED` over a mapping nobody re-pointed.
   *
   * These writes are the newest thing there is about their keys, so they are
   * layered over the prop rather than waiting to be replaced by it.
   */
  const saved = useRef<Record<string, string>>({});

  /** Set on unmount, so a multi-part upload stops sending parts nobody will
   *  hear about. A ref rather than state: it is read inside the running loop. */
  const unmounted = useRef(false);
  useEffect(() => {
    unmounted.current = false;
    return () => {
      unmounted.current = true;
    };
  }, []);
  if (savedFor.current !== campaignId) {
    savedFor.current = campaignId;
    saved.current = {};
  }

  const requestClose = () => {
    if (submitting) return;
    onClose();
  };

  const openFile = async (files: File[], at: number) => {
    setQueue(files);
    setIndex(at);
    setParseError(null);
    setStage(null);

    // The server refuses anything over 10 MB anyway; reading a bigger file
    // first only freezes this tab while it parses something that cannot land.
    if (files[at].size > MAX_CONTACT_CSV_BYTES) {
      setParsed(null);
      setStep('file');
      setParseError('That file is over 10 MB. Split it into smaller files and upload each one.');
      return;
    }

    let text: string;
    try {
      text = await files[at].text();
    } catch {
      setParsed(null);
      setStep('file');
      setParseError('Could not read that file as text.');
      return;
    }

    try {
      const next = parseCsv(text);
      setParsed(next);
      // `agentVariables` is settled by now — the Choose file button is gated on
      // the agent load in `add-contacts.tsx`, so the mapper never opens
      // mid-flight — but it is not *validated*, so `matchVariables` guards its
      // own inputs rather than throwing into the catch below and blaming the
      // operator's file for a backend shape.
      setMapping(
        guessColumnMapping(next.headers, {
          agent: agentVariables,
          campaignMap: { ...(campaign.variableMap ?? {}), ...saved.current },
        }),
      );
      setStep('map');
    } catch (error) {
      setParsed(null);
      setStep('file');
      setParseError(
        error instanceof CsvImportError ? error.message : 'Could not read that file as CSV.',
      );
    }
  };

  const skipFile = () => {
    setTotals((current) => ({ ...current, skipped: current.skipped + 1 }));
    if (remaining > 0) void openFile(queue, index + 1);
    else {
      setStage(null);
      setStep('result');
    }
  };

  const submit = async () => {
    if (!parsed || !mapping) return;

    setSubmitting(true);

    const asked = { workspaceId, campaignId };
    const isCurrent = () =>
      showing.current.workspaceId === asked.workspaceId &&
      showing.current.campaignId === asked.campaignId;

    const preview = previewRows(parsed, mapping);
    const parts = serialiseMappedCsvParts(parsed, mapping, UPLOAD_PART_BYTES, UPLOAD_PART_ROWS);
    const derived = deriveVariableMap(parsed.headers, mapping);
    const next: Stage = {
      result: null,
      uploadError: null,
      mappingCount: Object.keys(derived).length,
      mappingSaved: null,
      mappingError: null,
      skippedBeforeUpload: preview.problems.length + preview.duplicatesInFile,
    };

    // Stage one. The file the server receives is the operator's own file with
    // the header row rewritten — the only mapping this endpoint reads.
    //
    // Sent in parts when it is bigger than one request may be (see
    // `UPLOAD_PART_BYTES`), one after another so a phone repeated across parts
    // merges in file order. Each part lands on its own, so a failure part-way
    // reports what already landed rather than calling the whole file failed.
    let landed = null as Stage['result'];
    try {
      for (const [at, part] of parts.entries()) {
        // Gone mid-file — a route change, not a dismissal, which is refused
        // while this runs. What landed stays; nobody is left to read about the
        // rest, so it is not sent.
        if (at > 0 && unmounted.current) break;
        setProgress(parts.length > 1 ? { part: at + 1, parts: parts.length } : null);
        const sent = new File([part.text], current?.name ?? 'contacts.csv', {
          type: 'text/csv',
        });
        const result = await upload<{
          added: number;
          duplicates: number;
          reopened: boolean;
          invalid: { row: number; phone: string; reason: string }[];
        }>(`${base}/contacts:upload`, sent);

        landed = {
          added: (landed?.added ?? 0) + result.added,
          duplicates: (landed?.duplicates ?? 0) + result.duplicates,
          reopened: (landed?.reopened ?? false) || result.reopened,
          invalid: [
            ...(landed?.invalid ?? []),
            // Row numbers restated in the operator's own file: the server
            // counted lines in this part, and what we sent has had blank lines
            // and skipped columns taken out of it.
            ...translateRows(
              (result.invalid ?? []).map((row) => ({
                row: row.row,
                value: row.phone,
                problem: row.reason,
              })),
              part,
            ),
          ],
        };
      }
    } catch (error) {
      const message = userMessage(error, 'That upload did not work.', {
        NOT_FOUND: 'This campaign no longer exists. Reload the page.',
        // Parts are cut well under the proxy's limit, so this is one row too
        // big to send at all, or a limit that has moved.
        UPLOAD_TOO_LARGE:
          'Part of this file was too large to send. Split it into smaller files and upload them one after another.',
      });
      // Contacts the server took, new or merged into one already there. A row
      // it refused travelled in a part that landed but was not imported.
      const imported = landed ? landed.added + landed.duplicates : 0;
      next.uploadError = imported > 0
        ? `${message} ${imported.toLocaleString()} of ${preview.ready.toLocaleString()} contacts were imported before it stopped.${
            retryable(error)
              ? ' Uploading the same file again is safe: contacts already imported are updated, not duplicated.'
              : ''
          }`
        : message;
    }
    next.result = landed;
    setProgress(null);

    // Stage two, and it runs even when nothing landed: the mapping describes
    // the FILE, not the rows that made it through.
    if (next.mappingCount > 0) {
      // The prop plus what this dialog has already written — see `saved`. The
      // merge, not the derived map alone, is what keeps this additive: a key
      // whose column is absent from *this* file cannot be re-derived, and
      // omitting it would be refused just as a re-point would.
      const existing = { ...(campaign.variableMap ?? {}), ...saved.current };
      const merged = { ...existing, ...derived };
      const unchanged = Object.entries(merged).every(([key, value]) => existing[key] === value);

      if (unchanged) {
        next.mappingSaved = true;
        saved.current = merged;
      }
      else {
        try {
          // The sole key in the request. Bundled with anything else the backend
          // forfeits the additive exemption and refuses the lot.
          await api(base, { method: 'PATCH', body: { variableMap: merged } });
          next.mappingSaved = true;
          saved.current = merged;
        } catch (error) {
          next.mappingSaved = false;
          next.mappingError = userMessage(
            error,
            'The column mapping could not be saved.',
            // Re-pointing a column an already-queued contact resolves through
            // is refused on a live campaign, and by then the contacts are
            // assigned. Never retried: the same request would be refused again.
            {
              CAMPAIGN_CONFIG_LOCKED:
                'This campaign is past draft, so its column mapping can no longer be changed. The contacts were still added, but these columns will not reach the prompt — start a new campaign if they need to.',
            },
          );
        }
      }
    }

    // Cleared whatever happened, so a dialog whose campaign moved out from
    // under it is still dismissable — `requestClose` refuses while a stage is
    // in flight.
    setSubmitting(false);
    // Everything below paints this file's result, and none of it is true of the
    // campaign now on screen.
    if (!isCurrent()) return;

    setStage(next);
    setTotals((carried) => ({
      files: carried.files + 1,
      skipped: carried.skipped,
      added: carried.added + (next.result?.added ?? 0),
      duplicates: carried.duplicates + (next.result?.duplicates ?? 0),
      rejected: carried.rejected + (next.result?.invalid.length ?? 0),
      failed: carried.failed + (next.uploadError || next.mappingError ? 1 : 0),
    }));
    setStep('result');

    // Only for landed rows: this callback means *imported*, and `saved` above
    // already keeps a queue additive without needing the refetch to have
    // arrived, so there is nothing here that depends on firing it more often.
    if (next.result && next.result.added > 0) onImported();
  };

  // Memoised: the mapper re-renders on every keystroke in its free-text box,
  // and this walks every row of the file.
  const preview = useMemo(
    () => (parsed && mapping ? previewRows(parsed, mapping) : null),
    [parsed, mapping],
  );

  /** The mapper writes the sentences; this only decides whether to let the
   *  operator past them. */
  const blocked =
    !parsed ||
    !mapping ||
    mapping.phone < 0 ||
    findVariableMappingConflicts(parsed.headers, mapping).length > 0;

  return (
    <FormModal
      title={step === 'result' ? 'Upload complete' : 'Upload contacts from CSV'}
      onClose={requestClose}
    >
      {queue.length > 1 && step !== 'result' ? (
        <p className="mb-3 text-[12.5px] text-[var(--text-muted)]">
          File {index + 1} of {queue.length}: <span className="font-mono">{current?.name}</span>
        </p>
      ) : null}

      {step === 'file' ? (
        <FileStep
          fileRef={fileRef}
          error={parseError}
          onFiles={(files) => void openFile(files, 0)}
        />
      ) : null}

      {step === 'map' && parsed && mapping ? (
        <CsvColumnMapper
          key={index}
          parsed={parsed}
          mapping={mapping}
          onChange={setMapping}
          agentVariables={agentVariables}
          variablesUnavailable={variablesUnavailable}
        />
      ) : null}

      {step === 'review' && parsed && mapping && preview ? (
        <ReviewStep campaign={campaign} preview={preview} />
      ) : null}

      {step === 'result' ? (
        <ResultStep stage={stage} totals={totals} />
      ) : null}

      <Footer
        step={step}
        remaining={remaining}
        submitting={submitting}
        progress={progress}
        blocked={blocked}
        ready={preview?.ready ?? 0}
        onBack={() => setStep(step === 'review' ? 'map' : 'file')}
        onSkip={skipFile}
        onCancel={requestClose}
        onContinue={() => setStep('review')}
        onSubmit={() => void submit()}
        onNextFile={() => void openFile(queue, index + 1)}
      />
    </FormModal>
  );
}

/* -------------------------------------------------------------------- steps */

function FileStep({
  fileRef,
  error,
  onFiles,
}: {
  fileRef: React.RefObject<HTMLInputElement | null>;
  error: string | null;
  onFiles: (files: File[]) => void;
}) {
  return (
    <div>
      <p className="mb-3 text-[13px] text-[var(--text-muted)]">
        Contacts are imported into your library and added to this campaign in one step.
      </p>

      {error ? (
        <p
          role="alert"
          className="mb-3 rounded-[var(--radius)] border border-[var(--danger)] px-3 py-2 text-[12.5px] text-[var(--danger)]"
        >
          {error}
        </p>
      ) : null}

      <div className="rounded-[var(--radius-lg)] border border-dashed border-[var(--border-strong)] px-5 py-7 text-center">
        <FileUp size={18} className="mx-auto mb-2 text-[var(--text-faint)]" />
        <p className="text-[13.5px] font-medium">Choose a CSV</p>
        <p className="mx-auto mt-1 max-w-[52ch] text-[12.5px] text-[var(--text-muted)]">
          The first row must name the columns. You point one of them at the phone number on the next
          screen, so the headings do not have to match anything. Several files can be picked at once
          — they are mapped and imported one after another.
        </p>

        <input
          ref={fileRef}
          type="file"
          accept=".csv,text/csv"
          multiple
          className="sr-only"
          aria-label="Choose CSV files"
          onChange={(event) => {
            const files = Array.from(event.target.files ?? []);
            // Cleared unconditionally, and before the empty return: a file
            // input fires no change when the same file is picked twice
            // running, so "fix the CSV on disk and pick it again" would
            // otherwise be a dead button.
            event.target.value = '';
            if (files.length > 0) onFiles(files);
          }}
        />
        <div className="mt-3">
          <Button type="button" onClick={() => fileRef.current?.click()}>
            Choose CSV files
          </Button>
        </div>
      </div>
    </div>
  );
}

function ReviewStep({
  campaign,
  preview,
}: {
  campaign: Campaign;
  preview: ReturnType<typeof previewRows>;
}) {
  return (
    <div>
      <p className="mb-3 text-[13px] text-[var(--text-muted)]">
        Nothing has been imported yet. Check what will land before sending it.
      </p>

      <dl className="rounded-[var(--radius-lg)] border border-[var(--border)] px-3.5 py-3 text-[13px]">
        <Row label="Rows in this file" value={preview.total.toLocaleString()} />
        <Row label="Ready to send" value={preview.ready.toLocaleString()} />
        {preview.duplicatesInFile > 0 ? (
          <Row
            label="Repeated numbers in this file"
            value={preview.duplicatesInFile.toLocaleString()}
          />
        ) : null}
        {preview.problems.length > 0 ? (
          <Row
            label="Rows that cannot be sent"
            value={preview.problems.length.toLocaleString()}
            danger
          />
        ) : null}
      </dl>

      {preview.problems.length > 0 ? (
        <ProblemTable rows={preview.problems} />
      ) : null}

      {/* The honest limit of a preview. This app does not carry the phone
          metadata the server validates with, and a second weaker validator
          would disagree with it on exactly the rows that matter. */}
      <p className="mt-3 text-[12.5px] text-[var(--text-muted)]">
        Whether each number is a real one is decided when the file is sent — any row the platform
        cannot read is listed here afterwards, row by row.{' '}
        {campaign.defaultCountry && campaign.defaultCountry !== 'IN'
          ? `Numbers with no country code are read as ${campaign.defaultCountry}.`
          : 'Plain 10-digit mobile numbers are read as India (+91); a number with its own country code keeps it.'}
      </p>

      <p
        className="mt-2 rounded-[var(--radius)] border border-[var(--warning)] px-3 py-2 text-[12.5px] text-[var(--warning)]"
      >
        Numbers already in your library are added to this campaign, but their existing details are
        kept — new column values in this file are not applied to them.
      </p>
    </div>
  );
}

function ResultStep({ stage, totals }: { stage: Stage | null; totals: Totals }) {
  const problem = !!stage && (!!stage.uploadError || !!stage.mappingError);

  return (
    <div>
      {stage ? (
        <>
          <div
            className={`rounded-[var(--radius-lg)] border px-3.5 py-3 ${
              problem
                ? 'border-[var(--danger)] text-[var(--danger)]'
                : 'border-[var(--border-strong)]'
            }`}
          >
            <p role="status" className="text-[13px]">
              {buildHeadline(stage)}
            </p>
          </div>

          {stage.uploadError ? (
            <p
              role="alert"
              className="mt-3 rounded-[var(--radius)] border border-[var(--danger)] px-3 py-2 text-[12.5px] text-[var(--danger)]"
            >
              {stage.uploadError}
            </p>
          ) : null}

          {stage.mappingError ? (
            <p
              role="alert"
              className="mt-3 rounded-[var(--radius)] border border-[var(--danger)] px-3 py-2 text-[12.5px] text-[var(--danger)]"
            >
              {stage.mappingError}
            </p>
          ) : null}

          <dl className="mt-3 rounded-[var(--radius-lg)] border border-[var(--border)] px-3.5 py-3 text-[13px]">
            <Row label="Added to this campaign" value={(stage.result?.added ?? 0).toLocaleString()} />
            {stage.result && stage.result.duplicates > 0 ? (
              <Row
                label="Already on this campaign"
                value={stage.result.duplicates.toLocaleString()}
              />
            ) : null}
            {stage.skippedBeforeUpload > 0 ? (
              <Row label="Skipped before upload" value={stage.skippedBeforeUpload.toLocaleString()} />
            ) : null}
            {stage.result && stage.result.invalid.length > 0 ? (
              <Row
                label="Rejected by the platform"
                value={stage.result.invalid.length.toLocaleString()}
                danger
              />
            ) : null}
            {stage.mappingCount > 0 ? (
              <Row
                label="Variable mappings saved"
                value={stage.mappingSaved ? stage.mappingCount.toLocaleString() : 'none'}
                danger={stage.mappingSaved === false}
              />
            ) : null}
          </dl>

          {stage.result && stage.result.invalid.length > 0 ? (
            <ProblemTable rows={stage.result.invalid} />
          ) : null}
        </>
      ) : null}

      {totals.files + totals.skipped > 1 ? (
        <div className="mt-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5 text-[12.5px] text-[var(--text-muted)]">
          <p>
            Across {totals.files} {totals.files === 1 ? 'file' : 'files'} so far:{' '}
            {totals.added.toLocaleString()} added to this campaign,{' '}
            {/* Reported separately and never summed: a re-uploaded file is the
                same rows in both columns, and one total would double them. */}
            {totals.duplicates.toLocaleString()} already on it, {totals.rejected.toLocaleString()}{' '}
            rejected.
          </p>
          {totals.failed > 0 ? (
            <p className="mt-1 text-[var(--danger)]">
              {totals.failed} {totals.failed === 1 ? 'file' : 'files'} had a stage fail.
            </p>
          ) : null}
          {totals.skipped > 0 ? (
            <p className="mt-1">
              {totals.skipped} {totals.skipped === 1 ? 'file was' : 'files were'} skipped and never
              imported.
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------- pieces */

function Row({ label, value, danger }: { label: string; value: string; danger?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-b border-[var(--border)] py-1.5 last:border-0">
      <dt className="text-[var(--text-muted)]">{label}</dt>
      <dd className={`tabular-nums ${danger ? 'text-[var(--danger)]' : ''}`}>{value}</dd>
    </div>
  );
}

function ProblemTable({ rows }: { rows: RowProblem[] }) {
  const shown = rows.slice(0, PROBLEM_LIMIT);

  return (
    <div className="mt-3 max-h-44 overflow-y-auto rounded-[var(--radius)] border border-[var(--border)]">
      <table className="w-full text-[12.5px]">
        <thead className="sticky top-0 bg-[var(--surface)]">
          <tr className="text-left text-[var(--text-muted)]">
            <th className="px-3 py-1.5 font-medium">Row</th>
            <th className="px-3 py-1.5 font-medium">Value</th>
            <th className="px-3 py-1.5 font-medium">Problem</th>
          </tr>
        </thead>
        <tbody>
          {shown.map((row) => (
            <tr key={`${row.row}-${row.problem}`} className="border-t border-[var(--border)]">
              <td className="px-3 py-1.5 tabular-nums">{row.row}</td>
              <td className="px-3 py-1.5 font-mono">{row.value || '—'}</td>
              <td className="px-3 py-1.5 text-[var(--danger)]">{row.problem}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length > PROBLEM_LIMIT ? (
        <p className="border-t border-[var(--border)] px-3 py-1.5 text-[var(--text-muted)]">
          Showing the first {PROBLEM_LIMIT} of {rows.length} problem rows.
        </p>
      ) : null}
    </div>
  );
}

function Footer({
  step,
  remaining,
  submitting,
  progress,
  blocked,
  ready,
  onBack,
  onSkip,
  onCancel,
  onContinue,
  onSubmit,
  onNextFile,
}: {
  step: 'file' | 'map' | 'review' | 'result';
  remaining: number;
  submitting: boolean;
  progress: { part: number; parts: number } | null;
  blocked: boolean;
  ready: number;
  onBack: () => void;
  onSkip: () => void;
  onCancel: () => void;
  onContinue: () => void;
  onSubmit: () => void;
  onNextFile: () => void;
}) {
  if (step === 'result') {
    return (
      <div className="mt-4 flex justify-end gap-2">
        {remaining > 0 ? (
          <Button type="button" variant="primary" onClick={onNextFile}>
            Map next file
          </Button>
        ) : null}
        {/* "Done", not "Close": the dialog's own ✕ is already named Close, and
            two buttons with one accessible name is two of them a screen-reader
            user has to tell apart by position. */}
        <Button type="button" onClick={onCancel}>
          Done
        </Button>
      </div>
    );
  }

  return (
    <>
      {/* The dialog cannot be left while this runs, so it says why it is held:
          a few thousand rows, then the column mapping, each a round trip. */}
      {submitting ? (
        <PendingNotice className="mt-4">
          Importing the contacts and adding them to the campaign. A large file can take a minute.
          {progress ? ` Sending part ${progress.part} of ${progress.parts}.` : null}
        </PendingNotice>
      ) : null}
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        {step !== 'file' ? (
          <Button type="button" variant="ghost" onClick={onBack} disabled={submitting}>
            Back
          </Button>
        ) : null}

        {/* Reachable from every step before the result, not only from a parse
            error: a file that parsed but carries the wrong columns, or one whose
            import failed, used to strand the rest of the queue behind it. */}
        {remaining > 0 ? (
          <Button type="button" variant="ghost" onClick={onSkip} disabled={submitting}>
            Skip this file ({remaining} left)
          </Button>
        ) : null}

        <Button type="button" variant="ghost" onClick={onCancel} disabled={submitting}>
          Cancel
        </Button>

        {step === 'map' ? (
          <Button type="button" variant="primary" onClick={onContinue} disabled={blocked}>
            Continue
          </Button>
        ) : null}

        {step === 'review' ? (
          <Button
            type="button"
            variant="primary"
            onClick={onSubmit}
            loading={submitting}
            disabled={ready === 0}
          >
            {submitting ? (
              <>
                <Upload size={14} aria-hidden /> Importing…
              </>
            ) : (
              `Import ${ready.toLocaleString()} ${ready === 1 ? 'contact' : 'contacts'} & add to campaign`
            )}
          </Button>
        ) : null}
      </div>
    </>
  );
}
