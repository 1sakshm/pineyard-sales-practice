'use client';

import { useEffect, useState } from 'react';
import { ApiError, useApi } from '@/lib/api';
import { userMessage } from '@/lib/errors';
import { absoluteTime } from '@/lib/format';
import { reasonSentence } from '@/lib/actions/mirror';
import { stageLabel } from '@/lib/agents/direction-preview';
import { Button } from '@/components/ui/primitives';
import { FormError, FormModal } from '@/components/agents/form-modal';
import { PendingNotice } from '@/components/agents/tab-state';
import type { AgentDirection, PersonaSnapshot, SnapshotRestore } from '@/lib/types';

/**
 * Putting back a persona the backend saved before something overwrote it.
 *
 * Every move that overwrites a persona — going to one direction, an inbound
 * campaign start, a restore itself — saves the side it replaces first. This is
 * where those saves are read and put back, so an overwrite is never final.
 *
 * Both the list and the confirm are in-app. A native `confirm()` freezes the
 * browser tooling this page is driven by, and is banned here.
 */

/** The backend's `PersonaSnapshotReason`, each in the owner's words. */
const REASONS: Record<string, string> = {
  DIRECTION_UNI_KEEP_OUTBOUND: 'Before switching to one direction',
  DIRECTION_UNI_KEEP_INBOUND: 'Before switching to one direction',
  DIRECTION_BI_REVIVE: 'Before switching to both directions',
  INBOUND_START_REVIVE: 'Before an inbound campaign start',
  RESTORE: 'Before a restore',
};

/**
 * Why a setup was saved, in words.
 *
 * The vocabulary is the backend's and grows, so a reason this build does not
 * know is shown as a sentence made of its own words rather than as a code.
 */
export function snapshotReason(reason: string): string {
  const known = REASONS[reason.toUpperCase()];
  if (known) return known;
  const words = reason.toLowerCase().replace(/[_-]+/g, ' ').trim();
  return words ? words[0].toUpperCase() + words.slice(1) : 'Saved automatically';
}

const SIDE_WORD: Record<PersonaSnapshot['side'], string> = {
  OUTBOUND: 'outbound',
  INBOUND: 'inbound',
};

export const RESTORE_NEEDS_BI_MESSAGE =
  'Make this agent bi-directional first, then restore its inbound setup.';

const NEEDS_BI_REASON = 'Make this agent bi-directional to restore an inbound setup.';

const NEEDS_FACE_REASON =
  'This agent has no inbound configuration to restore onto. Switch it to uni-directional and ' +
  'back to bi-directional to create one.';

/** Held against every row: a restore re-baselines both forms, so an unsaved
 *  edit would go with nothing said — the direction control waits for the same
 *  reason. */
export const DIRTY_REASON = 'Save or discard your changes first.';

const SAVING_REASON = 'Wait for the save to finish first.';

/**
 * The restore refusals that carry their own sentence.
 *
 * Each is the backend's, and each says the one thing the reader needs next:
 * whether anything changed, and if it did, what to restore. A generic "could
 * not restore" withholds exactly that. Codes, not statuses: an
 * `UPSTREAM_ERROR` is a 502 too, and its text can quote the platform.
 */
const SPEAKS_IN_DIALOG = new Set([
  'RESTORE_NEEDS_BI',
  'RESTORE_UNAVAILABLE',
  'RESTORE_FAILED',
  'RESTORE_PARTIAL',
  'SNAPSHOT_FAILED',
]);

function restoreMessage(err: unknown): string {
  if (err instanceof ApiError && SPEAKS_IN_DIALOG.has(err.code) && err.message.trim()) {
    return err.message;
  }
  if (err instanceof ApiError && err.code === 'RESTORE_NEEDS_BI') return RESTORE_NEEDS_BI_MESSAGE;
  return userMessage(err, 'Could not restore this setup.');
}

/** What is said after a restore that answered, and in which tone. */
interface Notice {
  text: string;
  partial: boolean;
}

