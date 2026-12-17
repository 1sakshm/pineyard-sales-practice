'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Button, FieldError, Input, Label } from '@/components/ui/primitives';
import { credits, date } from '@/lib/format';
import { firstBillingDate } from '@/lib/phone-numbers';
import { searchWorkspaces, type PickableWorkspace } from '@/app/(console)/workspaces/[id]/actions';
import { assignPhoneNumber } from './actions';

interface Holder {
  id: string;
  name: string;
}

/**
 * Assign a number to a workspace, or take it back.
 *
 * Assigning is a search and a choice before it is a decision, so it has a
 * dialog of its own (the shape `MoveCampaign` uses); taking a number back is
 * one decision and goes through `ConfirmDialog`. Both say the part a button
 * label cannot: no charge today, the owner billed from a month out — and,
 * when the number is rented by somebody else, that they lose it without a
 * refund. That last case sends `force` only after an explicit tick.
 *
 * A number the carrier released gets no Assign control: the API refuses it,
 * and a button that can only fail promises something that is not coming.
 */
export function AssignCell({
  didId,
  did,
  priceCredits,
  holder,
  releasedUpstream,
}: {
  didId: string;
  did: string;
  /** The catalog price, which is what the new owner is billed. */
  priceCredits: string;
  /** The workspace renting it now, if any. */
  holder: Holder | null;
  releasedUpstream: boolean;
}) {
  const router = useRouter();
  const [assigning, setAssigning] = useState(false);
  const [unassigning, setUnassigning] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  return (
    <div className="flex flex-wrap items-center gap-1">
      {releasedUpstream ? null : (
        <Button size="sm" variant="ghost" onClick={() => setAssigning(true)}>
          Assign
        </Button>
      )}
      {holder ? (
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            setError(null);
            setUnassigning(true);
          }}
        >
          Unassign
        </Button>
      ) : null}

      {assigning ? (
        <AssignDialog
          didId={didId}
          did={did}
          priceCredits={priceCredits}
          holder={holder}
          onClose={(wrote) => {
            setAssigning(false);
            if (wrote) router.refresh();
          }}
        />
      ) : null}

      {holder ? (
        <ConfirmDialog
          open={unassigning}
          title={`Take ${did} from ${holder.name}?`}
          destructive
          busy={busy}
          confirmLabel="Take it back"
          error={error}
          consequence={
            <>
              <strong className="text-[var(--text)]">{holder.name}</strong> loses this number
              now, with no refund for the time left on its rental. Calls to it stop reaching
              the workspace.
            </>
          }
          detail={
            <p className="text-[12.5px] text-[var(--text-muted)]">
              It goes back to the pool — or to the reserved set, if it is reserved for internal
              use.
            </p>
          }
          onCancel={() => {
            if (busy) return;
            setUnassigning(false);
            setError(null);
          }}
          onConfirm={async () => {
            setBusy(true);
            setError(null);
            const outcome = await assignPhoneNumber(didId, null, true);
            setBusy(false);
            if (outcome.ok) {
              setUnassigning(false);
              router.refresh();
            } else {
              setError(outcome.message);
            }
          }}
        />
      ) : null}
    </div>
  );
}

