'use client';

import { useState } from 'react';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { Button, FieldError, Input } from '@/components/ui/primitives';
import { setTierPrice } from './actions';

/**
 * A tier's list price, edited in place.
 *
 * Validated here as well as by the API, because the operator should learn that
 * "1.5.2" is not an amount before the round trip rather than after it — and
 * because the one thing this field must never do is submit something the
 * backend will read as a different number than the one on screen.
 *
 * **Clearing is not an edit, it is a withdrawal**: an unpriced tier has no
 * resolvable rate and cannot be used at all, by anybody, and it is not free —
 * it is off. So Clear is a separate button and goes through a dialog naming the
 * tier, rather than being an empty box somebody saved on a field they were only
 * reading.
 */

/** The same shape `toInternalCredits` accepts: no sign, no exponent, at most
 *  four decimal places. Rejecting here keeps a typo out of a price. */
const AMOUNT = /^\d+(\.\d{1,4})?$/;

export function PriceCell({
  tierId,
  tierName,
  price,
  accountCount,
}: {
  tierId: string;
  tierName: string;
  price: string | null;
  accountCount: number;
}) {
  const [value, setValue] = useState(price ?? '');
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [clearing, setClearing] = useState(false);

  const dirty = value.trim() !== (price ?? '');

  async function save(next: string | null) {
    setSaving(true);
    setError(null);
    setNote(null);

    const result = await setTierPrice(tierId, next);

    setSaving(false);
    if (result.ok) {
      setNote(result.message);
      setClearing(false);
      if (next === null) setValue('');
    } else {
      setError(result.message);
    }
  }

  function onSubmit(event: React.FormEvent) {
    event.preventDefault();

    // The dialog renders inside this form. While it is open, nothing may reach
    // save-the-edited-price — least of all a keypress meant for the dialog.
    if (clearing) return;

    const trimmed = value.trim();
    if (!AMOUNT.test(trimmed)) {
      setError('Enter an amount like 1.5 — no sign, at most four decimal places.');
      return;
    }

    void save(trimmed);
  }

  return (
    <form onSubmit={onSubmit} className="min-w-[210px]">
      <div className="flex items-center gap-1.5">
        <Input
          aria-label={`List price for ${tierName}, credits per minute`}
          value={value}
          inputMode="decimal"
          placeholder="Not set"
          disabled={saving}
          onChange={(event) => {
            setValue(event.target.value);
            setError(null);
            setNote(null);
          }}
          className="h-[30px] max-w-[110px] text-right tabular-nums"
        />
        <Button
          type="submit"
          size="sm"
          variant="secondary"
          loading={saving && !clearing}
          disabled={!dirty}
        >
          Save
        </Button>
        {price === null ? null : (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={saving}
            onClick={() => setClearing(true)}
          >
            Clear
          </Button>
        )}
      </div>

      {/* Said before the click, not discovered after it. A tier rate is a
          standing rate, so editing this moves every account on the tier that
          has no price of its own. */}
      {dirty && accountCount > 0 ? (
        <p className="mt-1.5 text-[12px] text-[var(--warning)]">
          Changes the rate for {accountCount} account{accountCount === 1 ? '' : 's'} on this
          tier without a price of their own.
        </p>
      ) : null}

      <FieldError>{error}</FieldError>
      {note ? <p className="mt-1.5 text-[12px] text-[var(--text-muted)]">{note}</p> : null}

      <ConfirmDialog
        open={clearing}
        title="Take this tier out of service?"
        destructive
        busy={saving}
        confirmWord={tierName}
        confirmLabel="Clear the price"
        error={error}
        consequence={
          <>
            <strong className="text-[var(--text)]">{tierName}</strong> loses its list price. An
            unpriced tier has no rate anyone can resolve, so it cannot be used at all — it is
            not free, it is off.
          </>
        }
        detail={
          accountCount > 0 ? (
            <p className="rounded-[var(--radius)] border border-[var(--warning)]/30 bg-[var(--warning-soft)] px-3 py-2 text-[12.5px] text-[var(--warning)]">
              {accountCount} account{accountCount === 1 ? '' : 's'} hold this tier. Any of them
              without a rate of its own stops being offered these voices.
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
