import { foldTierName } from '@/lib/campaigns/tiers';
import type { Campaign, InsightConfig, LeadFieldName } from '@/lib/types';

/**
 * The Insights settings panel's model: what it edits, what it sends, and the
 * rules it checks before sending.
 *
 * The limits are the backend's `insightConfigSchema`, restated so a mistake is
 * caught beside the control rather than as a 400 after the round trip. They
 * are asserted in both places against the same numbers; a drift shows up as a
 * refusal this panel did not predict, which it then prints as the server's own
 * sentence.
 */

export const MAX_THEMES = 30;
export const MAX_THEME_KEYWORDS = 20;
export const MAX_THEME_LABEL = 60;
export const MAX_KEYWORD = 60;
export const MAX_THEME_ID = 40;
export const MAX_RANKED_BUCKETS = 40;

/** The four columns the panel maps. `name` is part of the stored mapping too,
 *  but it is read from the contact's own name first and has no control here;
 *  a stored value for it is carried through a save untouched. */
export const PANEL_LEAD_FIELDS: { field: LeadFieldName; label: string }[] = [
  { field: 'business', label: 'Business' },
  { field: 'city', label: 'City' },
  { field: 'category', label: 'Category' },
  { field: 'volume', label: 'Volume' },
];

export const DEFAULT_SUMMARY_HOUR = 20;

export interface ThemeDraft {
  /** React's key for the row. Never sent. */
  key: string;
  /** The stored id, or null for a row not saved yet — it gets one from its
   *  name on the way out, and keeps it after that whatever it is renamed to,
   *  because the Analytics tab's action lists are keyed on it. */
  id: string | null;
  label: string;
  keywords: string[];
  action: boolean;
}

export interface InsightDraft {
  themes: ThemeDraft[];
  /** A key present is the reader's choice (null = "Not used"); a key absent
   *  means the backend's guess applies. */
  fields: Partial<Record<LeadFieldName, string | null>>;
  /** Folded names, best first; null = the default order. */
  bucketOrder: string[] | null;
  /** Folded names; `null` = not chosen, so the backend guesses from the
   *  names. `[]` is a choice — no bucket is disqualified — and the backend
   *  honours it over the guess, so the two must never be folded together. */
  disqualified: string[] | null;
  uploadWindow: { startHour: number; endHour: number } | null;
  /** Held as an object even while off, so the hour survives a toggle. */
  dailySummary: { enabled: boolean; hour: number };
}

let rowSeq = 0;
export const newRowKey = () => `row-${++rowSeq}`;

export function draftFromConfig(config: InsightConfig | null): InsightDraft {
  const c = config ?? {};

  return {
    themes: (c.themes ?? []).map((t) => ({
      key: newRowKey(),
      id: t.id,
      label: t.label,
      keywords: [...t.keywords],
      action: t.action,
    })),
    fields: { ...(c.fields ?? {}) },
    bucketOrder: c.bucketOrder && c.bucketOrder.length > 0 ? c.bucketOrder.map(foldTierName) : null,
    // `[]` stays `[]`: "none disqualified" beats the guess on the backend,
    // and read as "not chosen" here the next save of anything would drop the
    // key and put the guess back without the operator touching this setting.
    disqualified: Array.isArray(c.disqualifiedBuckets) ? c.disqualifiedBuckets.map(foldTierName) : null,
    uploadWindow: c.uploadWindow ? { ...c.uploadWindow } : null,
    dailySummary: c.dailySummary
      ? { enabled: c.dailySummary.enabled, hour: c.dailySummary.hour }
      : { enabled: false, hour: DEFAULT_SUMMARY_HOUR },
  };
}

/** A theme name as an id: lower-case letters, digits and hyphens. */
export function slugify(label: string): string {
  return label
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_THEME_ID)
    .replace(/-+$/, '');
}

/**
 * Ids for every row, stored ones kept and new ones minted from the name.
 *
 * Stored ids are reserved before any new one is minted, so a new theme named
 * like an old one takes the suffix and the old one keeps its id. A name with
 * nothing sluggable in it — a theme named in Devanagari — falls back to
 * `theme`.
 */
