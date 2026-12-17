import type { CreditTransactionType } from '@/lib/types';
import { creditUnitsOrNull } from '@/lib/credits';

/**
 * What a ledger row is, as a label rather than a colour.
 *
 * The same rule `components/ui/status-pill.tsx` follows: the text always
 * carries the meaning and the tone only reinforces it, so somebody who cannot
 * separate the hues still reads "Rental" or "Credit added". An unrecognised
 * type renders humanised in neutral styling instead of being forced into a
 * known bucket — a badge that guesses misreports the row it labels.
 */

const TONES = {
  /** Money arriving. */
  positive: 'border-[var(--success)] text-[var(--success)]',
  /** Money leaving. */
  charge: 'border-[var(--border-strong)] text-[var(--text)]',
  /** Zero-amount markers: something happened, nothing moved. */
  muted: 'border-[var(--border-strong)] text-[var(--text-muted)]',
} as const;

const KNOWN: Record<string, { label: string; tone: keyof typeof TONES }> = {
  DID_PURCHASE: { label: 'Number rented', tone: 'charge' },
  DID_RENEWAL: { label: 'Monthly renewal', tone: 'charge' },
  DID_RELEASE: { label: 'Number returned', tone: 'muted' },
  // "Reclaimed", not "released": the workspace did not choose this one, and a
  // word that suggests they did would misdescribe the row on the page where
  // somebody is working out why a number stopped ringing.
  DID_RELEASE_NONPAYMENT: { label: 'Number reclaimed', tone: 'muted' },
  // Deliberately absent from this table: `ADJUSTMENT` is decided from the
  // amount, below. Nothing constrains a staff adjustment's sign — the grant
  // endpoint takes a signed delta — so a fixed green "Credit adjustment" put a
  // badge saying money arrived next to an amount saying it left, which is the
  // one thing this file's own rule forbids.
};

/**
 * `ADJUSTMENT` labelled and coloured by its direction.
 *
 * Read off the amount, which is the only thing that knows it. `null` — an
 * amount we could not parse — stays neutral and generic rather than picking a
 * direction; a badge that guesses misreports the row it labels.
 */
function adjustment(amount: string | undefined): { label: string; tone: keyof typeof TONES } {
  const units = amount === undefined ? null : creditUnitsOrNull(amount);

  if (units === null || units === ZERO) return { label: 'Credit adjustment', tone: 'muted' };

  return units < ZERO
    ? { label: 'Credit removed', tone: 'charge' }
    : { label: 'Credit added', tone: 'positive' };
}

/** See `lib/credits.ts` — the `0n` literal is a compile error at this target. */
const ZERO = BigInt(0);

function humanise(type: string): string {
  return type
    .replace(/[_-]+/g, ' ')
    .toLowerCase()
    .trim()
    .replace(/^./, (c) => c.toUpperCase());
}

export function TypeBadge({
  type,
  amount,
}: {
  type: CreditTransactionType | string;
  /** The row's amount, as it arrived. Only `ADJUSTMENT` needs it. */
  amount?: string;
}) {
  const known = type === 'ADJUSTMENT' ? adjustment(amount) : KNOWN[type];
  const label = known?.label ?? humanise(type);
  const tone = known?.tone ?? 'muted';

  return (
    <span
      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[12px] font-medium whitespace-nowrap ${TONES[tone]}`}
    >
      {label}
    </span>
  );
}
