'use client';

import { useState } from 'react';
import { Button, FieldError, Input, Select, Value } from '@/components/ui/primitives';
import type { AccountTiers, TierRow } from '@/lib/types';
import { setAccountTiers } from './actions';

/**
 * Which tiers this account holds, and what it pays for each.
 *
 * **One form, one Save, whole-set replace** — matching the API's `PUT`. Rows
 * are added and removed locally and the whole set goes in one request, so the
 * operator's intention ("this is the plan") is what the backend receives. Per-
 * row endpoints would make a single edit three requests that can half-land.
 *
 * Two things are stated rather than left to be inferred:
 *
 * - **An empty set is not "no plan"** — it means the account falls back to the
 *   platform default, and the form names which tier that is. With no default
 *   set it says so instead, because that account is then offered no tiered
 *   voice at all.
 * - **A blank price is the list price**, not free. The placeholder says so on
 *   every row, since an empty money field is exactly where zero gets assumed.
 * - **A blank increment is the tier's**, which may itself be per second. Same
 *   convention, same reason, and the placeholder names the value it falls back
 *   to rather than describing the convention in a paragraph above the rows.
 */

const AMOUNT = /^\d+(\.\d{1,4})?$/;
/** A whole number of seconds, 1-600 — the backend's own range, refused rather
 *  than rounded, because this decides what the account is charged. */
const WHOLE = /^\d+$/;
const INCREMENT_MIN = 1;
const INCREMENT_MAX = 600;

/** How an increment reads to a person. Never a bare number and never blank:
 *  per-second billing is a setting, not an absence. */
const incrementLabel = (secs: number | null): string =>
  secs === null || secs === 1 ? 'per second' : `${secs}-second steps`;

interface Row {
  tierId: string;
  price: string;
  increment: string;
}

