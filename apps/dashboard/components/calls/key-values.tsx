import { absoluteTime } from '@/lib/format';

/**
 * A customer-shaped blob, as a key/value list.
 *
 * The keys here are the **customer's own** — pre-call variables they supplied
 * and extraction keys their agent declares — so nothing in this file may assume
 * a name or a shape. Values are monospaced because they are data rather than
 * prose, and a nested one is shown as JSON: `String({})` renders
 * `[object Object]`, which tells the reader their data is gone.
 *
 * One key gets special treatment, and only additively.
 */

/** Extraction keys whose value is an instant worth reading as a time. */
const TIME_KEYS = new Set(['callback_at', 'callbackAt']);

/**
 * A humanized instant, or null when the value is not one.
 *
 * Null is the common case and is not a failure: a model writing a callback key
 * can answer "next tuesday", and rendering that as a date would invent a
 * precision nobody stated. Only a value that actually parses is humanized, and
 * even then it is shown **beside** the raw string rather than in place of it —
 * the raw value is what the agent returned and what somebody debugging needs.
 */
function humanized(key: string, value: unknown): string | null {
  if (!TIME_KEYS.has(key) || typeof value !== 'string') return null;

  const at = new Date(value);
  return Number.isNaN(at.getTime()) ? null : absoluteTime(value);
}

function display(value: unknown): string {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return '[unreadable]';
  }
}

export function KeyValues({
  values,
  empty,
}: {
  values: Record<string, unknown>;
  /** Said out loud when there is nothing. An empty list reads as a fault. */
  empty?: string;
}) {
  const entries = Object.entries(values);

  if (entries.length === 0) {
    return <p className="text-[12.5px] text-[var(--text-muted)]">{empty ?? 'None.'}</p>;
  }

  return (
    <dl className="space-y-2.5">
      {entries.map(([key, value]) => {
        const readable = humanized(key, value);
        return (
          <div key={key} className="flex flex-col gap-0.5">
            <dt className="text-[11.5px] text-[var(--text-muted)] break-all">{key}</dt>
            <dd className="font-mono text-[12px] break-all">
              {display(value)}
              {readable ? (
                <span
                  data-testid={`humanized-${key}`}
                  className="ml-2 font-sans text-[11.5px] text-[var(--text-faint)]"
                >
                  {readable}
                </span>
              ) : null}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}
