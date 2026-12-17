import { z } from 'zod';
import { ApiError } from './errors.js';
import { canonicalizeE164, type CountryCode } from './phone.js';
import { isReservedVariableName } from './contextVariables.js';
import type { ParsedContactRow } from './contacts-csv.js';

/**
 * The body of a public lead push, shaped into the rows the CSV upload hands
 * `upsertContactRows` — so a lead pushed over the API and the same person in
 * an uploaded file land in the library by one merge rule, not two.
 *
 * Pure: no database, no clock. The route owns the campaign and the writes.
 */

export const MAX_LEADS_PER_PUSH = 1000;

// Exported so a campaign's mapping (`leadMapping.ts`) bounds a lead by the
// same numbers: one contact, whichever shape its request arrived in.
export const MAX_TEXT_FIELD = 200;
export const MAX_TAGS = 20;
export const MAX_TAG_LENGTH = 50;
export const MAX_METADATA_KEYS = 50;
export const MAX_METADATA_VALUE = 1000;
/** A key is a column name: it is stored on the contact, offered to the agent
 *  as a variable and printed in exports, so it is bounded like a value is. */
export const MAX_METADATA_KEY = 100;

export type LeadRejectionReason =
  | 'INVALID_PHONE'
  | 'INVALID_FIELDS'
  | 'INVALID_METADATA'
  | 'RESERVED_METADATA_KEY'
  // A campaign's mapping only: no path in the phone slot had a value, and a
  // skip rule matched (each rule is a reason not to call).
  | 'PHONE_NOT_FOUND'
  | 'SKIPPED_BY_RULE';

export interface InvalidLead {
  /** The lead's position in the request's lead list, zero-based. */
  index: number;
  reason: LeadRejectionReason;
  /** With `SKIPPED_BY_RULE`: the index of the skip rule that matched. */
  rule?: number;
}

export interface ParsedLeadPush {
  rows: ParsedContactRow[];
  invalid: InvalidLead[];
}

const pushBody = z.object({
  leads: z.array(z.unknown()).min(1).max(MAX_LEADS_PER_PUSH),
});

/**
 * Everything on a lead except the phone and the metadata, which are judged by
 * hand because each has a reason of its own to report.
 */
const leadFields = z.object({
  name: z.string().max(MAX_TEXT_FIELD).optional(),
  email: z.string().max(MAX_TEXT_FIELD).optional(),
  tags: z.array(z.string().max(MAX_TAG_LENGTH)).max(MAX_TAGS).optional(),
});

/**
 * Parses a push of up to a thousand leads.
 *
 * A body that is not a lead list at all is a 400 — nothing in it could have
 * succeeded. Below that, **one bad lead never fails the request**: each is
 * judged on its own and reported by its index, the rule the CSV upload holds
 * for rows, and for the same reason. An integration pushing a batch with one
 * malformed number should land the rest and learn which one to fix, not
 * retry the whole batch forever.
 *
 * A phone sent twice in one request is one lead, folded by
 * `foldRepeatedPhones`, so the response's counts describe people, not array
 * entries.
 */
export function parseLeadPush(body: unknown, defaultCountry: CountryCode): ParsedLeadPush {
  const outer = pushBody.safeParse(body);
  if (!outer.success) {
    throw new ApiError(
      400,
      'VALIDATION_ERROR',
      `The body must be { "leads": [...] } with between 1 and ${MAX_LEADS_PER_PUSH} leads.`,
    );
  }

  const rows: ParsedContactRow[] = [];
  const invalid: InvalidLead[] = [];

  outer.data.leads.forEach((lead, index) => {
    const judged = judgeLead(lead, index, defaultCountry);
    if ('reason' in judged) {
      invalid.push({ index, reason: judged.reason });
      return;
    }
    rows.push(judged.row);
  });

  return { rows: foldRepeatedPhones(rows), invalid };
}

/**
 * Folds the rows of one request that share a phone into one row per person,
 * in request order, by the rule `upsertContactRows` applies to a file: later
 * fields win, metadata merges key by key, a later non-empty tag list replaces.
 *
 * Shared by every reader of a lead request — the fixed format and a campaign's
 * mapping alike — so the response's counts describe people the same way
 * whichever shape the body arrived in.
 */