export function TiersForm({
  accountId,
  current,
  catalogue,
}: {
  accountId: string;
  current: AccountTiers;
  /** The catalogue to pick from. Retired tiers are not offered — the API
   *  refuses them, and offering a choice the backend will reject wastes a
   *  round trip to teach the operator a rule the form already knows. */
  catalogue: TierRow[];
}) {
  const [rows, setRows] = useState<Row[]>(
    current.tiers.map((tier) => ({
      tierId: tier.tier_id,
      price: tier.price_credits_per_min ?? '',
      increment:
        tier.billing_increment_secs === null ? '' : String(tier.billing_increment_secs),
    })),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const assignable = catalogue.filter((tier) => tier.status === 'ACTIVE');
  const taken = new Set(rows.map((row) => row.tierId));
  const available = assignable.filter((tier) => !taken.has(tier.id));
  const byId = new Map(catalogue.map((tier) => [tier.id, tier]));
  // What each row's blank increment falls back to. Read from the assignment
  // the API returned rather than from the catalogue, so a tier that has since
  // been retired still names the increment this account is actually billed in.
  const fallbackIncrement = new Map(
    current.tiers.map((tier) => [tier.tier_id, tier.default_billing_increment_secs]),
  );

  function update(index: number, next: Partial<Row>) {
    setRows((previous) =>
      previous.map((row, i) => (i === index ? { ...row, ...next } : row)),
    );
    setError(null);
    setNote(null);
  }

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setNote(null);

    const bad = rows.find((row) => row.price.trim() !== '' && !AMOUNT.test(row.price.trim()));
    if (bad) {
      setError('Rates are amounts like 1.5 — no sign, at most four decimal places.');
      return;
    }

    // Refused, never rounded. Quietly turning 1.5 into 2 would bill this
    // account in an increment nobody chose.
    const badIncrement = rows.find((row) => {
      const value = row.increment.trim();
      if (value === '') return false;
      if (!WHOLE.test(value)) return true;

      const seconds = Number(value);

      return seconds < INCREMENT_MIN || seconds > INCREMENT_MAX;
    });
    if (badIncrement) {
      setError(
        `Increments are whole seconds between ${INCREMENT_MIN} and ${INCREMENT_MAX} — leave one blank for the tier's own.`,
      );
      return;
    }

    setSaving(true);
    const result = await setAccountTiers(
      accountId,
      rows.map((row) => ({
        tierId: row.tierId,
        // Blank means "use the list price", which the API reads as null.
        priceCreditsPerMin: row.price.trim() === '' ? null : row.price.trim(),
        // Same convention one column across. A deliberate 1 is per-second
        // billing on a tier that pulses, and reaches the API as 1.
        billingIncrementSecs:
          row.increment.trim() === '' ? null : Number(row.increment.trim()),
      })),
    );
    setSaving(false);

    if (result.ok) setNote(result.message);
    else setError(result.message);
  }

  return (
    <form onSubmit={onSubmit} className="rounded-[var(--radius-lg)] border border-[var(--border)] p-4">
      <h3 className="text-[13.5px] font-medium">Tiers</h3>
      <p className="mt-1 max-w-[70ch] text-[12.5px] text-[var(--text-muted)]">
        What this account may use, what it pays per minute, and the increment its calls are
        billed in. Leave either blank to use the tier&rsquo;s own — a blank rate is the list
        price, never free, and a blank increment is the tier&rsquo;s, which may be per second.
      </p>

      {rows.length === 0 ? (
        <p className="mt-3 max-w-[70ch] text-[13px] text-[var(--text-muted)]">
          {current.default_tier ? (
            <>
              No tiers assigned, so this account falls back to the default —{' '}
              <strong className="font-medium text-[var(--text)]">
                {current.default_tier.name}
              </strong>{' '}
              at{' '}
              <Value>{current.default_tier.rate_credits_per_min}</Value>{' '}
              credits per minute, billed in{' '}
              {incrementLabel(current.default_tier.billing_increment_secs)}.
            </>
          ) : (
            /* Not a cosmetic gap. With no default and no assignment, the voice
               picker offers this account nothing tiered at all. */
            <span className="text-[var(--warning)]">
              No tiers assigned and no default tier is set, so this account is offered no
              tiered voices at all.
            </span>
          )}
        </p>
      ) : (
        <ul className="mt-3 flex flex-col gap-2">
          {rows.map((row, index) => {
            const tier = byId.get(row.tierId);

            return (
              <li key={row.tierId} className="flex flex-wrap items-center gap-2">
                <span className="min-w-[160px] text-[13px]">
                  {tier?.name ?? row.tierId}
                  {tier?.status === 'REMOVED' ? (
                    <span className="ml-2 text-[12px] text-[var(--text-muted)]">
                      No longer offered
                    </span>
                  ) : null}
                </span>

                <Input
                  aria-label={`Rate for ${tier?.name ?? row.tierId}, credits per minute`}
                  value={row.price}
                  inputMode="decimal"
                  placeholder={
                    tier?.default_price_credits_per_min
                      ? `List price ${tier.default_price_credits_per_min}`
                      : 'List price (none set)'
                  }
                  onChange={(event) => update(index, { price: event.target.value })}
                  className="h-8 max-w-[190px] text-right tabular-nums"
                />

                <Input
                  aria-label={`Billing increment for ${tier?.name ?? row.tierId}, seconds`}
                  value={row.increment}
                  inputMode="numeric"
                  placeholder={`Tier default: ${incrementLabel(
                    // `.has`, not `??`: a null in the assignment is a real
                    // answer — the tier bills per second — and must not fall
                    // through to the catalogue.
                    fallbackIncrement.has(row.tierId)
                      ? (fallbackIncrement.get(row.tierId) ?? null)
                      : (tier?.billing_increment_secs ?? null),
                  )}`}
                  onChange={(event) => update(index, { increment: event.target.value })}
                  className="h-8 max-w-[190px] text-right tabular-nums"
                />

                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => {
                    setRows((previous) => previous.filter((_, i) => i !== index));
                    setError(null);
                    setNote(null);
                  }}
                >
                  Remove
                </Button>
              </li>
            );
          })}
        </ul>
      )}

      {available.length > 0 ? (
        <div className="mt-3 max-w-[260px]">
          <Select
            aria-label="Add a tier"
            value=""
            onChange={(event) => {
              if (!event.target.value) return;
              setRows((previous) => [
                ...previous,
                { tierId: event.target.value, price: '', increment: '' },
              ]);
              setError(null);
              setNote(null);
            }}
          >
            <option value="">Add a tier…</option>
            {available.map((tier) => (
              <option key={tier.id} value={tier.id}>
                {tier.name}
              </option>
            ))}
          </Select>
        </div>
      ) : null}

      <div className="mt-3 flex items-center gap-3">
        <Button type="submit" variant="primary" loading={saving}>
          Save tiers
        </Button>
        {note ? (
          <p role="status" className="text-[12.5px] text-[var(--text-muted)]">
            {note}
          </p>
        ) : null}
      </div>

      <FieldError>{error}</FieldError>
    </form>
  );
}