/**
 * What a restore put back, said honestly.
 *
 * "Restored" is said only when nothing came back short. Any explicit `false`,
 * or a refused field, turns the line into a warning naming each part that
 * did not come back — a reader told "Restored" goes on believing the saved
 * setup is live. An ABSENT flag is a backend that predates it, never a part
 * that failed.
 *
 * The closing sentence is the restore's own. The mirror notice's "the next
 * successful change tries again" is not true here: nothing retries a restore.
 */
function restoreNotice(snapshot: PersonaSnapshot, result: SnapshotRestore | null): Notice {
  const saved = `${SIDE_WORD[snapshot.side]} setup saved ${absoluteTime(snapshot.created_at)}`;
  const gaps: string[] = [];

  const refused = Array.isArray(result?.notRestored)
    ? result.notRestored.filter((label): label is string => typeof label === 'string' && !!label)
    : [];
  if (refused.length > 0) {
    gaps.push(
      `Not restored: ${refused.join(', ')} \u2014 the voice platform refused ` +
        `${refused.length === 1 ? 'it' : 'them'}.`,
    );
  }
  if (result?.actionsRestored === false) gaps.push('Its actions were not restored.');
  if (result?.inboundConfigSynced === false) {
    gaps.push(
      'The inbound copy of its configuration was not updated: ' +
        reasonSentence(result.inboundConfigError),
    );
  }
  if (result?.inboundActionsSynced === false) {
    gaps.push(
      'The inbound copy of its actions was not updated: ' +
        reasonSentence(result.inboundActionsError),
    );
  }

  if (gaps.length === 0) return { text: `Restored the ${saved}.`, partial: false };
  return {
    text: [
      `The ${saved} was only partly restored.`,
      ...gaps,
      'Check these on the agent before its next call.',
    ].join(' '),
    partial: true,
  };
}

function isSnapshot(value: unknown): value is PersonaSnapshot {
  if (typeof value !== 'object' || value === null) return false;
  const row = value as Partial<PersonaSnapshot>;
  return (
    typeof row.id === 'string' &&
    (row.side === 'OUTBOUND' || row.side === 'INBOUND') &&
    typeof row.created_at === 'string' &&
    typeof row.summary === 'object' &&
    row.summary !== null
  );
}

/** Newest first, whatever order the rows arrived in. */
function newestFirst(rows: PersonaSnapshot[]): PersonaSnapshot[] {
  const at = (row: PersonaSnapshot) => {
    const time = Date.parse(row.created_at);
    return Number.isFinite(time) ? time : -Infinity;
  };
  return [...rows].sort((a, b) => at(b) - at(a));
}

type ListState =
  { kind: 'hidden' } | { kind: 'failed' } | { kind: 'ready'; rows: PersonaSnapshot[] };

