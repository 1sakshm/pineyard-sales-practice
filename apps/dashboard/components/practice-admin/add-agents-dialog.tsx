'use client';

import { useId, useRef, useState } from 'react';
import { Upload } from 'lucide-react';
import { FormError, FormModal, ModalFooter } from '@/components/agents/form-modal';
import { Button, Label, Select, Textarea } from '@/components/ui/primitives';
import { usePracticeApi } from '@/lib/practice/api';
import { INVITE_STATUS_LABEL } from '@/lib/practice/format';
import type { AddAgentsResult, AddedAgent, AgentStatus, InviteStatus, Lead } from '@/lib/practice/types';
import { CopyAppLinkButton } from './copy-app-link';
import { csvToEntryLines, MAX_CSV_BYTES, parseEntries } from './emails';
import { practiceMessage } from './states';

/**
 * Adding sales reps by email — pasted, or from a CSV dropped or picked — with
 * an optional name per line ("Priya Sharma, priya@acme.com").
 *
 * The lead sees what will happen before sending: how many addresses are
 * valid, which are not, which are already on the team, and whether the seats
 * left cover them. Invites are queued by the server and sent in the
 * background (S24), so the request returns at once even for 500 reps, and the
 * summary says where each invite stands rather than claiming it was sent. A
 * retry of the same list is informative: anyone already added comes back
 * "Already on your team" with their invite status, not a wall of refusals.
 */

export const REJECT_REASON: Record<AddAgentsResult['rejected'][number]['reason'], string> = {
  INVALID_EMAIL: 'Not a valid email address',
  DUPLICATE: 'Listed more than once',
  ALREADY_ADDED: 'Already on your team',
  NOT_AVAILABLE: "Can't be added to your team",
};

function groupByInvite(agents: AddedAgent[]): Map<InviteStatus | 'UNKNOWN', AddedAgent[]> {
  const groups = new Map<InviteStatus | 'UNKNOWN', AddedAgent[]>();
  for (const agent of agents) {
    const key = agent.inviteStatus ?? 'UNKNOWN';
    groups.set(key, [...(groups.get(key) ?? []), agent]);
  }
  return groups;
}

function who(agent: { email: string; name?: string | null }): string {
  return agent.name?.trim() ? `${agent.name} (${agent.email})` : agent.email;
}

