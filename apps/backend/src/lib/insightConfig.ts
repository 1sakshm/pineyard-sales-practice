import { z } from 'zod';
import { foldBucketName } from './campaignBuckets.js';

/**
 * A campaign's reporting configuration: how the Analytics tab, the Calls log
 * and the Leads page read its calls.
 *
 * Stored as `Campaign.insightConfig` (JSON). Reporting only — nothing here
 * changes what the dialer does, so it may be edited in any campaign status.
 * Every field is optional and an absent field means "use the default", so a
 * campaign that never opened the Insights panel still gets a full report.
 */

export const LEAD_FIELDS = ['name', 'business', 'city', 'category', 'volume'] as const;
export type LeadField = (typeof LEAD_FIELDS)[number];

export const MAX_THEMES = 30;
export const MAX_THEME_KEYWORDS = 20;

const folded = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .transform((value) => foldBucketName(value));

/**
 * Folded names, each once. The stored column is re-read through this schema,
 * so a list saved under an older fold is folded again on every read — and two
 * names that used to differ (`hot`, `hot lead`) can then fold to one. Kept in
 * first-seen order, which is the order an operator ranked them in.
 */
const foldedList = z
  .array(folded)
  .max(40)
  .transform((list) => [...new Set(list)])
  .optional();

const theme = z.object({
  id: z.string().trim().min(1).max(40).regex(/^[a-z0-9_-]+$/i, 'id may use letters, digits, - and _ only.'),
  label: z.string().trim().min(1).max(60),
  // Lower-cased on the way in: matching is case-insensitive anyway, and a
  // stored form that already is what the matcher compares keeps the panel and
  // the report from disagreeing about duplicates.
  keywords: z
    .array(z.string().trim().min(1).max(60).transform((k) => k.toLowerCase()))
    .min(1, 'A theme needs at least one keyword.')
    .max(MAX_THEME_KEYWORDS),
  action: z.boolean(),
});

const hour = z.number().int();

export const insightConfigSchema = z
  .object({
    themes: z
      .array(theme)
      .max(MAX_THEMES)
      .refine((list) => new Set(list.map((t) => t.id)).size === list.length, 'Theme ids must be unique.')
      .optional(),
    fields: z
      .object(
        Object.fromEntries(LEAD_FIELDS.map((f) => [f, z.string().trim().min(1).max(120).nullable().optional()])) as Record<
          LeadField,
          z.ZodOptional<z.ZodNullable<z.ZodString>>
        >,
      )
      .strict()
      .optional(),
    bucketOrder: foldedList,
    disqualifiedBuckets: foldedList,
    uploadWindow: z
      .object({ startHour: hour.min(0).max(23), endHour: hour.min(1).max(24) })
      .refine((w) => w.startHour < w.endHour, 'The upload window must end after it starts.')
      .nullable()
      .optional(),
    dailySummary: z.object({ enabled: z.boolean(), hour: hour.min(0).max(23) }).nullable().optional(),
  })
  .strict();

export type InsightConfig = z.infer<typeof insightConfigSchema>;
export type InsightTheme = NonNullable<InsightConfig['themes']>[number];

/**
 * The stored column, read defensively. A value that no longer validates — an
 * older shape, a hand edit — reads as "all defaults" rather than failing the
 * report that reads it: a broken setting should cost a customisation, never a
 * page.
 */
export function readInsightConfig(value: unknown): InsightConfig {
  const parsed = insightConfigSchema.safeParse(value);
  return parsed.success ? parsed.data : {};
}

/**
 * Which variable fills each lead column, guessed from the variable names a
 * campaign actually sends.
 *
 * Keys ending `_hi` are transliterations of another key and never the primary
 * value. Each key is used for at most one field, and fields are claimed in the
 * order below, so `business_category` goes to category and not business. The
 * first matching key wins, in the order the caller saw them.
 */
const BUSINESS_KEY = /business|company|shop|store|firm/;

const GUESSES: [LeadField, RegExp][] = [
  ['name', /(^|_)(contact_|customer_)?name$/],
  ['city', /city|town|district|location/],
  ['category', /categor|segment|industry|(^|_)type($|_)/],
  ['volume', /volume|size|qty|quantity/],
  ['business', BUSINESS_KEY],
];

/**
 * `business_name` and `shop_name` end in `_name` too, and a mapped CSV column
 * is routinely the first key seen — so without this the person's name column
 * was filled with the shop's name. A key that names a business is never the
 * person's name.
 */
function claims(field: LeadField, pattern: RegExp, key: string): boolean {
  return pattern.test(key) && !(field === 'name' && BUSINESS_KEY.test(key));
}

