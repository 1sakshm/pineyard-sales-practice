import type { CampaignLeadBuckets } from '@/lib/types';
import { foldTierName } from '@/lib/campaigns/tiers';

/**
 * The lead-bucket settings, and the chip row they produce.
 *
 * **The two halves are not symmetrical, and that is the whole design.** The
 * key is chosen from what the agent extracts, so it can be offered as a list
 * and a typo is catchable. A won bucket is whatever a language model actually
 * wrote in reply — an agent may pin its answers and is free not to, and
 * "the buckets are whatever came back" is a supported choice — so it is free
 * text, and the only rules are the ones that keep a list honest.
 *
 * The bounds here are the backend's, restated so a mistake is caught before a
 * round trip rather than after one. They are asserted in both places against
 * the same numbers; a drift shows up as a refusal the UI did not predict,
 * which is the failure this duplication is chosen over.
 */

export const MAX_WON_BUCKETS = 40;
export const MAX_BUCKET_NAME_CHARS = 100;

/**
 * Reserved by machinery rather than by a customer: the platform injects
 * `callback_at` on its own campaign calls, `callback_requested_at` is the key
 * Pineyard attaches to book a callback, and the last five are the verdict a
 * campaign goal writes after every conversation. None is a dimension anybody
 * sorts leads by, so none is offered.
 *
 * The backend's `GOAL_MANAGED_EXTRACTION_KEYS`, plus the two callback keys.
 * Only the verdict keys are refused as a `leadBucketKey` over the wire — the
 * callback keys were pickable before goals shipped and a campaign storing
 * one has to go on saving — so the list here is one step stricter than the
 * refusal, on purpose. `do_not_call` and `call_summary`, the goal keys of an
 * earlier design, are no longer reserved anywhere and are not hidden.
 */
