/**
 * A lead as the field list shows it: every leaf, named by the path a mapping
 * would save for it. The caller hands in one lead (`firstLead` in `leads.ts`),
 * not the whole body, because the backend reads every path inside each lead.
 *
 * The paths are the backend's reading rule exactly — dot-separated keys, an
 * array entry by its numeric index — because a field the reader clicks is
 * saved verbatim, and a path spelled any other way finds nothing on the next
 * lead. A key that itself contains a dot cannot be named by a path, so it is
 * left out rather than offered as a choice that would never resolve.
 *
 * An empty object or array is a leaf, not nothing: the reader may still want
 * to point a slot at it for the leads where it is filled.
 *
 * A list with a string in it is offered whole as well as entry by entry,
 * because the Tags slot reads a list and keeps every string in it — the
 * backend's `usableTags`. Its entries stay too, for a reader who wants one.
 */

/** The backend refuses paths of more than ten segments. */
export const MAX_DEPTH = 10;

/** Enough for a large CRM webhook; more is a list the reader cannot scan. */
export const MAX_LEAVES = 2000;

/** Characters of a value the list prints before cutting it short. */
export const PREVIEW_CHARS = 60;

export interface SampleLeaf {
  path: string;
  value: unknown;
}

export function flattenSample(body: unknown): { leaves: SampleLeaf[]; truncated: boolean } {
  const leaves: SampleLeaf[] = [];
  let truncated = false;

  const walk = (value: unknown, segments: string[]) => {
    if (leaves.length >= MAX_LEAVES) {
      truncated = true;
      return;
    }
    const container = value !== null && typeof value === 'object';
    const entries: [string, unknown][] = container
      ? Array.isArray(value)
        ? value.map((v, i) => [String(i), v])
        : Object.entries(value as Record<string, unknown>)
      : [];

    // A scalar, an empty container, or the deepest a path may reach.
    if (segments.length > 0 && (!container || entries.length === 0 || segments.length >= MAX_DEPTH)) {
      if (segments.length <= MAX_DEPTH) leaves.push({ path: segments.join('.'), value });
      return;
    }
    if (!container) return;

    // A list the Tags slot can take whole is a field too, ahead of its entries.
    if (segments.length > 0 && isTagList(value)) {
      leaves.push({ path: segments.join('.'), value });
      if (leaves.length >= MAX_LEAVES) {
        truncated = true;
        return;
      }
    }

    for (const [key, child] of entries) {
      if (key === '' || key.includes('.')) continue;
      walk(child, [...segments, key]);
      if (leaves.length >= MAX_LEAVES) {
        // Only truncated if something was actually left unvisited.
        truncated = truncated || entries[entries.length - 1][0] !== key;
        return;
      }
    }
  };

  walk(body, []);
  return { leaves, truncated };
}

/**
 * A list only the Tags slot can use: one with a string in it — the backend's
 * `usableTags`, which keeps the strings and drops the rest. An empty list is
 * not one: it is a leaf offered to every slot, empty on this lead and maybe
 * filled on the next, like any other empty value.
 */
export function isTagList(value: unknown): value is unknown[] {
  return Array.isArray(value) && value.some((entry) => typeof entry === 'string');
}

/**
 * Whether the field has nothing in it — the backend's `isEmpty` exactly:
 * null, missing, or blank text. An empty container is NOT empty, because it
 * is not empty to an `is empty` skip rule either: counted as empty here, the
 * list would file the field away and the rule would then never match it.
 */
export function isEmptyValue(value: unknown): boolean {
  if (value === null || value === undefined) return true;
  if (typeof value === 'string') return value.trim() === '';
  return false;
}

/** A value as one short line: text bare, everything else as JSON. */
export function previewValue(value: unknown): string {
  let text: string;
  if (typeof value === 'string') text = value;
  else if (value === undefined) text = '';
  else {
    try {
      text = JSON.stringify(value) ?? String(value);
    } catch {
      text = String(value);
    }
  }
  text = text.replace(/\s+/g, ' ');
  return text.length > PREVIEW_CHARS ? `${text.slice(0, PREVIEW_CHARS - 1)}…` : text;
}
