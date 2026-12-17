import { z } from 'zod';
import type { CountryCode } from './phone.js';
import { isReservedVariableName, RESERVED_VARIABLE_MESSAGE } from './contextVariables.js';
import type { ParsedContactRow } from './contacts-csv.js';
import {
  foldRepeatedPhones,
  isObjectBuiltinKey,
  isPlainObject,
  MAX_LEADS_PER_PUSH,
  MAX_METADATA_KEY,
  MAX_METADATA_KEYS,
  MAX_METADATA_VALUE,
  MAX_TAG_LENGTH,
  MAX_TAGS,
  MAX_TEXT_FIELD,
  readLeadPhone,
  type InvalidLead,
  type LeadRejectionReason,
  type ParsedLeadPush,
} from './leadPush.js';

/**
 * A campaign's lead mapping: where each piece of a lead lives in a payload the
 * campaign did not choose the shape of — a CRM's webhook, one lead per
 * request, wrapped in envelopes of its own — and the reader that applies it.
 *
 * The reader answers exactly what `parseLeadPush` answers, `{ rows, invalid }`,
 * so everything after it — the library upsert, the campaign top-up, the
 * auto-resume — cannot tell which door a lead came through. Pure: no
 * database, no clock.
 *
 * Deliberately small. A path is dot-separated keys with numeric segments
 * indexing arrays; a key containing a dot is not addressable. There is no
 * combining of fields, no constant default, no transform: each is a feature a
 * customer can ask for, and none is a reason to make the first version a
 * language.
 */

const MAX_PATH_LENGTH = 200;
const MAX_PATH_SEGMENTS = 10;
const MAX_PATHS_PER_SLOT = 5;
const MAX_SKIP_RULES = 10;
const MAX_RULE_VALUE = 200;

/** The agent variable rule, the one `validateVariableMap` holds for a
 *  campaign's CSV column map: these names reach the agent the same way. */
const VARIABLE_NAME = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

/**
 * One check rather than a chain, so a bad path is one issue naming one field
 * — an empty string is not also "too short" and "has an empty segment".
 */
const pathSchema = z.string().superRefine((path, ctx) => {
  if (path.length === 0 || path.length > MAX_PATH_LENGTH) {
    ctx.addIssue({ code: 'custom', message: `A path must be 1 to ${MAX_PATH_LENGTH} characters.` });
    return;
  }

  const segments = path.split('.');
  if (segments.length > MAX_PATH_SEGMENTS) {
    ctx.addIssue({ code: 'custom', message: `A path may have at most ${MAX_PATH_SEGMENTS} parts.` });
    return;
  }
  if (segments.some((segment) => segment.length === 0)) {
    ctx.addIssue({ code: 'custom', message: 'A path cannot have an empty part (two dots in a row, or a dot at either end).' });
  }
});

/**
 * An ordered list of paths, the first non-empty value winning. A single string
 * is accepted as a list of one — the shape a person writes by hand — and
 * normalised here so nothing downstream meets two shapes.
 */
function pathList(min: number, label: string) {
  return z.preprocess(
    (value) => (typeof value === 'string' ? [value] : value),
    z
      .array(pathSchema, { error: `${label} must be a path or a list of paths.` })
      .min(min, { error: `${label} needs at least one path.` })
      .max(MAX_PATHS_PER_SLOT, { error: `${label} may have at most ${MAX_PATHS_PER_SLOT} paths.` }),
  );
}

const skipRuleSchema = z
  .strictObject({
    path: pathSchema,
    op: z.enum(['equals', 'notEquals', 'isEmpty', 'isNotEmpty']),
    value: z.string().max(MAX_RULE_VALUE).optional(),
  })
  .superRefine((rule, ctx) => {
    if ((rule.op === 'equals' || rule.op === 'notEquals') && rule.value === undefined) {
      ctx.addIssue({ code: 'custom', path: ['value'], message: `"${rule.op}" needs a value to compare with.` });
    }
  });