export function assignThemeIds(themes: readonly ThemeDraft[]): string[] {
  const taken = new Set(themes.flatMap((t) => (t.id ? [t.id] : [])));

  return themes.map((t) => {
    if (t.id) return t.id;

    const base = slugify(t.label) || 'theme';
    let id = base;
    for (let n = 2; taken.has(id); n += 1) {
      const suffix = `-${n}`;
      id = `${base.slice(0, MAX_THEME_ID - suffix.length)}${suffix}`;
    }
    taken.add(id);

    return id;
  });
}

/** The body's `insightConfig`, exactly as the backend will store it. */
export function buildInsightConfig(draft: InsightDraft): InsightConfig {
  const ids = assignThemeIds(draft.themes);

  return {
    themes: draft.themes.map((t, i) => ({
      id: ids[i]!,
      label: t.label.trim(),
      keywords: [...t.keywords],
      action: t.action,
    })),
    fields: { ...draft.fields },
    // More names than the backend ranks keep the first forty: everything after
    // them is ranked by the default rule, which is where they were anyway.
    ...(draft.bucketOrder ? { bucketOrder: draft.bucketOrder.slice(0, MAX_RANKED_BUCKETS) } : {}),
    // Present — even empty — whenever a choice was made; absent for the guess.
    ...(draft.disqualified !== null ? { disqualifiedBuckets: [...draft.disqualified] } : {}),
    uploadWindow: draft.uploadWindow ? { ...draft.uploadWindow } : null,
    dailySummary: draft.dailySummary.enabled ? { enabled: true, hour: draft.dailySummary.hour } : null,
  };
}

/**
 * Keywords typed into a theme's box, added to its list.
 *
 * Lower-cased because matching ignores case and the backend stores them that
 * way; a comma inside pasted text splits it, the way the key does. A repeat is
 * dropped without comment — it would match nothing the first did not.
 */
export function addKeywords(
  keywords: readonly string[],
  raw: string,
): { keywords: string[]; error: string | null } {
  const next = [...keywords];

  for (const part of raw.split(',')) {
    const word = part.trim().toLowerCase();
    if (!word) continue;
    if (word.length > MAX_KEYWORD) {
      return { keywords: next, error: `Keep a keyword to ${MAX_KEYWORD} characters.` };
    }
    if (next.includes(word)) continue;
    if (next.length >= MAX_THEME_KEYWORDS) {
      return { keywords: next, error: `A theme takes at most ${MAX_THEME_KEYWORDS} keywords.` };
    }
    next.push(word);
  }

  return { keywords: next, error: null };
}

export interface DraftIssues {
  themes: Record<string, { label?: string; keywords?: string }>;
  uploadWindow: string | null;
  disqualified: string | null;
  count: number;
}

export const UPLOAD_WINDOW_ORDER = 'The upload window must end after it starts.';

export function validateDraft(draft: InsightDraft): DraftIssues {
  const themes: DraftIssues['themes'] = {};
  let count = 0;

  for (const t of draft.themes) {
    const issue: { label?: string; keywords?: string } = {};
    const label = t.label.trim();
    if (!label) issue.label = 'Name this theme.';
    else if (label.length > MAX_THEME_LABEL) {
      issue.label = `Keep a theme name to ${MAX_THEME_LABEL} characters.`;
    }
    if (t.keywords.length === 0) issue.keywords = 'Add at least one keyword.';
    if (issue.label || issue.keywords) {
      themes[t.key] = issue;
      count += (issue.label ? 1 : 0) + (issue.keywords ? 1 : 0);
    }
  }

  const w = draft.uploadWindow;
  const uploadWindow = w && w.startHour >= w.endHour ? UPLOAD_WINDOW_ORDER : null;
  if (uploadWindow) count += 1;

  const disqualified =
    draft.disqualified && draft.disqualified.length > MAX_RANKED_BUCKETS
      ? `Mark at most ${MAX_RANKED_BUCKETS} buckets as disqualified.`
      : null;
  if (disqualified) count += 1;

  return { themes, uploadWindow, disqualified, count };
}

