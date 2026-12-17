'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ApiError } from '@/lib/api';
import { userMessage } from '@/lib/errors';
import { mirrorNotice } from '@/lib/actions/mirror';
import { Button, Select } from '@/components/ui/primitives';
import { ConfirmDialog } from '@/components/agents/confirm-dialog';
import { PendingNotice } from '@/components/agents/tab-state';
import { DIRECTION_LABELS } from '@/lib/agents/direction';
import { readPreview, stageLabel } from '@/lib/agents/direction-preview';
import type {
  AgentDirection,
  DirectionChange,
  DirectionPreview,
  DirectionPreviewSide,
  HookSummary,
  KeptPersona,
} from '@/lib/types';

/**
 * How many personas the agent has, and — when it has two — which one is on
 * screen.
 *
 * The two controls sit on one row above the tabs because they are one
 * decision: the mode decides whether there is a second persona at all, and the
 * switcher only exists once there is. On a uni-directional agent this row is
 * the dropdown alone, and every tab below reads exactly as it did before
 * agents had a direction.
 */

export type Side = 'outbound' | 'inbound';

/**
 * Whether a move needs a question answered before it is made.
 *
 * Only one of the two does. Going up enables the face if there is none, as a
 * deep copy of the base, so both sides start identical and nothing can be
 * lost; the sides simply stop syncing. Coming back down leaves ONE
 * configuration, so one persona replaces the other — and which one survives
 * is the reader's to say.
 *
 * **Neither move ever disables a face.** Numbers stay linked and inbound
 * campaigns keep running through both, which is what retired the platform's
 * own `CONFIRM_REQUIRED` two-step and the ref-carried second press that
 * answered it.
 */
function asksWhichToKeep(from: AgentDirection, to: AgentDirection): boolean {
  return to === 'UNI' && from === 'BI';
}

const KEEP_LABELS: Record<KeptPersona, string> = {
  outbound: 'Keep the outbound persona',
  inbound: 'Keep the inbound persona',
};

/**
 * What is said while a move is in flight, by where it is going.
 *
 * Either move rewrites a whole persona on the voice platform — going up builds
 * the inbound face as a deep copy of the base — and that takes long enough
 * that a dropdown which merely went grey was reported as the screen not
 * responding. The sentence names the wait so the reader waits rather than
 * pressing again or typing into a form about to be re-read.
 */
export const MOVING_NOTICE: Record<AgentDirection, string> = {
  BI:
    'Making this agent bi-directional \u2014 setting up its inbound side. ' +
    'This can take up to a minute.',
  UNI:
    'Making this agent uni-directional \u2014 keeping one persona and replacing the other. ' +
    'This can take up to a minute.',
};

/** Said beside the general warning when the backend cannot preview. */
export const NO_PREVIEW_NOTICE =
  'This version of the service cannot show exactly what will change.';

/**
 * What the dialog knows about the move while it is open.
 *
 * `unsupported` is a backend that answers the preview route 404 — the
 * dashboard deploys ahead of the backend — or a bar the page gave no preview
 * to at all. It is not a failure: the move still works, it simply cannot be
 * previewed, so the dialog falls back to the general warning and withdraws
 * the one choice that cannot be made safely blind.
 */
type PreviewState =
  | { kind: 'loading' }
  | { kind: 'ready'; preview: DirectionPreview }
  | { kind: 'unsupported' }
  | { kind: 'no-inbound' }
  | { kind: 'failed' };

/**
 * What the page's preview read answers.
 *
 * `null` is a backend that cannot preview. `'no-inbound'` is a `BI` agent
 * with no inbound setup on the voice platform — staff turned it off upstream —
 * where the move overwrites nothing, so there is no choice to make and no
 * fingerprint to send.
 */
export type PreviewAnswer = DirectionPreview | null | 'no-inbound';

/**
 * A refusal that put a fresh preview on screen. Thrown back to the dialog so
 * it stays open and says why the list in front of the reader just changed.
 */
class ReviewAgain extends Error {}

const REVIEW_AGAIN: Record<string, string> = {
  DIRECTION_PREVIEW_STALE: 'The agent changed while this was open; review again.',
  OVERWRITE_CONFIRM_REQUIRED:
    'Review what will be replaced below, then choose which persona to keep.',
};

/** Said when the reader asked for the inbound persona and the answer carries
 *  no `kept` — a backend that ignores `keep` and kept the outbound one. */
