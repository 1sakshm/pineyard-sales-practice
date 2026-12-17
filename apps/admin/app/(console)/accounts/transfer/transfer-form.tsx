'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button, FieldError, Label, Select } from '@/components/ui/primitives';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { credits } from '@/lib/format';
import { commitTransfer, previewTransfer } from './actions';
import type { TransferPlan } from '@/lib/types';

export interface PickableAccount {
  id: string;
  email: string;
}

/**
 * Moving an entire book of business between accounts.
 *
 * Three steps, and the middle one is the point. Pick the pair, read what would
 * move, then agree to it by typing the source address — a transfer cannot be
 * undone by clicking the same control again, which is the case
 * `ConfirmDialog`'s typed confirmation exists for.
 *
 * Changing either picker clears the preview, so the sentence on screen always
 * describes the pair the button will act on. Without that, a preview fetched
 * for one pair sits above a confirm button pointed at another.
 */
export function TransferForm({
  accounts,
  total,
}: {
  accounts: PickableAccount[];
  /** Accounts on the platform, which is not the same as the length of the list
   *  above: the API caps a page at 100. */
  total: number;
}) {
  const router = useRouter();
  const [sourceId, setSourceId] = useState('');
  const [destinationId, setDestinationId] = useState('');
  const [plan, setPlan] = useState<TransferPlan | null>(null);
  const [acknowledged, setAcknowledged] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<TransferPlan | null>(null);

  function pick(side: 'source' | 'destination', value: string) {
    // Any change to the pair invalidates everything downstream of it.
    setPlan(null);
    setAcknowledged(false);
    setError(null);
    setDone(null);
    if (side === 'source') setSourceId(value);
    else setDestinationId(value);
  }

  async function preview() {
    setError(null);
    setDone(null);

    if (!sourceId || !destinationId) {
      setError('Pick both accounts.');
      return;
    }
    if (sourceId === destinationId) {
      setError('The source and destination must be different accounts.');
      return;
    }

    setLoading(true);
    const result = await previewTransfer(sourceId, destinationId);
    setLoading(false);

    if (!result.ok) {
      setError(result.message);
      return;
    }

    setPlan(result.plan);
    setAcknowledged(false);
  }

  async function commit() {
    setSubmitting(true);
    setError(null);

    const result = await commitTransfer(sourceId, destinationId);

    setSubmitting(false);

    if (!result.ok) {
      // A refusal (the balance changed underneath, the source lost its last
      // workspace, an account vanished) means the preview no longer describes
      // the account. Drop it, so the next "Transfer everything" can only follow
      // a fresh preview. The pair stays picked; the error stays visible.
      setError(result.message);
      setConfirming(false);
      setPlan(null);
      setAcknowledged(false);
      return;
    }

    setConfirming(false);
    setDone(result.plan);
    setPlan(null);
    setAcknowledged(false);
    setSourceId('');
    setDestinationId('');
    router.refresh();
  }

  return (
    <div className="space-y-5">
      <fieldset className="rounded-[var(--radius-lg)] border border-[var(--border)] p-4">
        <legend className="px-1 text-[13.5px] font-medium">The two accounts</legend>

        <div className="mt-2 grid gap-3 sm:grid-cols-2">
          <div>
            <Label htmlFor="source">Transfer from</Label>
            <Select
              id="source"
              value={sourceId}
              onChange={(event) => pick('source', event.target.value)}
            >
              <option value="">Choose…</option>
              {accounts.map((account) => (
                <option key={account.id} value={account.id}>
                  {account.email}
                </option>
              ))}
            </Select>
          </div>

          <div>
            <Label htmlFor="destination">Transfer to</Label>
            <Select
              id="destination"
              value={destinationId}
              onChange={(event) => pick('destination', event.target.value)}
            >
              <option value="">Choose…</option>
              {accounts.map((account) => (
                <option key={account.id} value={account.id}>
                  {account.email}
                </option>
              ))}
            </Select>
          </div>
        </div>

        {/* Said out loud rather than silently truncated: an account missing
            from the picker reads as an account that does not exist. */}
        {total > accounts.length ? (
          <p className="mt-2 text-[11.5px] text-[var(--warning)]">
            Newest {accounts.length} of {total} accounts. An account that is not listed cannot
            be transferred from this page yet.
          </p>
        ) : null}

        <div className="mt-3">
          <Button variant="primary" onClick={preview} loading={loading}>
            Preview transfer
          </Button>
        </div>
      </fieldset>

      {plan ? (
        <Preview
          plan={plan}
          acknowledged={acknowledged}
          onAcknowledge={setAcknowledged}
          onStart={() => setConfirming(true)}
        />
      ) : null}

      <FieldError>{error}</FieldError>

      {done ? <Receipt plan={done} /> : null}

      <ConfirmDialog
        open={confirming}
        title="Transfer this account"
        destructive
        busy={submitting}
        confirmLabel="Transfer everything"
        // Typing the address is the one check a misaimed click cannot pass, and
        // this is an operation with no undo.
        confirmWord={plan?.source.email}
        consequence={
          plan ? (
            <>
              Every workspace <strong>{plan.source.email}</strong> owns, and everything inside
              them, becomes <strong>{plan.destination.email}</strong>’s. This cannot be undone.
            </>
          ) : null
        }
        detail={
          plan ? (
            <>
              {plan.counts.workspaces} workspace{plan.counts.workspaces === 1 ? '' : 's'},{' '}
              {plan.counts.agents} agent{plan.counts.agents === 1 ? '' : 's'},{' '}
              {plan.counts.phone_numbers} phone number
              {plan.counts.phone_numbers === 1 ? '' : 's'} and {credits(plan.credits)} credits.
              Type the source address to confirm.
            </>
          ) : null
        }
        onConfirm={commit}
        onCancel={() => setConfirming(false)}
        error={error}
      />
    </div>
  );
}