export interface KnownBucket {
  folded: string;
  name: string;
}

/**
 * Every bucket name this campaign is known to produce, in the default rank.
 *
 * The backend's default: the won buckets in their stored order, then the rest
 * of what the calls produced by lead count (the readout already arrives in
 * that order). Names already stored in the order or the disqualified list are
 * kept even when neither source mentions them any more, so opening the panel
 * never drops a setting. Shown in the spelling the operator or the calls used,
 * never the folded one, when either is on hand.
 */
export function knownBuckets(campaign: Campaign): KnownBucket[] {
  const config = campaign.insightConfig ?? null;
  const won = campaign.wonBuckets ?? [];
  const observed = (campaign.leadBuckets?.buckets ?? []).map((b) => b.name);

  const spelling = new Map<string, string>();
  for (const name of [...won, ...observed]) {
    const folded = foldTierName(name);
    if (folded && !spelling.has(folded)) spelling.set(folded, name.trim());
  }

  const out: KnownBucket[] = [];
  const seen = new Set<string>();
  const push = (raw: string) => {
    const folded = foldTierName(raw);
    if (!folded || seen.has(folded)) return;
    seen.add(folded);
    out.push({ folded, name: spelling.get(folded) ?? folded });
  };

  won.forEach(push);
  observed.forEach(push);
  (config?.bucketOrder ?? []).forEach(push);
  (config?.disqualifiedBuckets ?? []).forEach(push);

  return out;
}

/**
 * The backend's guess at the disqualified buckets, folded, or `null` when the
 * backend does not send one. The rule itself lives on the backend alone: a copy
 * here would be a second rule, and the day they differ the boxes contradict
 * the report again.
 */
export function disqualifiedGuess(campaign: Campaign): string[] | null {
  const guess = campaign.insightDisqualifiedGuess;

  return Array.isArray(guess) ? guess.map(foldTierName) : null;
}

/**
 * The buckets the row draws ticked: the choice when there is one (`[]`
 * included), else the guess, else none — which is how the row read before the
 * backend sent a guess, and still reads against one that does not.
 */
export function shownDisqualified(chosen: string[] | null, guess: string[] | null): string[] {
  return chosen ?? guess ?? [];
}

/**
 * One box clicked, as the explicit list it leaves.
 *
 * From the guess, the first click starts from what the guess ticked — the
 * operator is editing what they can see, not an empty list the screen never
 * showed. Unticking the last box is `[]`, a choice, never a return to the
 * guess; that is "Use guess".
 */
export function toggleDisqualified(
  chosen: string[] | null,
  guess: string[] | null,
  folded: string,
  checked: boolean,
): string[] {
  const current = shownDisqualified(chosen, guess).filter((f) => f !== folded);

  return checked ? [...current, folded] : current;
}

/** The known buckets in the order the draft ranks them. */
export function orderedBuckets(known: readonly KnownBucket[], order: readonly string[] | null): KnownBucket[] {
  if (!order) return [...known];

  const byFold = new Map(known.map((b) => [b.folded, b]));
  const out: KnownBucket[] = [];
  const seen = new Set<string>();
  for (const folded of [...order, ...known.map((b) => b.folded)]) {
    if (seen.has(folded)) continue;
    seen.add(folded);
    out.push(byFold.get(folded) ?? { folded, name: folded });
  }

  return out;
}

/** One position swapped with its neighbour, as a whole order. */
export function moveBucket(list: readonly KnownBucket[], index: number, delta: -1 | 1): string[] {
  const folds = list.map((b) => b.folded);
  const target = index + delta;
  if (target < 0 || target >= folds.length) return folds;
  [folds[index], folds[target]] = [folds[target]!, folds[index]!];

  return folds;
}

export const hourLabel = (hour: number) => `${String(hour).padStart(2, '0')}:00`;
