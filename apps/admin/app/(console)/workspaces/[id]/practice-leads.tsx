'use client';

import { useRouter } from 'next/navigation';
import { useId, useState } from 'react';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { EmptyTableRow } from '@/components/ui/empty-state';
import { Button, FieldError, Input, Textarea, Value } from '@/components/ui/primitives';
import { StatusPill } from '@/components/ui/status-pill';
import { TableFrame, Td, Th, Tr } from '@/components/ui/table';
import { date } from '@/lib/format';
import {
  AGENT_REJECT_REASON,
  BULK_AGENT_MAX,
  BULK_LEAD_MAX,
  LEAD_NAME_MAX,
  leadAccess,
  parseLeadLines,
  plural,
  REJECT_REASON,
  sortLeads,
} from '@/lib/practice';
import type {
  PracticeAgentsAdded,
  PracticeLead,
  PracticeLeadBulkResult,
  PracticeStatus,
} from '@/lib/types';
import {
  addPracticeAgents,
  addPracticeLead,
  addPracticeLeadsBulk,
  purgePracticeLead,
  removePracticeLead,
  resendPracticeLeadInvite,
  restorePracticeLead,
  updatePracticeLead,
} from './practice-actions';

type Dialog =
  | { kind: 'remove'; lead: PracticeLead }
  | { kind: 'edit'; lead: PracticeLead }
  | { kind: 'purge'; lead: PracticeLead }
  | { kind: 'restore'; lead: PracticeLead }
  | { kind: 'agents'; lead: PracticeLead };

/**
 * The workspace's sales leads (Combined PRD D1, D2): who runs Sales Practice
 * from the dashboard, and the whole of a lead's lifecycle — add (one or a
 * pasted list), resend the invite, correct a name or an unsigned email, remove
 * (moving their agents to another lead), restore, and delete a removed lead
 * that never had anything.
 *
 * Active leads come first whatever order the API sends (B12); removed ones are
 * folded behind "Show N removed", because they are history rather than people
 * to act on.
 */
