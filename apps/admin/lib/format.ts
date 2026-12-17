/** Formatting for values a console reads at a glance. */

/**
 * A date, absolute, in UTC. Relative times ("4 days ago") suit a staleness
 * question; an operations record answers "when", and the reader may be
 * comparing it to something written down elsewhere.
 *
 * The zone is pinned rather than left to the machine because this console
 * renders the same instant on both sides of the wire: a server component runs
 * in the container's zone (UTC on Render) and a client component in the
 * browser's, so an unpinned timestamp makes two panels state different times
 * for one event — and React logs a hydration mismatch for the pair that render
 * in one page. A surface showing a UTC timestamp says so beside it; the super
 * admin activity table names it in the column header.
 *
 * Assembled by hand rather than through `toLocaleString`, and that is the
 * hydration fix, not a style choice. Pinning the zone was not enough: the
 * *locale* was still the machine's, so a server in one locale and a browser in
 * another spelt the same instant differently — and even in one locale, Node's
 * ICU puts a narrow no-break space before "AM" where Chrome puts a plain one.
 * Either difference in a client component's text is a hydration mismatch
 * (the staff console's Sales Practice section logged one on every load). A
 * fixed 24-hour `Sep 10, 2026, 20:30` reads the same on every runtime.
 */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function date(iso: string | null): string | null {
  if (!iso) return null;

  const at = new Date(iso);
  if (!Number.isFinite(at.getTime())) return iso;

  const two = (n: number) => String(n).padStart(2, '0');

  return `${MONTHS[at.getUTCMonth()]} ${two(at.getUTCDate())}, ${at.getUTCFullYear()}, ${two(
    at.getUTCHours(),
  )}:${two(at.getUTCMinutes())}`;
}

/** A time of day in UTC, `20:30:05` — for "updated at" notes on polled data. */
export function clock(at: Date): string {
  const two = (n: number) => String(n).padStart(2, '0');
  return `${two(at.getUTCHours())}:${two(at.getUTCMinutes())}:${two(at.getUTCSeconds())}`;
}

/**
 * A credit amount, grouped for reading.
 *
 * The string arrives exact from the backend and is formatted, never
 * recomputed: parsing it into a float to add a thousands separator would
 * reintroduce the rounding the whole credit system exists to avoid.
 */
export function credits(value: string): string {
  const negative = value.startsWith('-');
  const [whole = '0', fraction] = (negative ? value.slice(1) : value).split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');

  return `${negative ? '-' : ''}${grouped}${fraction ? `.${fraction}` : ''}`;
}

/**
 * A number of seconds as `m:ss`.
 *
 * Null in, null out — the caller renders that as "not recorded" rather than as
 * `0:00`. A charge settled before billing increments existed has no billed
 * figure, and `0:00` would claim it was billed for nothing.
 */
export function duration(secs: number | null): string | null {
  if (secs === null || !Number.isFinite(secs) || secs < 0) return null;

  const whole = Math.floor(secs);

  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

/**
 * What a charge was for, in one phrase.
 *
 * `0:47 billed as 1:00` when the two differ, and a single figure when they
 * agree — a row reading "1:00 billed as 1:00" is noise that trains the reader
 * to skip the column, which is the column's whole job. Null when there is
 * nothing honest to say.
 */
export function billedDuration(
  durationSecs: number | null,
  billedSecs: number | null,
): string | null {
  const ran = duration(durationSecs);
  const billed = duration(billedSecs);

  // The billed figure was never recorded. Saying the call's length alone would
  // invite the reader to assume it was also what they paid for.
  if (billed === null) return ran;
  if (ran === null) return billed;

  return ran === billed ? ran : `${ran} billed as ${billed}`;
}

/** Signed, so a grant and a deduction are told apart without reading the sign
 *  character alone. */
export function signedCredits(value: string): string {
  return value.startsWith('-') ? credits(value) : `+${credits(value)}`;
}

/**
 * The balance an adjustment would leave.
 *
 * Exact decimal arithmetic on the scaled integers, never floats: `1200.05 -
 * 0.1` in binary floating point is not the number the backend will store, and
 * a confirm step that promises a balance the write does not produce is worse
 * than one that promises nothing. Returns null when either value cannot be
 * read, and the caller shows that as an em dash rather than as zero.
 */
export function projectBalance(balance: string, amount: string): string | null {
  const before = scale(balance);
  const delta = scale(amount);
  if (before === null || delta === null) return null;

  const after = before + delta;
  const negative = after < 0n;
  const magnitude = negative ? -after : after;
  const fraction = (magnitude % 10000n).toString().padStart(4, '0').replace(/0+$/, '');

  return `${negative ? '-' : ''}${magnitude / 10000n}${fraction ? `.${fraction}` : ''}`;
}

/** A decimal string to the backend's internal units (10000x). */
function scale(value: string): bigint | null {
  const match = /^(-?)(\d+)(?:\.(\d{1,4}))?$/.exec(value.trim());
  if (!match) return null;

  const [, sign, whole, fraction = ''] = match;
  const magnitude = BigInt(whole + fraction.padEnd(4, '0'));

  return sign === '-' ? -magnitude : magnitude;
}

/**
 * A rupee amount for the wallet page. Indian grouping (₹4,00,000), paise
 * only when the value has them. Numbers here come from the platform as whole
 * rupees or a balance with paise; there is no ledger arithmetic on them.
 */
export function rupees(value: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(value);
}
