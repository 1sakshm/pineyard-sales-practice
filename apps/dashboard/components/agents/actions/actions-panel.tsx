'use client';

import { useState } from 'react';
import { ChevronDown, ChevronUp, Lock, Plus } from 'lucide-react';
import { useApi } from '@/lib/api';
import { userMessage } from '@/lib/errors';
import { ConfirmDialog } from '@/components/agents/confirm-dialog';
import { PendingNotice } from '@/components/agents/tab-state';
import { MonoChip, NotSet, Panel, PanelBody, PanelHeader } from '@/components/agents/panel';
import { Button } from '@/components/ui/primitives';
import { OverflowMenu } from '@/components/ui/overflow-menu';
import { sourceFor } from '@/lib/actions/catalog';
import { describeInput } from '@/lib/actions/describe';
import {
  ACTION_GONE_MESSAGE,
  actionGone,
  appliedWithoutMirror,
  mirrorNotice,
  UNAVAILABLE_MIRROR,
} from '@/lib/actions/mirror';
import type { ScopeGroup } from '@/lib/actions/scope';
import type { ActionStage } from '@/lib/actions/stage';
import type { LifecycleHook } from '@/lib/types';
import { AddActionModal } from './add-action-modal';
import { PreviewModal } from './preview-modal';
import { useWorkspace } from '@/components/workspace-provider';

/**
 * Whether a row is an owned action that runs on a connected Google account.
 *
 * Owned rows carry `tool_slug`; a function row has none. Unowned rows are not
 * counted: the backend decides a reorder from the owned rows alone, and an
 * unowned row offers no control to lock anyway.
 */
function isToolHook(hook: LifecycleHook): boolean {
  return hook.owned === true && !!hook.tool_slug;
}

/**
 * One stage's actions, and everything that can be done to them.
 *
 * **Every affordance here is owned-only.** The backend 404s every write to a
 * row Pineyard staff bound, so a menu on one would be a promise the next click
 * breaks — and a reader would reasonably read that failure as a bug in the
 * product rather than as a rule about whose configuration it is.
 *
 * **Nothing is guessed from a response.** Add, edit, pause, reorder and delete
 * all reload the list rather than patching the rows in place: a row's
 * `position`, its serialized `source`, its `supplies` and whether the backend
 * bound a tool on the way past are all things only the read knows. The one
 * exception is the pause toggle, which paints immediately and rolls back — it
 * is the only one whose result is a single boolean the click already knows.
 */
