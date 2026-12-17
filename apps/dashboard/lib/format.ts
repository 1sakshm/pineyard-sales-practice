/** Shared formatting for values that are frequently absent. */

const UNITS: Array<[limit: number, seconds: number, name: Intl.RelativeTimeFormatUnit]> = [
  [60, 1, 'second'],
  [3600, 60, 'minute'],
  [86400, 3600, 'hour'],
  [2592000, 86400, 'day'],
  [31536000, 2592000, 'month'],
  [Number.POSITIVE_INFINITY, 31536000, 'year'],
];

const relative = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });

/**
 * "4 minutes ago". Relative because the question these timestamps answer is
 * "is this stale?", which an absolute time makes the reader compute.
 */
export function relativeTime(iso: string): string {
  const at = new Date(iso).getTime();
  if (!Number.isFinite(at)) return iso;

  const elapsed = (Date.now() - at) / 1000;
  const magnitude = Math.abs(elapsed);

  for (const [limit, seconds, unit] of UNITS) {
    if (magnitude < limit) {
      return relative.format(-Math.round(elapsed / seconds), unit);
    }
  }

  return iso;
}

/** The exact value, for the tooltip behind the relative one. A timestamp the
 *  platform sent in a shape we cannot parse is echoed as-is: the literal
 *  string "Invalid Date" in a tooltip tells the reader nothing. */
export function absoluteTime(iso: string): string {
  const at = new Date(iso);
  return Number.isFinite(at.getTime()) ? at.toLocaleString() : iso;
}

export function fileSize(bytes: number | null): string {
  if (bytes === null || !Number.isFinite(bytes)) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * A number of seconds as `m:ss`, or `h:mm:ss` from an hour up.
 *
 * Null in, null out — the caller says "not recorded" rather than printing
 * `0:00`, which would claim a call was billed for nothing.
 *
 * An hour rolls over rather than counting on in minutes. "75:20" has to be
 * read twice before it means anything, and hour-long calls are exactly the
 * ones somebody goes looking for — on the calls page and in the billing
 * history, which must agree on what the same call is called. This is the one
 * duration formatter; `components/calls/format.ts` re-exports it.
 */
export function duration(secs: number | null): string | null {
  if (secs === null || !Number.isFinite(secs) || secs < 0) return null;

  const hours = Math.floor(secs / 3600);
  const minutes = Math.floor((secs % 3600) / 60);
  const rest = Math.floor(secs % 60);

  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}`;
  }

  return `${minutes}:${String(rest).padStart(2, '0')}`;
}

/**
 * What a call charge was for, in one phrase.
 *
 * `0:47 billed as 1:00` when the two differ — which is exactly the question a
 * billing increment prompts, answered before it is asked — and a single figure
 * when they agree, because a row reading "1:00 billed as 1:00" is noise that
 * trains the reader to skip the column. Null when there is nothing honest to
 * say, and the caller renders that as absent rather than as zero.
 */
export function billedDuration(
  durationSecs: number | null,
  billedSecs: number | null,
): string | null {
  const ran = duration(durationSecs);
  const billed = duration(billedSecs);

  if (billed === null) return ran;
  if (ran === null) return billed;

  return ran === billed ? ran : `${ran} billed as ${billed}`;
}

/** A calendar date in the reader's own zone — "3 Nov 2026" — for a column
 *  where the day matters and the minute does not. Unparseable input is echoed,
 *  like `absoluteTime`. */
export function localDate(iso: string): string {
  const at = new Date(iso);
  return Number.isFinite(at.getTime())
    ? at.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
    : iso;
}
