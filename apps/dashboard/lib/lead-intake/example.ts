import type { LeadMapping } from '@/lib/types';

/**
 * A lead to send to a fresh secret URL, shaped the way this campaign reads
 * leads, and the command that sends it.
 *
 * Built from the mapping's own paths with placeholders, not from the stored
 * sample: the sample is a real person's details, and a command made to be
 * copied into a terminal or a chat should carry nobody's. Only the FIRST path
 * of each slot is written — the fallbacks exist for leads that lack it, and
 * this one does not.
 */

const PLACEHOLDERS = {
  phone: '9876543210',
  name: 'Test Lead',
  email: 'test@example.com',
  tags: ['test'],
} as const;

const VARIABLE_PLACEHOLDER = 'example';

export function exampleBody(mapping: LeadMapping | null): unknown {
  if (!mapping) return { leads: [{ phone: PLACEHOLDERS.phone, name: PLACEHOLDERS.name }] };

  let lead: unknown = {};
  const put = (paths: readonly string[], value: unknown) => {
    if (paths.length > 0) lead = writePath(lead, paths[0].split('.'), value);
  };
  put(mapping.fields.phone, PLACEHOLDERS.phone);
  put(mapping.fields.name, PLACEHOLDERS.name);
  put(mapping.fields.email, PLACEHOLDERS.email);
  put(mapping.fields.tags, [...PLACEHOLDERS.tags]);
  for (const paths of Object.values(mapping.variables)) put(paths, VARIABLE_PLACEHOLDER);

  return mapping.listPath ? writePath({}, mapping.listPath.split('.'), [lead]) : lead;
}

/**
 * Sets `value` at `segments` inside `target`, creating what is missing: an
 * array where the next segment is a number — the backend's reading rule — and
 * an object otherwise. Returns the (possibly new) root.
 */
const MAX_EXAMPLE_INDEX = 100;

function writePath(target: unknown, segments: string[], value: unknown): unknown {
  if (segments.length === 0) return value;
  const [head, ...rest] = segments;
  // A digit-only key past a small bound is an object key, not an index: a
  // mapped path like `999999999` would otherwise build a billion-slot array,
  // and JSON.stringify throwing on it takes down the dialog that shows a
  // one-time secret before the admin has copied it.
  const index = /^\d+$/.test(head) && Number(head) <= MAX_EXAMPLE_INDEX ? Number(head) : null;

  if (index !== null) {
    const list = Array.isArray(target) ? [...target] : [];
    list[index] = writePath(list[index], rest, value);
    return list;
  }
  const object =
    target !== null && typeof target === 'object' && !Array.isArray(target)
      ? { ...(target as Record<string, unknown>) }
      : {};
  object[head] = writePath(object[head], rest, value);
  return object;
}

/** A POSIX shell word in single quotes: each `'` in it is closed, escaped and reopened. */
const quoted = (text: string) => `'${text.replace(/'/g, `'\\''`)}'`;

/** A POSIX shell command. The URL is the backend's and carries no quote today; it is quoted the same way rather than assumed. */
export function curlCommand(url: string, body: unknown): string {
  return [`curl -X POST ${quoted(url)} \\`, `  -H 'Content-Type: application/json' \\`, `  -d ${quoted(JSON.stringify(body))}`].join('\n');
}
