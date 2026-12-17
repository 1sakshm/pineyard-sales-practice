'use client';

import { useState } from 'react';
import { Button, FieldError, Input } from '@/components/ui/primitives';
import { setAccountConcurrency } from './actions';

/**
 * One account's line allotment, edited in place.
 *
 * The shape follows `/tiers`' price cell, and so does the reasoning: validate
 * in the browser as well as at the API, because the operator should learn that
 * `2.5` is not a number of phone lines before the round trip.
 *
 * **Clearing is its own button.** An empty submit is far too easy to do by
 * accident on a field somebody was only reading, and here the two blank-ish
 * outcomes mean opposite things — clearing returns the account to the platform
 * default, while saving `0` stops it dialing entirely. A single control that
 * did both depending on what the box contained would be one keystroke away
 * from silently restarting an account staff had halted.
 */

/** Whole, non-negative. Lines are counted, not measured. */
const WHOLE = /^\d+$/;

export function LimitCell({
  accountId,
  limit,
  resolved,
  defaultConcurrency,
}: {
  accountId: string;
  limit: number | null;
  resolved: number;
  defaultConcurrency: number;
}) {
  const [value, setValue] = useState(limit === null ? '' : String(limit));
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const dirty = value.trim() !== (limit === null ? '' : String(limit));

  async function save(next: number | null) {
    setSaving(true);
    setError(null);
    setNote(null);

    const result = await setAccountConcurrency(accountId, next);

    setSaving(false);
    if (result.ok) setNote(result.message);
    else setError(result.message);
  }

  function submit() {
    const trimmed = value.trim();

    if (trimmed === '') {
      // Never guessed at. Clearing has its own button precisely so that an
      // empty box cannot mean "restore the default" by accident.
      setError('Enter a number, or use Clear to fall back to the default.');
      return;
    }

    if (!WHOLE.test(trimmed)) {
      setError('Lines must be a whole number.');
      return;
    }

    void save(Number(trimmed));
  }

  return (
    <div className="min-w-[210px]">
      <div className="flex items-center gap-1.5">
        <Input
          value={value}
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') submit();
          }}
          inputMode="numeric"
          aria-label="Simultaneous calls"
          // The placeholder carries the fallback, because an empty money-ish
          // field is exactly where zero gets assumed.
          placeholder={`${defaultConcurrency} (default)`}
          className="w-[104px] tabular-nums"
        />
        <Button onClick={submit} disabled={!dirty || saving} loading={saving}>
          Save
        </Button>
        {limit !== null ? (
          <Button variant="secondary" onClick={() => void save(null)} disabled={saving}>
            Clear
          </Button>
        ) : null}
      </div>

      {/* Which of the two states this row is actually in. `null` and `0` both
          look like "nothing set" in a table and mean opposite things. */}
      <p className="mt-1 text-[12px] text-[var(--text-faint)]">
        {limit === null
          ? `Falling back to the default (${defaultConcurrency}).`
          : limit === 0
            ? 'Stopped — this account cannot place calls.'
            : `${resolved} line${resolved === 1 ? '' : 's'}, set for this account.`}
      </p>

      {error ? <FieldError>{error}</FieldError> : null}
      {note ? <p className="mt-1 text-[12px] text-[var(--success)]">{note}</p> : null}
    </div>
  );
}
