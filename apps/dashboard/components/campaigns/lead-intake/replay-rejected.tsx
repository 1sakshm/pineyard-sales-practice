'use client';

import { useEffect, useRef, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { useApi } from '@/lib/api';
import { routeNotServed, userMessage } from '@/lib/errors';
import { Button } from '@/components/ui/primitives';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import type { LeadReplayCount, LeadReplayResult } from '@/lib/types';

/**
 * Re-runs the lead requests this campaign refused — a mapping reading the
 * wrong field, a broken mapping — through the campaign as it is now.
 *
 * The backend keeps every request's body for 30 days for exactly this, and
 * replays through the same intake a live lead takes, so pressing it twice
 * adds nobody twice. The dialog says how many it would take before the click,
 * and what became of them after: a replay that refused them all again is the
 * reader learning the mapping is still wrong, which is worth saying in words.
 */

const WINDOWS = [
  { days: 1, label: 'Last 24 hours' },
  { days: 7, label: 'Last 7 days' },
  { days: 30, label: 'Last 30 days' },
] as const;

/**
 * Comfortably above the backend's own 20 s budget per request, which stops and
 * reports `remaining` rather than running on — so this never gives up on a
 * replay that is still going, which is what invites a second press.
 */
const REPLAY_TIMEOUT_MS = 60_000;

/** The two refusals worth their own words; anything else is the fallback. */
const REPLAY_REFUSALS: Record<string, string> = {
  LEAD_REPLAY_IN_PROGRESS: 'A replay of this campaign is already running. Wait for it to finish, then replay again.',
  CAMPAIGN_CONTACTS_LOCKED: 'This campaign was stopped, so it takes no more leads.',
};

export function replayResultSentence(result: LeadReplayResult): string {
  if (result.replayed === 0) {
    // A stop or deletion before the first payload: nothing ran, but they wait.
    return result.remaining > 0
      ? `Nothing was replayed; ${result.remaining} ${result.remaining === 1 ? 'is' : 'are'} still waiting.`
      : 'There was nothing to replay.';
  }
  const parts = [`Replayed ${result.replayed} ${result.replayed === 1 ? 'request' : 'requests'}`];
  parts.push(`${result.added} ${result.added === 1 ? 'lead' : 'leads'} added`);
  if (result.duplicates > 0) parts.push(`${result.duplicates} already on the campaign`);
  let sentence = `${parts.join(', ')}.`;
  if (result.stillRejected > 0) {
    sentence +=
      ` ${result.stillRejected} ${result.stillRejected === 1 ? 'was' : 'were'} refused again —` +
      ' check the mapping against the latest sample, then replay again.';
  }
  if (result.remaining > 0) {
    sentence += ` ${result.remaining} more ${result.remaining === 1 ? 'is' : 'are'} waiting: replay again to take them.`;
  }
  return sentence;
}

export function ReplayRejected({
  workspaceId,
  campaignId,
  onReplayed,
}: {
  workspaceId: string;
  campaignId: string;
  /** The delivery log has new rows. */
  onReplayed: () => void;
}) {
  const api = useApi();
  const [open, setOpen] = useState(false);
  const [days, setDays] = useState<number>(1);
  const [count, setCount] = useState<number | null>(null);
  const [batch, setBatch] = useState<number | null>(null);
  const [countError, setCountError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<LeadReplayResult | null>(null);
  /** Bumped to re-count: after a failed replay the server may still have taken some. */
  const [recount, setRecount] = useState(0);

  const path = `/api/workspaces/${encodeURIComponent(workspaceId)}/campaigns/${encodeURIComponent(campaignId)}/lead-replay`;
  /** Only the newest count paints: switching windows quickly must not show the old one's. */
  const seq = useRef(0);

  useEffect(() => {
    if (!open || result) return;
    const mine = ++seq.current;
    setCount(null);
    setCountError(null);
    void (async () => {
      try {
        const data = await api<LeadReplayCount>(`${path}?days=${days}`);
        if (mine !== seq.current) return;
        setCount(data?.rejected ?? 0);
        setBatch(typeof data?.batch === 'number' ? data.batch : null);
      } catch (err) {
        if (mine !== seq.current) return;
        setCountError(
          routeNotServed(err)
            ? 'Replaying leads needs a newer server.'
            : userMessage(err, 'Could not count the rejected leads.'),
        );
      }
    })();
  }, [api, path, days, open, result, recount]);

  // The window is kept across a close: after "more are waiting", reopening
  // must replay the same window, not quietly fall back to 24 hours. The count
  // is cleared, so a reopen never paints the last one for a frame.
  const close = () => {
    seq.current += 1;
    setOpen(false);
    setResult(null);
    setError(null);
    setCount(null);
    setBatch(null);
    setCountError(null);
  };

  const replay = async () => {
    setBusy(true);
    setError(null);
    try {
      const data = await api<LeadReplayResult>(path, {
        method: 'POST',
        body: { days },
        timeoutMs: REPLAY_TIMEOUT_MS,
      });
      setResult(data);
      onReplayed();
    } catch (err) {
      setError(userMessage(err, 'The replay did not finish.', REPLAY_REFUSALS));
      // A timeout or a dropped answer may hide a replay that did run: re-read
      // the log and the count rather than keep showing the numbers from before.
      onReplayed();
      setRecount((n) => n + 1);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Button variant="ghost" onClick={() => setOpen(true)}>
        <RotateCcw size={13} aria-hidden />
        Replay rejected leads
      </Button>

      {open && result ? (
        <ConfirmDialog
          title="Replay finished"
          confirmLabel="Done"
          busy={false}
          error={null}
          onConfirm={close}
          onCancel={close}
        >
          <p role="status">{replayResultSentence(result)}</p>
        </ConfirmDialog>
      ) : null}

      {open && !result ? (
        <ConfirmDialog
          title="Replay rejected leads?"
          confirmLabel="Replay"
          busy={busy}
          error={error}
          disabled={count === null || count === 0}
          busyNotice="Replaying through the campaign's current mapping…"
          onConfirm={() => void replay()}
          onCancel={close}
        >
          <p>
            Every lead request this campaign refused is kept for 30 days. Replaying sends them through the campaign as
            it is now — after you fix the mapping, they are read the way a new lead would be. Leads already on the
            campaign are not added twice.
          </p>
          <p className="text-[var(--text)]">
            A finished campaign that gets new leads starts dialing again — including people who sent their details up to{' '}
            {days === 1 ? 'a day' : `${days} days`} ago.
          </p>
          <fieldset>
            <legend className="sr-only">Which requests</legend>
            <div className="flex flex-wrap gap-3">
              {WINDOWS.map((w) => (
                <label key={w.days} className="flex items-center gap-1.5 text-[var(--text)]">
                  <input
                    type="radio"
                    name="replay-window"
                    value={w.days}
                    checked={days === w.days}
                    disabled={busy}
                    onChange={() => {
                      setDays(w.days);
                      setError(null);
                    }}
                  />
                  {w.label}
                </label>
              ))}
            </div>
          </fieldset>
          <div aria-live="polite">
            {countError ? (
              <p role="alert" className="text-[var(--danger)]">
                {countError}
              </p>
            ) : count === null ? (
              <p>Counting…</p>
            ) : count === 0 ? (
              <p>No rejected leads in this window.</p>
            ) : (
              <p className="text-[var(--text)]">
                {count} rejected {count === 1 ? 'request' : 'requests'} to replay
                {batch !== null && count > batch ? `, ${batch} at a time` : ''}.
              </p>
            )}
          </div>
        </ConfirmDialog>
      ) : null}
    </>
  );
}