export function SalesLeads({
  workspaceId,
  leads,
  status,
}: {
  workspaceId: string;
  leads: PracticeLead[];
  /** The workspace's Sales Practice status, when known — the add form says
   *  invites are held while it is Off. */
  status?: PracticeStatus;
}) {
  const router = useRouter();
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [busy, setBusy] = useState(false);
  const [rowBusy, setRowBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [showRemoved, setShowRemoved] = useState(false);
  const [moveTo, setMoveTo] = useState('');
  const [editName, setEditName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [agentText, setAgentText] = useState('');
  const [agentRejected, setAgentRejected] = useState<PracticeAgentsAdded['rejected']>([]);

  const sorted = sortLeads(leads);
  const active = sorted.filter((lead) => lead.removedAt === null);
  const removed = sorted.filter((lead) => lead.removedAt !== null);
  const shown = showRemoved ? sorted : active;

  function open(next: Dialog) {
    setError(null);
    setDone(null);
    setMoveTo('');
    setAgentText('');
    setAgentRejected([]);
    if (next.kind === 'edit') {
      setEditName(next.lead.name ?? '');
      setEditEmail(next.lead.email);
    }
    setDialog(next);
  }

  async function run(work: () => Promise<{ ok: true; message: string } | { ok: false; message: string }>, failed: string) {
    setBusy(true);
    setError(null);
    setDone(null);
    setAgentRejected([]);
    try {
      const result = await work();
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setDialog(null);
      setDone(result.message);
      router.refresh();
    } catch {
      setError(failed);
    } finally {
      setBusy(false);
    }
  }

  async function resend(lead: PracticeLead) {
    setRowBusy(lead.id);
    setError(null);
    setDone(null);
    setAgentRejected([]);
    try {
      const result = await resendPracticeLeadInvite(workspaceId, lead.id);
      if (!result.ok) setError(result.message);
      else {
        setDone(`${lead.email}: ${result.message}`);
        router.refresh();
      }
    } catch {
      setError('The request failed before the API answered, so the invite was not resent.');
    } finally {
      setRowBusy(null);
    }
  }

  async function addAgents(lead: PracticeLead) {
    const parsed = parseLeadLines(agentText);
    if (parsed.entries.length === 0) {
      setError('Paste at least one email address.');
      return;
    }
    if (parsed.entries.length > BULK_AGENT_MAX) {
      setError(`Add at most ${BULK_AGENT_MAX} sales agents at a time; this list has ${parsed.entries.length}.`);
      return;
    }
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      const result = await addPracticeAgents(workspaceId, lead.id, parsed.entries);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setDialog(null);
      setDone(`${lead.name ?? lead.email}: ${result.message}`);
      setAgentRejected(result.result.rejected);
      router.refresh();
    } catch {
      setError('The request failed before the API answered, so no agents were added.');
    } finally {
      setBusy(false);
    }
  }

  function confirmDialog() {
    if (!dialog) return;
    const { lead } = dialog;
    if (dialog.kind === 'agents') {
      void addAgents(lead);
    } else if (dialog.kind === 'remove') {
      void run(
        () => removePracticeLead(workspaceId, lead.id, moveTo || undefined),
        'The request failed before the API answered, so the lead was not removed.',
      );
    } else if (dialog.kind === 'restore') {
      void run(
        () => restorePracticeLead(workspaceId, lead.id),
        'The request failed before the API answered, so the lead was not restored.',
      );
    } else if (dialog.kind === 'purge') {
      void run(
        () => purgePracticeLead(workspaceId, lead.id),
        'The request failed before the API answered, so nothing was deleted.',
      );
    } else {
      const changes: { name?: string | null; email?: string } = {};
      if (editName.trim() !== (lead.name ?? '')) changes.name = editName.trim() || null;
      if (!lead.signedIn && editEmail.trim().toLowerCase() !== lead.email.toLowerCase()) {
        changes.email = editEmail.trim();
      }
      if (Object.keys(changes).length === 0) {
        setDialog(null);
        return;
      }
      void run(
        () => updatePracticeLead(workspaceId, lead.id, changes),
        'The request failed before the API answered, so the lead was not changed.',
      );
    }
  }

  const otherLeads = dialog?.kind === 'remove'
    ? active.filter((lead) => lead.id !== dialog.lead.id)
    : [];

  return (
    <div className="space-y-3">
      <AddSalesLeads workspaceId={workspaceId} status={status} />

      <TableFrame>
        <thead>
          <tr>
            <Th>Lead</Th>
            <Th>Access</Th>
            <Th align="right">Agents</Th>
            <Th align="right">Calls (30 d)</Th>
            <Th align="right">Active agents (7 d)</Th>
            <Th>Last seen (UTC)</Th>
            <Th>Added (UTC)</Th>
            <Th>
              <span className="sr-only">Actions</span>
            </Th>
          </tr>
        </thead>
        <tbody>
          {shown.length === 0 ? (
            <EmptyTableRow
              colSpan={8}
              title={removed.length > 0 ? 'No active sales leads' : 'No sales leads yet'}
              hint={
                removed.length > 0
                  ? 'Every lead here has been removed. Add one above, or show the removed ones and restore one.'
                  : 'Add one by email above. Without a lead, nobody can manage Sales Practice from the dashboard except a super admin.'
              }
            />
          ) : (
            shown.map((lead) => {
              const access = leadAccess(lead);
              const isRemoved = lead.removedAt !== null;
              return (
                <Tr key={lead.id}>
                  <Td>
                    {lead.name ? <span className="block font-medium">{lead.name}</span> : null}
                    <span className={lead.name ? 'block text-[12px] text-[var(--text-muted)]' : ''}>
                      {lead.email}
                    </span>
                    {isRemoved ? (
                      <span className="mt-0.5 block">
                        <StatusPill tone="quiet">Removed</StatusPill>
                      </span>
                    ) : null}
                  </Td>
                  <Td>
                    <StatusPill tone={isRemoved ? 'quiet' : access.tone}>{access.label}</StatusPill>
                    {access.detail && !isRemoved ? (
                      <span className="mt-0.5 block max-w-[30ch] text-[12px] text-[var(--text-faint)]">
                        {access.detail}
                        {lead.invitedAt ? ` Last sent ${date(lead.invitedAt)}.` : ''}
                      </span>
                    ) : null}
                  </Td>
                  <Td align="right">{lead.agents === null ? 'Not counted' : lead.agents}</Td>
                  <Td align="right">{lead.calls30d ?? <Value>{null}</Value>}</Td>
                  <Td align="right">{lead.activeAgents7d ?? <Value>{null}</Value>}</Td>
                  <Td className="whitespace-nowrap">
                    {lead.lastSeenAt ? date(lead.lastSeenAt) : (
                      <span className="text-[var(--text-faint)]">Never</span>
                    )}
                  </Td>
                  <Td className="whitespace-nowrap">{date(lead.createdAt)}</Td>
                  <Td>
                    <div className="flex flex-wrap justify-end gap-1.5">
                      {isRemoved ? (
                        <>
                          <Button
                            size="sm"
                            disabled={busy}
                            aria-label={`Restore ${lead.email}`}
                            onClick={() => open({ kind: 'restore', lead })}
                          >
                            Restore
                          </Button>
                          <Button
                            size="sm"
                            variant="danger"
                            disabled={busy}
                            aria-label={`Delete ${lead.email} for good`}
                            onClick={() => open({ kind: 'purge', lead })}
                          >
                            Delete
                          </Button>
                        </>
                      ) : (
                        <>
                          {!lead.signedIn ? (
                            <Button
                              size="sm"
                              disabled={busy || rowBusy !== null}
                              loading={rowBusy === lead.id}
                              aria-label={`Resend the invite to ${lead.email}`}
                              onClick={() => void resend(lead)}
                            >
                              Resend invite
                            </Button>
                          ) : null}
                          <Button
                            size="sm"
                            disabled={busy}
                            aria-label={`Add sales agents to ${lead.email}'s team`}
                            onClick={() => open({ kind: 'agents', lead })}
                          >
                            Add agents
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={busy}
                            aria-label={`Edit ${lead.email}`}
                            onClick={() => open({ kind: 'edit', lead })}
                          >
                            Edit
                          </Button>
                          <Button
                            size="sm"
                            variant="danger"
                            disabled={busy}
                            aria-label={`Remove ${lead.email}`}
                            onClick={() => open({ kind: 'remove', lead })}
                          >
                            Remove
                          </Button>
                        </>
                      )}
                    </div>
                  </Td>
                </Tr>
              );
            })
          )}
        </tbody>
      </TableFrame>

      {removed.length > 0 ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-expanded={showRemoved}
          onClick={() => setShowRemoved((value) => !value)}
        >
          {showRemoved ? 'Hide removed leads' : `Show ${removed.length} removed`}
        </Button>
      ) : null}

      {done ? (
        <div role="status" className="text-[12.5px]">
          <p className="text-[var(--success)]">{done}</p>
          {agentRejected.length > 0 ? (
            <ul className="mt-1 list-inside list-disc text-[var(--text-muted)]">
              {agentRejected.slice(0, 20).map((row) => (
                <li key={row.email + row.reason}>
                  {row.email}: {AGENT_REJECT_REASON[row.reason] ?? row.reason}
                </li>
              ))}
              {agentRejected.length > 20 ? <li>and {agentRejected.length - 20} more</li> : null}
            </ul>
          ) : null}
        </div>
      ) : null}
      {!dialog ? <FieldError>{error}</FieldError> : null}

      <ConfirmDialog
        open={dialog !== null}
        title={dialog ? titleFor(dialog) : ''}
        consequence={dialog ? consequenceFor(dialog) : null}
        detail={
          dialog?.kind === 'remove' && (dialog.lead.agents ?? 0) > 0 && otherLeads.length > 0 ? (
            <fieldset className="space-y-1.5 text-[12.5px]">
              <legend className="mb-1 font-medium">
                Their {plural(dialog.lead.agents ?? 0, 'agent')}
              </legend>
              <label className="flex items-center gap-2">
                <input
                  type="radio"
                  name="move-agents"
                  value=""
                  checked={moveTo === ''}
                  onChange={() => setMoveTo('')}
                  className="accent-[var(--accent)]"
                />
                Leave them where they are (a super admin can move them later)
              </label>
              {otherLeads.map((lead) => (
                <label key={lead.id} className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="move-agents"
                    value={lead.id}
                    checked={moveTo === lead.id}
                    onChange={() => setMoveTo(lead.id)}
                    className="accent-[var(--accent)]"
                  />
                  Move them to {lead.name ? `${lead.name} (${lead.email})` : lead.email}
                </label>
              ))}
            </fieldset>
          ) : dialog?.kind === 'agents' ? (
            <AgentFields text={agentText} onText={setAgentText} />
          ) : dialog?.kind === 'edit' ? (
            <EditFields
              lead={dialog.lead}
              name={editName}
              email={editEmail}
              onName={setEditName}
              onEmail={setEditEmail}
            />
          ) : null
        }
        confirmLabel={dialog ? confirmLabelFor(dialog, moveTo) : ''}
        destructive={dialog?.kind === 'remove' || dialog?.kind === 'purge'}
        busy={busy}
        error={error}
        onConfirm={confirmDialog}
        onCancel={() => {
          setDialog(null);
          setError(null);
        }}
      />
    </div>
  );
}