export function ActionsPanel({
  title,
  empty,
  explain,
  stage,
  hooks,
  base,
  query,
  scope,
  boundSlugs,
  extractionKeys,
  onChanged,
}: {
  title: string;
  empty: string;
  explain: string;
  /** `null` for a stage this build does not know: its rows are listed, and
   *  nothing is offered, because we cannot say what it would mean. */
  stage: ActionStage | null;
  hooks: LifecycleHook[];
  base: string;
  query: string;
  scope: ScopeGroup[] | null;
  boundSlugs: string[];
  extractionKeys: string[];
  onChanged: () => void;
}) {
  const api = useApi();
  /**
   * Tool-sourced actions are an ADMIN's to change: they run on the Google
   * account an admin connected, and the backend 403s a MEMBER's edit, pause,
   * delete — and a reorder of any stage holding one, because the platform
   * rewrites the whole stage's sequence.
   */
  const isAdmin = useWorkspace().activeWorkspace?.role === 'ADMIN';
  const reorderLocked = !isAdmin && hooks.some(isToolHook);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<LifecycleHook | null>(null);
  const [deleting, setDeleting] = useState<LifecycleHook | null>(null);
  const [previewing, setPreviewing] = useState<LifecycleHook | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Rows painted as toggled while their write is in flight, by id. */
  const [pausing, setPausing] = useState<Record<string, boolean>>({});
  /**
   * True while a reorder is in flight. Each move sends the WHOLE order,
   * computed from the rows on screen, so a second press before the first has
   * answered computes from an order about to change and the two writes race.
   * Every move is held until the one in flight has answered.
   */
  const [reordering, setReordering] = useState(false);

  const path = (hook: LifecycleHook, suffix = '') =>
    `${base}/lifecycle-hooks/${encodeURIComponent(hook.id ?? '')}${suffix}${query}`;

  /**
   * A write that landed here but not on the agent's inbound face.
   *
   * Reported as **neither a success nor a failure**, because it is neither:
   * the agent's own actions changed and the face's did not, and only one of
   * those is what the reader asked for. Silence would leave the two quietly
   * different; an error would say the change did not happen, which is false.
   *
   * An ABSENT flag is not a failed sync — an agent with no face, or a backend
   * that does not mirror, sends nothing — so only an explicit `false` speaks.
   */
  function noteMirror(result: unknown) {
    const notice = mirrorNotice(result);
    if (notice) setError(notice);
  }

  /**
   * The two failures that are not one, for the list's own writes.
   *
   * Returns true when it handled the error. A 501 whose base half applied is
   * a change that happened: reported as the mirror notice and reloaded, never
   * rolled back. A 404 on the hook means the row is stale: re-read, and said
   * so, because "could not" invites a retry that cannot succeed.
   */
  function settled(err: unknown): boolean {
    if (appliedWithoutMirror(err)) {
      noteMirror(UNAVAILABLE_MIRROR);
      onChanged();
      return true;
    }

    if (actionGone(err)) {
      setError(ACTION_GONE_MESSAGE);
      onChanged();
      return true;
    }

    return false;
  }

  async function togglePaused(hook: LifecycleHook) {
    // One write per row at a time: the menu holds the item too, and this is
    // the guard behind it.
    if (!hook.id || hook.id in pausing) return;
    const next = hook.enabled === false;

    setError(null);
    // Painted at once: the answer is a boolean the click already knows, and a
    // spinner on a switch reads as a control that did not take.
    setPausing((prev) => ({ ...prev, [hook.id!]: next }));

    try {
      noteMirror(await api(path(hook), { method: 'PATCH', body: { enabled: next } }));
      onChanged();
    } catch (err) {
      if (settled(err)) return;
      // Rolled back AND reported. A row that springs back with no explanation
      // reads as a UI fault, and the reader tries the same thing again.
      setError(userMessage(err, 'Could not change this action.'));
    } finally {
      setPausing((prev) => {
        const { [hook.id!]: _dropped, ...rest } = prev;
        return rest;
      });
    }
  }

  async function move(index: number, by: -1 | 1) {
    if (!stage || reordering) return;

    const ids = hooks.map((hook) => hook.id ?? '');
    const target = index + by;
    [ids[index], ids[target]] = [ids[target]!, ids[index]!];

    setError(null);
    setReordering(true);
    try {
      // The whole order for the stage, which is what the platform takes — it
      // assigns positions from the list rather than swapping two rows.
      noteMirror(
        await api(`${base}/lifecycle-hooks/reorder${query}`, {
          method: 'POST',
          body: { stage, ids },
        }),
      );
      onChanged();
    } catch (err) {
      if (settled(err)) return;
      setError(userMessage(err, 'Could not change the order of these actions.'));
    } finally {
      setReordering(false);
    }
  }

  return (
    <Panel>
      <PanelHeader title={title} meta={explain} />
      <PanelBody>
        {hooks.length === 0 ? (
          <p className="text-[13px] text-[var(--text-muted)]">
            {empty}. {explain}
          </p>
        ) : (
          <ul aria-label={title} className="flex flex-col divide-y divide-[var(--border)]">
            {hooks.map((hook, index) => (
              <ActionRow
                key={hook.id ?? index}
                hook={hook}
                paused={
                  hook.id && hook.id in pausing ? !pausing[hook.id] : hook.enabled === false
                }
                adminOnly={!isAdmin && isToolHook(hook)}
                canMoveEarlier={stage !== null && !reorderLocked && index > 0}
                canMoveLater={stage !== null && !reorderLocked && index < hooks.length - 1}
                moving={reordering}
                toggling={!!hook.id && hook.id in pausing}
                onEdit={() => setEditing(hook)}
                onTogglePaused={() => void togglePaused(hook)}
                onDelete={() => setDeleting(hook)}
                onPreview={() => setPreviewing(hook)}
                onMove={(by) => void move(index, by)}
              />
            ))}
          </ul>
        )}

        {/* Said once for the stage, where the arrows would have been: the
            order is locked for every row here, function actions included. */}
        {reorderLocked && stage && hooks.length > 1 ? (
          <p className="mt-3 flex items-center gap-1.5 text-[12px] text-[var(--text-muted)]">
            <Lock aria-hidden className="size-3 shrink-0" />
            Only workspace admins can reorder these actions, because one of them uses a connected
            Google account.
          </p>
        ) : null}

        {reordering ? (
          <PendingNotice className="mt-3">Saving the new order.</PendingNotice>
        ) : null}

        {error ? (
          <p role="alert" className="mt-3 text-[12.5px] text-[var(--danger)]">
            {error}
          </p>
        ) : null}

        {stage ? (
          <Button type="button" variant="ghost" className="mt-3" onClick={() => setAdding(true)}>
            <Plus aria-hidden className="size-3.5" />
            {stage === 'pre_call' ? 'Add a pre-call action' : 'Add a post-call action'}
          </Button>
        ) : null}
      </PanelBody>

      {adding && stage ? (
        <AddActionModal
          base={base}
          query={query}
          stage={stage}
          scope={scope}
          boundSlugs={boundSlugs}
          extractionKeys={extractionKeys}
          onClose={() => setAdding(false)}
          onSaved={(result) => {
            noteMirror(result);
            setAdding(false);
            onChanged();
          }}
        />
      ) : null}

      {editing && stage ? (
        <AddActionModal
          base={base}
          query={query}
          stage={stage}
          scope={scope}
          boundSlugs={boundSlugs}
          extractionKeys={extractionKeys}
          editing={editing}
          editingSource={sourceFor(editing.tool_slug, editing.tool_fn)}
          onClose={() => setEditing(null)}
          onSaved={(result) => {
            noteMirror(result);
            setEditing(null);
            onChanged();
          }}
        />
      ) : null}

      {previewing ? (
        <PreviewModal
          path={path(previewing, '/preview')}
          name={previewing.name ?? 'this action'}
          hook={previewing}
          onClose={() => setPreviewing(null)}
        />
      ) : null}

      {deleting ? (
        <ConfirmDialog
          title="Delete action"
          confirmLabel="Delete action"
          tone="danger"
          onConfirm={async () => {
            try {
              noteMirror(await api(path(deleting), { method: 'DELETE' }));
            } catch (err) {
              // Anything else stays in the dialog, where the click was.
              if (!settled(err)) throw err;
              setDeleting(null);
              return;
            }
            setDeleting(null);
            onChanged();
          }}
          onClose={() => setDeleting(null)}
          pendingNotice="Deleting the action on the voice platform."
        >
          <p>
            <strong>{deleting.name ?? 'This action'}</strong> will stop running around this
            agent&rsquo;s calls.
          </p>
          <p className="mt-2">
            Nothing it has already written is removed, and the runs it has made stay in the
            history below.
          </p>
        </ConfirmDialog>
      ) : null}
    </Panel>
  );
}