export function AddResultSummary({ result, appUrl }: { result: AddAgentsResult; appUrl: string | null }) {
  const added = [...result.added, ...result.restored];
  const groups = groupByInvite(added);
  const queued = groups.get('QUEUED') ?? [];
  const sent = [...(groups.get('SENT') ?? []), ...(groups.get('EXISTING_USER') ?? [])];
  const held = groups.get('HELD') ?? [];
  const notInvited = [...(groups.get('FAILED') ?? []), ...(groups.get('NOT_SENT') ?? [])];
  const seats = result.seats;

  return (
    <div className="space-y-3 text-[13px]" role="status">
      <p>
        <span className="font-medium">{result.added.length}</span> added
        {result.restored.length > 0 ? (
          <>
            {' '}· <span className="font-medium">{result.restored.length}</span> added back
          </>
        ) : null}{' '}
        · <span className="font-medium">{result.rejected.length}</span> not added
        {seats && seats.limit !== null ? (
          <span className="text-[var(--text-muted)]">
            {' '}· {seats.used} of {seats.limit} seats used
          </span>
        ) : null}
      </p>
      {queued.length > 0 ? (
        <p className="text-[var(--text-muted)]">
          {queued.length === 1 ? 'An invite is' : `${queued.length} invites are`} on the way to the practice app. They
          usually arrive within a few minutes; the Reps table shows when each one has gone.
        </p>
      ) : null}
      {sent.length > 0 ? (
        <p className="text-[var(--text-muted)]">
          {sent.length === 1 ? 'An invite or sign-in link went out.' : `${sent.length} invites or sign-in links went out.`}
        </p>
      ) : null}
      {held.length > 0 ? (
        <p className="rounded-[var(--radius)] border border-[var(--accent)]/30 bg-[var(--accent)]/[0.05] px-3 py-2">
          {held.length === 1 ? 'The invite is' : `${held.length} invites are`} held while Sales Practice is in setup, and
          go out when Pineyard switches it on.
        </p>
      ) : null}
      {notInvited.length > 0 ? (
        <div className="rounded-[var(--radius)] border border-[var(--warning)]/40 bg-[var(--warning)]/[0.06] px-3 py-2">
          <p>
            No invite went out to {notInvited.length === 1 ? 'this rep' : 'these reps'}. They can still sign in to the
            practice app with this email — send them the link.
          </p>
          <ul className="mt-1 list-disc pl-4 text-[12.5px] text-[var(--text-muted)]">
            {notInvited.map((a) => (
              <li key={a.id}>{who(a)}</li>
            ))}
          </ul>
          {appUrl ? (
            <div className="mt-2">
              <CopyAppLinkButton url={appUrl} />
            </div>
          ) : null}
        </div>
      ) : null}
      {result.rejected.length > 0 ? (
        <div>
          <p className="font-medium">Not added</p>
          <ul className="mt-1 max-h-[180px] space-y-0.5 overflow-y-auto text-[12.5px]">
            {result.rejected.map((r) => (
              <li key={`${r.email}-${r.reason}`}>
                <span className="font-mono">{r.email}</span>
                <span className="text-[var(--text-muted)]">
                  {' '}
                  — {REJECT_REASON[r.reason] ?? r.reason}
                  {r.reason === 'ALREADY_ADDED' && r.inviteStatus ? ` · ${INVITE_STATUS_LABEL[r.inviteStatus] ?? r.inviteStatus}` : ''}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

export function AddAgentsDialog({
  leads,
  appUrl,
  existing,
  seats,
  onClose,
  onAdded,
}: {
  /** Super admins choose the lead; a lead's reps join their own team. */
  leads: Lead[] | null;
  appUrl: string | null;
  /** Reps already in the list on screen, by lower-cased email, for the live count. */
  existing?: Map<string, AgentStatus>;
  seats?: { used: number; limit: number | null } | null;
  onClose: () => void;
  onAdded: () => void;
}) {
  const api = usePracticeApi();
  const textId = useId();
  const fileId = useId();
  const leadId = useId();
  const countId = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  const liveLeads = (leads ?? []).filter((l) => !l.removedAt);
  const [text, setText] = useState('');
  const [lead, setLead] = useState(liveLeads.length === 1 ? liveLeads[0].id : '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [result, setResult] = useState<AddAgentsResult | null>(null);

  const parsed = parseEntries(text);
  const onTeam = parsed.entries.filter((e) => {
    const status = existing?.get(e.email.toLowerCase());
    return status !== undefined && status !== 'REMOVED';
  });
  const fresh = parsed.entries.length - onTeam.length;
  const seatsLeft = seats && seats.limit !== null ? Math.max(0, seats.limit - seats.used) : null;
  const overSeats = seatsLeft !== null && fresh > seatsLeft;

  const readFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > MAX_CSV_BYTES) {
      setError('That file is over 1 MB. Upload a CSV with just the name and email columns.');
      return;
    }
    try {
      const lines = csvToEntryLines(await file.text());
      if (lines.length === 0) {
        setError('No email addresses were found in that file.');
        return;
      }
      setError(null);
      setText((prev) => [prev.trim(), lines.join('\n')].filter(Boolean).join('\n'));
    } catch {
      setError('That file could not be read.');
    } finally {
      // Reset, so picking the same file again (after fixing it) fires again (B20).
      if (fileInput.current) fileInput.current.value = '';
    }
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (parsed.entries.length === 0) {
      setError(parsed.invalid.length > 0 ? 'None of those is a valid email address.' : 'Enter at least one email address.');
      return;
    }
    if (parsed.entries.length > 500) {
      setError('Add at most 500 reps at a time.');
      return;
    }
    if (leads && !lead) {
      setError('Choose the sales lead these reps report to.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const added = await api.addAgentEntries({
        entries: parsed.entries,
        ...(leads ? { leadId: lead } : {}),
      });
      setResult(added);
      onAdded();
    } catch (err) {
      setError(practiceMessage(err, 'The reps could not be added. Try again.'));
    } finally {
      setBusy(false);
    }
  };

  const counts: string[] = [];
  counts.push(`${fresh} to add`);
  if (onTeam.length > 0) counts.push(`${onTeam.length} already on the team`);
  if (parsed.invalid.length > 0) counts.push(`${parsed.invalid.length} not valid`);
  if (parsed.duplicates > 0) counts.push(`${parsed.duplicates} listed twice`);

  return (
    <FormModal title="Add reps" onClose={onClose} dirty={!result && text.trim().length > 0}>
      {result ? (
        <>
          <AddResultSummary result={result} appUrl={appUrl} />
          <div className="mt-4 flex justify-end">
            <Button variant="primary" onClick={onClose}>
              Done
            </Button>
          </div>
        </>
      ) : (
        <form onSubmit={(event) => void submit(event)}>
          {leads ? (
            <div className="mb-3">
              <Label htmlFor={leadId}>Sales lead</Label>
              <Select id={leadId} value={lead} onChange={(event) => setLead(event.target.value)}>
                <option value="">Choose a lead…</option>
                {liveLeads.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name?.trim() ? `${l.name} (${l.email})` : l.email}
                  </option>
                ))}
              </Select>
              {liveLeads.length === 0 ? (
                <p className="mt-1 text-[12px] text-[var(--text-muted)]">
                  This workspace has no sales lead yet. Add one in the Pineyard admin console first.
                </p>
              ) : null}
            </div>
          ) : null}
          <Label htmlFor={textId}>Reps</Label>
          <Textarea
            id={textId}
            rows={6}
            value={text}
            onChange={(event) => setText(event.target.value)}
            placeholder={'Priya Sharma, priya@acme.com\nsam@acme.com'}
            aria-describedby={`${textId}-hint ${countId}`}
          />
          <p id={`${textId}-hint`} className="mt-1.5 text-[12px] text-[var(--text-faint)]">
            One per line: an email, or a name and an email. Each rep gets an invite to the practice app.
          </p>
          {text.trim() ? (
            <div id={countId} aria-live="polite" className="mt-1.5 text-[12.5px]">
              <p className={parsed.invalid.length > 0 ? 'text-[var(--text)]' : 'text-[var(--text-muted)]'}>{counts.join(' · ')}</p>
              {parsed.invalid.length > 0 ? (
                <p className="mt-0.5 text-[12px] text-[var(--danger)]">
                  Not valid: {parsed.invalid.slice(0, 5).join(', ')}
                  {parsed.invalid.length > 5 ? ` and ${parsed.invalid.length - 5} more` : ''}
                </p>
              ) : null}
              {seatsLeft !== null ? (
                <p className={`mt-0.5 text-[12px] ${overSeats ? 'text-[var(--danger)]' : 'text-[var(--text-muted)]'}`}>
                  {overSeats
                    ? `Only ${seatsLeft} ${seatsLeft === 1 ? 'seat is' : 'seats are'} left. Remove some reps, or ask Pineyard for more seats.`
                    : `${seatsLeft} ${seatsLeft === 1 ? 'seat' : 'seats'} left.`}
                </p>
              ) : null}
            </div>
          ) : (
            <span id={countId} />
          )}
          <div className="mt-3">
            <Label htmlFor={fileId}>Or upload a CSV</Label>
            <label
              htmlFor={fileId}
              onDragOver={(event) => {
                event.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(event) => {
                event.preventDefault();
                setDragging(false);
                void readFile(event.dataTransfer.files?.[0]);
              }}
              className={`flex cursor-pointer flex-col items-center gap-1 rounded-[var(--radius-lg)] border border-dashed px-4 py-4 text-center text-[12.5px] transition-colors ${
                dragging
                  ? 'border-[var(--accent)] bg-[var(--accent)]/[0.05]'
                  : 'border-[var(--border-strong)] hover:bg-[var(--surface)]'
              }`}
            >
              <Upload size={16} aria-hidden className="text-[var(--text-muted)]" />
              <span>
                <span className="font-medium text-[var(--accent)]">Choose a file</span> or drop it here
              </span>
              <span className="text-[12px] text-[var(--text-faint)]">
                A name column and an email column, in either order. The rows are added to the list above.
              </span>
            </label>
            <input
              ref={fileInput}
              id={fileId}
              type="file"
              accept=".csv,text/csv,text/plain"
              onChange={(event) => void readFile(event.target.files?.[0])}
              className="sr-only"
            />
          </div>
          {appUrl ? (
            <div className="mt-3 flex flex-wrap items-center gap-2 text-[12px] text-[var(--text-muted)]">
              <span>Also share the app link with your team:</span>
              <CopyAppLinkButton url={appUrl} variant="ghost" />
            </div>
          ) : null}
          <FormError>{error}</FormError>
          <ModalFooter
            onCancel={onClose}
            confirmLabel={fresh > 1 ? `Add ${fresh} reps` : 'Add rep'}
            pending={busy}
          />
        </form>
      )}
    </FormModal>
  );
}