function Preview({
  plan,
  acknowledged,
  onAcknowledge,
  onStart,
}: {
  plan: TransferPlan;
  acknowledged: boolean;
  onAcknowledge: (value: boolean) => void;
  onStart: () => void;
}) {
  const running = plan.counts.campaigns > 0;
  // The backend moves credits and writes the two ledger rows only when the
  // balance is above zero (a balance is never negative). A string test rather
  // than a parse, per the rule that this console never turns money into a
  // float: "0", "0.00" and "0.0000" are all nothing to move.
  const noCredits = /^0*(\.0*)?$/.test(plan.credits);

  return (
    <div className="rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--surface)] p-4">
      <p className="text-[13.5px] font-medium">What this transfer moves</p>
      <p className="mt-1 max-w-[80ch] text-[13px] text-[var(--text-muted)]">
        Transferring{' '}
        <strong className="text-[var(--text)]">
          {plan.counts.workspaces} workspace{plan.counts.workspaces === 1 ? '' : 's'}
        </strong>
        , {plan.counts.agents} agent{plan.counts.agents === 1 ? '' : 's'},{' '}
        {plan.counts.phone_numbers} phone number
        {plan.counts.phone_numbers === 1 ? '' : 's'} and{' '}
        <strong className="text-[var(--text)]">{credits(plan.credits)} credits</strong> from{' '}
        <strong className="text-[var(--text)]">{plan.source.email}</strong> to{' '}
        <strong className="text-[var(--text)]">{plan.destination.email}</strong>.
      </p>

      <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-1.5 text-[13px] sm:grid-cols-3">
        <Stat label="Workspaces">{plan.counts.workspaces}</Stat>
        <Stat label="Agents">{plan.counts.agents}</Stat>
        <Stat label="Phone numbers">{plan.counts.phone_numbers}</Stat>
        <Stat label="Campaigns">{plan.counts.campaigns}</Stat>
        <Stat label="Contacts">{plan.counts.contacts}</Stat>
        <Stat label="Credits">{credits(plan.credits)}</Stat>
      </dl>

      <ul className="mt-3 list-none space-y-1.5 text-[12.5px] text-[var(--text-muted)]">
        <li>
          <span className="font-medium text-[var(--text)]">Workspaces:</span>{' '}
          {plan.workspaces.map((workspace) => workspace.name).join(', ')}
        </li>
        <li>
          <span className="font-medium text-[var(--text)]">Other members stay.</span> Everyone
          but the source account keeps their seat and their role.{' '}
          {plan.destination.email} becomes an admin of each workspace.
        </li>
        <li>
          <span className="font-medium text-[var(--text)]">The ledger does not move.</span> Past
          charges stay on {plan.source.email}, where they were incurred.{' '}
          {noCredits
            ? 'The balance is zero, so no credits move and no ledger row is written on either account.'
            : 'One row on each account records the credits moving.'}
        </li>
        <li>
          {/* Stated because transferring a busy book onto an account allotted
              three lines is a real way to make a working customer stop. */}
          <span className="font-medium text-[var(--text)]">
            The call-line allotment does not move.
          </span>{' '}
          It belongs to the account, not the workspaces. Check{' '}
          <Link href="/concurrency" className="text-[var(--accent)] hover:underline">
            Concurrency
          </Link>{' '}
          for {plan.destination.email} before unpausing anything.
        </li>
        {plan.tiers_staying.length ? (
          <li className="text-[var(--warning)]">
            <span className="font-medium">
              {plan.tiers_staying.join(', ')} stay{plan.tiers_staying.length === 1 ? 's' : ''}{' '}
              behind.
            </span>{' '}
            {plan.destination.email} already holds{' '}
            {plan.tiers_staying.length === 1 ? 'that tier' : 'those tiers'} at{' '}
            {plan.tiers_staying.length === 1 ? 'its' : 'their'} own rate, which is kept.
          </li>
        ) : null}
        {plan.tiers_moving.length ? (
          <li>
            <span className="font-medium text-[var(--text)]">Tiers moving:</span>{' '}
            {plan.tiers_moving.join(', ')}, at the rates they carry.
          </li>
        ) : null}
      </ul>

      {running ? (
        <p className="mt-3 max-w-[80ch] text-[12.5px] text-[var(--warning)]">
          These workspaces hold {plan.counts.campaigns} campaign
          {plan.counts.campaigns === 1 ? '' : 's'}. Any that are running keep running, and from
          the moment this lands their calls are charged to {plan.destination.email}.
        </p>
      ) : null}

      <label className="mt-4 flex cursor-pointer items-start gap-2.5 text-[13px]">
        <input
          type="checkbox"
          checked={acknowledged}
          onChange={(event) => onAcknowledge(event.target.checked)}
          className="mt-0.5 accent-[var(--accent)]"
        />
        <span>
          I understand this transfers all workspaces, campaigns and credits, and cannot be
          undone.
        </span>
      </label>

      <div className="mt-3">
        <Button
          variant="danger"
          // `aria-disabled` with the reason beside it, not `disabled`: the
          // reason is the actionable part, and a disabled button leaves the tab
          // order so a screen-reader user never reaches it. The guard is in the
          // handler, which is where an inert control has to enforce itself.
          aria-disabled={!acknowledged}
          onClick={() => {
            if (acknowledged) onStart();
          }}
          className={acknowledged ? '' : 'cursor-not-allowed opacity-55'}
        >
          Transfer everything
        </Button>
        {!acknowledged ? (
          <span className="ml-2 text-[12.5px] text-[var(--text-muted)]">
            Tick the box above first.
          </span>
        ) : null}
      </div>
    </div>
  );
}

function Receipt({ plan }: { plan: TransferPlan }) {
  return (
    <div className="rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--surface)] p-4">
      <p role="status" className="text-[13.5px] font-medium text-[var(--success)]">
        Transferred {plan.counts.workspaces} workspace
        {plan.counts.workspaces === 1 ? '' : 's'} and {credits(plan.credits)} credits to{' '}
        {plan.destination.email}.
      </p>
      <p className="mt-1 max-w-[80ch] text-[12.5px] text-[var(--text-muted)]">
        {plan.source.email} still exists and can still sign in; it simply owns nothing now.
      </p>
      <div className="mt-3 flex gap-3 text-[13px]">
        <Link
          href={`/accounts/${plan.destination.id}`}
          className="text-[var(--accent)] hover:underline"
        >
          Open {plan.destination.email}
        </Link>
        <Link
          href={`/accounts/${plan.source.id}`}
          className="text-[var(--accent)] hover:underline"
        >
          Open {plan.source.email}
        </Link>
      </div>
    </div>
  );
}

function Stat({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-[12px] text-[var(--text-muted)]">{label}</dt>
      <dd className="mt-0.5 font-medium tabular-nums">{children}</dd>
    </div>
  );
}
