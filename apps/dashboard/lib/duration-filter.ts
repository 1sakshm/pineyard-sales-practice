/**
 * The call-duration filter on Calls and Leads, as pure functions.
 *
 * Pure and in `lib/` for the reason `lib/analytics-range.ts` gives: two pages
 * share the rule, and one reachable only through a render grows a second copy.
 *
 * The URL holds whole seconds under `minDur` / `maxDur`, both inclusive; the
 * API takes the same numbers as `minDurationSecs` / `maxDurationSecs`. A
 * preset is only a name for a pair, so a hand-typed pair that happens to equal
 * one reads as that preset, and any other pair reads as Custom.
 */

export interface DurationRange {
  /** Whole seconds as typed into the URL, or '' for no bound. */
  min: string;
  max: string;
}

export const ANY_DURATION: DurationRange = { min: '', max: '' };

export const DURATION_PRESETS: { key: string; label: string; range: DurationRange }[] = [
  { key: 'under30', label: 'Under 30s', range: { min: '', max: '29' } },
  { key: '30', label: '30s or more', range: { min: '30', max: '' } },
  { key: '60', label: '1 min or more', range: { min: '60', max: '' } },
  { key: '120', label: '2 min or more', range: { min: '120', max: '' } },
  { key: '300', label: '5 min or more', range: { min: '300', max: '' } },
];

/** The API's own ceiling: a day. */
export const MAX_DURATION_SECS = 86_400;

/** A bound as the URL may carry it: whole seconds, or nothing. Anything else
 *  is dropped rather than sent, so a hand-edited link cannot strand the page
 *  on a 400 that no control on screen can clear. */
export function readBound(raw: string | null): string {
  const value = (raw ?? '').trim();
  if (!/^\d+$/.test(value)) return '';
  return Number(value) <= MAX_DURATION_SECS ? String(Number(value)) : '';
}

/** Both bounds from the URL, an inverted pair dropped whole for the same reason. */
export function readDurationRange(params: { get(key: string): string | null }): DurationRange {
  const min = readBound(params.get('minDur'));
  const max = readBound(params.get('maxDur'));
  if (min !== '' && max !== '' && Number(min) > Number(max)) return ANY_DURATION;
  return { min, max };
}

export function hasDuration(range: DurationRange): boolean {
  return range.min !== '' || range.max !== '';
}

/** The preset a range is, 'any', or 'custom'. */
export function presetKeyOf(range: DurationRange): string {
  if (!hasDuration(range)) return 'any';
  return DURATION_PRESETS.find((p) => p.range.min === range.min && p.range.max === range.max)?.key ?? 'custom';
}

/** The API's names for the bounds, set on a request's query. */
export function setDurationParams(search: URLSearchParams, range: DurationRange): void {
  if (range.min !== '') search.set('minDurationSecs', range.min);
  if (range.max !== '') search.set('maxDurationSecs', range.max);
}

/**
 * Typed custom bounds, checked: what the inputs hold → a range, or the reason
 * it is not one. Blank is no bound; the API's own rules are restated so the
 * refusal is a sentence beside the boxes rather than a 400 after the click.
 */
export function parseCustom(minText: string, maxText: string): { range: DurationRange } | { error: string } {
  const bound = (text: string): string | null | undefined => {
    const t = text.trim();
    if (t === '') return null;
    if (!/^\d+$/.test(t) || Number(t) > MAX_DURATION_SECS) return undefined;
    return String(Number(t));
  };
  const min = bound(minText);
  const max = bound(maxText);
  if (min === undefined || max === undefined) {
    return { error: `Use whole seconds, up to ${MAX_DURATION_SECS.toLocaleString('en-US')}.` };
  }
  if (min !== null && max !== null && Number(min) > Number(max)) {
    return { error: 'The minimum is longer than the maximum.' };
  }
  return { range: { min: min ?? '', max: max ?? '' } };
}

/** `90` → `1m 30s`, for the custom range's summary. */
export function formatSecs(secs: number): string {
  if (secs < 60) return `${secs}s`;
  const m = Math.floor(secs / 60);
  const s = secs % 60;
  return s ? `${m}m ${s}s` : `${m} min`;
}

/** A custom range in words, for the select's chosen option. */
export function describeRange(range: DurationRange): string {
  const { min, max } = range;
  if (min !== '' && max !== '') return `${formatSecs(Number(min))} – ${formatSecs(Number(max))}`;
  if (min !== '') return `${formatSecs(Number(min))} or more`;
  if (max !== '') return `${formatSecs(Number(max))} or less`;
  return 'Any length';
}