function ActionRow({
  hook,
  adminOnly,
  paused,
  canMoveEarlier,
  canMoveLater,
  moving,
  toggling,
  onEdit,
  onTogglePaused,
  onDelete,
  onPreview,
  onMove,
}: {
  hook: LifecycleHook;
  /** An owned tool action seen by a MEMBER: Preview only, and why. */
  adminOnly: boolean;
  paused: boolean;
  canMoveEarlier: boolean;
  canMoveLater: boolean;
  /** A reorder is in flight somewhere in this stage: every move is held. */
  moving: boolean;
  /** This row's pause or resume is in flight: the item is held. */
  toggling: boolean;
  onEdit: () => void;
  onTogglePaused: () => void;
  onDelete: () => void;
  onPreview: () => void;
  onMove: (by: -1 | 1) => void;
}) {
  const owned = hook.owned === true;
  const name = hook.name ?? 'Action';
  const fields = owned ? describeInput(hook.tool_slug, hook.tool_fn, hook.input) : [];
  const conditions = hook.skip_unless ?? [];

  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2.5">
      <span className="min-w-[16ch] text-[13.5px] font-medium">{hook.name ?? <NotSet />}</span>
      {hook.source ? <MonoChip>{hook.source}</MonoChip> : null}
      {/* Off, never hidden: a paused action is still configured and one click
          away from running. */}
      <span
        className={`text-[12px] ${paused ? 'text-[var(--text-faint)]' : 'text-[var(--text-muted)]'}`}
      >
        {paused ? 'Off' : 'On'}
      </span>
      {hook.required === true ? (
        <span className="rounded-full border border-[var(--border-strong)] px-2 py-0.5 text-[11px] text-[var(--text-muted)]">
          Required
        </span>
      ) : null}
      {/* Zero is not a budget, it is an unset field. */}
      {typeof hook.timeout_ms === 'number' && hook.timeout_ms > 0 ? (
        <span className="text-[12px] text-[var(--text-faint)]">{timeoutLabel(hook.timeout_ms)} timeout</span>
      ) : null}

      {owned ? (
        <span className="ml-auto flex items-center gap-0.5">
          {/* Absent rather than disabled at the ends of the list: there is
              nothing to explain about a first row that cannot move up. */}
          {canMoveEarlier ? (
            <Button type="button" variant="ghost" aria-label={`Move ${name} earlier`} disabled={moving} onClick={() => onMove(-1)}>
              <ChevronUp aria-hidden className="size-3.5" />
            </Button>
          ) : null}
          {canMoveLater ? (
            <Button type="button" variant="ghost" aria-label={`Move ${name} later`} disabled={moving} onClick={() => onMove(1)}>
              <ChevronDown aria-hidden className="size-3.5" />
            </Button>
          ) : null}
          {/* A MEMBER on a Google action keeps Preview, which writes nothing,
              and loses every item whose click would be a 403 — pause too,
              which is the same write as an edit. The reason sits beside it. */}
          {adminOnly ? (
            <>
              <span className="mr-1 inline-flex items-center gap-1 text-[12px] text-[var(--text-faint)]">
                <Lock aria-hidden className="size-3" />
                Admins only: uses a connected Google account
              </span>
              <OverflowMenu
                label={`More actions for ${name}`}
                items={[{ key: 'preview', label: 'Preview', onSelect: onPreview }]}
              />
            </>
          ) : (
            <OverflowMenu
              label={`More actions for ${name}`}
              items={[
                { key: 'edit', label: 'Edit', onSelect: onEdit },
                {
                  key: 'pause',
                  label: paused ? 'Resume' : 'Pause',
                  onSelect: onTogglePaused,
                  disabled: toggling,
                  hint: toggling ? 'Saving the last change.' : undefined,
                },
                { key: 'preview', label: 'Preview', onSelect: onPreview },
                { key: 'sep', separator: true },
                { key: 'delete', label: 'Delete', destructive: true, onSelect: onDelete },
              ]}
            />
          )}
        </span>
      ) : (
        <span className="ml-auto inline-flex items-center gap-1 text-[12px] text-[var(--text-faint)]">
          <Lock aria-hidden className="size-3" />
          Configured by Pineyard
        </span>
      )}

      {hook.supplies.length > 0 ? (
        <span className="w-full text-[12px] text-[var(--text-faint)]">
          Supplies{' '}
          {hook.supplies.map((supplied, at) => (
            <span key={`${supplied}-${at}`} className="mr-1">
              <MonoChip>{supplied}</MonoChip>
            </span>
          ))}
        </span>
      ) : null}

      {fields.length > 0 || conditions.length > 0 ? (
        <span className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-[var(--text-faint)]">
          {fields.map((field) => (
            <span key={field.label}>
              {field.label} <span className="text-[var(--text-muted)]">{field.value}</span>
            </span>
          ))}
          {conditions.length > 0 ? (
            <span>
              Runs only when{' '}
              {conditions.map((condition, at) => (
                <span key={`${condition}-${at}`} className="mr-1">
                  <MonoChip>{condition}</MonoChip>
                </span>
              ))}
              has a value
            </span>
          ) : null}
        </span>
      ) : null}
    </li>
  );
}

/**
 * A millisecond budget as a number somebody can read.
 *
 * One decimal at most, and anything under a second is `<1s`: the exact figure
 * below that is noise, and `0.25s timeout` reads as a misprint.
 *
 * Deliberately not `duration()` from `lib/format.ts`, which is the surface's
 * one formatter for *call lengths* and renders `m:ss` — "0:03 timeout" is not
 * how a timeout is read.
 */
function timeoutLabel(ms: number): string {
  if (ms < 1000) return '<1s';

  const seconds = ms / 1000;
  return `${Number.isInteger(seconds) ? seconds : seconds.toFixed(1)}s`;
}