export function foldRepeatedPhones(rows: readonly ParsedContactRow[]): ParsedContactRow[] {
  const byPhone = new Map<string, ParsedContactRow>();

  for (const row of rows) {
    const prior = byPhone.get(row.phone);
    if (!prior) {
      byPhone.set(row.phone, row);
      continue;
    }

    const name = row.name ?? prior.name;
    const email = row.email ?? prior.email;
    byPhone.set(row.phone, {
      // The first occurrence's position: it is where this person entered the
      // request.
      row: prior.row,
      phone: row.phone,
      ...(name ? { name } : {}),
      ...(email ? { email } : {}),
      tags: row.tags.length > 0 ? row.tags : prior.tags,
      metadata: { ...prior.metadata, ...row.metadata },
    });
  }

  return [...byPhone.values()];
}

function judgeLead(
  lead: unknown,
  index: number,
  defaultCountry: CountryCode,
): { row: ParsedContactRow } | { reason: LeadRejectionReason } {
  if (!isPlainObject(lead)) return { reason: 'INVALID_FIELDS' };

  const phone = readLeadPhone(lead.phone, defaultCountry);
  if (!phone) return { reason: 'INVALID_PHONE' };

  const fields = leadFields.safeParse(lead);
  if (!fields.success) return { reason: 'INVALID_FIELDS' };

  const metadata = readMetadata(lead.metadata);
  if (typeof metadata === 'string') return { reason: metadata };

  // Trimmed and dropped when blank, exactly as a CSV cell is: an empty name
  // must not read as "this person has a name, and it is nothing".
  const name = fields.data.name?.trim();
  const email = fields.data.email?.trim();

  return {
    row: {
      row: index,
      phone,
      ...(name ? { name } : {}),
      ...(email ? { email } : {}),
      tags: (fields.data.tags ?? []).map((tag) => tag.trim()).filter((tag) => tag.length > 0),
      metadata,
    },
  };
}

/**
 * A string, or a JSON number — integrations built off a spreadsheet send
 * `9876543210` unquoted. A number must be a safe integer: past 2^53 a float
 * has already rounded into a different, valid-looking number, and a fraction
 * was never a phone.
 */
export function readLeadPhone(raw: unknown, defaultCountry: CountryCode): string | null {
  let text: string;
  if (typeof raw === 'string') {
    text = raw.trim();
  } else if (typeof raw === 'number' && Number.isSafeInteger(raw) && raw > 0) {
    text = String(raw);
  } else {
    return null;
  }

  return text ? canonicalizeE164(text, defaultCountry) : null;
}

/**
 * A flat record of scalars, stored as strings — what the same column in an
 * uploaded CSV would hold, so the dialer's variable projection reads one shape
 * whichever door the contact came through.
 *
 * Flat, because a CSV cell is flat and so is every reader of this column; a
 * nested object would arrive at the agent as `[object Object]`. The `pineyard_`
 * refusal is the one the agent's declared list and the campaign's column map
 * hold: the dialer stamps those names on every outbound call, and a pushed key
 * that won would silently redirect whatever a post-call action keys on it.
 */
function readMetadata(raw: unknown): Record<string, string> | LeadRejectionReason {
  if (raw === undefined) return {};
  if (!isPlainObject(raw)) return 'INVALID_METADATA';

  const entries = Object.entries(raw);
  if (entries.length > MAX_METADATA_KEYS) return 'INVALID_METADATA';

  const metadata: Record<string, string> = {};
  let reserved = false;

  for (const [key, value] of entries) {
    if (!key.trim() || key.length > MAX_METADATA_KEY || isObjectBuiltinKey(key)) return 'INVALID_METADATA';
    if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') {
      return 'INVALID_METADATA';
    }
    if (typeof value === 'number' && !Number.isFinite(value)) return 'INVALID_METADATA';

    const text = String(value);
    if (text.length > MAX_METADATA_VALUE) return 'INVALID_METADATA';
    if (isReservedVariableName(key)) reserved = true;

    // An empty value is skipped, as an empty CSV cell is: the library merges
    // key by key, and a blank must not erase a value an earlier upload set.
    if (text) metadata[key] = text;
  }

  // After the shape check, so a lead that is wrong two ways is reported for
  // the one that is not a policy.
  return reserved ? 'RESERVED_METADATA_KEY' : metadata;
}

/**
 * A name every JavaScript object already answers to — `__proto__`,
 * `constructor`, `toString`, and `prototype` beside them.
 *
 * Refused as a column name rather than dropped or stored. Assigned onto an
 * object, `__proto__` is not a key at all: the value vanishes, so the lead
 * would be accepted missing a field it plainly sent. The others would be
 * stored, and a reader that looks a column up by name on an ordinary object
 * finds the object's own function on every contact that lacks it.
 */
export function isObjectBuiltinKey(name: string): boolean {
  return name === 'prototype' || name in Object.prototype;
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
