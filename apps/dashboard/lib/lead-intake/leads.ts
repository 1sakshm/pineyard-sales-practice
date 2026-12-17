import { MAX_DEPTH } from '@/lib/lead-intake/flatten';

/**
 * Where the leads are in a payload, read the way the backend reads them.
 *
 * A mapping's field paths are relative to **each lead**: with a list path the
 * backend walks the list it names and reads `phone` inside every entry, and a
 * bare array body is read as the list itself. So the field list is built from
 * the first lead rather than the whole body — a path clicked on the whole body
 * (`data.leads.0.phone`) would be read inside each lead and find nothing.
 *
 * `readPath` is the backend's rule exactly: dot-separated segments, a numeric
 * segment indexing an array, own keys only — `constructor` on a payload object
 * is absent, not a function.
 */

/** At most this many lists are offered; past it the reader types the path. */
export const MAX_LIST_SUGGESTIONS = 5;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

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
 * The lead a mapping's paths are read inside. `found: false` when the list
 * path names no list, or an empty one — there is no lead to show fields of.
 */
export function firstLead(body: unknown, listPath: string | null): { found: true; lead: unknown } | { found: false } {
  if (listPath !== null) {
    const list = readPath(body, listPath);
    return Array.isArray(list) && list.length > 0 ? { found: true, lead: list[0] } : { found: false };
  }
  return { found: true, lead: Array.isArray(body) ? body[0] : body };
}

/**
 * Paths in the body holding a list of objects — the likely places a sender
 * put its leads. A list of plain values (tags) is not one, and a list found is
 * not looked inside: a lead's own addresses are not a second list of leads. A
 * bare array body is the list already, so it suggests nothing.
 */
export function listPathSuggestions(body: unknown): string[] {
  const found: string[] = [];
  if (Array.isArray(body)) return found;

  const walk = (value: unknown, segments: string[]) => {
    if (found.length >= MAX_LIST_SUGGESTIONS || segments.length > MAX_DEPTH) return;
    if (Array.isArray(value)) {
      if (segments.length > 0 && value.some(isPlainObject)) {
        found.push(segments.join('.'));
        return;
      }
      value.forEach((child, i) => walk(child, [...segments, String(i)]));
      return;
    }
    if (!isPlainObject(value)) return;
    for (const [key, child] of Object.entries(value)) {
      if (key === '' || key.includes('.')) continue;
      walk(child, [...segments, key]);
    }
  };

  walk(body, []);
  return found;
}