function AssignDialog({
  didId,
  did,
  priceCredits,
  holder,
  onClose,
}: {
  didId: string;
  did: string;
  priceCredits: string;
  holder: Holder | null;
  onClose: (wrote: boolean) => void;
}) {
  const searchId = useId();
  const radioName = useId();
  const titleId = useId();
  const tickId = useId();

  const [query, setQuery] = useState('');
  const [results, setResults] = useState<PickableWorkspace[]>([]);
  const [total, setTotal] = useState(0);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [target, setTarget] = useState<PickableWorkspace | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [takeOver, setTakeOver] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  // Any write attempted — even a refused one means the row may be stale, so
  // closing refreshes it.
  const [attempted, setAttempted] = useState(false);

  // The current search. A slow earlier answer must not repopulate the list
  // with rows the operator has typed past.
  const ticket = useRef(0);

  const load = useCallback(async (text: string) => {
    const mine = ++ticket.current;
    setSearching(true);
    const result = await searchWorkspaces(text);
    if (mine !== ticket.current) return;
    setSearching(false);
    if (!result.ok) {
      setSearchError(result.message);
      return;
    }
    setSearchError(null);
    setResults(result.workspaces);
    setTotal(result.total);
  }, []);

  useEffect(() => {
    void load('');
  }, [load]);

  const panel = useRef<HTMLDivElement>(null);
  const closeRef = useRef(() => onClose(attempted));
  closeRef.current = () => onClose(attempted);
  const busyRef = useRef(submitting);
  busyRef.current = submitting;

  // What a modal owes its reader, as in `MoveCampaign`: Esc cancels, Tab stays
  // inside, the page does not scroll behind it, focus returns to the opener.
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        if (!busyRef.current) closeRef.current();
        return;
      }
      if (event.key !== 'Tab' || !panel.current) return;
      const focusable = panel.current.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
      );
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener('keydown', onKeyDown);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = overflow;
      opener?.focus?.();
    };
  }, []);

  function search(event: FormEvent) {
    event.preventDefault();
    void load(query);
  }

  const takingFromHolder = holder !== null;

  async function commit(chosen: PickableWorkspace) {
    // The guard lives in the handler as well as on the button: an inert
    // control has to enforce itself.
    if (takingFromHolder && !takeOver) return;

    setSubmitting(true);
    setError(null);
    setAttempted(true);
    const outcome = await assignPhoneNumber(didId, chosen.id, takingFromHolder && takeOver);
    setSubmitting(false);

    if (outcome.ok) setDone(`${did} is now in ${chosen.name}.`);
    else setError(outcome.message);
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--scrim)] px-5"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !submitting) onClose(attempted);
      }}
    >
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="max-h-[86vh] w-full max-w-[560px] overflow-y-auto rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--bg)] p-5 shadow-[var(--shadow-dialog)]"
      >
        <h2 id={titleId} className="text-[14px] font-semibold">
          Assign {did} to a workspace
        </h2>

        {done ? (
          <>
            <p role="status" className="mt-3 text-[13px] text-[var(--success)]">
              {done}
            </p>
            <div className="mt-5 flex justify-end">
              <Button variant="primary" onClick={() => onClose(true)}>
                Close
              </Button>
            </div>
          </>
        ) : reviewing && target ? (
          <>
            <p className="mt-3 text-[13px]">
              <strong>{did}</strong> will be added to <strong>{target.name}</strong>. No charge
              today; the owner is billed <strong>{credits(priceCredits)} credits</strong> from{' '}
              <strong>{firstBillingDate(Date.now())}</strong> each month.
            </p>

            {holder ? (
              <div className="mt-3 rounded-[var(--radius)] border border-[var(--danger)]/30 px-3 py-2 text-[12.5px]">
                <p className="text-[var(--danger)]">
                  It is rented by <strong>{holder.name}</strong> now. It will be taken from
                  that workspace: they lose it, with no refund.
                </p>
                <label htmlFor={tickId} className="mt-2 flex items-start gap-2">
                  <input
                    id={tickId}
                    type="checkbox"
                    checked={takeOver}
                    onChange={(event) => setTakeOver(event.target.checked)}
                    className="mt-0.5 accent-[var(--accent)]"
                  />
                  <span>Take it from {holder.name}</span>
                </label>
              </div>
            ) : null}

            <FieldError>{error}</FieldError>

            <div className="mt-5 flex items-center justify-end gap-2">
              <Button
                onClick={() => {
                  setReviewing(false);
                  setError(null);
                }}
                disabled={submitting}
              >
                Back
              </Button>
              <Button
                variant={holder ? 'danger-solid' : 'primary'}
                loading={submitting}
                aria-disabled={takingFromHolder && !takeOver}
                className={takingFromHolder && !takeOver ? 'cursor-not-allowed opacity-55' : ''}
                onClick={() => void commit(target)}
              >
                Assign number
              </Button>
            </div>
          </>
        ) : (
          <>
            <form onSubmit={search} className="mt-4">
              <Label htmlFor={searchId}>Find the workspace</Label>
              <div className="flex gap-2">
                <Input
                  id={searchId}
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Name or slug"
                  autoComplete="off"
                  spellCheck={false}
                />
                <Button type="submit" loading={searching}>
                  Search
                </Button>
              </div>
            </form>

            <fieldset className="mt-3">
              <legend className="sr-only">Workspace</legend>
              {results.length === 0 && !searching ? (
                <p className="py-4 text-center text-[13px] text-[var(--text-muted)]">
                  {query.trim()
                    ? `No workspace matches “${query.trim()}”.`
                    : 'The platform has no workspaces.'}
                </p>
              ) : (
                <ul className="divide-y divide-[var(--border)] rounded-[var(--radius)] border border-[var(--border)]">
                  {results.map((workspace) => {
                    const deleted = Boolean(workspace.deleted_at);
                    const holds = workspace.id === holder?.id;
                    const unselectable = deleted || holds;
                    return (
                      <li key={workspace.id}>
                        <label
                          className={`flex items-start gap-2.5 px-3 py-2 text-[13px] ${
                            unselectable
                              ? 'cursor-not-allowed opacity-55'
                              : 'cursor-pointer hover:bg-[var(--surface)]'
                          }`}
                        >
                          <input
                            type="radio"
                            name={radioName}
                            value={workspace.id}
                            checked={target?.id === workspace.id}
                            disabled={unselectable}
                            onChange={() => {
                              if (unselectable) return;
                              setError(null);
                              setTarget(workspace);
                            }}
                            className="mt-1 accent-[var(--accent)]"
                          />
                          <span className="min-w-0">
                            <span className="font-medium">{workspace.name}</span>{' '}
                            <code className="text-[12px] text-[var(--text-faint)]">
                              {workspace.slug}
                            </code>
                            {deleted ? (
                              <span className="block text-[12px] text-[var(--danger)]">
                                Deleted {date(workspace.deleted_at)}. Nothing can be assigned
                                to it.
                              </span>
                            ) : holds ? (
                              <span className="block text-[12px] text-[var(--text-muted)]">
                                Already holds this number.
                              </span>
                            ) : null}
                          </span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
              )}

              {total > results.length ? (
                <p className="mt-2 text-[11.5px] text-[var(--warning)]">
                  Showing {results.length} of {total} workspaces. Search by name or slug to reach
                  one that is not listed.
                </p>
              ) : null}

              <FieldError>{searchError}</FieldError>
            </fieldset>

            <div className="mt-5 flex items-center justify-end gap-2">
              {!target ? (
                <span className="mr-auto text-[12.5px] text-[var(--text-muted)]">
                  Choose a workspace first.
                </span>
              ) : null}
              <Button onClick={() => onClose(attempted)}>Cancel</Button>
              <Button
                variant="primary"
                aria-disabled={!target}
                className={target ? '' : 'cursor-not-allowed opacity-55'}
                onClick={() => {
                  if (target) setReviewing(true);
                }}
              >
                Review
              </Button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