export const leadMappingSchema = z.strictObject({
  /** The array of leads; null means the whole body is one lead, or the list
   *  itself when the body is an array. */
  listPath: pathSchema.nullable().default(null),
  fields: z.strictObject({
    phone: pathList(1, 'Phone'),
    name: pathList(0, 'Name').default([]),
    email: pathList(0, 'Email').default([]),
    tags: pathList(0, 'Tags').default([]),
  }),
  /** Agent variable name → paths, stored in `Contact.metadata` under that name. */
  variables: z
    .unknown()
    // On the raw body, before the record is built: a parsed record is an
    // ordinary object, and `__proto__` assigned onto one is no key at all —
    // the name would vanish rather than be refused.
    .superRefine((raw, ctx) => {
      if (!isPlainObject(raw)) return;
      for (const name of Object.keys(raw)) {
        if (isObjectBuiltinKey(name)) {
          ctx.addIssue({ code: 'custom', path: [name], message: `"${name}" cannot be a variable name.` });
        }
      }
    })
    .pipe(
      z
        .record(z.string(), pathList(1, 'A variable'))
        .superRefine((variables, ctx) => {
          const names = Object.keys(variables);
          if (names.length > MAX_METADATA_KEYS) {
            ctx.addIssue({ code: 'custom', message: `A mapping may set at most ${MAX_METADATA_KEYS} variables.` });
          }
          for (const name of names) {
            if (!VARIABLE_NAME.test(name) || name.length > MAX_METADATA_KEY) {
              ctx.addIssue({
                code: 'custom',
                path: [name],
                message:
                  'A variable name must start with a letter or underscore and contain only letters, ' +
                  `digits and underscores, up to ${MAX_METADATA_KEY} characters.`,
              });
            } else if (isReservedVariableName(name)) {
              // The dialer stamps these names on every outbound call; a mapped
              // value that won would redirect whatever a post-call action keys on.
              ctx.addIssue({ code: 'custom', path: [name], message: RESERVED_VARIABLE_MESSAGE });
            }
          }
        }),
    )
    .default({}),
  /** Any matching rule skips the lead: each is a reason not to call. */
  skipIf: z
    .array(skipRuleSchema)
    .max(MAX_SKIP_RULES, { error: `A mapping may have at most ${MAX_SKIP_RULES} skip rules.` })
    .default([]),
});

export type LeadMapping = z.output<typeof leadMappingSchema>;
export type LeadSkipRule = LeadMapping['skipIf'][number];

/**
 * The request as a whole has no leads to read: `listPath` names something
 * that is not an array, or an array longer than one push may carry.
 *
 * Typed rather than an `ApiError` because the two doors answer it
 * differently — the keyed route with a 400, the intake URL with a 200 and a
 * logged delivery, since a sender that gets a 4xx retries or gives up on the
 * webhook — and that decision is theirs, not the reader's.
 */
export class NoLeadsError extends Error {
  constructor(
    readonly code: 'NO_LEADS' | 'TOO_MANY_LEADS',
    message: string,
  ) {
    super(message);
    this.name = 'NoLeadsError';
  }
}

/**
 * Reads one dot-separated path out of a payload. A numeric segment indexes an
 * array; anything else on an array, and any segment on a scalar or null,
 * yields `undefined` — a path that runs into nothing is no value, never an
 * error, because the next lead in the same request may well have it.
 *
 * Own keys only: `constructor` or `toString` on a payload object must read as
 * absent, not as a function the mapping then stringifies into a contact.
 */
export function readPath(value: unknown, path: string): unknown {
  let current = value;

  for (const segment of path.split('.')) {
    if (Array.isArray(current)) {
      if (!/^\d+$/.test(segment)) return undefined;
      current = current[Number(segment)];
    } else if (isPlainObject(current)) {
      if (!Object.hasOwn(current, segment)) return undefined;
      current = current[segment];
    } else {
      return undefined;
    }
  }

  return current;
}

