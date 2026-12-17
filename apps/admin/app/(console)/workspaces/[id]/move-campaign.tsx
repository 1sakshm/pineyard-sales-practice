'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Button, FieldError, Input, Label } from '@/components/ui/primitives';
import { date } from '@/lib/format';
import type { CampaignRow, CampaignTransferPlan } from '@/lib/types';
import {
  moveCampaign,
  previewCampaignTransfer,
  searchWorkspaces,
  type PickableWorkspace,
} from './actions';

/**
 * Moving one campaign out of this workspace and into another.
 *
 * Two steps, as the credit form is: choose the target and read what the move
 * would do, then agree to it. The middle step is the point — a campaign takes
 * its contacts, its do-not-call list and every contact's journey with it, while
 * its call history, its agent and its numbers stay behind, and none of that is
 * recoverable by clicking the same control again.
 *
 * The preview is plain sentences rather than a grid of figures. An operator
 * reading "1203 calls and their billing history stay with Moomba Foods" learns
 * something; the same number under a label reading "Attempts" is a number they
 * will scroll past.
 */
export function MoveCampaign({
  campaign,
  sourceWorkspaceId,
}: {
  campaign: CampaignRow;
  sourceWorkspaceId: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}>
        Move
      </Button>

      {/* Mounted only while open, so every state inside it — the search, the
          selection, the preview — starts empty each time. A plan left over from
          a dialog that was closed and reopened is a plan describing a campaign
          as it was some minutes ago. */}
      {open ? (
        <MoveDialog
          campaign={campaign}
          sourceWorkspaceId={sourceWorkspaceId}
          onClose={(moved) => {
            setOpen(false);
            // Only after the receipt has been read and dismissed: refreshing
            // while it is on screen unmounts the row this dialog lives in, and
            // takes the receipt with it.
            if (moved) router.refresh();
          }}
        />
      ) : null}
    </>
  );
}

