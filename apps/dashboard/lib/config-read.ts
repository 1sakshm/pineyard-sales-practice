/**
 * Readers for the cached configuration snapshot.
 *
 * The snapshot is whatever the voice platform last returned, so a field may be
 * absent, null, or a type the UI did not expect. Each reader answers "is this
 * actually set?" and returns null when it is not — which the UI renders as
 * "Not set" rather than as a default it made up.
 */

type Config = Record<string, unknown> | null;

export function readString(config: Config, key: string): string | null {
  const value = config?.[key];
  return typeof value === 'string' && value.trim() ? value : null;
}

export function readNumber(config: Config, key: string): number | null {
  const value = config?.[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** Null for an absent switch — distinct from `false`, which means "off". */
export function readBoolean(config: Config, key: string): boolean | null {
  const value = config?.[key];
  return typeof value === 'boolean' ? value : null;
}

/** String entries of an array field, else an empty list. "no languages" and
 *  "a malformed languages field" are treated alike — neither is a value. */
export function readStringArray(config: Config, key: string): string[] {
  const value = config?.[key];
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is string => typeof entry === 'string');
}
