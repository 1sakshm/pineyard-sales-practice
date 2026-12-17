'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { Button, FieldError, Input, Label, Textarea } from '@/components/ui/primitives';
import { credits, projectBalance } from '@/lib/format';
import { adjustCredits } from './actions';

/**
 * The one write in the console.
 *
 * Two steps on purpose. The form takes the amount and the reason; the confirm
 * step states the balance before and after in words, because "-1000" typed
 * into a field and "this account drops from 1,200 to 200" are read very
 * differently, and only the second is checkable at a glance.
 */
export function CreditForm({
  accountId,
  balance,
}: {
  accountId: string;
  balance: string;
}) {
  const router = useRouter();
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [reference, setReference] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const projected = projectBalance(balance, amount);

  function review(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setDone(null);

    if (!/^-?\d+(\.\d{1,4})?$/.test(amount.trim()) || Number(amount) === 0) {
      setError('Enter a non-zero amount, e.g. 25 or -0.5. At most 4 decimal places.');
      return;
    }
    if (!note.trim()) {
      setError('A note is required. Every correction has to say why.');
      return;
    }
    // Caught here as well as by the backend so the reader learns it before the
    // confirm step rather than after agreeing to it.
    if (projected !== null && projected.startsWith('-')) {
      setError(`That is more than the balance of ${credits(balance)}. A balance cannot go below zero.`);
      return;
    }

    setConfirming(true);
  }

  async function apply() {
    setSubmitting(true);
    setError(null);

    const result = await adjustCredits(accountId, {
      amount: amount.trim(),
      note: note.trim(),
      ...(reference.trim() ? { reference: reference.trim() } : {}),
    });

    setSubmitting(false);

    if (!result.ok) {
      setError(result.message);
      setConfirming(false);
      return;
    }

    setDone(result.message);
    setConfirming(false);
    setAmount('');
    setNote('');
    setReference('');
    // The balance and the ledger above this form are now stale.
    router.refresh();
  }

  if (confirming) {
    return (
      <div className="rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--surface)] p-4">
        <p className="text-[13.5px] font-medium">Confirm this adjustment</p>
        <dl className="mt-3 space-y-1.5 text-[13px]">
          <Row label="Balance before">{credits(balance)}</Row>
          <Row label={amount.startsWith('-') ? 'Deduct' : 'Grant'}>
            {credits(amount.replace(/^-/, ''))}
          </Row>
          <Row label="Balance after">
            <strong>{projected === null ? '—' : credits(projected)}</strong>
          </Row>
          <Row label="Note">{note}</Row>
          {reference.trim() ? <Row label="Reference">{reference}</Row> : null}
        </dl>

        <div className="mt-4 flex gap-2">
          <Button variant="primary" onClick={apply} loading={submitting}>
            Apply adjustment
          </Button>
          <Button onClick={() => setConfirming(false)} disabled={submitting}>
            Back
          </Button>
        </div>
      </div>
    );
  }

  return (
    <form
      onSubmit={review}
      className="rounded-[var(--radius-lg)] border border-[var(--border)] p-4"
    >
      <p className="text-[13.5px] font-medium">Adjust credits</p>
      <p className="mt-0.5 text-[12.5px] text-[var(--text-muted)]">
        A signed amount: <code>25</code> grants, <code>-25</code> deducts. Recorded in the ledger
        as an adjustment.
      </p>

      <div className="mt-3 grid gap-3 sm:grid-cols-[160px_1fr]">
        <div>
          <Label htmlFor="amount">Amount</Label>
          <Input
            id="amount"
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
            placeholder="25 or -25"
            inputMode="decimal"
          />
        </div>
        <div>
          <Label htmlFor="reference">Reference (optional)</Label>
          <Input
            id="reference"
            value={reference}
            onChange={(event) => setReference(event.target.value)}
            placeholder="Invoice or ticket"
          />
        </div>
      </div>

      <div className="mt-3">
        <Label htmlFor="note">Note</Label>
        <Textarea
          id="note"
          value={note}
          onChange={(event) => setNote(event.target.value)}
          rows={2}
          placeholder="Why this correction is being made"
        />
      </div>

      <FieldError>{error}</FieldError>
      {done ? (
        <p role="status" className="mt-1.5 text-[12.5px] text-[var(--success)]">
          {done}
        </p>
      ) : null}

      <Button type="submit" variant="primary" className="mt-3">
        Review
      </Button>
    </form>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-4">
      <dt className="text-[var(--text-muted)]">{label}</dt>
      <dd className="text-right tabular-nums">{children}</dd>
    </div>
  );
}