const RESERVED_KEYS = new Set([
  'callback_at',
  'callback_requested_at',
  'goal_achieved',
  'goal_missing',
  'next_action',
  'next_action_reason',
  'memory',
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** One key an agent declares, with the answers it is pinned to. */
export interface BucketKey {
  name: string;
  /** In the order the agent editor put them. Empty is a real choice: the
   *  buckets become whatever values actually came back from the calls. */
  values: string[];
}

/**
 * The extraction keys an agent declares, out of its stored config.
 *
 * A cached snapshot of an upstream record, so a shape this app cannot read is
 * no keys rather than a crashed settings page — the rule `asExtraction` states
 * for the agent editor. Every field is re-checked on the way out for the same
 * reason: `values` is `unknown` here whatever the type says it is upstream.
 */
export function extractionKeys(config: unknown): BucketKey[] {
  if (!isPlainObject(config)) return [];

  const extraction = config.extraction_config ?? config.extractionConfig;
  if (!isPlainObject(extraction) || !Array.isArray(extraction.keys)) return [];

  return extraction.keys
    .filter(isPlainObject)
    .map((key) => ({
      name: key.name,
      values: Array.isArray(key.values)
        ? key.values.filter((value): value is string => typeof value === 'string' && value !== '')
        : [],
    }))
    .filter((key): key is BucketKey => typeof key.name === 'string' && key.name !== '')
    .filter((key) => !RESERVED_KEYS.has(key.name));
}

/**
 * The names alone, for the callers that only pick a key.
 *
 * Kept as a wrapper rather than left as the original implementation, so there
 * is one parser and one reserved-key filter — two would eventually disagree
 * about which keys are offerable, and the disagreement would be a key the
 * picker offers and the API refuses.
 */
export function extractionKeyNames(config: unknown): string[] {
  return extractionKeys(config).map((key) => key.name);
}

/**
 * The answers the selected key is pinned to, or none.
 *
 * None is what puts the won-bucket control back to free text: an agent that
 * pinned nothing has buckets that are whatever a model wrote, and offering an
 * empty list of choices would make that campaign unconfigurable.
 */
export function pinnedValuesFor(keys: readonly BucketKey[], selected: string): string[] {
  if (!selected) return [];

  return keys.find((key) => key.name === selected)?.values ?? [];
}

/**
 * Won buckets the pinned list does not offer, in the order they were stored.
 *
 * Kept and shown rather than dropped, the rule the key picker already applies
 * to a stored key the agent stopped declaring: loading a page must never edit
 * what it is showing. An answer pinned last month and removed since is still
 * counting real calls as won, and silently unchecking it would change what the
 * campaign reports the moment somebody opened its settings.
 */
export function unpinnedWonBuckets(
  buckets: readonly string[],
  pinned: readonly string[],
): string[] {
  const offered = new Set(pinned.map(fold));

  return buckets.filter((name) => !offered.has(fold(name)));
}

/** Toggle one pinned answer, matching stored spelling case-insensitively so a
 *  bucket stored as `Hot` is unchecked by a pinned `hot`. */
export function toggleWonBucket(buckets: readonly string[], name: string): string[] {
  const held = buckets.some((existing) => fold(existing) === fold(name));

  return held
    ? buckets.filter((existing) => fold(existing) !== fold(name))
    : [...buckets, name];
}

/**
 * One bucket name, reduced to what makes two of them the same bucket.
 *
 * Case, how the words were joined — underscores, hyphens and runs of
 * whitespace all become a single space — and a trailing `lead`/`leads`.
 * **The backend's `foldBucketName`, character for character** (it is
 * `foldTierName`, so the chips and the tier colours cannot fold differently),
 * because that is what the readout's grouping applies: `NOT INTERESTED` and
 * `not_interested` arrive as one chip, named with whichever spelling most of
 * the calls used, and a setting folded any less strictly would fail to
 * recognise its own bucket whenever that was not the spelling the operator
 * typed — putting the won border on the wrong chip, or on none.
 *
 * The trailing word is the one semantic exception, because agents spelled one
 * tier `HOT` in one campaign and `HOT Lead` in another and the Leads page drew
 * both. Otherwise deliberately nothing more. No stemming, no synonyms: a rule
 * that merged two answers a model meant differently would be worse than the
 * split it replaced, because nothing on the page would show it had happened.
 */
const fold = foldTierName;

/**
 * One more won bucket, or the reason there is not one.
 *
 * A blank entry is **not** an error: it is somebody pressing Add on an empty
 * box, and a red message for that is scolding. A duplicate IS one — refused
 * rather than silently deduped, so the operator learns that `Hot` and `hot`
 * are one bucket here, which is what the readout will show them.
 */
export function addWonBucket(
  buckets: readonly string[],
  raw: string,
): { buckets: string[]; error: string | null } {
  const name = raw.trim();

  if (!name) return { buckets: [...buckets], error: null };

  if (name.length > MAX_BUCKET_NAME_CHARS) {
    return {
      buckets: [...buckets],
      error: `Keep a bucket name under ${MAX_BUCKET_NAME_CHARS} characters.`,
    };
  }

  if (buckets.some((existing) => fold(existing) === fold(name))) {
    return {
      buckets: [...buckets],
      error: `“${fold(name)}” is already a won bucket. Names are matched without regard to case, spacing or a final “lead”.`,
    };
  }

  if (buckets.length >= MAX_WON_BUCKETS) {
    return {
      buckets: [...buckets],
      error: `That is the most won buckets a campaign can name (${MAX_WON_BUCKETS}).`,
    };
  }

  return { buckets: [...buckets, name], error: null };
}

export function removeWonBucket(buckets: readonly string[], name: string): string[] {
  return buckets.filter((existing) => existing !== name);
}

export interface BucketChip {
  name: string;
  count: number;
  won: boolean;
}

/**
 * The readout as chips, each knowing whether the campaign counts it as won.
 *
 * Matched without regard to case in both directions: the backend already
 * collapsed the spellings a model produced, and a setting that disagreed with
 * the count beside it would mark the wrong chip.
 */
export function bucketChips(
  readout: CampaignLeadBuckets | undefined,
  wonBuckets: readonly string[],
): BucketChip[] {
  if (!readout || readout.key === null) return [];

  const won = new Set(wonBuckets.map(fold));

  return readout.buckets.map((bucket) => ({
    name: bucket.name,
    count: bucket.count,
    won: won.has(fold(bucket.name)),
  }));
}