/**
 * Empty is null, undefined, or a string that is blank once trimmed — what a
 * CRM sends for a field nobody filled in. Zero and `false` are values.
 */
function isEmpty(value: unknown): boolean {
  return value === null || value === undefined || (typeof value === 'string' && value.trim() === '');
}

/**
 * The first value among `paths`, in order, that is not empty and that the
 * slot can use.
 *
 * The fallback exists for a CRM that fills one field on this lead and another
 * on the next; a field holding something of the wrong kind — an object where
 * a phone should be, a number where a name should be — is that same field
 * being unfilled for this slot's purpose, so the next path is tried rather
 * than the lead losing the value a later path had.
 */
export function firstValue(
  lead: unknown,
  paths: readonly string[],
  usable: (value: unknown) => boolean = () => true,
): unknown {
  for (const path of paths) {
    const value = readPath(lead, path);
    if (!isEmpty(value) && usable(value)) return value;
  }
  return undefined;
}

/**
 * What each slot can use. Phone: a string, or a JSON number that is an
 * integer — the two shapes `readLeadPhone` reads; a fraction or a number past
 * 2^53 was never a phone. Name and email: a string. Tags: a string, or an
 * array with a string in it. A variable: a scalar.
 */
const usablePhone = (value: unknown) =>
  typeof value === 'string' || (typeof value === 'number' && Number.isSafeInteger(value));
const usableText = (value: unknown) => typeof value === 'string';
const usableTags = (value: unknown) =>
  typeof value === 'string' || (Array.isArray(value) && value.some((tag) => typeof tag === 'string'));
const usableScalar = (value: unknown) => readScalar(value) !== null;

/**
 * Reads a request through a campaign's mapping, into the rows the CSV upload
 * and the fixed-format push hand `upsertContactRows`.
 *
 * Per lead, in this order: skip rules (a lead the customer said not to call is
 * reported as skipped even when it has no usable number), then the phone, then
 * everything else. Only the phone can fail a lead. A name, email, tag or
 * variable that does not fit is dropped rather than refusing the person: the
 * payload's shape is the sender's, and a CRM with one overlong field must not
 * keep a lead from being called.
 *
 * `index` in `invalid` is the lead's position in the list `listPath` names
 * (or in a bare array body), or 0 for a body that is one lead.
 */
export function applyLeadMapping(
  body: unknown,
  mapping: LeadMapping,
  defaultCountry: CountryCode,
): ParsedLeadPush {
  const rows: ParsedContactRow[] = [];
  const invalid: InvalidLead[] = [];

  leadsOf(body, mapping.listPath).forEach((lead, index) => {
    const judged = judgeMappedLead(lead, index, mapping, defaultCountry);
    if ('reason' in judged) {
      invalid.push({ index, reason: judged.reason, ...(judged.rule === undefined ? {} : { rule: judged.rule }) });
      return;
    }
    rows.push(judged.row);
  });

  return { rows: foldRepeatedPhones(rows), invalid };
}

/**
 * The leads a request carries. With no `listPath` the body is one lead —
 * unless the body is itself an array, which is a sender posting
 * `[{...}, {...}]`: no object a mapping could read is an array, so reading one
 * as a single lead could only ever fail, and reading it as the list is what
 * the sender meant.
 */
function leadsOf(body: unknown, listPath: string | null): unknown[] {
  if (listPath === null && !Array.isArray(body)) return [body];

  const list = listPath === null ? body : readPath(body, listPath);
  if (!Array.isArray(list)) {
    throw new NoLeadsError(
      'NO_LEADS',
      `This campaign reads its leads from "${listPath}", and the request has no list there.`,
    );
  }
  if (list.length > MAX_LEADS_PER_PUSH) {
    throw new NoLeadsError(
      'TOO_MANY_LEADS',
      `A request may carry at most ${MAX_LEADS_PER_PUSH} leads; this one has ${list.length}.`,
    );
  }
  return list;
}