export const OUTBOUND_KEPT_NOTICE = 'This backend kept the outbound persona.';

/**
 * The refusals of the move to one persona that carry their own sentence.
 *
 * Each is the backend's, and each names the next step in the dialog itself:
 * the inbound choice is not available yet (501), the face could not be read so
 * there is nothing to keep (422), or the move half landed and says which half
 * (502). A generic "could not change the direction" would withhold exactly
 * that, so the message is shown as sent.
 */
const SPEAKS_IN_DIALOG = new Set([422, 501, 502]);

function directionMessage(err: unknown): string {
  if (err instanceof ReviewAgain) return err.message;
  if (err instanceof ApiError && SPEAKS_IN_DIALOG.has(err.status) && err.message.trim()) {
    return err.message;
  }
  return userMessage(err, 'Could not change the direction.');
}

/** What is worth saying after a move that landed, or nothing. */
function noticesFor(result: DirectionChange | void, keep: KeptPersona | undefined): string[] {
  const notices: string[] = [];
  if (keep === 'inbound' && !result?.kept) notices.push(OUTBOUND_KEPT_NOTICE);
  const mirror = mirrorNotice(result ?? null);
  if (mirror) notices.push(mirror);
  return notices;
}

export function DirectionBar({
  direction,
  side,
  scoped = true,
  onSide,
  onChange,
  disabled,
  blockedReason,
  copy,
  loadPreview,
  restore,
}: {
  direction: AgentDirection;
  /** Which persona the scoped tabs are editing. Ignored unless `BI`. */
  side: Side;
  /** Whether the tab on screen is one the persona actually scopes. False hides
   *  the switcher rather than disabling it: an inert switcher over an unscoped
   *  tab still asserts the tab has two versions. */
  scoped?: boolean;
  onSide: (next: Side) => void;
  /**
   * Resolves with the route's answer when the move landed; rejects with the
   * ApiError otherwise. `keep` is sent only on the move to one persona.
   */
  onChange: (
    next: AgentDirection,
    confirm?: boolean,
    keep?: KeptPersona,
    fingerprint?: string,
  ) => Promise<DirectionChange | void>;
  /** True while a save is in flight — changing mode mid-save would write the
   *  face from a config the server has not taken yet. */
  disabled?: boolean;
  /** Why the mode cannot be changed right now, shown beside the control. Held
   *  apart from `disabled` because this one has something to say: a reader
   *  facing a dead dropdown with no sentence has no idea what to do next. */
  blockedReason?: string;
  /**
   * A button that fills the persona on screen from the other one, for the tab
   * being edited. The PAGE decides whether there is anything to copy — the
   * face has to be loaded, the tab has to be one of the three that edit a
   * persona — and what the label says; this bar only draws it, and only under
   * the switcher's own rule: a `BI` agent, on a scoped tab. Absent otherwise,
   * for the switcher's reason: a copy button over a tab with one version
   * asserts there are two.
   */
  copy?: { label: string; onCopy: () => void };
  /**
   * What the move to one persona would replace, read when the dialog opens.
   * Resolves `null` when the backend cannot preview (its route answers 404);
   * rejects when it can and failed. Absent is read as a backend that cannot.
   */
  loadPreview?: () => Promise<PreviewAnswer>;
  /** The way back from an overwrite, drawn beside the control that makes
   *  one. The page decides whether there is anything to restore. */
  restore?: ReactNode;
}) {
  /** Where the move in flight is going, or `null` when there is none. Held as
   *  the target rather than a flag so the status line can say which move. */
  const [moving, setMoving] = useState<AgentDirection | null>(null);
  const pending = moving !== null;
  const [error, setError] = useState<string | null>(null);
  const [notices, setNotices] = useState<string[]>([]);
  const [asking, setAsking] = useState<AgentDirection | null>(null);
  /**
   * No default. When the two personas differ, whichever one is not chosen is
   * overwritten, and on 21 Sep a preselected choice overwrote a completely
   * different inbound persona with one press. The reader picks, every time.
   */
  const [keep, setKeep] = useState<KeptPersona | null>(null);
  const [preview, setPreview] = useState<PreviewState>({ kind: 'loading' });
  /** Bumped by every read, so a read that answers after a newer one began
   *  lands nowhere. */
  const previewSeq = useRef(0);

  // Read through a ref: the page hands over a fresh function each render, and
  // this must not re-read the preview because the page re-rendered.
  const loadRef = useRef(loadPreview);
  useEffect(() => {
    loadRef.current = loadPreview;
  }, [loadPreview]);

  const readPreviewNow = useCallback(async () => {
    const seq = ++previewSeq.current;
    const load = loadRef.current;
    if (!load) {
      setPreview({ kind: 'unsupported' });
      return;
    }
    setPreview({ kind: 'loading' });
    try {
      const read = await load();
      if (seq !== previewSeq.current) return;
      setPreview(
        read === 'no-inbound'
          ? { kind: 'no-inbound' }
          : read
            ? { kind: 'ready', preview: read }
            : { kind: 'unsupported' },
      );
    } catch {
      if (seq === previewSeq.current) setPreview({ kind: 'failed' });
    }
  }, []);

  const move = async (
    to: AgentDirection,
    confirm?: boolean,
    kept?: KeptPersona,
    fingerprint?: string,
  ) => {
    setMoving(to);
    setError(null);
    setNotices([]);
    try {
      // Only as many arguments as there are answers, so the move up reads
      // exactly as it always has and a backend that cannot preview is sent no
      // fingerprint it never issued.
      const result = !kept
        ? await onChange(to, confirm)
        : fingerprint
          ? await onChange(to, confirm, kept, fingerprint)
          : await onChange(to, confirm, kept);
      setNotices(noticesFor(result, kept));
    } finally {
      setMoving(null);
    }
  };

  /**
   * Sends the move, and turns a refusal that carries a fresh preview into
   * that preview on screen.
   *
   * Every confirm path goes through here, the ones that opened with nothing
   * to compare included: a backend that could not preview when the dialog
   * opened, or a face that was off, can have one by the time Confirm is
   * pressed, and then it answers with what would be replaced.
   */
  const moveOrReview = async (
    to: AgentDirection,
    kept: KeptPersona,
    fingerprint?: string,
  ) => {
    try {
      await move(to, true, kept, fingerprint);
    } catch (err) {
      if (err instanceof ApiError && Object.hasOwn(REVIEW_AGAIN, err.code)) {
        // What the reader chose against is no longer what would be replaced,
        // so the choice goes with it.
        setKeep(null);
        const fresh = readPreview(err.details);
        if (fresh) setPreview({ kind: 'ready', preview: fresh });
        else void readPreviewNow();
        throw new ReviewAgain(REVIEW_AGAIN[err.code]);
      }
      throw err;
    }
  };

  /** The dialog's Confirm. Resolving closes it; throwing keeps it open. */
  const confirmMove = async () => {
    if (!asking) return;
    if (preview.kind === 'unsupported' || preview.kind === 'no-inbound') {
      await moveOrReview(asking, 'outbound');
      return;
    }
    if (preview.kind !== 'ready') throw new ReviewAgain('Wait for what will change to load.');

    const { preview: current } = preview;
    const chosen = current.identical ? 'outbound' : keep;
    // A second guard behind the disabled button: resolving here would close
    // the dialog having moved nothing, or — worse — move with a default.
    if (!chosen) throw new ReviewAgain('Choose which persona to keep.');
    const side = chosen === 'outbound' ? current.keep_outbound : current.keep_inbound;

    await moveOrReview(asking, chosen, side.fingerprint);
  };

  // No bump of the sequence here: reopening reads again, and that read's own
  // bump is what strands a late answer from the dialog before.
  const closeDialog = () => setAsking(null);

  const request = (to: AgentDirection) => {
    if (to === direction) return;
    if (asksWhichToKeep(direction, to)) {
      setKeep(null);
      setAsking(to);
      void readPreviewNow();
      return;
    }
    void move(to).catch((err) => setError(userMessage(err, 'Could not change the direction.')));
  };

  const confirmDisabled =
    preview.kind === 'loading' ||
    preview.kind === 'failed' ||
    (preview.kind === 'ready' && !preview.preview.identical && keep === null);

  return (
    <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
      {/* Absent on a uni-directional agent rather than present and inert:
          there is one persona, so there is nothing to switch between. */}
      {direction === 'BI' && scoped ? (
        <div className="flex flex-wrap items-center gap-2">
          <div
            role="tablist"
            aria-label="Configuration"
            className="inline-flex rounded-[var(--radius)] border border-[var(--border-control)] p-0.5"
          >
            {(['outbound', 'inbound'] as const).map((key) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={side === key}
                onClick={() => onSide(key)}
                className={`rounded-[calc(var(--radius)-2px)] px-3 py-1 text-[13px] capitalize transition-colors ${
                  side === key
                    ? 'bg-[var(--surface-strong,var(--surface))] font-medium text-[var(--text)] shadow-sm'
                    : 'text-[var(--text-muted)] hover:text-[var(--text)]'
                }`}
              >
                {key}
              </button>
            ))}
          </div>
          {/* Ghost, never primary: it fills a form and saves nothing, so the
              header's Save stays the one control that writes. */}
          {copy ? (
            <Button
              type="button"
              variant="ghost"
              disabled={pending || disabled}
              onClick={copy.onCopy}
            >
              {copy.label}
            </Button>
          ) : null}
        </div>
      ) : (
        <span />
      )}

      <div className="flex flex-wrap items-center justify-end gap-2">
        {restore}
        <label className="flex shrink-0 items-center gap-2 whitespace-nowrap text-[13px] text-[var(--text-muted)]">
          This agent is
          <Select
            value={direction}
            disabled={pending || disabled || blockedReason !== undefined}
            aria-busy={pending || undefined}
            title={blockedReason}
            onChange={(event) => request(event.target.value as AgentDirection)}
          >
            <option value="UNI">{DIRECTION_LABELS.UNI}</option>
            <option value="BI">{DIRECTION_LABELS.BI}</option>
          </Select>
        </label>
      </div>

      {/* One sentence, not two. While a move is in flight, what it is doing;
          while the control is blocked, the reason; otherwise the helper,
          because two words about the product's own model mean nothing on
          their own — this is the decision the reader is actually making. */}
      {moving ? (
        <PendingNotice className="w-full">{MOVING_NOTICE[moving]}</PendingNotice>
      ) : (
        <p className="w-full text-[13px] text-[var(--text-muted)]">
          {blockedReason ??
            'Uni-directional: one configuration, used whether the agent dials out or answers. ' +
              'Bi-directional: separate outbound and inbound configurations.'}
        </p>
      )}

      {error ? (
        <p
          role="alert"
          className="w-full rounded-[var(--radius)] border border-[var(--danger)] px-3.5 py-2.5 text-[13px] text-[var(--danger)]"
        >
          {error}
        </p>
      ) : null}

      {notices.map((notice) => (
        <p
          key={notice}
          role="status"
          className="w-full rounded-[var(--radius)] border border-[var(--border-strong)] px-3.5 py-2.5 text-[13px] text-[var(--text-muted)]"
        >
          {notice}
        </p>
      ))}

      {asking ? (
        <ConfirmDialog
          title={`Make this agent ${DIRECTION_LABELS[asking].toLowerCase()}?`}
          confirmLabel="Change direction"
          tone="danger"
          /* Confirmed on the FIRST press. A refusal keeps the dialog open with
             the backend's sentence, and the choice stays answerable — the
             reader can pick the other persona and press again. */
          onConfirm={confirmMove}
          onClose={closeDialog}
          messageFor={directionMessage}
          confirmDisabled={confirmDisabled}
          pendingNotice={MOVING_NOTICE[asking]}
        >
          <MoveToOneBody
            state={preview}
            keep={keep}
            onKeep={setKeep}
            frozen={pending}
            onRetry={() => void readPreviewNow()}
          />
        </ConfirmDialog>
      ) : null}
    </div>
  );
}

