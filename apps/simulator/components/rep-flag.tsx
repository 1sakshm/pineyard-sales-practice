'use client';

import { Flag } from 'lucide-react';
import { useId, useState } from 'react';
import { Button } from './ui';
import { isApiError } from '@/lib/api-error';
import { flagErrorMessage } from '@/lib/messages';
import type { RepFlagInput, RepFlagReason } from '@/lib/types';

export const FLAG_REASONS: Array<{ value: RepFlagReason; label: string }> = [
  { value: 'AUDIO', label: 'Audio problems' },
  { value: 'BROKE_CHARACTER', label: 'The customer stopped acting like a customer' },
  { value: 'CUT_OFF', label: 'The call cut off early' },
  { value: 'OTHER', label: 'Something else' },
];

export const FLAG_NOTE_MAX = 300;

/**
 * "Something went wrong?" after a call. Tells the manager the call itself
 * misbehaved, so they look at it with that in mind. Says nothing back about
 * the call beyond "sent".
 */
export function RepFlag({
  alreadyFlagged,
  onSubmit,
}: {
  alreadyFlagged: boolean;
  onSubmit: (input: RepFlagInput) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [reasons, setReasons] = useState<RepFlagReason[]>([]);
  const [note, setNote] = useState('');
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(alreadyFlagged);
  const [error, setError] = useState<string | null>(null);
  const legendId = useId();
  const noteId = useId();
  const errorId = useId();

  if (sent) {
    return (
      <p role="status" className="mt-3 flex items-center gap-2 text-[13px] text-[var(--text-muted)]">
        <Flag aria-hidden className="h-3.5 w-3.5" />
        Thanks — your manager will see that something went wrong on this call.
      </p>
    );
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="mt-3 inline-flex min-h-11 items-center gap-1.5 text-[13px] text-[var(--text-muted)] underline-offset-2 hover:text-[var(--text)] hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] sm:min-h-0"
      >
        <Flag aria-hidden className="h-3.5 w-3.5" />
        Something went wrong?
      </button>
    );
  }

  const toggle = (value: RepFlagReason) =>
    setReasons((current) => (current.includes(value) ? current.filter((r) => r !== value) : [...current, value]));

  const submit = async () => {
    if (reasons.length === 0 || sending) return;
    setSending(true);
    setError(null);
    try {
      const trimmed = note.trim();
      await onSubmit({ reasons, ...(trimmed ? { note: trimmed.slice(0, FLAG_NOTE_MAX) } : {}) });
      setSent(true);
    } catch (err) {
      setError(flagErrorMessage(isApiError(err) ? err.code : 'UNKNOWN'));
    } finally {
      setSending(false);
    }
  };

  return (
    <fieldset className="mt-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg)] px-3 py-3" aria-describedby={error ? errorId : undefined}>
      <legend id={legendId} className="px-1 text-[13px] font-semibold">
        What went wrong?
      </legend>
      <div className="grid gap-1">
        {FLAG_REASONS.map((r) => (
          <label key={r.value} className="flex min-h-11 cursor-pointer items-center gap-2.5 text-[13.5px] sm:min-h-8">
            <input
              type="checkbox"
              checked={reasons.includes(r.value)}
              onChange={() => toggle(r.value)}
              className="h-4 w-4 accent-[var(--accent)]"
            />
            {r.label}
          </label>
        ))}
      </div>
      <label htmlFor={noteId} className="mt-2 block text-[12.5px] text-[var(--text-muted)]">
        Anything to add? (optional)
      </label>
      <textarea
        id={noteId}
        value={note}
        maxLength={FLAG_NOTE_MAX}
        onChange={(e) => setNote(e.target.value)}
        rows={2}
        className="mt-1 w-full rounded-[var(--radius)] border border-[var(--border-control)] bg-[var(--bg)] px-3 py-2 text-[13.5px] outline-none focus-visible:border-[var(--accent)] focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
      />
      <p className="text-right text-[11.5px] tabular-nums text-[var(--text-faint)]">
        {note.length}/{FLAG_NOTE_MAX}
      </p>
      {error ? (
        <p id={errorId} role="alert" className="mt-1 text-[13px] font-medium text-[var(--danger)]">
          {error}
        </p>
      ) : null}
      <div className="mt-2 flex flex-wrap gap-2">
        <Button variant="primary" onClick={() => void submit()} disabled={reasons.length === 0 || sending}>
          {sending ? 'Sending…' : 'Send to my manager'}
        </Button>
        <Button variant="ghost" onClick={() => setOpen(false)} disabled={sending}>
          Cancel
        </Button>
      </div>
    </fieldset>
  );
}