function titleFor(dialog: Dialog): string {
  const who = dialog.lead.email;
  switch (dialog.kind) {
    case 'remove':
      return `Remove ${who} as a sales lead`;
    case 'restore':
      return `Restore ${who} as a sales lead`;
    case 'purge':
      return `Delete ${who} for good`;
    case 'edit':
      return `Edit ${who}`;
    case 'agents':
      return `Add sales agents to ${dialog.lead.name ?? who}'s team`;
  }
}

function consequenceFor(dialog: Dialog): React.ReactNode {
  switch (dialog.kind) {
    case 'remove':
      return (
        <>
          They lose access to Sales Practice. Their sales agents stay and keep practising, and
          their past calls stay in the reports.
        </>
      );
    case 'restore':
      return (
        <>
          They get Sales Practice back with the agents still on their team. They count as signed in
          only once they sign in again.
        </>
      );
    case 'purge':
      return (
        <>
          The row is deleted and cannot be restored. Only a removed lead who never had agents or
          calls can be deleted; anyone else is kept as history.
        </>
      );
    case 'agents':
      return (
        <>
          Each address gets an invite to the practice app, queued now or held until Sales
          Practice goes live. An address already on another lead&apos;s team is not moved.
        </>
      );
    case 'edit':
      return dialog.lead.signedIn ? (
        <>They have signed in, so only the name can change. To change the email, add the new address as a lead and remove this one.</>
      ) : (
        <>They have not signed in yet, so the email can still be corrected. A new email gets a fresh invite.</>
      );
  }
}

