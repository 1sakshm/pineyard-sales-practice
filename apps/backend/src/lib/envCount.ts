/**
 * A whole non-negative number, or the fallback.
 *
 * `Number(undefined)` and `Number('sixty')` are both `NaN`, and every
 * comparison against `NaN` is false — so a typo in `ADMIN_RATE_LIMIT_MAX` did
 * not raise the cap, it removed it: `count > NaN` never fires and the limiter
 * admits everything. A misconfigured limit must be loud at boot, not silently
 * absent at runtime.
 */
export function count(name: string, fallback: number, min = 0): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return fallback;

  const value = Number(raw);
  if (!Number.isInteger(value) || value < min) {
    throw new Error(
      min > 0
        ? `${name} must be a whole number of at least ${min}; got ${JSON.stringify(raw)}`
        : `${name} must be a non-negative whole number; got ${JSON.stringify(raw)}`,
    );
  }

  return value;
}