export function RestoreSetup({
  base,
  direction,
  inboundEnabled,
  dirty,
  saving,
  busy = false,
  onRestoreStart,
  epoch,
  onRestored,
}: {
  /** `/api/workspaces/:ws/agents/:agentId`. */
  base: string;
  /** An inbound setup can only be restored onto an agent that has one. */
  direction: AgentDirection;
  /** The agent's `inbound_enabled`: the face an inbound setup is restored
   *  onto. A `BI` agent can have none when staff turned it off upstream. */
  inboundEnabled: boolean;
  /** Unsaved edits on either form. A restore re-baselines both. */
  dirty: boolean;
  /** A save in flight: a restore then races it for the same persona. */
  saving: boolean;
  /** Another persona write in flight — a direction move. The button is held:
   *  a restore started mid-move would race it for the same persona. */
  busy?: boolean;
  /**
   * Called when a restore starts; returns the release, called once it has
   * finished — the re-read through `onRestored` included — so the page can
   * freeze the forms that re-read will re-baseline for the whole span. A
   * release per restore rather than a start/stop pair, so one that settles
   * late cannot end a newer one's freeze.
   */
  onRestoreStart?: () => () => void;
  /** Bumped by the page whenever something may have saved a new setup — a
   *  direction change, a restore — so the list is read again. */
  epoch: number;
  /**
   * Re-reads the agent, both forms and its actions. Called with the answer
   * after a restore that landed, and with `null` after a 5xx refusal: a
   * partial restore changed the agent, and even a failed one saved a new
   * setup first. Resolves before the notice shows.
   */
  onRestored: (result: SnapshotRestore | null) => Promise<void>;
}) {
  const api = useApi();
  const [list, setList] = useState<ListState>({ kind: 'hidden' });
  const [tick, setTick] = useState(0);
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState<PersonaSnapshot | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const data = await api<unknown>(`${base}/persona-snapshots`);
        if (!active) return;
        if (!Array.isArray(data)) {
          setList({ kind: 'failed' });
          return;
        }
        const rows = newestFirst(data.filter(isSnapshot));
        // Nothing saved is nothing to restore: no button, rather than a
        // button that opens onto an empty list.
        setList(rows.length > 0 ? { kind: 'ready', rows } : { kind: 'hidden' });
      } catch (err) {
        if (!active) return;
        // A 404 — JSON or an HTML page, so the status is what is read — is a
        // backend that saves nothing yet. Anything else is a list that exists
        // and could not be read, which the dialog says.
        setList(
          err instanceof ApiError && err.status === 404 ? { kind: 'hidden' } : { kind: 'failed' },
        );
      }
    })();
    return () => {
      active = false;
    };
  }, [api, base, epoch, tick]);

  if (list.kind === 'hidden') return null;

  const close = () => {
    setOpen(false);
    setConfirming(null);
    setError(null);
  };

  const restore = async (snapshot: PersonaSnapshot) => {
    setPending(true);
    const release = onRestoreStart?.();
    setError(null);
    try {
      const result = await api<SnapshotRestore | null>(
        `${base}/persona-snapshots/${encodeURIComponent(snapshot.id)}/restore`,
        { method: 'POST' },
      );
      await onRestored(result ?? null);
      setNotice(restoreNotice(snapshot, result ?? null));
      close();
      setTick((n) => n + 1);
    } catch (err) {
      setError(restoreMessage(err));
      // What is on screen may no longer be what the agent holds, so it is
      // read again. The dialog stays open with the backend's sentence.
      if (err instanceof ApiError && err.status >= 500) {
        await onRestored(null);
        setTick((n) => n + 1);
      }
    } finally {
      setPending(false);
      release?.();
    }
  };

  return (
    <div data-restore-setup className="contents">
      <Button
        type="button"
        variant="ghost"
        disabled={busy}
        onClick={() => {
          setNotice(null);
          setOpen(true);
        }}
      >
        Restore a previous setup
      </Button>

      {notice ? (
        <p
          role="status"
          className={`w-full rounded-[var(--radius)] border px-3.5 py-2.5 text-[13px] ${
            notice.partial
              ? 'border-[var(--warning)] text-[var(--warning)]'
              : 'border-[var(--border-strong)] text-[var(--text-muted)]'
          }`}
        >
          {notice.text}
        </p>
      ) : null}

      {open ? (
        <FormModal
          title={confirming ? 'Restore this setup?' : 'Restore a previous setup'}
          onClose={pending ? () => {} : close}
        >
          {confirming ? (
            <ConfirmRestore
              snapshot={confirming}
              pending={pending}
              error={error}
              onBack={() => {
                setConfirming(null);
                setError(null);
              }}
              onConfirm={() => void restore(confirming)}
            />
          ) : list.kind === 'failed' ? (
            <FormError>Could not read the saved setups. Close this and try again.</FormError>
          ) : (
            <SnapshotList
              rows={list.rows}
              direction={direction}
              inboundEnabled={inboundEnabled}
              held={saving ? SAVING_REASON : dirty ? DIRTY_REASON : null}
              onRestore={setConfirming}
            />
          )}
        </FormModal>
      ) : null}
    </div>
  );
}