function confirmLabelFor(dialog: Dialog, moveTo: string): string {
  switch (dialog.kind) {
    case 'remove':
      return moveTo ? 'Move agents and remove' : 'Remove';
    case 'restore':
      return 'Restore';
    case 'purge':
      return 'Delete';
    case 'edit':
      return 'Save';
    case 'agents':
      return 'Add agents';
  }
}

function AgentFields({ text, onText }: { text: string; onText: (value: string) => void }) {
  const id = useId();
  const parsed = parseLeadLines(text);
  return (
    <div className="text-[12.5px]">
      <label htmlFor={`${id}-agents`} className="mb-1 block text-[var(--text-muted)]">
        Sales agents, one per line
      </label>
      <Textarea
        id={`${id}-agents`}
        rows={6}
        value={text}
        onChange={(event) => onText(event.target.value)}
        placeholder={'Asha Rao, asha@company.com\nvikram@company.com'}
        aria-describedby={`${id}-agents-hint`}
      />
      <p id={`${id}-agents-hint`} className="mt-1 text-[var(--text-faint)]">
        <code>email</code>, <code>Name, email</code> or <code>Name &lt;email&gt;</code>. Up to{' '}
        {BULK_AGENT_MAX}.{' '}
        {text.trim()
          ? `${plural(parsed.entries.length, 'address', 'addresses')} read${
              parsed.invalid.length ? `, ${plural(parsed.invalid.length, 'line')} not understood and left out` : ''
            }.`
          : ''}
      </p>
    </div>
  );
}

