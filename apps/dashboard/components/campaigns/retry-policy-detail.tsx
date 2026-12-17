import {
  retryLadder,
  retryPolicyHeadline,
  retryPolicySummary,
  type RetryPolicy,
} from '@/lib/campaigns/retry-policy';

/**
 * The retry policy as it stands, read-only.
 *
 * Two renderings of one set of rules, both from `lib/campaigns/retry-policy.ts`
 * so the editor, the read-only card and the list column cannot describe the
 * same policy three different ways.
 *
 * The ladder lists **only the retries that will be attempted**, each with the
 * gap it actually waits — a row past the count describes a wait that never
 * happens, and a retry with no row of its own still waits the fallback, so
 * showing the stored array raw would be right about neither end.
 */

export function RetryPolicyDetail({ policy }: { policy: RetryPolicy }) {
  const ladder = retryLadder(policy);

  return (
    <div>
      <p className="text-[13px]">{retryPolicyHeadline(policy)}</p>

      {ladder.length > 0 ? (
        // Scrolls past eight rather than growing: twenty rows would push the
        // cards beneath it off the screen, and the eighth retry is not the
        // thing anybody came to this card to read.
        <ol className="mt-2.5 max-h-[232px] overflow-y-auto text-[12.5px]">
          {ladder.map((step) => (
            <li
              key={step.label}
              className="flex items-baseline justify-between gap-3 border-b border-[var(--border)] py-1 last:border-0"
            >
              <span className="text-[var(--text-muted)]">{step.label}</span>
              <span className="tabular-nums">{step.gap}</span>
            </li>
          ))}
        </ol>
      ) : null}
    </div>
  );
}

/**
 * The policy for a table cell.
 *
 * `Off` is drawn faint because it is the absence of a policy rather than a
 * setting with a value — but it is still a word, so the column never encodes
 * the difference in colour alone.
 */
export function RetryPolicySummary({ policy }: { policy: RetryPolicy }) {
  const summary = retryPolicySummary(policy);

  return (
    <span className={summary === 'Off' ? 'text-[var(--text-faint)]' : 'text-[var(--text-muted)]'}>
      {summary}
    </span>
  );
}