export function guessLeadFields(keys: readonly string[]): Record<LeadField, string | null> {
  const guess: Record<LeadField, string | null> = { name: null, business: null, city: null, category: null, volume: null };
  const used = new Set<string>();
  const usable = keys.filter((k) => !/_hi$/i.test(k));

  for (const [field, pattern] of GUESSES) {
    const key = usable.find((k) => !used.has(k) && claims(field, pattern, k.toLowerCase()));
    if (key) {
      guess[field] = key;
      used.add(key);
    }
  }

  return guess;
}

/** The configured mapping over the guess, field by field. An explicit null
 *  means "this campaign has no such column" and beats the guess. */
export function resolveLeadFields(config: InsightConfig, keys: readonly string[]): Record<LeadField, string | null> {
  const guess = guessLeadFields(keys);
  const set = config.fields ?? {};
  return Object.fromEntries(
    LEAD_FIELDS.map((f) => [f, set[f] === undefined ? guess[f] : set[f] ?? null]),
  ) as Record<LeadField, string | null>;
}

/**
 * Bucket rank, best first, as folded names.
 *
 * The configured order first; then the campaign's won buckets in their stored
 * order; then every other bucket the calls actually produced, by lead count.
 * Pinned answer lists live on the voice platform, not here, which is why the
 * default leans on `wonBuckets` — it is the one ordering the customer already
 * wrote down.
 */
export function resolveBucketOrder(
  config: InsightConfig,
  wonBuckets: readonly string[],
  observed: readonly { folded: string; count: number }[],
): string[] {
  const order: string[] = [];
  const push = (name: string) => {
    if (!order.includes(name)) order.push(name);
  };

  (config.bucketOrder ?? []).forEach(push);
  wonBuckets.map(foldBucketName).forEach(push);
  [...observed]
    .sort((a, b) => b.count - a.count || a.folded.localeCompare(b.folded))
    .forEach((o) => push(o.folded));

  return order;
}

const DISQUALIFIED_GUESS = /not interested|disqualif|(^|\s)dnc($|\s)|do not call|reject/;

/**
 * Which of these folded bucket names count as disqualified when nobody chose:
 * "not interested", "dnc", "do not call" and the like.
 *
 * The one copy of the rule. The report applies it through
 * `resolveDisqualified`, and the campaign detail sends its answer to the
 * Insights panel as `insightDisqualifiedGuess`, so the boxes the panel ticks
 * are the buckets the report counts. The dashboard never restates it.
 */
export function guessDisqualified(observedFolded: readonly string[]): string[] {
  return observedFolded.filter((b) => DISQUALIFIED_GUESS.test(b));
}

/** The stored choice — `[]` included, which means "none" — over the guess. */
export function resolveDisqualified(config: InsightConfig, observedFolded: readonly string[]): string[] {
  if (config.disqualifiedBuckets) return config.disqualifiedBuckets;
  return guessDisqualified(observedFolded);
}

/**
 * What counts as part of a word, as the inside of an ARE bracket expression.
 *
 * `[:alnum:]` and `_` are the locale's word characters. The ranges add the
 * combining marks a locale's classes may leave out — the Latin combining
 * diacritics, and the Indic blocks (Devanagari through Sinhala) less their
 * dandas: under en_US.utf8 the virama is not alphanumeric, so without these
 * `पक` would match inside `पक्का`. A mark is always part of the word it sits in.
 */
const WORD_CHARS = '[:alnum:]_\\u0300-\\u036f\\u0900-\\u0963\\u0966-\\u0dff';

/**
 * A Postgres ARE for a theme: whole words, any of the keywords, whitespace
 * inside a keyword matching any run of whitespace. Applied with `~*`, so case
 * is ignored. Every ARE metacharacter in a keyword is escaped — a keyword is
 * text the customer typed into a settings panel, never a pattern.
 *
 * "Whole" means the characters either side are not word characters (or are
 * the ends of the text). Not `\m…\M`: those assert a word character on the
 * keyword's own edge, so a keyword that starts or ends with punctuation —
 * `c.o.d.`, `#1`, `₹500` — could never match at all.
 */
export function themePattern(keywords: readonly string[]): string {
  const escaped = keywords.map((k) =>
    k
      .trim()
      .replace(/[\\^$.|?*+()[\]{}]/g, (c) => `\\${c}`)
      .replace(/\s+/g, '\\s+'),
  );
  return `(^|[^${WORD_CHARS}])(${escaped.join('|')})([^${WORD_CHARS}]|$)`;
}