function EditFields({
  lead,
  name,
  email,
  onName,
  onEmail,
}: {
  lead: PracticeLead;
  name: string;
  email: string;
  onName: (value: string) => void;
  onEmail: (value: string) => void;
}) {
  const id = useId();
  return (
    <div className="space-y-3 text-[12.5px]">
      <div>
        <label htmlFor={`${id}-name`} className="mb-1 block text-[var(--text-muted)]">
          Name
        </label>
        <Input
          id={`${id}-name`}
          value={name}
          maxLength={LEAD_NAME_MAX}
          placeholder="Optional"
          onChange={(event) => onName(event.target.value)}
        />
      </div>
      <div>
        <label htmlFor={`${id}-email`} className="mb-1 block text-[var(--text-muted)]">
          Email
        </label>
        <Input
          id={`${id}-email`}
          value={email}
          inputMode="email"
          disabled={lead.signedIn}
          aria-describedby={lead.signedIn ? `${id}-email-locked` : undefined}
          onChange={(event) => onEmail(event.target.value)}
        />
        {lead.signedIn ? (
          <p id={`${id}-email-locked`} className="mt-1 text-[var(--text-faint)]">
            Locked: they have signed in with it.
          </p>
        ) : null}
      </div>
    </div>
  );
}

/**
 * Adds one lead (email and an optional name) or a pasted list of up to 100,
 * one per line as `email`, `Name, email` or `Name <email>`. While Sales
 * Practice is Off the note beside the form says invites are held (S32).
 */
