/**
 * Credit amounts, as the backend sends them.
 *
 * Every credit value crossing the API is a decimal string, and it stays one
 * here. The backend holds these as BigInt with a 10000x multiplier so that a
 * hundredth of a credit survives; `Number('0.07') * 10000` is
 * 699.9999999999999, and a balance large enough loses its low digits outright.
 * Parsing one into a JavaScript number to compare, add or print it would undo
 * the whole chain on the one kind of value where being off is a billing
 * dispute.
 *
 * So: comparison happens in `bigint`, and formatting is string surgery. No
 * function in this file calls `Number`, `parseFloat` or `toLocaleString` on an
 * amount, and none should be added that does.
 */

/** Decimal places the internal multiplier can hold. */
const SCALE = 4;

/**
 * `BigInt(0)` rather than the `0n` literal: this project targets ES2017, where
 * the literal is a compile error while the constructor is not. Bumping the
 * target to get one character is a repo-wide change to what Next compiles, for
 * every file, and this slice is not the place to make it.
 */
const ZERO = BigInt(0);

/**
 * A decimal string to internal integer units, or `null` if it is not one.
 *
 * `null` rather than zero. Zero is a real amount, and the difference matters in
 * the direction that costs money: `available-tab.tsx` compares a balance
 * against a price to decide whether to warn that a rental is unaffordable, and
 * a price that silently became zero is a price nothing can be short of — so a
 * malformed value suppressed exactly the warning it should have triggered.
 * Callers decide what an unreadable amount means for them; this does not
 * decide it for them by picking the most reassuring number.
 */
export function creditUnitsOrNull(amount: string): bigint | null {
  const match = /^(-?)(\d+)(?:\.(\d*))?$/.exec(amount.trim());
  if (!match) return null;

  const [, sign, whole = '0', fraction = ''] = match;
  const value = BigInt(whole + fraction.padEnd(SCALE, '0').slice(0, SCALE));

  return sign === '-' ? -value : value;
}

/**
 * The same, treating an unreadable amount as zero.
 *
 * For the callers where zero is the harmless answer — deciding a badge's
 * colour, deciding whether to print a sign. Never for a comparison that gates
 * a warning; use `creditUnitsOrNull` there.
 */
export function creditUnits(amount: string): bigint {
  return creditUnitsOrNull(amount) ?? ZERO;
}

/**
 * Negative when `a` is worth less than `b`, zero when they are equal, and
 * `null` when either side is not a readable amount.
 *
 * The `null` is the point: a comparison against a value nobody can read has no
 * answer, and returning one would make the caller act on it. Callers must
 * handle it rather than let `< 0` quietly be false.
 */
export function compareCredits(a: string, b: string): number | null {
  const left = creditUnitsOrNull(a);
  const right = creditUnitsOrNull(b);

  if (left === null || right === null) return null;
  if (left < right) return -1;
  return left > right ? 1 : 0;
}

/**
 * Digit-grouped for reading, with the fraction exactly as it arrived.
 *
 * The fraction is passed through rather than padded or rounded: the backend
 * already trimmed its trailing zeros, so "500" means 500 and "0.07" means 0.07,
 * and re-formatting either would be this file deciding how precise a number is.
 */
export function formatCredits(amount: string): string {
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(amount.trim());
  // Not a shape we recognise — echo it rather than printing a confident zero.
  if (!match) return amount;

  const [, sign, whole = '0', fraction] = match;
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');

  return `${sign}${grouped}${fraction ? `.${fraction}` : ''}`;
}

/**
 * The amount with its direction in the text.
 *
 * The sign is part of the string because colour must never be the only thing
 * carrying a meaning — the same rule `components/ui/status-pill.tsx` follows.
 * A minus sign proper (U+2212) rather than a hyphen: it aligns with the digits
 * and is not read aloud as "dash".
 *
 * Zero gets no sign. The release markers are genuinely zero-amount rows, and
 * "+0" would read as a very small credit.
 */
export function signedCredits(amount: string): string {
  const formatted = formatCredits(amount);

  // The sign is read off the string, not off the truncated units. An amount
  // smaller than the multiplier holds — `-0.00001` — truncates to zero units,
  // and testing those would take the unsigned path and emit an ASCII hyphen
  // with no sign handling at all: the one case where colour would be the only
  // signal that money left.
  if (/^-/.test(formatted)) return formatted.replace(/^-/, '−');

  const units = creditUnitsOrNull(amount);

  // Zero gets no sign, and neither does something we could not read — "+" on a
  // value we did not parse is a claim about its direction.
  if (units === null || units === ZERO) return formatted;

  return `+${formatted}`;
}

/**
 * The sum of several amounts, as a decimal string in the backend's own shape
 * (no trailing fractional zeros), or `null` when any of them is unreadable.
 *
 * For the bulk rent and release dialogs, which total a selection's prices.
 * Added in `bigint` for the reason this file exists; `null` rather than a
 * partial sum, because a total that silently skipped one price is a total
 * nothing can be short of — the same direction `creditUnitsOrNull` guards.
 */
export function sumCredits(amounts: string[]): string | null {
  let total = ZERO;
  for (const amount of amounts) {
    const units = creditUnitsOrNull(amount);
    if (units === null) return null;
    total += units;
  }

  const negative = total < ZERO;
  const digits = (negative ? -total : total).toString().padStart(SCALE + 1, '0');
  const whole = digits.slice(0, -SCALE);
  const fraction = digits.slice(-SCALE).replace(/0+$/, '');

  return `${negative ? '-' : ''}${whole}${fraction ? `.${fraction}` : ''}`;
}
