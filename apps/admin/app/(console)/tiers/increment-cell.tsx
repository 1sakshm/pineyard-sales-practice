'use client';

import { useState } from 'react';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Button, FieldError, Input } from '@/components/ui/primitives';
import { setTierIncrement } from './actions';

/**
 * A tier's billing increment, edited in place.
 *
 * A call's duration is rounded **up** to this many seconds before it is
 * priced, so a 47-second call on a 60 bills a full minute. That is the whole
 * feature, and it is why this field sits beside the list price rather than
 * somewhere else: the two together are what a minute actually costs, and a
 * rate read without the increment beside it describes a bill nobody receives.
 *
 * **Per-second billing is a setting, not an absence.** An unset increment is
 * per-second — the increment of one — and this cell says so in words. A blank
 * box in a billing column reads as a rendering fault, and the operator would
 * be left to guess whether the tier is unconfigured or simply not pulsed.
 *
 * Validated here as well as by the API, because the operator should learn that
 * `1.5` is not a number of seconds before the round trip rather than after it.
 * **Refused, never rounded**: quietly turning 1.5 into 2 would set an increment
 * nobody chose, and this field decides what customers are charged.
 */

/** A whole number of seconds, 1 to 600 — the backend's own range. Ten minutes
 *  is the ceiling: an increment longer than most calls turns a rate per minute
 *  into a flat fee while still being labelled a rate. */
const WHOLE = /^\d+$/;
const MIN = 1;
const MAX = 600;

export function IncrementCell({
  tierId,
  tierName,
  increment,
  accountCount,
}: {
  tierId: string;
  tierName: string;
  /** `null` is per-second billing. */
  increment: number | null;
  accountCount: number;
}) {
  const [value, setValue] = useState(increment === null ? '' : String(increment));
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [clearing, setClearing] = useState(false);

  const dirty = value.trim() !== (increment === null ? '' : String(increment));

  async function save(next: number | null) {
    setSaving(true);
    setError(null);
    setNote(null);

    const result = await setTierIncrement(tierId, next);

    setSaving(false);
    if (result.ok) {
      setNote(result.message);
      if (next === null) {
        setValue('');
        setClearing(false);
      }
    } else {
      setError(result.message);
    }
  }

  function onSubmit(event: React.FormEvent) {
    event.preventDefault();

    const trimmed = value.trim();

    // An empty box is not a clear. Clearing is its own control below, so that
    // a field somebody was only reading cannot be saved into a pricing change.
    if (trimmed === '') {
      setError('Enter a whole number of seconds, or use “Per second”.');
      return;
    }

    if (!WHOLE.test(trimmed)) {
      setError('Enter a whole number of seconds, like 30 — no decimals, no sign.');
      return;
    }

    const seconds = Number(trimmed);
    if (seconds < MIN || seconds > MAX) {
      setError(`An increment is between ${MIN} and ${MAX} seconds.`);
      return;
    }

    void save(seconds);
  }

  return (
    <form onSubmit={onSubmit} className="min-w-[230px]">
      <div className="flex items-center gap-1.5">
        <Input
          aria-label={`Billing increment for ${tierName}, seconds`}
          value={value}
          inputMode="numeric"
          placeholder="Per second"
          disabled={saving}
          onChange={(event) => {
            setValue(event.target.value);
            setError(null);
            setNote(null);
          }}
          className="h-[30px] max-w-[104px] text-right tabular-nums"
        />
        <Button type="submit" size="sm" variant="secondary" loading={saving} disabled={!dirty}>
          Save
        </Button>
        {increment === null ? null : (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={saving}
            onClick={() => setClearing(true)}
          >
            Per second
          </Button>
        )}
      </div>

      {/* Words, and only when there is nothing in the box. The state a reader
          is most likely to misread is the empty one. */}
      {increment === null && !dirty ? (
        <p className="mt-1 text-[12px] text-[var(--text-muted)]">
          Billed per second — no rounding.
        </p>
      ) : null}

      {/* Said before the click, not discovered after it. A tier's increment is
          a standing setting, so editing it moves every account on the tier
          that has no increment of its own. */}
      {dirty && accountCount > 0 ? (
        <p className="mt-1.5 text-[12px] text-[var(--warning)]">
          Changes how {accountCount} account{accountCount === 1 ? '' : 's'} on this tier
          {accountCount === 1 ? ' is' : ' are'} billed, unless they have an increment of
          their own.
        </p>
      ) : null}

      <FieldError>{error}</FieldError>
      {note ? <p className="mt-1.5 text-[12px] text-[var(--text-muted)]">{note}</p> : null}

      {/* The one-click path gets the same consequence-before-the-click as the
          typed path: clearing is a single click on a standing billing setting,
          so the accounts it moves are named in a dialog rather than discovered
          on their next invoice. No typed word — undoing this is typing the old
          number back in, which "clear the price" cannot say of itself. */}
      <ConfirmDialog
        open={clearing}
        title="Bill this tier per second?"
        busy={saving}
        confirmLabel="Bill per second"
        error={error}
        consequence={
          <>
            <strong className="text-[var(--text)]">{tierName}</strong> stops rounding calls up —
            every call is billed for exactly the seconds it lasted.
          </>
        }
        detail={
          accountCount > 0 ? (
            <p className="rounded-[var(--radius)] border border-[var(--warning)]/30 bg-[var(--warning-soft)] px-3 py-2 text-[12.5px] text-[var(--warning)]">
              Changes how {accountCount} account{accountCount === 1 ? '' : 's'} on this tier
              {accountCount === 1 ? ' is' : ' are'} billed, unless they have an increment of
              their own.
            </p>
          ) : null
        }
        onCancel={() => {
          if (saving) return;
          setClearing(false);
          setError(null);
        }}
        onConfirm={() => void save(null)}
      />
    </form>
  );
}