export function AddSalesLeads({
  workspaceId,
  status,
}: {
  workspaceId: string;
  status?: PracticeStatus;
}) {
  const router = useRouter();
  const id = useId();
  const [bulk, setBulk] = useState(false);
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [bulkResult, setBulkResult] = useState<PracticeLeadBulkResult | null>(null);

  const parsed = parseLeadLines(text);

  async function submitOne() {
    setError(null);
    setNote(null);
    if (email.trim() === '') {
      setError('Enter an email address.');
      return;
    }

    setBusy(true);
    try {
      const result = await addPracticeLead(workspaceId, email.trim(), name.trim() || undefined);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setEmail('');
      setName('');
      setNote(result.message);
      router.refresh();
    } catch {
      setError('The request failed before the API answered, so the lead was not added.');
    } finally {
      setBusy(false);
    }
  }

  async function submitMany() {
    setError(null);
    setNote(null);
    setBulkResult(null);
    if (parsed.entries.length === 0) {
      setError('Paste at least one email address.');
      return;
    }
    if (parsed.entries.length > BULK_LEAD_MAX) {
      setError(`Add at most ${BULK_LEAD_MAX} sales leads at a time; this list has ${parsed.entries.length}.`);
      return;
    }

    setBusy(true);
    try {
      const result = await addPracticeLeadsBulk(workspaceId, parsed.entries);
      if (!result.ok) {
        setError(result.message);
        return;
      }
      setText('');
      setBulkResult(result.result);
      router.refresh();
    } catch {
      setError('The request failed before the API answered, so no leads were added.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2">
      {status === 'OFF' ? (
        <p className="rounded-[var(--radius)] border border-[var(--warning)]/30 bg-[var(--warning-soft)] px-3 py-2 text-[12.5px] text-[var(--warning)]">
          Sales Practice is off, so a lead added now gets no access yet. Their invite is held and
          sent when the workspace moves to Setup or Live.
        </p>
      ) : null}

      <form
        onSubmit={(event) => {
          event.preventDefault();
          void (bulk ? submitMany() : submitOne());
        }}
      >
        {bulk ? (
          <div>
            <label htmlFor={`${id}-list`} className="mb-1 block text-[12px] text-[var(--text-muted)]">
              Sales leads, one per line
            </label>
            <Textarea
              id={`${id}-list`}
              rows={5}
              value={text}
              onChange={(event) => setText(event.target.value)}
              placeholder={'Priya Shah, priya@company.com\nraj@company.com'}
              aria-describedby={`${id}-list-hint`}
              className="max-w-[520px]"
            />
            <p id={`${id}-list-hint`} className="mt-1 text-[12px] text-[var(--text-faint)]">
              <code>email</code>, <code>Name, email</code> or <code>Name &lt;email&gt;</code>. Up to{' '}
              {BULK_LEAD_MAX}. {text.trim()
                ? `${plural(parsed.entries.length, 'address', 'addresses')} read${
                    parsed.invalid.length ? `, ${plural(parsed.invalid.length, 'line')} not understood` : ''
                  }.`
                : ''}
            </p>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-1.5">
            <Input
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              aria-label="Sales lead email"
              placeholder="lead@company.com"
              className="w-full max-w-[260px]"
            />
            <Input
              value={name}
              maxLength={LEAD_NAME_MAX}
              onChange={(event) => setName(event.target.value)}
              aria-label="Sales lead name (optional)"
              placeholder="Name (optional)"
              className="w-full max-w-[200px]"
            />
          </div>
        )}

        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Button type="submit" loading={busy} disabled={busy}>
            {bulk
              ? parsed.entries.length > 1
                ? `Add ${parsed.entries.length} sales leads`
                : 'Add sales leads'
              : 'Add sales lead'}
          </Button>
          <Button
            type="button"
            variant="ghost"
            disabled={busy}
            onClick={() => {
              setBulk((value) => !value);
              setError(null);
              setNote(null);
              setBulkResult(null);
            }}
          >
            {bulk ? 'Add one instead' : 'Add several'}
          </Button>
        </div>

        <FieldError>{error}</FieldError>
        {note ? (
          <p role="status" className="mt-1 text-[12px] text-[var(--success)]">
            {note}
          </p>
        ) : null}
        {bulk && parsed.invalid.length > 0 ? (
          <p className="mt-1 text-[12px] text-[var(--warning)]">
            Not understood, and left out: {parsed.invalid.slice(0, 5).join(' · ')}
            {parsed.invalid.length > 5 ? ` and ${parsed.invalid.length - 5} more` : ''}
          </p>
        ) : null}
        {bulkResult ? <BulkReceipt result={bulkResult} /> : null}
      </form>
    </div>
  );
}

function BulkReceipt({ result }: { result: PracticeLeadBulkResult }) {
  return (
    <div role="status" className="mt-2 text-[12.5px]">
      <p className="text-[var(--success)]">
        {plural(result.created.length, 'lead')} added
        {result.restored.length ? `, ${plural(result.restored.length, 'removed lead')} restored` : ''}
        {result.rejected.length ? `, ${result.rejected.length} not added` : ''}.
      </p>
      {result.rejected.length > 0 ? (
        <ul className="mt-1 list-inside list-disc text-[var(--text-muted)]">
          {result.rejected.map((row) => (
            <li key={row.email + row.reason}>
              {row.email}: {REJECT_REASON[row.reason] ?? row.reason}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