/** What the dialog says, for each thing it can know about the move. */
function MoveToOneBody({
  state,
  keep,
  onKeep,
  frozen,
  onRetry,
}: {
  state: PreviewState;
  keep: KeptPersona | null;
  onKeep: (next: KeptPersona) => void;
  /** True while the move is in flight: a second pick then would name one
   *  persona while the other is being written. */
  frozen: boolean;
  onRetry: () => void;
}) {
  const staysOutbound = (
    <p className="mt-3">The knowledge base and tools stay the outbound agent&rsquo;s either way.</p>
  );

  if (state.kind === 'loading') {
    return <p role="status">Checking what will change&hellip;</p>;
  }

  if (state.kind === 'failed') {
    return (
      <div>
        <p>Could not check what will change, so this cannot be confirmed yet.</p>
        <Button type="button" variant="secondary" className="mt-3" onClick={onRetry}>
          Try again
        </Button>
      </div>
    );
  }

  if (state.kind === 'no-inbound') {
    return (
      <div>
        <p>
          This agent has no inbound setup to replace on the voice platform, so nothing is lost. The
          outbound persona is kept.
        </p>
        {staysOutbound}
      </div>
    );
  }

  if (state.kind === 'unsupported') {
    return (
      <div>
        <p>
          One configuration will be left. The outbound persona is kept, and the inbound persona is
          replaced by it: the inbound greeting, prompt, settings, extraction and actions are
          overwritten.
        </p>
        <p className="mt-2">{NO_PREVIEW_NOTICE}</p>
        {staysOutbound}
      </div>
    );
  }

  const { preview } = state;
  if (preview.identical) {
    return (
      <div>
        <p>Both sides are the same, so nothing is lost. The outbound persona is kept.</p>
        {staysOutbound}
      </div>
    );
  }

  return (
    <div>
      <p>One configuration will be left. Choose which persona it keeps.</p>
      <div role="radiogroup" aria-label="Persona to keep" className="mt-3 flex flex-col gap-2">
        {(['outbound', 'inbound'] as const).map((value) => {
          const side = value === 'outbound' ? preview.keep_outbound : preview.keep_inbound;
          const selected = keep === value;
          return (
            <div
              key={value}
              data-keep-option={value}
              className="rounded-md border px-3 py-2.5 transition-colors"
              style={{
                borderColor: selected ? 'var(--accent)' : 'var(--border-control)',
                background: selected ? 'var(--surface)' : 'transparent',
              }}
            >
              <label className="flex cursor-pointer items-start gap-2.5">
                <input
                  type="radio"
                  name="direction-keep"
                  value={value}
                  checked={selected}
                  disabled={frozen}
                  onChange={() => onKeep(value)}
                  className="mt-0.5 h-4 w-4"
                  style={{ accentColor: 'var(--accent)' }}
                />
                <span className="text-[13px] font-medium text-[var(--text)]">
                  {KEEP_LABELS[value]}
                </span>
              </label>
              <SideDetail side={side} />
            </div>
          );
        })}
      </div>
      {staysOutbound}
    </div>
  );
}