function MoveDialog({
  campaign,
  sourceWorkspaceId,
  onClose,
}: {
  campaign: CampaignRow;
  sourceWorkspaceId: string;
  onClose: (moved: boolean) => void;
}) {
  const searchId = useId();
  const radioName = useId();
  const titleId = useId();

  const [query, setQuery] = useState('');
  const [results, setResults] = useState<PickableWorkspace[]>([]);
  const [total, setTotal] = useState(0);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [targetId, setTargetId] = useState('');
  const [plan, setPlan] = useState<CampaignTransferPlan | null>(null);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  // Which search is the current one. A slow first request answering after a
  // narrower second would otherwise repopulate the list with rows the operator
  // has already typed past — and one of those rows may be selected.
  const ticket = useRef(0);

  const load = useCallback(async (text: string) => {
    const mine = ++ticket.current;
    setSearching(true);

    const result = await searchWorkspaces(text);
    if (mine !== ticket.current) return undefined;

    setSearching(false);

    if (!result.ok) {
      setSearchError(result.message);
      return undefined;
    }

    setSearchError(null);
    setResults(result.workspaces);
    setTotal(result.total);
    return result.workspaces;
  }, []);

  // The dialog opens with the newest workspaces already listed: an empty `q` is
  // a listing rather than a refusal, and a picker that starts blank reads as a
  // platform with no workspaces in it.
  useEffect(() => {
    void load('');
  }, [load]);

  const panel = useRef<HTMLDivElement>(null);
  const opener = useRef<Element | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const busyRef = useRef(submitting);
  busyRef.current = submitting;

  /*
   * Not `ConfirmDialog`: that component is one decision with one sentence above
   * it, and this is a search, a list and a preview before the decision exists
   * at all. What is borrowed from it is the behaviour a modal owes its reader —
   * Esc cancels, Tab stays inside, the page behind does not scroll away under
   * it, and focus returns to the Move button that opened it.
   */
  useEffect(() => {
    opener.current = document.activeElement;

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        // The same guard the backdrop applies: no dismissal route may abandon a
        // move that is already in flight.
        if (!busyRef.current) closeRef.current(false);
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
      (opener.current as HTMLElement | null)?.focus?.();
    };
  }, []);

  function search(event: FormEvent) {
    event.preventDefault();
    void load(query);
  }

  function pick(workspace: PickableWorkspace) {
    // The radio itself is `disabled`, so a browser never reaches this — but the
    // rule that a deleted workspace and the campaign's own workspace are not
    // targets belongs in the handler, which is where an inert control has to
    // enforce itself.
    if (workspace.deleted_at || workspace.id === sourceWorkspaceId) return;

    // A refusal to describe one target says nothing about the next one, and an
    // error left sitting above a freshly chosen workspace reads as if it did.
    setError(null);
    setTargetId(workspace.id);
  }

  async function preview() {
    setError(null);
    setLoading(true);

    const result = await previewCampaignTransfer(campaign.id, targetId);

    setLoading(false);

    if (!result.ok) {
      setError(result.message);
      return;
    }

    setPlan(result.plan);
  }

  async function commit(reviewed: CampaignTransferPlan) {
    setSubmitting(true);
    setError(null);

    const result = await moveCampaign(
      campaign.id,
      // From the plan, not from the picker: the target named in the sentences
      // above the button is the one the button acts on.
      reviewed.target.id,
      // The count the operator read, passed through untouched. Deriving it here
      // would make the backend's drift check agree with itself and leave the
      // safeguard looking exactly as it does now.
      reviewed.counts.contacts,
      sourceWorkspaceId,
    );

    setSubmitting(false);

    if (!result.ok) {
      // A refusal means the backend has just said this plan is stale — the
      // campaign gained contacts, someone started it, or the target has been
      // deleted since it was picked. Drop the plan so the next move can only
      // follow a fresh preview, and re-read the list so a target that has gone
      // since shows as deleted rather than looking pickable.
      setError(result.message);
      setPlan(null);

      const fresh = await load(query);
      if (fresh?.some((workspace) => workspace.id === targetId && workspace.deleted_at)) {
        setTargetId('');
      }
      return;
    }

    setDone(result.message);
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--scrim)] px-5"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !submitting) onClose(false);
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
          Move “{campaign.name}” to another workspace
        </h2>

        {done ? (
          <>
            <p role="status" className="mt-3 text-[13px] text-[var(--success)]">
              {done}
            </p>
            <p className="mt-1 text-[12.5px] text-[var(--text-muted)]">
              Its calls and their charges stayed here, where they were dialled.
            </p>
            <div className="mt-5 flex justify-end">
              <Button variant="primary" onClick={() => onClose(true)}>
                Close
              </Button>
            </div>
          </>
        ) : plan ? (
          <>
            <Consequences plan={plan} />

            <FieldError>{error}</FieldError>

            <div className="mt-5 flex justify-end gap-2">
              <Button onClick={() => setPlan(null)} disabled={submitting}>
                Back
              </Button>
              <Button
                variant="danger-solid"
                loading={submitting}
                onClick={() => void commit(plan)}
              >
                Move campaign
              </Button>
            </div>
          </>
        ) : (
          <>
            <p className="mt-1 text-[12.5px] text-[var(--text-muted)]">
              Its contacts, their journeys and its do-not-call list go with it. Its call history
              does not.
            </p>

            <form onSubmit={search} className="mt-4">
              <Label htmlFor={searchId}>Find the target workspace</Label>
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
              <legend className="sr-only">Target workspace</legend>

              {results.length === 0 && !searching ? (
                <p className="py-4 text-center text-[13px] text-[var(--text-muted)]">
                  {query.trim()
                    ? `No workspace matches “${query.trim()}”.`
                    : 'The platform has no workspaces to move this into.'}
                </p>
              ) : (
                <ul className="divide-y divide-[var(--border)] rounded-[var(--radius)] border border-[var(--border)]">
                  {results.map((workspace) => (
                    <WorkspaceChoice
                      key={workspace.id}
                      workspace={workspace}
                      radioName={radioName}
                      chosen={targetId === workspace.id}
                      isSource={workspace.id === sourceWorkspaceId}
                      onPick={() => pick(workspace)}
                    />
                  ))}
                </ul>
              )}

              {/* Said out loud rather than silently truncated: a workspace
                  missing from the list reads as one that does not exist. */}
              {total > results.length ? (
                <p className="mt-2 text-[11.5px] text-[var(--warning)]">
                  Showing {results.length} of {total} workspaces. Search by name or slug to
                  reach one that is not listed.
                </p>
              ) : null}

              <FieldError>{searchError}</FieldError>
            </fieldset>

            <FieldError>{error}</FieldError>

            <div className="mt-5 flex items-center justify-end gap-2">
              {!targetId ? (
                <span className="mr-auto text-[12.5px] text-[var(--text-muted)]">
                  Choose a workspace first.
                </span>
              ) : null}
              <Button onClick={() => onClose(false)}>Cancel</Button>
              <Button
                variant="primary"
                loading={loading}
                // `aria-disabled` with the reason beside it, not `disabled`: the
                // reason is the actionable part, and a disabled button leaves
                // the tab order so a screen-reader user never reaches it. The
                // guard is in the handler, which is where an inert control has
                // to enforce itself.
                aria-disabled={!targetId}
                className={targetId ? '' : 'cursor-not-allowed opacity-55'}
                onClick={() => {
                  if (targetId) void preview();
                }}
              >
                Preview move
              </Button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/**
 * One workspace in the picker.
 *
 * A deleted workspace is listed and made unselectable rather than filtered out.
 * Hiding it would make a workspace somebody deleted indistinguishable from one
 * that never existed — and staff use this console to answer exactly that
 * question. The backend refuses a deleted target anyway; this is about saying
 * why before the click rather than after it.
 */
function WorkspaceChoice({
  workspace,
  radioName,
  chosen,
  isSource,
  onPick,
}: {
  workspace: PickableWorkspace;
  radioName: string;
  chosen: boolean;
  isSource: boolean;
  onPick: () => void;
}) {
  const deleted = Boolean(workspace.deleted_at);
  const unselectable = deleted || isSource;

  return (
    <li>
      <label
        className={`flex items-start gap-2.5 px-3 py-2 text-[13px] ${
          unselectable ? 'cursor-not-allowed opacity-55' : 'cursor-pointer hover:bg-[var(--surface)]'
        }`}
      >
        <input
          type="radio"
          name={radioName}
          value={workspace.id}
          checked={chosen}
          disabled={unselectable}
          onChange={onPick}
          className="mt-1 accent-[var(--accent)]"
        />
        <span className="min-w-0">
          <span className="font-medium">{workspace.name}</span>{' '}
          <code className="text-[12px] text-[var(--text-faint)]">{workspace.slug}</code>
          {deleted ? (
            <span className="block text-[12px] text-[var(--danger)]">
              Deleted {date(workspace.deleted_at)}. Nothing can be moved into it.
            </span>
          ) : isSource ? (
            <span className="block text-[12px] text-[var(--text-muted)]">
              This campaign is already here.
            </span>
          ) : null}
        </span>
      </label>
    </li>
  );
}

/** What the move does, in sentences. Two of them are the ones people are
 *  surprised by afterwards, and both are stated in full rather than implied by
 *  a count. */
function Consequences({ plan }: { plan: CampaignTransferPlan }) {
  const { campaign, counts, detaching, source, target } = plan;
  const numbers = detaching.phoneNumbers.length;

  return (
    <div className="mt-3 space-y-2.5 text-[13px]">
      <p>
        Moving <strong>{campaign.name}</strong> from <strong>{source.name}</strong> to{' '}
        <strong>{target.name}</strong>. It arrives paused, carrying a note saying Pineyard staff
        moved it.
      </p>

      <p>
        {counts.contacts} contact{counts.contacts === 1 ? '' : 's'} and{' '}
        {counts.contacts === 1 ? 'its journey' : 'their journeys'} move with it.{' '}
        {counts.contactsExisting > 0 ? (
          <>
            {target.name} already has {counts.contactsExisting} of these phone numbers — those
            records are reused exactly as they are, with nothing overwritten — and{' '}
            {counts.contactsCreated} {counts.contactsCreated === 1 ? 'is' : 'are'} created there.
          </>
        ) : (
          <>
            {target.name} holds none of these phone numbers yet, so all {counts.contactsCreated}{' '}
            are created there.
          </>
        )}
      </p>

      <p>
        {counts.doNotCall > 0
          ? `Its do-not-call list of ${counts.doNotCall} number${
              counts.doNotCall === 1 ? '' : 's'
            } goes with it.`
          : 'It has no do-not-call entries to take with it.'}
      </p>

      <p className="text-[var(--warning)]">
        <strong>
          {counts.attemptsStaying} call{counts.attemptsStaying === 1 ? '' : 's'} and{' '}
          {counts.attemptsStaying === 1 ? 'its' : 'their'} billing history stay
          {counts.attemptsStaying === 1 ? 's' : ''} with {source.name}.
        </strong>{' '}
        A call is recorded and charged where it was dialled, so {target.name} inherits the
        campaign with no history under it.
      </p>

      <p className="text-[var(--warning)]">
        <strong>
          {detaching.agentName ? (
            <>
              The agent {detaching.agentName}
              {numbers > 0 ? (
                <>
                  {' '}
                  and {numbers} phone number{numbers === 1 ? '' : 's'} are
                </>
              ) : (
                ' is'
              )}{' '}
              removed.
            </>
          ) : numbers > 0 ? (
            <>
              Its {numbers} phone number{numbers === 1 ? '' : 's'}{' '}
              {numbers === 1 ? 'is' : 'are'} removed, and it has no agent.
            </>
          ) : (
            <>It has no agent and no phone numbers.</>
          )}
        </strong>{' '}
        Someone in {target.name} must set an agent and a number before this campaign can run.
      </p>
    </div>
  );
}