function judgeMappedLead(
  lead: unknown,
  index: number,
  mapping: LeadMapping,
  defaultCountry: CountryCode,
): { row: ParsedContactRow } | { reason: LeadRejectionReason; rule?: number } {
  if (!isPlainObject(lead)) return { reason: 'INVALID_FIELDS' };

  const rule = mapping.skipIf.findIndex((candidate) => ruleMatches(lead, candidate));
  if (rule !== -1) return { reason: 'SKIPPED_BY_RULE', rule };

  // No usable value at all and a value that is not a number are different
  // fixes for the customer — the first is usually the mapping, the second the
  // sender's data — so they are different reasons. A string or integer that
  // will not canonicalize does not fall through to the next path: it was the
  // number this lead gave.
  const rawPhone = firstValue(lead, mapping.fields.phone, usablePhone);
  if (rawPhone === undefined) return { reason: 'PHONE_NOT_FOUND' };
  const phone = readLeadPhone(rawPhone, defaultCountry);
  if (!phone) return { reason: 'INVALID_PHONE' };

  const name = readText(firstValue(lead, mapping.fields.name, usableText));
  const email = readText(firstValue(lead, mapping.fields.email, usableText));

  const metadata: Record<string, string> = {};
  for (const [variable, paths] of Object.entries(mapping.variables)) {
    const text = readScalar(firstValue(lead, paths, usableScalar));
    if (text !== null && text.length <= MAX_METADATA_VALUE) metadata[variable] = text;
  }

  return {
    row: {
      row: index,
      phone,
      ...(name ? { name } : {}),
      ...(email ? { email } : {}),
      tags: readTags(firstValue(lead, mapping.fields.tags, usableTags)),
      metadata,
    },
  };
}

/**
 * Compared as the CSV would hold it: the stringified scalar, trimmed and
 * without case, so `"1"`, `1` and `" 1 "` are one answer and `"Created"` is
 * `"created"`. An object, an array or an absence compares as nothing — never
 * equal to a value, so always "not equal" to one.
 */
function ruleMatches(lead: Record<string, unknown>, rule: LeadSkipRule): boolean {
  const value = readPath(lead, rule.path);

  switch (rule.op) {
    case 'isEmpty':
      return isEmpty(value);
    case 'isNotEmpty':
      return !isEmpty(value);
    case 'equals':
      return comparable(value) === normalise(rule.value ?? '');
    case 'notEquals':
      return comparable(value) !== normalise(rule.value ?? '');
  }
}

function comparable(value: unknown): string | null {
  const text = readScalar(value);
  return text === null ? null : normalise(text);
}

function normalise(text: string): string {
  return text.trim().toLowerCase();
}

/**
 * A scalar as the string a CSV cell would hold, trimmed; null for anything
 * that is not one. An object or array is not stringified: it would reach the
 * agent as `[object Object]`.
 */
function readScalar(value: unknown): string | null {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : null;
  if (typeof value === 'boolean') return String(value);
  return null;
}

function readText(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  return text && text.length <= MAX_TEXT_FIELD ? text : undefined;
}

/**
 * A string is one tag — not split on commas, since a CRM's label may contain
 * one — and an array contributes its strings. Bounded by the fixed format's
 * limits, dropping what does not fit rather than refusing the lead.
 */
function readTags(value: unknown): string[] {
  const candidates = typeof value === 'string' ? [value] : Array.isArray(value) ? value : [];

  return candidates
    .filter((tag): tag is string => typeof tag === 'string')
    .map((tag) => tag.trim())
    .filter((tag) => tag.length > 0 && tag.length <= MAX_TAG_LENGTH)
    .slice(0, MAX_TAGS);
}