/** Why one row cannot be restored onto this agent, or `null` when it can. */
function sideReason(
  row: PersonaSnapshot,
  direction: AgentDirection,
  inboundEnabled: boolean,
): string | null {
  if (row.side !== 'INBOUND') return null;
  if (direction !== 'BI') return NEEDS_BI_REASON;
  return inboundEnabled ? null : NEEDS_FACE_REASON;
}

function SnapshotList({
  rows,
  direction,
  inboundEnabled,
  held,
  onRestore,
}: {
  rows: PersonaSnapshot[];
  direction: AgentDirection;
  inboundEnabled: boolean;
  /** Why no row can be restored right now — unsaved edits, a save in
   *  flight — said once above the list rather than under every row. */
  held: string | null;
  onRestore: (snapshot: PersonaSnapshot) => void;
}) {
  return (
    <div className="text-[13px] text-[var(--text-muted)]">
      <p>Each of these was saved before something replaced it. Newest first.</p>
      {held ? <p className="mt-2 font-medium text-[var(--warning)]">{held}</p> : null}
      <ul className="mt-3 flex flex-col gap-2">
        {rows.map((row) => {
          const blocked = sideReason(row, direction, inboundEnabled);
          const keys = row.summary.extraction_keys ?? [];
          const actions = row.summary.actions ?? [];
          return (
            <li
              key={row.id}
              data-snapshot={row.id}
              className="rounded-md border border-[var(--border-control)] px-3 py-2.5"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-medium capitalize text-[var(--text)]">
                    {SIDE_WORD[row.side]} setup
                  </p>
                  <p className="text-[12px]">
                    {snapshotReason(row.reason)} &middot; {absoluteTime(row.created_at)}
                    {row.taken_by ? <> &middot; by {row.taken_by}</> : null}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={blocked !== null || held !== null}
                  title={blocked ?? held ?? undefined}
                  onClick={() => onRestore(row)}
                >
                  Restore
                </Button>
              </div>

              <dl className="mt-2 flex flex-col gap-1 text-[12px]">
                <div>
                  <dt className="inline font-medium text-[var(--text)]">Prompt: </dt>
                  <dd className="inline break-words">
                    {row.summary.prompt_preview ? <q>{row.summary.prompt_preview}</q> : 'empty'}
                  </dd>
                </div>
                <div>
                  <dt className="inline font-medium text-[var(--text)]">Extraction: </dt>
                  <dd className="inline">{keys.length > 0 ? keys.join(', ') : 'no keys'}</dd>
                </div>
                <div>
                  <dt className="inline font-medium text-[var(--text)]">Actions: </dt>
                  <dd className="inline">
                    {actions.length > 0
                      ? actions.map((a) => `${stageLabel(a.stage)} · ${a.name}`).join(', ')
                      : 'none'}
                  </dd>
                </div>
              </dl>

              {blocked ? <p className="mt-2 text-[12px]">{blocked}</p> : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function ConfirmRestore({
  snapshot,
  pending,
  error,
  onBack,
  onConfirm,
}: {
  snapshot: PersonaSnapshot;
  pending: boolean;
  error: string | null;
  onBack: () => void;
  onConfirm: () => void;
}) {
  const side = SIDE_WORD[snapshot.side];
  return (
    <div className="text-[13px] text-[var(--text-muted)]">
      <p>
        This will replace the current {side} setup with the one saved{' '}
        {absoluteTime(snapshot.created_at)}.
      </p>
      <p className="mt-2">
        The current one is saved first, so it can be restored in turn from this list.
      </p>

      <FormError>{error}</FormError>

      {/* The restore rewrites a persona on the voice platform and the page then
          re-reads both forms; together that is slow enough to need saying. */}
      {pending ? (
        <PendingNotice className="mt-3">
          Restoring the {side} setup. This can take up to a minute.
        </PendingNotice>
      ) : null}

      <div className="mt-4 flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onBack} disabled={pending}>
          Back
        </Button>
        <Button type="button" variant="danger" loading={pending} onClick={onConfirm}>
          Restore this setup
        </Button>
      </div>
    </div>
  );
}