/** The concrete list of what one choice overwrites. */
function SideDetail({ side }: { side: DirectionPreviewSide }) {
  const { removed, added, changed } = side.actions;
  const actions: { verb: string; hook: HookSummary }[] = [
    ...removed.map((hook) => ({ verb: 'Removed', hook })),
    ...added.map((hook) => ({ verb: 'Added', hook })),
    ...changed.map((hook) => ({ verb: 'Changed', hook })),
  ];

  return (
    <div className="mt-2 pl-[26px] text-[12px] text-[var(--text-muted)]">
      <p className="font-medium text-[var(--danger)]">
        The {side.replaced} setup below will be replaced.
      </p>

      <p className="mt-2 font-medium text-[var(--text)]">Fields</p>
      {side.fields.length === 0 ? (
        <p>No fields change.</p>
      ) : (
        <ul className="mt-1 flex flex-col gap-1">
          {side.fields.map((field) => (
            <li key={field.field} className="break-words">
              <span className="font-medium text-[var(--text)]">{field.label}</span>
              : <Clamped text={field.current} /> &rarr; <Clamped text={field.incoming} />
            </li>
          ))}
        </ul>
      )}

      <p className="mt-2 font-medium text-[var(--text)]">Actions</p>
      {actions.length === 0 ? (
        <p>No actions change.</p>
      ) : (
        <ul className="mt-1 flex flex-col gap-1">
          {actions.map(({ verb, hook }, index) => (
            <li key={`${verb}-${hook.stage}-${hook.name}-${index}`}>
              <span className="font-medium text-[var(--text)]">{verb}</span>
              {' \u00b7 '}
              {stageLabel(hook.stage)}
              {' \u00b7 '}
              {hook.name}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Past this, a value is clamped behind a "Show all". */
const CLAMP_AT = 120;

function Clamped({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  if (text === '') return <em>empty</em>;
  if (open || text.length <= CLAMP_AT) return <q>{text}</q>;
  return (
    <>
      <q>{`${text.slice(0, CLAMP_AT)}\u2026`}</q>{' '}
      <button
        type="button"
        className="underline hover:text-[var(--text)]"
        onClick={() => setOpen(true)}
      >
        Show all
      </button>
    </>
  );
}
